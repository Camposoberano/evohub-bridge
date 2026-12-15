import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { hybridSendCarousel, hybridSendPoll } from "../shared/hybrid-extra.ts";
const route = {
  provider: "uazapi" as const,
  instance: "5895",
  token: "t",
  channelId: "c",
};
Deno.test("enquete e carrossel usam a inbox nativa sem repetir por rota antiga", async () => {
  const envs: Record<string, string> = {
    ORKESIO_NATIVE_SENDS: "true",
    UAZAPI_URL: "https://provider.invalid",
    UAZAPI_ADMIN_TOKEN: "a",
  };
  const old = Object.fromEntries(
      Object.keys(envs).map((k) => [k, Deno.env.get(k)]),
    ),
    fetchOld = globalThis.fetch;
  const bodies: Record<string, unknown>[] = [];
  let failed = false, legacy = 0;
  try {
    for (const [k, v] of Object.entries(envs)) Deno.env.set(k, v);
    globalThis.fetch = (url, init) => {
      const p = new URL(String(url)).pathname;
      if (p === "/inbox/all") {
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
      if (p === "/messages") {
        assertEquals(new Headers(init?.headers).get("inboxid"), "i");
        bodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(
          failed
            ? Response.json({ error: "falha" }, { status: 500 })
            : Response.json({ id: "m", status: "pending" }),
        );
      }
      legacy++;
      throw Error("rota inesperada");
    };
    await hybridSendPoll(route, "5511999999999", "Teste", ["A", "B"], 1);
    await hybridSendCarousel(route, "5511999999999", "Teste", [{
      text: "Item",
      image: "https://example.com/a.jpg",
      buttons: [{ id: "x", title: "Ver" }],
    }]);
    assertEquals(bodies[0].type, "poll");
    assertEquals(bodies[0].selectable_count, 1);
    assertEquals(bodies[1].type, "carousel");
    assertEquals(bodies[1].cards, [{
      type: "image",
      url: "https://example.com/a.jpg",
      text: "Item",
      choices: [{ id: "x", title: "Ver" }],
    }]);
    failed = true;
    await assertRejects(() =>
      hybridSendPoll(route, "5511999999999", "Teste", ["A"], 1)
    );
    assertEquals(legacy, 0);
    assertEquals(bodies.length, 3);
  } finally {
    globalThis.fetch = fetchOld;
    for (const [k, v] of Object.entries(old)) {
      v === undefined ? Deno.env.delete(k) : Deno.env.set(k, v);
    }
  }
});
