import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { marcarNumeroSemWhatsapp } from "../shared/campaign-invalid-whatsapp.ts";
const route = { provider: "uazapi", instance: "6836", token: "test", channelId: "id" } as const;
Deno.test("acrescenta etiqueta sem substituir as demais e confirma", async () => {
  const calls: unknown[] = [];
  const api = {
    get: async () => ({ ok: true, status: 200, data: [{ labelid: "6836:3", name: "não compra" }] as never }),
    post: async (path: string, _token: string, body: unknown) => {
      calls.push({ path, body });
      return { ok: true, status: 200, data: path === "/chat/details" ? { wa_label: '["1","3"]' } : {} };
    },
  };
  await marcarNumeroSemWhatsapp(route, "5511999991111", api);
  assertEquals(calls[0], { path: "/chat/labels", body: { number: "5511999991111", add_labelid: "3" } });
});
Deno.test("recusa confirmação de etiqueta ausente", async () => {
  const api = { get: async () => ({ ok: true, status: 200, data: [{ labelid: "3", name: "não compra" }] as never }), post: async () => ({ ok: true, status: 200, data: { wa_label: [] } }) };
  await assertRejects(() => marcarNumeroSemWhatsapp(route, "5511999991111", api), Error, "não confirmada");
});
