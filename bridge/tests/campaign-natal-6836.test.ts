import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chooseCampaignRotation } from "../shared/campaign-rotation.ts";
Deno.test("Natal 6836 pode ser selecionado quando cadastrado e tem fila", () => {
  const now = Date.parse("2026-12-11T15:00:00Z");
  const r = chooseCampaignRotation([{
    campaignId: "natal-6836-2026",
    pending: 100,
    sentToday: 0,
    lastSentAt: null,
    createdAt: now - 86400000,
    pace: {
      capInicial: 50,
      capIncremento: 0,
      capMaximo: 50,
      horaInicio: 7,
      horaFim: 20,
    },
  }], now);
  assertEquals(r?.campaignId, "natal-6836-2026");
  assertEquals(r?.number, "6836");
});
