import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseOrkesioInteractiveReply } from "../shared/orkesio-inbound.ts";
const event = {
  id: "evt",
  type: "message.received",
  inbox: { id: "i", name: "5895" },
  data: {
    message: {
      id: "m",
      chat_id: "contact@lid",
      author: { phone: "5511999999999" },
      direction: "in",
      sent_at: "2026-12-15T03:00:00Z",
      type: "interactive_reply",
      kind: "list",
      option_id: "teste_orkesio_lista",
      text: "Teste",
    },
  },
};
Deno.test("retorno nativo preserva escolha da lista e limita inbox autorizada", () => {
  assertEquals(
    parseOrkesioInteractiveReply(event)?.optionId,
    "teste_orkesio_lista",
  );
  assertEquals(
    parseOrkesioInteractiveReply({
      ...event,
      inbox: { ...event.inbox, name: "6836" },
    })?.kind,
    "list",
  );
  assertEquals(
    parseOrkesioInteractiveReply({
      ...event,
      inbox: { ...event.inbox, name: "outro" },
    }),
    null,
  );
  assertEquals(
    parseOrkesioInteractiveReply({
      ...event,
      data: { message: { ...event.data.message, author: { phone: "" } } },
    }),
    null,
  );
  assertEquals(
    parseOrkesioInteractiveReply({
      ...event,
      data: { message: { ...event.data.message, direction: "out" } },
    }),
    null,
  );
  assertEquals(
    parseOrkesioInteractiveReply({
      ...event,
      data: { message: { ...event.data.message, option_id: "" } },
    }),
    null,
  );
});
