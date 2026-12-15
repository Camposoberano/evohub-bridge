import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { OrkesioReadClient } from "../shared/orkesio-read.ts";

Deno.test("verificação Orkesio só confirma ausência com resposta inequívoca", async () => {
  const responses = [
    {
      results: [{
        query: "5511999999999",
        on_whatsapp: true,
        id: "5511999999999@s.whatsapp.net",
      }],
    },
    { results: [{ query: "5511999999999", on_whatsapp: false }] },
    {
      results: [{
        query: "5511999999999",
        on_whatsapp: false,
        error: "consulta falhou",
      }],
    },
    { results: [{ query: "outro", on_whatsapp: false }] },
  ];
  const fetcher = ((_url: string | URL | Request, init?: RequestInit) => {
    assertEquals(init?.method, "POST");
    assertEquals(new Headers(init?.headers).get("inboxid"), "inbox-6836");
    assertEquals(JSON.parse(String(init?.body)), {
      numbers: ["5511999999999"],
    });
    return Promise.resolve(Response.json(responses.shift()));
  }) as typeof fetch;
  const client = new OrkesioReadClient(
    "https://example.test",
    "secret",
    "inbox-6836",
    fetcher,
  );
  assertEquals((await client.checkNumber("5511999999999")).status, "available");
  assertEquals(
    (await client.checkNumber("5511999999999")).status,
    "unavailable",
  );
  assertEquals((await client.checkNumber("5511999999999")).status, "uncertain");
  assertEquals((await client.checkNumber("5511999999999")).status, "uncertain");
});

Deno.test("ausência explícita da Orkesio exige número correspondente", async () => {
  const results = [
    {
      query: "5511999999999",
      on_whatsapp: false,
      error: "the number 5511999999999@s.whatsapp.net is not on WhatsApp",
    },
    {
      query: "5511999999999",
      on_whatsapp: false,
      error: "the number 5511888888888@s.whatsapp.net is not on WhatsApp",
    },
  ];
  const fetcher = (() =>
    Promise.resolve(
      Response.json({ results: [results.shift()] }),
    )) as typeof fetch;
  const client = new OrkesioReadClient(
    "https://example.test",
    "secret",
    "inbox",
    fetcher,
  );
  assertEquals(
    (await client.checkNumber("5511999999999")).status,
    "unavailable",
  );
  assertEquals((await client.checkNumber("5511999999999")).status, "uncertain");
});

Deno.test("recibo é localizado pelo identificador exato na inbox correta", async () => {
  const fetcher = ((url: string | URL | Request, init?: RequestInit) => {
    assertEquals(String(url).includes("message_id=id-1"), true);
    assertEquals(new Headers(init?.headers).get("inboxid"), "inbox-5895");
    return Promise.resolve(
      Response.json({ messages: [{ id: "id-1", status: "read" }] }),
    );
  }) as typeof fetch;
  const client = new OrkesioReadClient(
    "https://example.test",
    "secret",
    "inbox-5895",
    fetcher,
  );
  assertEquals(await client.messageById("id-1"), {
    id: "id-1",
    status: "read",
  });
});

Deno.test("lista de bloqueios inválida interrompe a conferência", async () => {
  const fetcher =
    (() =>
      Promise.resolve(Response.json({ blocks: "invalid" }))) as typeof fetch;
  const client = new OrkesioReadClient(
    "https://example.test",
    "secret",
    "inbox-6836",
    fetcher,
  );
  await assertRejects(
    () => client.blockedContacts(),
    Error,
    "Lista de bloqueios",
  );
});

Deno.test("envio nativo mantém caixa e ID sem tentar novamente em resposta incerta", async () => {
  let calls = 0;
  const fetcher = ((_url: string | URL | Request, init?: RequestInit) => {
    calls++;
    assertEquals(new Headers(init?.headers).get("inboxid"), "inbox-6836");
    return Promise.resolve(
      Response.json(
        calls === 1
          ? { id: "message-1", status: "pending" }
          : { status: "queued" },
      ),
    );
  }) as typeof fetch;
  const client = new OrkesioReadClient(
    "https://example.test",
    "secret",
    "inbox-6836",
    fetcher,
  );
  assertEquals(
    await client.sendMessage({ to: "55", type: "text", text: "teste" }),
    { id: "message-1", status: "pending" },
  );
  await assertRejects(
    () => client.sendMessage({ to: "55", type: "text", text: "teste" }),
    Error,
    "não reenviar",
  );
  assertEquals(calls, 2);
});
