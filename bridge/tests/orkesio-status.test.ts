import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseOrkesioStatus } from "../shared/orkesio-status.ts";
Deno.test("recibo nativo conserva identidade do evento, caixa e mensagens", () => {
  const input = {
    id: "event-1",
    type: "message.status",
    inbox: { id: "inbox-1" },
    data: {
      status: "delivered",
      at: "2026-12-14T03:00:00Z",
      messages: [{ id: "msg-1" }, { id: "msg-1" }, { id: "msg-2" }],
    },
  };
  assertEquals(parseOrkesioStatus(input), {
    eventId: "event-1",
    inboxId: "inbox-1",
    status: "delivered",
    at: "2026-12-14T03:00:00Z",
    messageIds: ["msg-1", "msg-2"],
  });
  assertEquals(parseOrkesioStatus({ ...input, inbox: {} }), null);
  assertEquals(
    parseOrkesioStatus({ ...input, data: { ...input.data, messages: [{}] } }),
    null,
  );
  assertEquals(
    parseOrkesioStatus({ ...input, data: { ...input.data, status: "queued" } }),
    null,
  );
});
