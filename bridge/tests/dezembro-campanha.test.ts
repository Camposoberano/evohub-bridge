import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import campanha from "../../ops/dezembro-5895-campanha.json" with { type: "json" };
import { type Flow, resolveNext, stepById, validateFlow } from "../shared/flow.ts";
import { BOTAO_CAMPANHA_DEZEMBRO } from "../shared/flow-followup.ts";
import { isNegativeIntent } from "../shared/negative-intent.ts";
import { ROTATION_CAMPAIGNS } from "../shared/campaign-rotation.ts";
import { DECLINE_BUTTON_TEXTS } from "../shared/decline-guard.ts";

const flow = campanha.flow as unknown as Flow;
const botoes = flow.steps.flatMap((s) => s.buttons ?? []);

Deno.test("fluxo de dezembro é válido e está na rotação", () => {
  assertEquals(validateFlow(flow), []);
  assert((ROTATION_CAMPAIGNS as string[]).includes(campanha.id));
});

Deno.test("todo botão é só do fluxo e tem destino", () => {
  for (const step of flow.steps) {
    for (const b of step.buttons ?? []) {
      assert(b.id.startsWith(BOTAO_CAMPANHA_DEZEMBRO), b.id);
      assert(stepById(flow, resolveNext(step, b.id)!), b.id);
    }
  }
});

Deno.test("sair é recusa; adiar não marca o lead como perdido", () => {
  for (const b of botoes) {
    assertEquals(isNegativeIntent(b.title), b.id === "dez_2026_sair", b.title);
    assert(!(DECLINE_BUTTON_TEXTS as readonly string[]).includes(b.title), b.title);
  }
});

Deno.test("texto digitado chama o consultor e há um único reforço", () => {
  for (const id of ["dez_oferta", "dez_reforco"]) {
    assertEquals(resolveNext(stepById(flow, id)!, null), "dez_humano");
  }
  assertEquals(flow.steps.filter((s) => s.timeoutMin).map((s) => s.id), ["dez_oferta"]);
  assertEquals(campanha.pace.capMaximo + campanha.followup.dailyCap, 88);
});

Deno.test("preço da campanha é a tabela atual do atendimento", async () => {
  const fonte = await Deno.readTextFile(new URL("../handlers/hub-webhook.ts", import.meta.url));
  for (const linha of stepById(flow, "dez_preco")!.text!.split("\n").filter(Boolean)) {
    assert(fonte.includes(linha), linha);
  }
});
