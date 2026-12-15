import {
  AsyncVideoReceiptError,
  type VideoReceiptCriteria,
} from "./async-video-receipt.ts";
import type { OrkesioReadClient } from "./orkesio-read.ts";

/** Confere o ID na mesma inbox e o LID/telefone resolvido para o destinatário. */
export async function waitForOrkesioVideoReceipt(
  client: Pick<OrkesioReadClient, "checkNumber" | "messageById">,
  criteria: VideoReceiptCriteria,
  opts: {
    maxWaitMs?: number;
    intervalMs?: number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<{ id: string; status: string }> {
  const started = Date.now(), maxWait = opts.maxWaitMs ?? 20_000;
  const interval = opts.intervalMs ?? 2_000;
  const sleep = opts.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (!criteria.providerId) throw new AsyncVideoReceiptError(0, "missing");
  let identity;
  try {
    identity = await client.checkNumber(criteria.recipient);
  } catch {
    throw new AsyncVideoReceiptError(Date.now() - started, "lookup_failed");
  }
  if (identity.status !== "available") {
    throw new AsyncVideoReceiptError(Date.now() - started, "lookup_failed");
  }
  const ids = [identity.id, identity.lid].filter((id): id is string => !!id);
  do {
    let message: Record<string, unknown> | null;
    try {
      message = await client.messageById(criteria.providerId);
    } catch {
      throw new AsyncVideoReceiptError(Date.now() - started, "lookup_failed");
    }
    if (message) {
      const at = typeof message.sent_at === "string"
        ? Date.parse(message.sent_at)
        : NaN;
      const valid = message.id === criteria.providerId &&
        message.direction === "out" &&
        typeof message.chat_id === "string" && ids.includes(message.chat_id) &&
        message.type === "video" && message.track_id === criteria.trackId &&
        Number.isFinite(at) && at >= criteria.startedAt - 30_000 &&
        at <= criteria.startedAt + 180_000;
      if (!valid) {
        throw new AsyncVideoReceiptError(Date.now() - started, "ambiguous");
      }
      const status = String(message.status ?? "").toLowerCase();
      if (["delivered", "read", "played"].includes(status)) {
        return { id: criteria.providerId, status };
      }
      if (!["queued", "pending", "sent"].includes(status)) {
        throw new AsyncVideoReceiptError(Date.now() - started, "lookup_failed");
      }
    }
    if (Date.now() - started >= maxWait) break;
    await sleep(Math.min(interval, maxWait - (Date.now() - started)));
  } while (Date.now() - started <= maxWait);
  throw new AsyncVideoReceiptError(Date.now() - started, "missing");
}
