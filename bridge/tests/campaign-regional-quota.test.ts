import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { cotaRegionalDisponivel } from "../shared/campaign-regional-quota.ts";
function fake(reserved: number | null, sent: number, processing: number, fail = false) {
  return { schema: () => ({ from: (table: string) => {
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
  assertEquals(await cotaRegionalDisponivel(fake(12, 8, 1) as never), 38);
  assertEquals(await cotaRegionalDisponivel(fake(null, 48, 1) as never), 1);
  assertEquals(await cotaRegionalDisponivel(fake(50, 0, 0) as never), 0);
});
Deno.test("falha no banco não libera cota", async () => {
  await assertRejects(() => cotaRegionalDisponivel(fake(null, 0, 0, true) as never), Error, "indisponível");
});
