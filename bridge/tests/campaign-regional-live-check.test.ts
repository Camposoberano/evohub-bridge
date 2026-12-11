import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  conferir5895AntesDoEnvio,
  type CrosscheckApi,
} from "../shared/campaign-regional-live-check.ts";
const phone = "5585999991111";
const instances = [{ name: "6836", status: "connected", token: "a" }, {
  name: "5895",
  status: "connected",
  token: "b",
}];
function api(page: Record<string, unknown>): CrosscheckApi {
  return {
    list: async () => instances,
    get: async () => ({ ok: true, data: [] as never }),
    post: async (path) => ({
      ok: true,
      data: path === "/chat/details"
        ? {
          phone,
          wa_chatid: phone + "@s.whatsapp.net",
          wa_chatlid: "own@lid",
          wa_label: [],
        }
        : page,
    }),
  };
}
Deno.test("confere a base completa e suspende identidade desconhecida", async () => {
  const page = {
    chats: [{ id: "1", wa_chatlid: "outro@lid" }],
    pagination: { offset: 0, totalRecords: 1, hasMore: false },
  };
  assertEquals(
    await conferir5895AntesDoEnvio(phone, api(page)),
    "identidade_5895_nao_resolvida",
  );
});
Deno.test("recusa paginação incompleta e linha desconectada", async () => {
  await assertRejects(
    () =>
      conferir5895AntesDoEnvio(
        phone,
        api({
          chats: [],
          pagination: { offset: 0, totalRecords: 1, hasMore: false },
        }),
      ),
    Error,
    "incompletas",
  );
  await assertRejects(
    () =>
      conferir5895AntesDoEnvio(phone, {
        list: async () => [],
        get: async () => ({ ok: true, data: [] as never }),
        post: async () => ({ ok: true, data: {} }),
      }),
    Error,
    "indisponível",
  );
});
