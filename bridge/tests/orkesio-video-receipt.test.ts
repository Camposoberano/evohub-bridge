import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { waitForOrkesioVideoReceipt } from "../shared/orkesio-video-receipt.ts";
const now = Date.now(),
  criteria = {
    recipient: "5511999999999",
    mediaUrl: "https://example.com/v.mp4",
    trackId: "track",
    providerId: "message",
    startedAt: now,
  };
const row = {
  id: "message",
  direction: "out",
  chat_id: "recipient@lid",
  type: "video",
  track_id: "track",
  sent_at: new Date(now).toISOString(),
  status: "delivered",
};
const fake = (message: Record<string, unknown> | null) => ({
  checkNumber: () =>
    Promise.resolve({
      status: "available" as const,
      id: "recipient@s.whatsapp.net",
      lid: "recipient@lid",
    }),
  messageById: () => Promise.resolve(message),
});
Deno.test("recibo nativo de vídeo exige inbox, destinatário, ID e entrega", async () => {
  assertEquals(await waitForOrkesioVideoReceipt(fake(row), criteria), {
    id: "message",
    status: "delivered",
  });
  for (
    const changed of [
      { ...row, id: "outro" },
      { ...row, chat_id: "outro@lid" },
      { ...row, track_id: "outro" },
      { ...row, direction: "in" },
      { ...row, status: "failed" },
    ]
  ) {
    await assertRejects(() =>
      waitForOrkesioVideoReceipt(fake(changed), criteria, { maxWaitMs: 0 })
    );
  }
  await assertRejects(() =>
    waitForOrkesioVideoReceipt(fake({ ...row, status: "pending" }), criteria, {
      maxWaitMs: 0,
    })
  );
});
