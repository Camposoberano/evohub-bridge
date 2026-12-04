import { normalizeHybridMenuClick } from "../shared/hybrid-menu.ts";
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import campanha from "../../ops/dezembro-5895-campanha.json" with { type: "json" };
import { type Flow, resolveNext, respostaPorTitulo, stepById, validateFlow } from "../shared/flow.ts";
import { BOTAO_CAMPANHA_DEZEMBRO, ehBotaoDeDezembro } from "../shared/flow-followup.ts";
import { isNegativeIntent } from "../shared/negative-intent.ts";
import { ROTATION_CAMPAIGNS } from "../shared/campaign-rotation.ts";
import { DECLINE_BUTTON_TEXTS } from "../shared/decline-guard.ts";

const flow = campanha.flow as unknown as Flow;
const botoes = flow.steps.flatMap((s) => [
  ...(s.buttons ?? []),
  ...(s.sections ?? []).flatMap((sec) => sec.rows),
]);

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

Deno.test("abertura e reforço: preço primeiro, vídeo e uma única saída", () => {
  for (const id of ["dez_oferta", "dez_reforco"]) {
    assertEquals(stepById(flow, id)!.buttons!.map((b) => b.title), [
      "Ver preço",
      "Ver vídeo",
      "Não quero receber",
    ]);
  }
  assertEquals(resolveNext(stepById(flow, "dez_oferta")!, "dez_2026_preco"), "dez_preco");
  assert(botoes.every((b) => b.title.length <= 20));
});

Deno.test("texto digitado chama o consultor e há um único reforço", () => {
  for (const id of ["dez_oferta", "dez_reforco"]) {
    assertEquals(resolveNext(stepById(flow, id)!, null), "dez_humano");
  }
  assertEquals(flow.steps.filter((s) => s.timeoutMin).map((s) => s.id), ["dez_oferta"]);
  assertEquals(campanha.pace.capMaximo + campanha.followup.dailyCap, 88);
});

Deno.test("preço e vídeo repetem as automações do 5895, em sequência", async () => {
  const fonte = await Deno.readTextFile(new URL("../handlers/hub-webhook.ts", import.meta.url));
  const cadeia = (inicio: string) => {
    const ids = [inicio];
    for (let s = stepById(flow, inicio)!; s.kind === "media"; s = stepById(flow, s.next!)!) {
      ids.push(s.next!);
    }
    return ids.map((id) => stepById(flow, id)!);
  };
  const preco = cadeia("dez_preco");
  assertEquals(preco.map((s) => s.kind), ["media", "media", "media", "media", "list"]);
  for (const card of preco.slice(0, 4)) {
    const valor = card.text!.match(/R\$ [\d.]+,\d{2}/)![0];
    assert(fonte.includes(valor), valor);
  }
  assert(preco[4].pedirHumano);
  const video = cadeia("dez_video");
  assertEquals(video.filter((s) => s.media?.type === "video").length, 5);
  assertEquals(video.at(-1)!.id, "dez_pos_video");
});

// Ensaio de 04/12: "dez_2026_preco" virava "menu_preco" e o fluxo caía no consultor.
Deno.test("uazapi não troca o ID dos botões da campanha pelo do menu antigo", () => {
  for (const b of botoes) assertEquals(normalizeHybridMenuClick(b.id), b.id);
});

Deno.test("toque que chega só com o título do botão segue o ramo certo", () => {
  const abertura = stepById(flow, "dez_oferta")!;
  for (const [reply, texto, destino] of [
    [null, "Ver preço", "dez_preco"],
    ["menu_preco", "Ver preço", "dez_preco"],
    [null, "Ver vídeo", "dez_video"],
    [null, "Não quero receber", "dez_fim"],
    [null, "quanto custa o frete?", "dez_humano"],
  ] as const) {
    assertEquals(resolveNext(abertura, respostaPorTitulo(abertura, reply, texto)), destino);
  }
});

Deno.test("título que parece menu antigo é reconhecido como botão da campanha", () => {
  const abertura = stepById(flow, "dez_oferta")!;
  assert(ehBotaoDeDezembro(abertura, "menu_preco", "Ver preço"));
  assert(ehBotaoDeDezembro(stepById(flow, "dez_pos_video")!, "menu_humano", "Tirar dúvida"));
  assert(!ehBotaoDeDezembro(abertura, "menu_humano", "quero falar com atendente"));
  assert(!ehBotaoDeDezembro(null, "menu_preco", "Ver preço"));
});
