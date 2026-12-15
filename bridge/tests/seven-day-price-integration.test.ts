import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handleMenuClick } from "../handlers/hub-webhook.ts";

Deno.test("duas integrações para o mesmo áudio chamam o funil de preço uma só vez", async () => {
  const claims = new Set<string>();
  class Query {
    constructor(readonly table: string) {}
    select() {
      return this;
    }
    eq() {
      return this;
    }
    neq() {
      return this;
    }
    order() {
      return this;
    }
    limit() {
      return this;
    }
    maybeSingle() {
      return Promise.resolve({
        data: this.table === "contacts"
          ? { id: "contact" }
          : this.table === "conversations"
          ? { id: "conversation", chatwoot_conversation_id: 5726 }
          : this.table === "sales_sequences"
          ? { status: "running" }
          : null,
        error: null,
      });
    }
    insert(value: Record<string, unknown>) {
      if (this.table !== "deliveries") return Promise.resolve({ error: null });
      const key = String(value.delivery_id);
      if (claims.has(key)) return Promise.resolve({ error: { code: "23505" } });
      claims.add(key);
      return Promise.resolve({ error: null });
    }
    then(resolve: (value: unknown) => void) {
      resolve({ data: [], error: null });
    }
  }
  const db = { from: (table: string) => new Query(table) } as never;
  const priorFetch = globalThis.fetch,
    keys = ["SOBERANO_N8N_BASE_URL", "SOBERANO_N8N_WEBHOOK_SECRET"],
    old = keys.map((k) => Deno.env.get(k));
  let requests = 0;
  try {
    Deno.env.set(keys[0], "https://n8n.invalid");
    Deno.env.set(keys[1], "test-secret");
    globalThis.fetch = (_url, init) => {
      requests++;
      const body = JSON.parse(String(init?.body));
      assertEquals(body.action, "preco");
      assertEquals(body.funnel_version, "mega-sorgo-5895-20260930");
      return Promise.resolve(Response.json({ ok: true, accepted: 5 }));
    };
    const channel = { id: "channel", name: "5895", type: "whatsapp" };
    const raw = "5519999715895:A57A23304F396297CD7DDADB41023FA1",
      meta =
        "wamid.HBgMNTU0OTk5MTM2OTc1FQIAEhggQTU3QTIzMzA0RjM5NjI5N0NEN0REQURCNDEwMjNGQTEA";
    const results = await Promise.all([
      handleMenuClick(
        db,
        channel,
        "5511999999999",
        "menu_preco",
        undefined,
        raw,
      ),
      handleMenuClick(
        db,
        channel,
        "5511999999999",
        "menu_preco",
        undefined,
        meta,
      ),
    ]);
    assertEquals(results.filter((x) => x.sent).length, 1);
    assertEquals(
      results.filter((x) => x.reason === "duplicate-7d-intent").length,
      1,
    );
    assertEquals(requests, 1);
  } finally {
    globalThis.fetch = priorFetch;
    keys.forEach((k, i) =>
      old[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, old[i]!)
    );
  }
});
