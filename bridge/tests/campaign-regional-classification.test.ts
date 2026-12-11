import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { validarClassificacaoRegional } from "../shared/campaign-regional-classification.ts";
Deno.test("revalida DDD e limites de recência pela última mensagem", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  assertEquals(validarClassificacaoRegional("5585999991111", (now - 15 * 86400000) / 1000, "Nordeste", "até 15 dias", now), true);
  assertEquals(validarClassificacaoRegional("5585999991111", (now - 16 * 86400000) / 1000, "Nordeste", "até 15 dias", now), false);
  assertEquals(validarClassificacaoRegional("5585999991111", (now - 16 * 86400000) / 1000, "Sul", "16 a 30 dias", now), false);
  assertEquals(validarClassificacaoRegional("5585999991111", 0, "Nordeste", "mais de 120 dias", now), false);
});
