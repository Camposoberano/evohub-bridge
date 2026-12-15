import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  hybridSendMenu,
  hybridSendList,
  hybridSendMedia,
  hybridSendText,
  UncertainDeliveryError,
} from "../shared/hybrid.ts";
import { orkesioNativeEnabled } from "../shared/orkesio-runtime.ts";

Deno.test("ativação nativa fica restrita a 5895 e 6836", () => {
  const old = Deno.env.get("ORKESIO_NATIVE_SENDS");
  try {
    Deno.env.set("ORKESIO_NATIVE_SENDS", "true");
    assertEquals(orkesioNativeEnabled("5895"), true);
    assertEquals(orkesioNativeEnabled("6836"), true);
    assertEquals(orkesioNativeEnabled("0595"), false);
    assertEquals(orkesioNativeEnabled("outro"), false);
  } finally {
    old === undefined
      ? Deno.env.delete("ORKESIO_NATIVE_SENDS")
      : Deno.env.set("ORKESIO_NATIVE_SENDS", old);
  }
});

const route = {
  provider: "uazapi" as const,
  instance: "6836",
  token: "shared",
  channelId: "channel",
};

Deno.test("mídia e lista nativas preservam caixa, conteúdo e ID sem rota legada", async () => {
  const previousFetch = globalThis.fetch;
  const vars: Record<string, string> = {
    UAZAPI_URL: "https://provider.invalid", UAZAPI_ADMIN_TOKEN: "admin",
    ORKESIO_NATIVE_SENDS: "true", SUPABASE_URL: "https://db.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "test",
  };
  const old = Object.fromEntries(Object.keys(vars).map((key) => [key, Deno.env.get(key)]));
  const bodies: Record<string, unknown>[] = [];
  try {
    for (const [key, value] of Object.entries(vars)) Deno.env.set(key, value);
    globalThis.fetch = (url, init) => {
      if (String(url).endsWith("/inbox/all")) return Promise.resolve(Response.json({inboxes:[{id:"inbox-6836", name:"6836",token:"shared",status:"connected"}]}));
      if (String(url).endsWith("/messages")) {
        assertEquals(new Headers(init?.headers).get("inboxid"), "inbox-6836");
        bodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(Response.json({id:`message-${bodies.length}`,status:"pending"}));
      }
      if (String(url).includes("/send/")) throw Error("rota legada não deve enviar");
      return Promise.resolve(Response.json([]));
    };
    const media = await hybridSendMedia(route, "5511999999999", "https://example.com/imagem.jpg", "image", {caption:"Oferta"});
    const list = await hybridSendList(route, "5511999999999", "Pacotes", [{title:"Escolha",rows:[{id:"2kg",title:"2 kg"}]}], "Ver pacotes");
    assertEquals((media?.data as Record<string, unknown>)?.id, "message-1");
    assertEquals((list?.data as Record<string, unknown>)?.id, "message-2");
    assertEquals(bodies[0].type, "image");
    assertEquals(bodies[0].text, "Oferta");
    assertEquals(bodies[1].type, "list");
    assertEquals(bodies[1].choices, [{id:"2kg",title:"2 kg",section:"Escolha"}]);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(old)) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value);
  }
});

Deno.test("motor usa inbox correta e preserva ID no envio nativo", async () => {
  const priorFetch = globalThis.fetch;
  const vars: Record<string, string> = {
    UAZAPI_URL: "https://provider.invalid",
    UAZAPI_ADMIN_TOKEN: "admin",
    ORKESIO_NATIVE_SENDS: "true",
    SUPABASE_URL: "https://db.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "test",
  };
  const prior = Object.fromEntries(
    Object.keys(vars).map((k) => [k, Deno.env.get(k)]),
  );
  let sent = 0;
  try {
    for (const [k, v] of Object.entries(vars)) Deno.env.set(k, v);
    globalThis.fetch = (url, init) => {
      if (String(url).endsWith("/inbox/all")) {
        return Promise.resolve(
          Response.json({
            inboxes: [{
              id: "inbox-6836",
              name: "6836",
              token: "shared",
              status: "connected",
            }, {
              id: "inbox-5895",
              name: "5895",
              token: "shared",
              status: "connected",
            }],
          }),
        );
      }
      if (String(url).endsWith("/messages")) {
        sent++;
        assertEquals(new Headers(init?.headers).get("inboxid"), "inbox-6836");
        const body = JSON.parse(String(init?.body));
        assertEquals(body.options.async, false);
        if (sent === 2) {
          assertEquals(body.choices, [{ id: "preco", title: "Ver preço" }]);
        }
        return Promise.resolve(
          Response.json({ id: `msg-${sent}`, status: "pending" }),
        );
      }
      return Promise.resolve(Response.json([]));
    };
    assertEquals((await hybridSendText(route, "5511999999999", "Olá"))?.data, {
      id: "msg-1",
      status: "pending",
    });
    assertEquals(
      (await hybridSendMenu(route, "5511999999999", "Veja", [{
        id: "preco",
        title: "Ver preço",
      }]))?.data,
      { id: "msg-2", status: "pending" },
    );
    assertEquals(sent, 2);
  } finally {
    globalThis.fetch = priorFetch;
    for (const [k, v] of Object.entries(prior)) {
      v === undefined ? Deno.env.delete(k) : Deno.env.set(k, v);
    }
  }
});

Deno.test("falha de descoberta da caixa não envia nem usa rota alternativa", async () => {
  const priorFetch = globalThis.fetch,
    old = Deno.env.get("ORKESIO_NATIVE_SENDS");
  let sends = 0;
  try {
    Deno.env.set("ORKESIO_NATIVE_SENDS", "true");
    globalThis.fetch = (url) => {
      if (
        String(url).endsWith("/messages") || String(url).endsWith("/send/text")
      ) sends++;
      return Promise.resolve(Response.json({ inboxes: [] }));
    };
    await assertRejects(
      () => hybridSendText(route, "5511999999999", "Olá"),
      UncertainDeliveryError,
    );
    assertEquals(sends, 0);
  } finally {
    globalThis.fetch = priorFetch;
    old === undefined
      ? Deno.env.delete("ORKESIO_NATIVE_SENDS")
      : Deno.env.set("ORKESIO_NATIVE_SENDS", old);
  }
});
