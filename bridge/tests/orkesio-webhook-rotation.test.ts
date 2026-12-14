import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handle } from "../handlers/uazapi-webhook.ts";

Deno.test("webhook aceita chave nova e anterior somente durante rotação", async () => {
  const vars = [
    "UAZAPI_WEBHOOK_TOKEN",
    "UAZAPI_WEBHOOK_TOKEN_ANTIGO",
    "CHATWOOT_WEBHOOK_SECRET",
    "CHATWOOT_WEBHOOK_SECRET_NOVO",
  ];
  const saved = Object.fromEntries(
    vars.map((name) => [name, Deno.env.get(name)]),
  );
  const call = (value: string) =>
    handle(
      new Request(`https://example.test/uazapi-webhook?token=${value}`, {
        method: "POST",
        body: "{",
      }),
    );
  try {
    Deno.env.set("UAZAPI_WEBHOOK_TOKEN", "new-test");
    Deno.env.set("UAZAPI_WEBHOOK_TOKEN_ANTIGO", "old-test");
    Deno.env.set("CHATWOOT_WEBHOOK_SECRET", "other-test");
    Deno.env.delete("CHATWOOT_WEBHOOK_SECRET_NOVO");
    assertEquals((await call("new-test")).status, 400);
    assertEquals((await call("old-test")).status, 400);
    assertEquals((await call("wrong-test")).status, 401);
    Deno.env.delete("UAZAPI_WEBHOOK_TOKEN_ANTIGO");
    assertEquals((await call("old-test")).status, 401);
    assertEquals((await call("new-test")).status, 400);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      value === undefined ? Deno.env.delete(name) : Deno.env.set(name, value);
    }
  }
});
