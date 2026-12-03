import { assertEquals } from "https://deno.land/std@0.224.0/assert/assert_equals.ts";
import { assert } from "https://deno.land/std@0.224.0/assert/assert.ts";
import {
  alvosDeEspera,
  CAMPANHA_ENSAIO_ID,
  esperaDeEnsaio,
  esperaVelhaDemais,
  reforcoLiberado,
} from "../shared/flow-followup.ts";
import { findExpiredWaitsPorAlvo } from "../shared/flow-state.ts";
import type { FlowStep } from "../shared/flow.ts";

const step: FlowStep = { id: "oferta", kind: "buttons", timeoutMin: 4320, onTimeout: "reforco" };
const followup = { endAt: "2026-12-30T23:00:00Z", dailyCap: 44 };
const pace = { horaInicio: 7, horaFim: 20, endAt: "2026-12-26T23:00:00Z" };
const at = (iso: string) => Date.parse(iso);

Deno.test("só step com timeout vira alvo; passo repetido junta os prazos", () => {
  assertEquals(
    alvosDeEspera([
      { flow: { steps: [{ id: "bf_oferta", kind: "buttons" }, step] } },
      { flow: { steps: [{ ...step, timeoutMin: 60 }] } },
      {},
    ]),
    [{ stepId: "oferta", minMin: 60, maxMin: 4320 }],
  );
});

Deno.test("a busca filtra por step e janela: espera sem timeout não ocupa a fila", async () => {
  const filtros: unknown[][] = [];
  const builder: Record<string, unknown> = {};
  for (const m of ["select", "eq", "gte", "lte", "order"]) {
    builder[m] = (...args: unknown[]) => (filtros.push([m, ...args]), builder);
  }
  builder.limit = () => Promise.resolve({ data: [], error: null });
  const db = { schema: () => ({ from: () => builder }), from: () => builder };
  await findExpiredWaitsPorAlvo(
    // deno-lint-ignore no-explicit-any
    db as any,
    [{ stepId: "oferta", minMin: 4320, maxMin: 4320 }],
    200,
    at("2026-12-10T12:00:00Z"),
  );
  assertEquals(filtros.filter((f) => f[0] !== "select" && f[0] !== "order"), [
    ["eq", "status", "waiting"],
    ["eq", "step_id", "oferta"],
    ["gte", "waiting_since", "2026-12-05T12:00:00.000Z"],
    ["lte", "waiting_since", "2026-12-07T12:00:00.000Z"],
  ]);
});

Deno.test("espera vencida há mais de 48h não envia", () => {
  const desde = "2026-12-05T10:00:00Z";
  assertEquals(esperaVelhaDemais(step, desde, at("2026-12-08T12:00:00Z")), false);
  assertEquals(esperaVelhaDemais(step, desde, at("2026-12-10T10:01:00Z")), true);
  assertEquals(esperaVelhaDemais(step, null, at("2026-12-08T12:00:00Z")), true);
});

Deno.test("reforço respeita janela, prazo próprio, teto e pausa", () => {
  const ok = (iso: string, enviadosHoje = 0) =>
    reforcoLiberado({ followup, pace, enviadosHoje, now: at(iso) });
  assertEquals(ok("2026-12-08T10:00:00Z"), true); // 07h BRT
  assertEquals(ok("2026-12-08T09:59:00Z"), false);
  assertEquals(ok("2026-12-08T23:00:00Z"), false); // 20h BRT
  assertEquals(ok("2026-12-28T15:00:00Z"), true); // depois do fim das aberturas
  assertEquals(ok("2026-12-31T15:00:00Z"), false);
  assertEquals(ok("2026-12-08T15:00:00Z", 44), false);
  assertEquals(
    reforcoLiberado({
      followup: { ...followup, ativo: false },
      pace,
      enviadosHoje: 0,
      now: at("2026-12-08T15:00:00Z"),
    }),
    false,
  );
});

Deno.test("número da casa só responde fluxo enquanto está parado no ensaio", () => {
  assert(esperaDeEnsaio({ campaign_id: CAMPANHA_ENSAIO_ID, step_id: "dez_oferta" }));
  assert(!esperaDeEnsaio({ campaign_id: CAMPANHA_ENSAIO_ID, step_id: null }));
  assert(!esperaDeEnsaio({ campaign_id: "mega-sorgo-5895-dezembro-2026", step_id: "dez_oferta" }));
  assert(!esperaDeEnsaio(null));
});
