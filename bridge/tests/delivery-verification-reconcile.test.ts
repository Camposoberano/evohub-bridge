import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  type ReconcileDependencies,
  reconcileVerification,
} from "../shared/delivery-verification-reconcile.ts";
const sentAt = "2026-12-14T12:00:00Z", now = Date.parse(sentAt) + 72 * 3600000;
const attempt = {
  queueId: "q",
  inboxId: "5895",
  phone: "5511999999999",
  providerMessageId: "m1",
  sentAt,
  state: "awaiting_receipt",
};
Deno.test("somente comprovante exato após 72 horas pode remover trava", async () => {
  let released = 0, saved: string[] = [];
  const deps: ReconcileDependencies = {
    readReceipt: () =>
      Promise.resolve({
        messageId: "m1",
        inboxId: "5895",
        status: "read",
        identityConfirmed: true,
      }),
    releaseHold: () => {
      released++;
      return Promise.resolve("released");
    },
    saveOutcome: (_a, s) => {
      saved.push(s);
      return Promise.resolve(true);
    },
  };
  assertEquals(await reconcileVerification(attempt, now - 1, deps), "not_due");
  assertEquals(released, 0);
  assertEquals(await reconcileVerification(attempt, now, deps), "delivered");
  assertEquals(released, 1);
  assertEquals(saved, ["delivered"]);
});
Deno.test("sem entrega, com ID divergente ou falha não remove etiqueta", async () => {
  let removed = 0;
  const saved: string[] = [];
  let status = "sent", id = "m1", valid = true;
  const deps: ReconcileDependencies = {
    readReceipt: () =>
      Promise.resolve({
        messageId: id,
        inboxId: "5895",
        status,
        identityConfirmed: valid,
      }),
    releaseHold: () => {
      removed++;
      return Promise.resolve("released");
    },
    saveOutcome: (_a, s) => {
      saved.push(s);
      return Promise.resolve(true);
    },
  };
  assertEquals(
    await reconcileVerification(attempt, now, deps),
    "manual_review",
  );
  id = "outro";
  status = "read";
  assertEquals(await reconcileVerification(attempt, now, deps), "uncertain");
  id = "m1";
  valid = false;
  assertEquals(await reconcileVerification(attempt, now, deps), "uncertain");
  assertEquals(removed, 0);
  assertEquals(saved, ["manual_review"]);
});
