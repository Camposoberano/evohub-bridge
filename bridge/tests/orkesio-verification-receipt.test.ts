import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { receiptFromOrkesio } from "../shared/orkesio-verification-receipt.ts";
const attempt = {
  queueId: "q",
  inboxId: "5895",
  phone: "5511999999999",
  providerMessageId: "m",
  sentAt: "2026-12-14T00:00:00Z",
  state: "awaiting_receipt",
};
const msg = {
  id: "m",
  chat_id: "verified@s.whatsapp.net",
  direction: "out",
  status: "delivered",
};
Deno.test("recibo exige mensagem, inbox e identidade verificadas", () => {
  const ids = ["verified@s.whatsapp.net"];
  assertEquals(
    receiptFromOrkesio(attempt, "5895", msg, ids)?.status,
    "delivered",
  );
  assertEquals(receiptFromOrkesio(attempt, "6836", msg, ids), null);
  assertEquals(
    receiptFromOrkesio(attempt, "5895", { ...msg, id: "outro" }, ids),
    null,
  );
  assertEquals(
    receiptFromOrkesio(attempt, "5895", { ...msg, direction: "in" }, ids),
    null,
  );
  assertEquals(
    receiptFromOrkesio(attempt, "5895", { ...msg, chat_id: "outro" }, ids),
    null,
  );
  assertEquals(receiptFromOrkesio(attempt, "5895", msg, []), null);
});
