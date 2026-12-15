import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handle } from "../handlers/uazapi.ts";

Deno.test("painel usa Orkesio nativa apenas nas linhas habilitadas e não repete envio", async () => {
  const values: Record<string, string> = {
    SUPABASE_URL: "https://db.invalid",
    SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    UAZAPI_URL: "https://provider.invalid",
    UAZAPI_ADMIN_TOKEN: "admin",
    ORKESIO_NATIVE_SENDS: "true",
  };
  const old = Object.fromEntries(
    Object.keys(values).map((k) => [k, Deno.env.get(k)]),
  );
  const previous = globalThis.fetch;
  let native = 0, legacy = 0, failNative = false;
  try {
    for (const [key, value] of Object.entries(values)) Deno.env.set(key, value);
    globalThis.fetch = (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === "/auth/v1/user") {
        return Promise.resolve(
          Response.json({
            id: "00000000-0000-0000-0000-000000000001",
            aud: "authenticated",
          }),
        );
      }
      if (path === "/instance/all") {
        return Promise.resolve(
          Response.json([{ name: "5895", token: "t", status: "connected" }, {
            name: "outra",
            token: "x",
            status: "connected",
          }]),
        );
      }
      if (path === "/inbox/all") {
        return Promise.resolve(
          Response.json({
            inboxes: [{
              id: "i",
              name: "5895",
              token: "t",
              status: "connected",
            }],
          }),
        );
      }
      if (path === "/messages") {
        native++;
        assertEquals(new Headers(init?.headers).get("inboxid"), "i");
        assertEquals(JSON.parse(String(init?.body)).type, "text");
        return Promise.resolve(
          failNative
            ? Response.json({ error: "send_failed" }, { status: 500 })
            : Response.json({ id: "m", status: "pending" }),
        );
      }
      if (path === "/send/text") {
        legacy++;
        return Promise.resolve(Response.json({ ok: true }));
      }
      throw Error(`rota inesperada: ${path}`);
    };
    const request = (instance: string, delay?: number) =>
      new Request("https://bridge.invalid/uazapi", {
        method: "POST",
        headers: {
          authorization: "Bearer test",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          action: "send_text",
          instance,
          number: "5511999999999",
          text: "Teste",
          delay,
        }),
      });
    assertEquals((await handle(request("5895"))).status, 200);
    assertEquals((await handle(request("5895", 500))).status, 400);
    assertEquals((await handle(request("outra"))).status, 200);
    failNative = true;
    assertEquals((await handle(request("5895"))).status, 502);
    assertEquals(native, 2);
    assertEquals(legacy, 1);
  } finally {
    globalThis.fetch = previous;
    for (const [key, value] of Object.entries(old)) {
      value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value);
    }
  }
});
