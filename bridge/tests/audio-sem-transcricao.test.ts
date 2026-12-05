import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import {
  chaveAvisoAudio,
  notaAudioNaoEntendido,
} from "../shared/audio-sem-transcricao.ts";
import { isPrecoIntent } from "../shared/intent.ts";
import { classificarIntencaoComercial } from "../shared/funil-comercial.ts";

Deno.test("perguntar como comprar recebe o preço", () => {
  for (
    const frase of [
      "bom dia . como faço pra adquirir essa semente ?",
      "Como fasso pra comprar essa semente",
      "como faz para comprar?",
      "Como que eu faço para encomendar",
      "como eu compro",
      "Como posso adquirir a semente?",
      "como comprar",
    ]
  ) {
    assertEquals(isPrecoIntent(frase), true, frase);
    assertEquals(classificarIntencaoComercial(frase), "preco", frase);
  }
});

Deno.test("frases parecidas não viram pedido de preço", () => {
  for (
    const frase of [
      "como faço pra plantar",
      "como eu comprei de vocês ano passado",
      "como faço pra acompanhar a entrega",
      "já comprei e paguei",
      "vou comprar mês que vem",
    ]
  ) {
    assertEquals(isPrecoIntent(frase), false, frase);
  }
});

Deno.test("aviso de áudio sai uma vez por conversa na janela", () => {
  const t = Date.parse("2026-12-04T12:00:00Z");
  assertEquals(
    chaveAvisoAudio("a", t, 3),
    chaveAvisoAudio("a", t + 60_000, 3),
  );
  assertNotEquals(
    chaveAvisoAudio("a", t, 3),
    chaveAvisoAudio("a", t + 3 * 3_600_000, 3),
  );
  assertNotEquals(chaveAvisoAudio("a", t, 3), chaveAvisoAudio("b", t, 3));
});

Deno.test("nota só promete adiamento quando o funil foi adiado", () => {
  assertEquals(notaAudioNaoEntendido(true, 3).includes("adiada em 3h"), true);
  assertEquals(notaAudioNaoEntendido(false, 3).includes("adiada"), false);
});
