import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { dispatchSevenDayPrice } from "../shared/seven-day-price-route.ts";

Deno.test("pedido no 5895 usa o funil de preço aprovado e trata falha como falha", async () => {
  let request: Record<string, unknown> | undefined;
  const deps = {
    enabled: () => new Set(["preco"] as const),
    dispatch: (r: Record<string, unknown>) => {
      request = r;
      return Promise.resolve({
        ok: true as const,
        accepted: 5,
        duplicate: false,
      });
    },
  };
  await dispatchSevenDayPrice(5726, "message-id", deps);
  assertEquals(request, {
    request_id: "message-id",
    source: "intent",
    chatwoot_conversation_id: 5726,
    action: "preco",
    funnel_version: "mega-sorgo-5895-20260930",
  });
  await assertRejects(() =>
    dispatchSevenDayPrice(5726, "message-id", {
      ...deps,
      dispatch: () =>
        Promise.resolve({
          ok: false as const,
          terminal: false,
          error: "falhou",
        }),
    })
  );
});
