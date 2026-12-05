// Áudio de cliente que não virou texto (provedor sem crédito, fora do ar, áudio grande
// demais). Sem aviso, o pedido de preço falado era ignorado e o funil seguia disparando.

export const ETIQUETA_AUDIO_NAO_ENTENDIDO = "audio-nao-entendido";

/**
 * Um aviso por conversa a cada janela. O mesmo áudio chega pela uazapi e pelo webhook
 * oficial, e adiar o funil duas vezes empurraria a peça em dobro.
 */
export function chaveAvisoAudio(
  conversationId: string,
  agoraMs: number,
  horas: number,
): string {
  return `audio-sem-texto-${conversationId}-${
    Math.floor(agoraMs / (horas * 3_600_000))
  }`;
}

export function notaAudioNaoEntendido(
  funilAdiado: boolean,
  horas: number,
): string {
  const base =
    "🎙️ *ÁUDIO NÃO ENTENDIDO* — a transcrição automática falhou, então o robô não sabe o que o cliente disse. Pode ser pedido de preço: ouça e responda.";
  return funilAdiado
    ? `${base} A próxima mensagem do funil foi adiada em ${horas}h.`
    : base;
}
