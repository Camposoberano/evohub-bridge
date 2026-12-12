import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { cotaRegionalDisponivel } from "../shared/campaign-regional-quota.ts";
function fake(reserved: number | null, sent: number, processing: number, fail = false, cap: number | null = 30) {
  return { schema: () => ({ rpc: async () => ({ data: cap, error: null }), from: (table: string) => {
    let status = "";
    const query = {
      select: () => query,
      eq: (key: string, val: string) => { if (key === "status") status = val; return query; },
      gte: () => Promise.resolve({ count: sent, error: fail ? "error" : null }),
      maybeSingle: () => Promise.resolve({ data: reserved === null ? null : { reserved }, error: null }),
      then: (resolve: (x: unknown) => void) => resolve({ count: status === "processing" ? processing : 0, error: null }),
    };
    if (table !== "campaign_queue" && table !== "campaign_6836_daily_quota") throw Error("unexpected table");
    return query;
  } }) };
}
Deno.test("cota considera reservas e envios anteriores", async () => {
  assertEquals(await cotaRegionalDisponivel(fake(12, 8, 1) as never), 18);
  assertEquals(await cotaRegionalDisponivel(fake(null, 28, 1) as never), 1);
  assertEquals(await cotaRegionalDisponivel(fake(30, 0, 0) as never), 0);
});
Deno.test("falha no banco não libera cota", async () => {
  await assertRejects(() => cotaRegionalDisponivel(fake(null, 0, 0, true) as never), Error, "indisponível");
});

Deno.test("respeita rampa consultada e falha se configuração estiver ausente", async () => {
  assertEquals(await cotaRegionalDisponivel(fake(31, 0, 0, false, 35) as never), 4);
  await assertRejects(() => cotaRegionalDisponivel(fake(0, 0, 0, false, null) as never), Error, "Limite");
});
