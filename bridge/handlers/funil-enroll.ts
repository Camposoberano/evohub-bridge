// funil-enroll — coloca um lead no funil de apresentação Mega Sorgo: gera a fila
// (scheduled_messages) com as cinco fases multimídia recuperadas de 30/09/2026.
// Textos, botões e slots usam a faixa histórica `mega-sorgo`.
// Auth: senha da família "envio" (BRIDGE_SEND_SECRET; reserva: CHATWOOT_WEBHOOK_SECRET),
// em ?token= ou no cabeçalho x-bridge-token.
import {
  confereSegredoDaFamilia,
  segredoDaFamilia,
  tokenInformado,
} from "../shared/segredo-bridge.ts";
import { consultaEmLotes } from "../shared/lotes.ts";
import {
  admin,
  claimDelivery,
  claimDeliveryWithTtl,
  releaseDelivery,
} from "../shared/supabase.ts";
import {
  autoPauseFunil,
  canRecreateMissingOpening,
  hasFunnelDeliveryEvidence,
  openingMessagesComplete,
} from "../shared/funnel-state.ts";
import { timingSafeEqual } from "../shared/hmac.ts";
import { optionalEnv } from "../shared/env.ts";
import {
  deferredAdRoute,
  foldText,
  isAdFunnelOriginSignal,
  isDefaultAdMessage,
  pareceAberturaComercial,
  shouldDeferInitialAdIntent,
} from "../shared/ad-lead.ts";
import {
  addBusinessSeconds,
  clampBusinessTime,
} from "../shared/business-time.ts";
import {
  isContactBlocked,
  isContactExcludedFromAutomation,
} from "../shared/lead-block.ts";
import { type Isca, iscasAtivas } from "../shared/iscas.ts";
import { classificarIntencaoComercial } from "../shared/funil-comercial.ts";
import {
  deveEncaminharPerguntaDeAnuncio,
  deveIgnorarInscricaoHistorica,
  suprimirAberturaGenerica,
} from "../shared/funil-anuncio.ts";
import {
  LEGACY_MAIN_FUNNEL,
  mainFunnelForChannel,
  RESTORED_5895_FUNNEL,
  SOCIAL_N8N_FUNNEL,
  funnelVersionForChannel,
} from "../shared/funnel-identity.ts";
import { socialLeadEntry, type SocialLeadEntry } from "../shared/social-lead-entry.ts";
import { isLogisticaIntent } from "../shared/intent.ts";
import { dispatchSoberanoAction } from "../shared/n8n-action-router.ts";
import { MEGA_SORGO_7D_VERSION } from "../shared/mega-sorgo-7d-content.ts";
import { isSevenDaySocialChannel, isSevenDayWhatsAppChannel, sevenDayLiveMode } from "../shared/mega-sorgo-7d-gate.ts";

type Json = Record<string, unknown>;
const FUNNEL_LEGACY = LEGACY_MAIN_FUNNEL;
// Jornada estendida: os intervalos contam apenas dentro de 07h-19h55 BRT e começam no fim
// da fase anterior. O corte às 19h55 protege o limite de 20h; às 07h continua o saldo.
// A retomada final (+10h úteis depois da fase 5) é criada por funnel-recovery.ts.
export const GAPS = [0, 1_800, 21_600, 43_200, 43_200]; // imediato, +30min, +6h, +12h, +12h
// modo TESTE (body.fast=true): momentos fluem em sequência (~70s entre eles, sem horário comercial).
// Produção usa a jornada comercial de até 48h.
const GAPS_FAST = [0, 70, 70, 70, 70];
// Peças DENTRO de um acesso ficam sempre >=70s uma da outra. O cron do n8n roda 1x/min e
// dispara junto tudo que já venceu -- gap < 60s não garante ordem de chegada (2 peças no
// mesmo tick podem sair em ordem trocada). >=70s garante 1 peça por tick.
// A última peça da fase 5 fica no offset 560; a próxima fase sempre começa depois do fim.
export const FIM_ACESSO = 560;
const TZ_OFFSET = 3 * 3600 * 1000; // BRT = UTC-3

type Botao = { id: string; title: string };
type Peca =
  | { offset: number; kind: "text"; text: string; opening?: boolean }
  | { offset: number; kind: "text_sequence"; texts: string[] }
  | {
    offset: number;
    kind: "interactive";
    text: string;
    buttons: Botao[];
    headerSlot?: string;
    mediaDay?: number;
  }
  | {
    offset: number;
    kind: "media";
    mediaType: "image" | "audio" | "video";
    slot: string;
    caption?: string;
    // Por padrão a peça sorteia mídia do dia da própria fase (dia 1 = fase 1...). mediaDay
    // aponta pra outro dia da faixa -- o dia 0 é o catálogo de artes fixas (preço, logística,
    // plantio), que não pertence a fase nenhuma e é reaproveitado por várias.
    mediaDay?: number;
  }
  | {
    offset: number;
    kind: "list";
    text: string;
    buttonLabel: string;
    sections: { title?: string; rows: Botao[] }[];
    opening?: boolean;
  };

// Menu de ação — disponível no fechamento de TODA fase. Clique entrega o conteúdo na hora
// (lógica em hub-webhook.ts: handleMenuClick), sem precisar esperar a fase certa.
const MENU_ROWS: Botao[] = [
  { id: "menu_preco", title: "💰 Preço" },
  { id: "menu_plantio", title: "🌱 Como plantar" },
  { id: "menu_nutricao", title: "🧪 Info nutricional" },
  { id: "menu_depoimento", title: "🎬 Assistir vídeos" },
  { id: "menu_humano", title: "🧑‍🌾 Falar com Cícero" },
];

function closingList(gancho: { text: string; row: Botao } | null): Peca {
  const sections = gancho
    ? [{ title: "Continuar", rows: [gancho.row] }, {
      title: "Tire sua dúvida",
      rows: MENU_ROWS,
    }]
    : [{ title: "Tire sua dúvida", rows: MENU_ROWS }];
  return {
    offset: 0,
    kind: "list",
    text: gancho?.text ?? "O senhor quer saber mais sobre o quê? 🙌",
    buttonLabel: "Ver opções",
    sections,
  };
}

// Oferta de isca digital: imagem (capa do material) + pergunta + botões Sim/Não. O PDF só é
// enviado quando o cliente toca "Sim" (handleMenuClick -> handleIscaSequence). Vem ANTES do
// fechamento porque a última peça da fase precisa ser a lista que pede o CEP.
function ofertaIsca(isca: Isca, offset: number): Peca {
  return {
    offset,
    kind: "interactive",
    text: isca.pergunta,
    headerSlot: isca.capaSlot,
    mediaDay: 0,
    buttons: [
      { id: isca.botaoSim, title: isca.tituloSim },
      { id: isca.botaoNao, title: isca.tituloNao },
    ],
  };
}

function turnoBRT(now = Date.now()): string {
  const h = ((now - TZ_OFFSET) % 86_400_000) / 3_600_000 | 0;
  return h < 12 ? "bom dia" : h < 18 ? "boa tarde" : "boa noite";
}

export function saudacaoDinamica(now = Date.now()): string {
  const aberturas = ["Olá", "Oi", "E aí"];
  const finais = [
    "tudo bem?",
    "que bom ter você aqui!",
    "como vai?",
    "tudo certo?",
  ];
  const i = now % aberturas.length;
  // Bitwise converte Date.now() para inteiro assinado de 32 bits e pode gerar
  // indice negativo. Divisao normal preserva um indice valido ao longo do tempo.
  const j = Math.floor(now / 16) % finais.length;
  const turno = turnoBRT(now);
  return `${aberturas[i]}, ${turno}, vida boa! ${
    finais[j]
  } 😊👋\n\nAqui é o *Cícero Sobreira*, da *Campo Soberano* 👨‍🌾🌾`;
}

// roteiro de cada fase. offset = segundos DENTRO do acesso (relativo ao início dele).
function fase1(): Peca[] {
  return [
    { offset: 0, kind: "text", text: saudacaoDinamica() },
    {
      offset: 70,
      kind: "media",
      mediaType: "image",
      slot: "logo",
      caption:
        "Somos da *Campo Soberano* 🌾\n\nEspecialistas nas sementes do *Mega Sorgo Santa Elisa* 🚜",
    },
    {
      offset: 140,
      kind: "interactive",
      text: "O senhor se interessou no *Mega Sorgo Santa Elisa*?",
      buttons: [{ id: "f1_sim", title: "Quero saber mais ✅" }, {
        id: "f1_olhando",
        title: "Só olhando 👀",
      }],
      headerSlot: "image",
    },
    { offset: 210, kind: "media", mediaType: "audio", slot: "audio1" },
    { offset: 280, kind: "media", mediaType: "audio", slot: "audio2" },
    // imagem solta (slot "image") removida 30/06: a imagem já vai junto do botão de abertura
    // (offset 140, headerSlot "image"). Padrão = botão-com-imagem, nunca imagem solta.
    { offset: 350, kind: "media", mediaType: "video", slot: "video" },
    {
      ...closingList({
        text: "O senhor sabe *quanto ele produz por hectare*? 🤔📊",
        row: { id: "f1_continuar", title: "📈 Quanto produz?" },
      }) as Peca,
      offset: 420,
    },
  ];
}

// Ordem padrão (combinada 29/06, corrigida 29/06 2): imagem e botão são UMA mensagem só
// (header_image no interactive) -> áudio1 -> áudio2 -> vídeo -> lista de fechamento (sempre
// por último). Nunca manda imagem solta separada do botão de abertura.
function fase2(): Peca[] {
  return [
    {
      offset: 0,
      kind: "interactive",
      text:
        "O *Mega Sorgo Santa Elisa* tem marcas que *poucos produtos no Brasil* alcançam 🇧🇷\n\n📈 Mais de *140 toneladas de silagem por hectare ao ano*\n🌾 Porque passa de *5 metros de altura*!\n\nO senhor trabalha com gado de leite ou de corte? 🐄",
      buttons: [{ id: "f2_leite", title: "Leite 🥛" }, {
        id: "f2_corte",
        title: "Corte 🥩",
      }, { id: "f2_ambos", title: "Os dois 🐄" }],
      headerSlot: "image",
    },
    { offset: 70, kind: "media", mediaType: "audio", slot: "audio1" },
    { offset: 140, kind: "media", mediaType: "audio", slot: "audio2" },
    { offset: 210, kind: "media", mediaType: "video", slot: "video" },
    {
      ...closingList({
        text: "Quer saber por que ele é *melhor que o milho*? 🤫🌽",
        row: { id: "f2_continuar", title: "🌽 Quero o segredo" },
      }) as Peca,
      offset: 280,
    },
  ];
}

function fase3(): Peca[] {
  return [
    {
      offset: 0,
      kind: "interactive",
      text:
        "O segredo? 🤫\n\n🌽 Ele *REBROTA* — corta e nasce de novo, diferente do milho!\n\nHoje o senhor planta o quê pra silagem?",
      buttons: [{ id: "f3_milho", title: "Milho 🌽" }, {
        id: "f3_capim",
        title: "Capim 🌿",
      }, { id: "f3_nao", title: "Não planto 🤷" }],
      headerSlot: "image",
    },
    { offset: 70, kind: "media", mediaType: "audio", slot: "audio1" },
    { offset: 140, kind: "media", mediaType: "audio", slot: "audio2" },
    { offset: 210, kind: "media", mediaType: "video", slot: "video" },
    {
      ...closingList({
        text:
          "E quando vem a *praga* e a *seca*? Quer ver como ele segura firme? 💪",
        row: { id: "f3_continuar", title: "💪 Quero ver" },
      }) as Peca,
      offset: 280,
    },
  ];
}

function fase4(): Peca[] {
  return [
    // abertura = botão-com-imagem (igual fases 2/3): os 2 textos de praga/seca foram fundidos
    // no corpo do interactive -> uma mensagem só, abrindo com a imagem (header_image).
    {
      offset: 0,
      kind: "interactive",
      text:
        "🐛 *Resistente às pragas!*\nLagarta e cigarrinha não derrubam o Mega Sorgo.\n\n☀️ *Aguenta a seca!*\nGarante a sua silagem mesmo no ano mais difícil.\n\nO senhor já perdeu lavoura pra praga ou seca? 😟",
      buttons: [{ id: "f4_ja", title: "Já sim 😔" }, {
        id: "f4_nunca",
        title: "Nunca, graças 🙏",
      }],
      headerSlot: "image",
    },
    { offset: 70, kind: "media", mediaType: "audio", slot: "audio1" },
    { offset: 140, kind: "media", mediaType: "audio", slot: "audio2" },
    {
      offset: 210,
      kind: "media",
      mediaType: "image",
      slot: "image",
      caption: "🌾 *Lavoura forte* mesmo no ano mais difícil!",
    },
    { offset: 280, kind: "media", mediaType: "video", slot: "video" },
    {
      ...closingList({
        text: "Quer *garantir o seu* pra safra 2027? 🚜",
        row: { id: "f4_continuar", title: "🚜 Quero garantir" },
      }) as Peca,
      offset: 350,
    },
  ];
}

// Fase 5 — oferta + LOGÍSTICA + entrada de 2 kg.
// A logística (depósitos, nota fiscal, rastreio, frete) é quebra de objeção pesada pra quem
// compra semente pela internet e não existia em nenhuma fase. A oferta de 2 kg baixa a
// barreira: "testar antes de ampliar" converte melhor que "condição especial" genérica.
// O gancho final pede CIDADE/CEP de propósito — a resposta dispara isFechamentoIntent
// (shared/intent.ts), que pausa o funil e atribui a conversa pro atendente.
function fase5(): Peca[] {
  return [
    {
      offset: 0,
      kind: "interactive",
      text:
        "🌾 Estamos com uma *condição especial* no lote dessa safra!\n\n⚠️ Mas o lote é *limitado* e tá saindo rápido 🏃\n\nPosso te passar a *condição especial*? 💰",
      buttons: [{ id: "f5_sim", title: "Sim, quero 💰" }],
      headerSlot: "image",
    },
    { offset: 70, kind: "media", mediaType: "audio", slot: "audio1" },
    { offset: 140, kind: "media", mediaType: "audio", slot: "audio2" },
    {
      offset: 210,
      kind: "text_sequence",
      texts: [
        "🏢 *Nossos depósitos:*\n\n1️⃣ Campinas – SP\n2️⃣ Lucas do Rio Verde – MT\n3️⃣ Toledo – PR\n4️⃣ Fortaleza – CE\n5️⃣ Juazeiro do Norte – CE",
        "🌱 *Disponibilidade por localidade:*\n\n🔹 *Mega Sorgo Santa Elisa*® — exclusivo no depósito de *Campinas – SP*\n🔹 *BRS 661* e *BRS Ponta Negra* (Embrapa) — *Fortaleza – CE* e *Toledo – PR*",
        "📦 Todo pedido sai com *nota fiscal*, *rastreamento* e *frete grátis* pra qualquer região do Brasil 🇧🇷",
      ],
    },
    // A arte da logística fecha a objeção do "compra pela internet": mostra a entrega,
    // não só descreve. Vem do catálogo (dia 0), por isso mediaDay.
    {
      offset: 280,
      kind: "media",
      mediaType: "image",
      slot: "logistica_img",
      mediaDay: 0,
    },
    // O catálogo de 30/09 não tinha vídeo da fase 5; a fila real continha 31 peças.
    // Oferta de entrada COM a foto do saco de 2 kg em vez de texto solto -- o produtor vê o
    // que vai receber. Legenda no lugar do texto: é a mesma mensagem, uma peça só.
    {
      offset: 420,
      kind: "media",
      mediaType: "image",
      slot: "preco_2kg",
      mediaDay: 0,
      caption:
        "📦 Nosso menor volume é o saco de *2 kg* — dá pra plantar até *0,5 hectare*.\n\n🌱 É a opção de quem quer testar a variedade na propriedade antes de ampliar.\n\n💡 Muito produtor começa assim e depois aumenta a área com confiança.",
    },
    // Oferta da isca (imagem + Sim/Não). Antes do fechamento porque a última peça precisa
    // ser a lista que pede o CEP. Sem isca cadastrada, some e o fechamento volta pra 490.
    ...(iscasAtivas().length ? [ofertaIsca(iscasAtivas()[0], 490)] : []),
    {
      ...closingList({
        text:
          "📍 Me informa sua *cidade e estado* (ou o CEP) que já te passo o prazo de entrega pela rota mais próxima.",
        row: { id: "f5_local", title: "📍 Vou informar" },
      }) as Peca,
      offset: iscasAtivas().length ? 560 : 490,
    },
  ];
}

export const FASES: (() => Peca[])[] = [fase1, fase2, fase3, fase4, fase5];

export const FASES_LEGADAS: (() => Peca[])[] = FASES;

// Inícios manuais fora de um lead de anúncio no 5895 preservam a abertura anterior.
function faseAberturaForaDoAnuncio(): Peca[] {
  return [
    {
      offset: 0,
      kind: "text",
      opening: true,
      text:
        "Olá! Aqui é o Cícero, da Campo Soberano. Para eu te orientar sem mandar informação que não serve para sua necessidade, escolha um assunto abaixo.",
    },
    {
      offset: 70,
      kind: "list",
      opening: true,
      text: "Como posso ajudar?",
      buttonLabel: "Escolher assunto",
      sections: [{
        title: "Atendimento",
        rows: [
          { id: "menu_preco", title: "Consultar opções" },
          { id: "menu_uso", title: "Escolher finalidade" },
          { id: "menu_humano", title: "Falar com Cícero" },
        ],
      }],
    },
  ];
}
const FASES_FORA_DO_ANUNCIO: (() => Peca[])[] = [faseAberturaForaDoAnuncio];
const FIM_ABERTURA_FORA_DO_ANUNCIO = 560;

// Calcula o início de cada fase encadeando GAPS a partir da peça anterior e aplica a janela
// comercial. A fase restaurada tem duração de 560 segundos.
export function iniciosDosAcessos(
  agora: number,
  gaps: number[],
  skipClamp: boolean,
  immediateFirst = false,
  phaseDurationSec = FIM_ACESSO,
): number[] {
  const clamp = (ms: number) =>
    skipClamp ? ms : clampBusinessTime(ms, phaseDurationSec);
  const inicios: number[] = [];
  let fimAnterior = clamp(agora);
  for (let i = 0; i < gaps.length; i++) {
    // Automático respeita 6h-20h55 desde a primeira peça. Manual/fast passa skipClamp=true
    // e continua imediato, inclusive fora do horário comercial.
    const ini = i === 0
      ? immediateFirst ? agora : clamp(agora)
      : skipClamp
      ? fimAnterior + gaps[i] * 1000
      : addBusinessSeconds(fimAnterior, gaps[i], phaseDurationSec);
    inicios.push(ini);
    fimAnterior = ini + phaseDurationSec * 1000;
  }
  return inicios;
}

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (
    !confereSegredoDaFamilia(tokenInformado(req), "envio", "funil-enroll")
  ) {
    return json({ error: "unauthorized" }, 401);
  }

  const body = await req.json().catch(() => ({})) as Json;
  const cwConvId = Number(body.chatwoot_conversation_id);
  if (!cwConvId) {
    return json({ error: "chatwoot_conversation_id obrigatório" }, 400);
  }
  const force = body.force === true || body.force === "true";
  const manual = body.manual === true || body.manual === "true";
  const repairMissingOpening = body.repair_missing_opening === true ||
    body.repair_missing_opening === "true";
  const requestedOpeningReason = body.opening_reason === "intent_answered" ||
      body.opening_reason === "human_handoff"
    ? body.opening_reason
    : null;
  const skipOpening = body.skip_opening === true &&
    requestedOpeningReason !== null;
  const allowedOriginSignals = new Set([
    "meta_referral",
    "persisted_ad_origin",
    "default_ad_message",
    "social_opening",
    "configured_keyword",
  ]);
  const originSignal = allowedOriginSignals.has(String(body.origin_signal))
    ? String(body.origin_signal)
    : null;

  const db = admin();
  const { data: conv, error: conversationError } = await db.from(
    "conversations",
  ).select(
    "id, channel_id, origem, chatwoot_conversation_id, contacts(attributes)",
  )
    .eq("chatwoot_conversation_id", cwConvId).maybeSingle();
  if (conversationError) {
    return json({
      error: `falha ao consultar conversa: ${conversationError.message}`,
    }, 500);
  }
  if (!conv) return json({ error: "conversa não encontrada" }, 404);

  const { data: funnelChannel, error: channelError } = await db.from("channels")
    .select("name,external_id,phone_number")
    .eq("id", conv.channel_id).maybeSingle();
  if (channelError) {
    return json(
      { error: `falha ao consultar canal: ${channelError.message}` },
      500,
    );
  }
  if (!funnelChannel) {
    return json({ error: "canal da conversa não encontrado" }, 500);
  }
  const usaReguaDoCanal = funnelVersionForChannel(funnelChannel) === RESTORED_5895_FUNNEL;
  const funnelId = mainFunnelForChannel(funnelChannel);
  const fasesDaInscricao = usaReguaDoCanal ? FASES : FASES_FORA_DO_ANUNCIO;
  const duracaoDaFase = usaReguaDoCanal
    ? FIM_ACESSO
    : FIM_ABERTURA_FORA_DO_ANUNCIO;

  // Contato marcado com a etiqueta "nao-compra" (bridge/handlers/funil-control.ts,
  // ação marcar-nao-compra) nunca mais entra no funil -- nem auto-enroll, nem clique manual
  // "iniciar funil", nem recuperação, porque os três caminhos convergem nesta função.
  const allowPaid = body.allow_paid === true || body.allow_paid === "true";
  if (
    isContactBlocked(conv.contacts) ||
    (!allowPaid && isContactExcludedFromAutomation(conv.contacts))
  ) {
    return json({ ok: false, blocked: "contato-bloqueado" }, 422);
  }

  // dedup: um comando repetido nunca pode apagar uma sequência em andamento ou pausada.
  // force fica restrito a sequências terminais e só é usado em re-teste explícito.
  // Chave por conversation_id (UUID) -- pega linhas com chatwoot_conversation_id nulo.
  const { data: existing, error: existingError } = await db.from(
    "sales_sequences",
  ).select(
    "id,status",
  )
    .eq("conversation_id", conv.id).eq("funnel", funnelId).maybeSingle();
  if (existingError) {
    return json({
      error: `falha ao consultar sequência: ${existingError.message}`,
    }, 500);
  }
  if (existing) {
    const existingStatus = String(existing.status ?? "");
    const forceEligible = force &&
      ["completed", "cancelled"].includes(existingStatus);
    const hasDeliveryEvidence = repairMissingOpening
      ? await hasFunnelDeliveryEvidence(db, String(conv.id), funnelId)
      : true;
    const repairEligible = canRecreateMissingOpening({
      requested: repairMissingOpening,
      hasSequence: true,
      hasDeliveryEvidence,
    });
    if (!forceEligible && !repairEligible) {
      const [openingComplete, openingEvidence] = await Promise.all([
        openingMessagesComplete(db, String(conv.id), funnelId),
        hasFunnelDeliveryEvidence(db, String(conv.id), funnelId),
      ]);
      return json({
        ok: true,
        already: true,
        sequence_status: existingStatus,
        opening_complete: openingComplete,
        opening_evidence: openingEvidence,
      });
    }
    const { error: cancelError } = await db.from("scheduled_messages").update({
      status: "cancelled",
    }).eq("conversation_id", conv.id).eq("funnel", funnelId).in(
      "status",
      ["pending", "paused"],
    );
    if (cancelError) return json({ error: cancelError.message }, 500);
    const { error: deleteError } = await db.from("sales_sequences").delete().eq(
      "id",
      existing.id,
    );
    if (deleteError) return json({ error: deleteError.message }, 500);
  } else if (repairMissingOpening) {
    const openingEvidence = await hasFunnelDeliveryEvidence(
      db,
      String(conv.id),
      funnelId,
    );
    if (openingEvidence) {
      const openingComplete = await openingMessagesComplete(
        db,
        String(conv.id),
        funnelId,
      );
      return json({
        ok: true,
        already: true,
        sequence_status: "missing",
        opening_complete: openingComplete,
        opening_evidence: true,
      });
    }
  }
  // carrega a faixa e agrupa por dia+slot pra sortear
  const { data: media } = await db.from("funnel_media").select(
    "day,slot,url,caption,type",
  )
    .eq("funnel", FUNNEL_LEGACY).eq("active", true);
  const banco = new Map<string, Json[]>();
  for (const m of (media ?? []) as Json[]) {
    const k = `${m.day}:${m.slot}`;
    (banco.get(k) ?? banco.set(k, []).get(k)!).push(m);
  }
  const pick = (dia: number, slot: string): Json | null => {
    const arr = banco.get(`${dia}:${slot}`);
    if (!arr || arr.length === 0) return null;
    return arr[Math.floor(Math.random() * arr.length)];
  };

  // Blindagem de produção: os modos de teste (fast/turbo) colapsam as fases em ~40min e NÃO
  // podem rodar com lead real. Só valem com FUNIL_ALLOW_TEST_MODE=true no ambiente; sem isso,
  // ignorados mesmo se o body pedir.
  const allowTestMode = optionalEnv("FUNIL_ALLOW_TEST_MODE") === "true";
  const fast = allowTestMode && (body.fast === true || body.fast === "true");
  const turbo = allowTestMode && (body.turbo === true || body.turbo === "true");
  if (!allowTestMode && (body.fast || body.turbo)) {
    console.warn(
      "funil-enroll: fast/turbo IGNORADO (FUNIL_ALLOW_TEST_MODE != true) — usando ritmo real",
    );
  }
  const agora = Date.now();
  // TURBO (teste): começa agora e mantém 70s entre momentos, sem horário comercial.
  const turboGaps = [0, 70, 70, 70, 70];
  const inicios = turbo
    ? iniciosDosAcessos(agora, turboGaps, true, false, duracaoDaFase)
    : fast
    ? iniciosDosAcessos(agora, GAPS_FAST, true, false, duracaoDaFase)
    : iniciosDosAcessos(agora, GAPS, false, manual, duracaoDaFase);
  const rows: Json[] = [];

  for (let i = 0; i < fasesDaInscricao.length; i++) {
    const dia = i + 1;
    for (const p of fasesDaInscricao[i]()) {
      if (skipOpening && "opening" in p && p.opening) continue;
      const sendAt = new Date(inicios[dia - 1] + p.offset * 1000).toISOString();
      if (p.kind === "text") {
        rows.push({
          conversation_id: conv.id,
          chatwoot_conversation_id: cwConvId,
          funnel: funnelId,
          day: dia,
          step: rows.length,
          type: "text",
          payload: { content: p.text },
          send_at: sendAt,
        });
      } else if (p.kind === "text_sequence") {
        rows.push({
          conversation_id: conv.id,
          chatwoot_conversation_id: cwConvId,
          funnel: funnelId,
          day: dia,
          step: rows.length,
          type: "text_sequence",
          payload: { texts: p.texts },
          send_at: sendAt,
        });
      } else if (p.kind === "interactive") {
        const header = p.headerSlot
          ? pick(p.mediaDay ?? dia, p.headerSlot)
          : null;
        if (usaReguaDoCanal && p.headerSlot && !header?.url) {
          return json({
            error: `mídia obrigatória ausente: dia ${p.mediaDay ?? dia}, slot ${p.headerSlot}`,
          }, 503);
        }
        const payload: Json = { text: p.text, buttons: p.buttons };
        if (header?.url) payload.header_image = header.url;
        rows.push({
          conversation_id: conv.id,
          chatwoot_conversation_id: cwConvId,
          funnel: funnelId,
          day: dia,
          step: rows.length,
          type: "interactive",
          payload,
          send_at: sendAt,
        });
      } else if (p.kind === "list") {
        const payload: Json = {
          text: p.text,
          button_label: p.buttonLabel,
          sections: p.sections,
        };
        rows.push({
          conversation_id: conv.id,
          chatwoot_conversation_id: cwConvId,
          funnel: funnelId,
          day: dia,
          step: rows.length,
          type: "list",
          payload,
          send_at: sendAt,
        });
      } else {
        const m = pick(p.mediaDay ?? dia, p.slot);
        if (!m?.url) {
          if (usaReguaDoCanal) {
            return json({
              error: `mídia obrigatória ausente: dia ${p.mediaDay ?? dia}, slot ${p.slot}`,
            }, 503);
          }
          continue;
        }
        const payload: Json = { media_url: m.url };
        const cap = (p.caption ?? "") || (m.caption as string ?? "");
        if (cap && p.mediaType !== "audio") payload.caption = cap;
        rows.push({
          conversation_id: conv.id,
          chatwoot_conversation_id: cwConvId,
          funnel: funnelId,
          day: dia,
          step: rows.length,
          type: p.mediaType,
          payload,
          send_at: sendAt,
        });
      }
    }
  }

  if (rows.length === 0) {
    await db.from("events").insert({
      source: "sales-funnel",
      event_type: "commercial_funnel_opening_skipped",
      payload: {
        conversation_id: conv.id,
        origin_signal: originSignal,
        opening_reason: skipOpening ? requestedOpeningReason : null,
      },
    });
    return json({ ok: true, enqueued: 0, skipped: true });
  }

  const sequenceStatus = "running";
  const enrollmentId = crypto.randomUUID();
  for (const row of rows) {
    const messagePayload = row.payload && typeof row.payload === "object"
      ? row.payload as Json
      : {};
    row.payload = { ...messagePayload, __funnel_sequence_id: enrollmentId };
  }
  const { data: createdSequence, error: sequenceError } = await db
    .from("sales_sequences").insert({
      conversation_id: conv.id,
      chatwoot_conversation_id: cwConvId,
      funnel: funnelId,
      status: sequenceStatus,
    }).select("id").single();
  if (sequenceError) {
    if ((sequenceError as { code?: string }).code === "23505") {
      return json({ ok: true, already: true });
    }
    return json(
      { error: `falha ao criar sequência: ${sequenceError.message}` },
      500,
    );
  }
  if (rows.length > 0) {
    const { error } = await db.from("scheduled_messages").insert(rows);
    if (error) {
      const { error: rollbackError } = await db.from("sales_sequences")
        .delete().eq("id", createdSequence.id);
      if (rollbackError) {
        console.error(
          "funil v2: não foi possível remover sequência sem mensagens",
          rollbackError,
        );
      }
      return json({ error: error.message }, 500);
    }
  }

  const { error: versionEventError } = await db.from("events").insert({
    source: "sales-funnel",
    event_type: "commercial_funnel_enrolled_v2",
    payload: {
      conversation_id: conv.id,
      chatwoot_conversation_id: cwConvId,
      version: 2,
      origin_signal: originSignal,
      opening_skipped: skipOpening,
      opening_reason: skipOpening ? requestedOpeningReason : null,
      queued_messages: rows.length,
    },
  });
  if (versionEventError) {
    console.warn(
      "funil v2: falha ao registrar versão:",
      versionEventError.message,
    );
  }

  return json({
    ok: true,
    enfileiradas: rows.length,
    sequence_status: sequenceStatus,
  });
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ── Entrada AUTOMÁTICA no funil (leads de anúncio) ─────────────────────────────
// Para anúncios, o canal 5895 é fixo; referral/origem/mensagem padrão são os sinais principais.
//   FUNIL_KEYWORD = fallback opcional por palavra-chave quando não há sinal de anúncio.
// Chamado pelo hub-webhook a cada entrada. Dedup: 1 funil por conversa (sales_sequences).
/** Frases extras de anúncio, para acrescentar um icebreaker novo sem deploy. */
export function icebreakersConfigurados(): string[] {
  return (optionalEnv("FUNIL_ICEBREAKERS") ?? "")
    .split("|").map((f) => f.trim()).filter(Boolean);
}

/**
 * É a PRIMEIRA mensagem de um lead social e tem cara de pergunta de anúncio?
 *
 * A exigência de ser a primeira é o que separa "lead que chegou pelo anúncio" de "cliente
 * de duas semanas que agora perguntou o preço" — o segundo não deve cair numa sequência de
 * apresentação. `autoEnrollFunil` roda a cada mensagem recebida, então sem essa checagem a
 * regra pegaria qualquer menção a preço no meio da conversa.
 */
export async function ehAberturaDeAnuncioSocial(
  db: ReturnType<typeof admin>,
  channel: Json,
  from: string,
  content: string,
  fromAd = false,
  activeConversation?: Json | null,
): Promise<SocialLeadEntry> {
  if (funnelVersionForChannel(channel) !== SOCIAL_N8N_FUNNEL) return null;
  const conversation = activeConversation ?? await activeConversationForContact(db, channel, from);
  if (!conversation?.id) return null;
  const { count, error: messageCountError } = await db.from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversation.id).eq("direction", "in");
  if (messageCountError) throw messageCountError;
  return socialLeadEntry({
    hasReferral: fromAd,
    persistedAdOrigin: conversation.origem === "anuncio",
    inboundCount: count ?? 0,
    openedAt: typeof conversation.opened_at === "string" ? conversation.opened_at : null,
    text: content,
    icebreakers: icebreakersConfigurados(),
  });
}

export type AutoEnrollResult = {
  adOrigin: boolean;
  humanHandoff: boolean;
  deferIntent: boolean;
};

type EnrollOpeningOptions = {
  skipOpening?: boolean;
  force?: boolean;
  repairMissingOpening?: boolean;
  manual?: boolean;
  openingReason?: "intent_answered" | "human_handoff";
  originSignal?: string;
  conversation?: Json | null;
};

type EnrollOutcome =
  | "created"
  | "already"
  | "blocked"
  | "in_progress"
  | "no_contact"
  | "no_conversation";

async function activeConversationForContact(
  db: ReturnType<typeof admin>,
  channel: Json,
  from: string,
): Promise<Json | null> {
  const { data: contact, error: contactError } = await db.from("contacts")
    .select("id")
    .eq("channel_id", channel.id).eq("external_contact_id", from).maybeSingle();
  if (contactError) throw contactError;
  if (!contact) return null;

  const { data: conversation, error: conversationError } = await db.from(
    "conversations",
  )
    .select("id, chatwoot_conversation_id, origem, opened_at")
    .eq("contact_id", contact.id).neq("status", "resolved")
    .order("opened_at", { ascending: false }).limit(1).maybeSingle();
  if (conversationError) throw conversationError;
  return conversation as Json | null;
}

function parecePerguntaDeAnuncio(content: string): boolean {
  const text = content.trim();
  return text.includes("?") ||
    pareceAberturaComercial(text, icebreakersConfigurados());
}

async function enqueueDeferredAdRoute(
  db: ReturnType<typeof admin>,
  conversation: Json,
  route: string,
  sourceMessageId: string | null,
  funnelId: string,
): Promise<void> {
  const conversationId = String(conversation.id ?? "");
  const chatwootConversationId = Number(conversation.chatwoot_conversation_id);
  if (!conversationId || !chatwootConversationId) {
    throw new Error("conversa sem identificador Chatwoot para adiar rota");
  }

  const { data: existing, error: existingError } = await db.from(
    "scheduled_messages",
  ).select("id,status").eq("conversation_id", conversationId)
    .eq("funnel", funnelId).eq("type", "deferred_intent")
    .in("status", ["pending", "paused"]).limit(1);
  if (existingError) throw existingError;

  const { data: openingRows, error: openingError } = await db.from(
    "scheduled_messages",
  ).select("step,send_at,type").eq("conversation_id", conversationId)
    .eq("funnel", funnelId).eq("day", 1).limit(100);
  if (openingError) throw openingError;
  const openings = (openingRows ?? []).filter((row: Json) =>
    row.type !== "deferred_intent"
  );

  const latestOpeningAt = Math.max(
    ...openings.map((row: Json) => Date.parse(String(row.send_at ?? "")))
      .filter(Number.isFinite),
  );
  const sendAtMs = Number.isFinite(latestOpeningAt)
    ? Math.max(Date.now() + 30_000, latestOpeningAt + 20_000)
    : Date.now() + 120_000;
  const step = openings.length
    ? Math.max(
      ...openings.map((row: Json) => Number(row.step ?? 0)).filter(
        Number.isFinite,
      ),
      0,
    ) + 1
    : 2;
  const claimId = "deferred-ad-route:" + conversationId + ":" +
    (sourceMessageId ?? "initial");
  if (!await claimDelivery(db, claimId, "deferred-ad-route")) return;

  try {
    const payload = {
      __deferred_action: route,
      __source_message_id: sourceMessageId,
    };
    const error = existing?.length
      ? (await db.from("scheduled_messages").update({
        payload,
        send_at: new Date(sendAtMs).toISOString(),
      }).eq("id", existing[0].id).in("status", ["pending", "paused"])).error
      : (await db.from("scheduled_messages").insert({
        conversation_id: conversationId,
        chatwoot_conversation_id: chatwootConversationId,
        funnel: funnelId,
        day: 1,
        step,
        type: "deferred_intent",
        // O n8n consome somente status=pending. A fila local processa este estado
        // reservado após a abertura, sem expor um tipo desconhecido ao consumidor externo.
        status: "paused",
        payload,
        send_at: new Date(sendAtMs).toISOString(),
      })).error;
    if (error) throw error;
    await db.from("events").insert({
      source: "sales-funnel",
      event_type: "ad_route_deferred",
      payload: {
        conversation_id: conversationId,
        route,
        source_message_id: sourceMessageId,
        send_at: new Date(sendAtMs).toISOString(),
      },
    });
  } catch (error) {
    await releaseDelivery(db, claimId);
    throw error;
  }
}

export async function autoEnrollFunil(
  db: ReturnType<typeof admin>,
  channel: Json,
  from: string,
  content: string,
  fromAd = false,
  options: {
    responseWillHandle?: boolean;
    humanHandoffWillHandle?: boolean;
    sourceMessageId?: string | null;
  } = {},
): Promise<AutoEnrollResult> {
  // Cobertura IG/FB do funil 7d (bridge-native, mesmo roteiro do WhatsApp). Canal social
  // habilitado em MEGA_SORGO_7D_SOCIAL_CHANNEL_IDS roteia pro 7d AQUI — `funnelVersionForChannel`
  // retorna null pra esses canais (SOBERANO_SOCIAL_CHANNEL_IDS vazia), então o caminho
  // social-n8n abaixo nunca os veria e o lead ficaria descoberto. Branch ISOLADO e só ativo
  // sob a flag (`sevenDayLiveMode()` + `isSevenDaySocialChannel`); nunca toca os ramos
  // SOCIAL_N8N_FUNNEL. Este é o caminho de inbound ao vivo — manter mínimo.
  if (sevenDayLiveMode() && isSevenDaySocialChannel(channel)) {
    const conversation = await activeConversationForContact(db, channel, from);
    if (!conversation?.id) {
      return { adOrigin: false, humanHandoff: false, deferIntent: false };
    }
    // Só na ABERTURA. Se já há sequência 7d (running/pending/paused), nada a fazer aqui — a
    // cadência cuida e a pergunta é tratada no handleMenuClick. Idempotente de qualquer forma:
    // enrollIfNew/enqueue recusam conversa que já tem funil ativo.
    const { data: existing7d, error: seqError } = await db
      .from("sales_sequences").select("id")
      .eq("conversation_id", conversation.id)
      .eq("funnel", MEGA_SORGO_7D_VERSION).limit(1);
    if (seqError) throw seqError;
    if (existing7d?.length) {
      return { adOrigin: true, humanHandoff: false, deferIntent: false };
    }
    // Critério mínimo de abertura social: IG/FB não mandam referral no clique do anúncio, então
    // o sinal é primeira entrada / mensagem padrão de anúncio / intenção comercial clara.
    const { count: inboundCount, error: inboundError } = await db.from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", conversation.id).eq("direction", "in");
    if (inboundError) throw inboundError;
    const abertura = fromAd || (inboundCount ?? 0) <= 1 ||
      isDefaultAdMessage(content) || classificarIntencaoComercial(content);
    if (!abertura) {
      return { adOrigin: false, humanHandoff: false, deferIntent: false };
    }
    let outcome: EnrollOutcome;
    try {
      // enrollIfNew cai no bloco 7d (isSevenDaySocialChannel liberado acima).
      outcome = await enrollIfNew(db, channel, from, { conversation });
    } catch (error) {
      console.error("autoEnrollFunil 7d social inscrição falhou:", error);
      outcome = "in_progress";
    }
    console.log("autoEnrollFunil 7d social:", String(conversation.id), outcome);
    return { adOrigin: true, humanHandoff: false, deferIntent: false };
  }

  const funnelId = funnelVersionForChannel(channel);
  if (!funnelId) {
    return { adOrigin: false, humanHandoff: false, deferIntent: false };
  }
  const conversation = await activeConversationForContact(db, channel, from);
  let originSignal: string | null = funnelId === SOCIAL_N8N_FUNNEL
    ? null
    : fromAd
    ? "meta_referral"
    : conversation?.origem === "anuncio"
    ? "persisted_ad_origin"
    : isDefaultAdMessage(content)
    ? "default_ad_message"
    : null;

  // Facebook e Instagram: pergunta comercial NA ABERTURA vale como lead de anúncio.
  //
  // Nesses dois canais a Meta não manda `referral` quando o lead escolhe uma das perguntas
  // prontas do anúncio -- conferido nas 15 conversas de 03-08/09: referral, ad_id, ctwa_clid
  // e source_url vazios em todas. Sem outro sinal, o texto é o que resta.
  //
  // Só na abertura, e só nesses canais. No WhatsApp a inscrição já funciona por outro caminho
  // (63 de 67 aberturas comerciais entraram no funil nos mesmos 5 dias), e alargar a regra lá
  // pegaria quem chega por indicação, não por anúncio.
  if (funnelId === SOCIAL_N8N_FUNNEL) {
    const socialEntry = await ehAberturaDeAnuncioSocial(
      db,
      channel,
      from,
      content,
      fromAd,
      conversation,
    );
    originSignal = socialEntry === "ad_referral"
      ? "meta_referral"
      : socialEntry === "commercial_fallback"
      ? "social_opening"
      : null;
  }

  // Sinais de anúncio têm precedência: preço, dúvida técnica e demais intenções não podem
  // impedir a inscrição quando a Meta ou a conversa já confirmou a origem.
  if (!originSignal) {
    if (funnelId === SOCIAL_N8N_FUNNEL) {
      return { adOrigin: false, humanHandoff: false, deferIntent: false };
    }
    // Um pedido orgânico já claro deve ir para sua resposta imediata, sem régua paralela.
    if (classificarIntencaoComercial(content)) {
      return { adOrigin: false, humanHandoff: false, deferIntent: false };
    }

    const kw = (optionalEnv("FUNIL_KEYWORD") ?? "").trim();
    // Sem referral/origem, só a mensagem padrão ou uma palavra-chave explícita são sinais.
    if (!kw || !foldText(content).includes(foldText(kw))) {
      return { adOrigin: false, humanHandoff: false, deferIntent: false };
    }
    originSignal = "configured_keyword";
  }

  const adFunnelOrigin = isAdFunnelOriginSignal(originSignal);
  if (funnelId === SOCIAL_N8N_FUNNEL && conversation?.id) {
    const { data: oldSequences, error: oldSequenceError } = await db
      .from("sales_sequences").select("id")
      .eq("conversation_id", conversation.id)
      .eq("funnel", LEGACY_MAIN_FUNNEL).limit(1);
    if (oldSequenceError) throw oldSequenceError;
    if (oldSequences?.length) {
      return { adOrigin: true, humanHandoff: false, deferIntent: false };
    }
  }
  if (adFunnelOrigin && conversation?.id) {
    const { data: existingSequence, error: sequenceLookupError } = await db
      .from("sales_sequences").select("id")
      .eq("conversation_id", conversation.id).eq("funnel", funnelId)
      .maybeSingle();
    if (sequenceLookupError) throw sequenceLookupError;
    if (!existingSequence) {
      const { count, error: inboundCountError } = await db.from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conversation.id).eq("direction", "in");
      if (inboundCountError) throw inboundCountError;
      if (deveIgnorarInscricaoHistorica(
        false,
        count ?? 0,
        typeof conversation.opened_at === "string"
          ? conversation.opened_at
          : null,
      )) {
        console.log(
          "autoEnrollFunil: inscrição histórica ignorada",
          String(conversation.id),
        );
        return { adOrigin: true, humanHandoff: false, deferIntent: false };
      }
    }
  }
  const humanHandoffWillHandle = options.humanHandoffWillHandle === true;
  const unsupportedQuestion = !options.responseWillHandle &&
    !humanHandoffWillHandle &&
    parecePerguntaDeAnuncio(content);
  // Perguntas iniciais de anúncio recebem a abertura; o handoff ou a rota específica
  // são executados em seguida, pela fila da etapa adiada.
  // Na versão restaurada a pergunta de entrega recebe resposta curta e o
  // roteiro continua. O handoff antigo parava as 31 peças antes da saudação.
  const automaticHandoff = deveEncaminharPerguntaDeAnuncio(
    funnelId,
    unsupportedQuestion,
  ) ||
    (adFunnelOrigin && funnelId !== RESTORED_5895_FUNNEL &&
      funnelId !== SOCIAL_N8N_FUNNEL &&
      isLogisticaIntent(content));
  const openingReason = humanHandoffWillHandle || automaticHandoff
    ? "human_handoff"
    : options.responseWillHandle
    ? "intent_answered"
    : undefined;

  let outcome: EnrollOutcome;
  try {
    outcome = await enrollIfNew(db, channel, from, {
      // A resposta específica ou o handoff humano substitui a abertura genérica
      // nos outros canais. O 5895 usa sempre a versão fiel do n8n.
      skipOpening: funnelId === SOCIAL_N8N_FUNNEL
        ? false
        : suprimirAberturaGenerica(Boolean(openingReason)),
      openingReason,
      originSignal,
      conversation,
    });
  } catch (error) {
    console.error("autoEnrollFunil inscrição falhou:", error);
    // O watchdog retenta a mesma ação estável quando o n8n volta. Não inserir
    // um conteúdo local diferente na conversa durante a falha.
    outcome = "in_progress";
  }
  if (funnelId === SOCIAL_N8N_FUNNEL && outcome === "created" && conversation?.id) {
    const { error: originEventError } = await db.from("events").insert({
      source: "sales-funnel",
      event_type: "social_n8n_enrolled",
      channel_id: channel.id,
      payload: {
        conversation_id: conversation.id,
        funnel_version: funnelId,
        origin: originSignal === "social_opening" ? "commercial_fallback" : "ad_referral",
      },
    });
    if (originEventError) console.warn("social_n8n_enrolled: falha ao registrar origem");
  }
  let deferIntent = shouldDeferInitialAdIntent(originSignal, outcome) &&
    !openingReason;
  if (
    !openingReason && !deferIntent && adFunnelOrigin && outcome === "already" &&
    conversation?.id
  ) {
    try {
      const conversationId = String(conversation.id);
      const openingComplete = await openingMessagesComplete(
        db,
        conversationId,
        funnelId,
      );
      deferIntent = !openingComplete;

      // Uma sequência sem fila nem mensagem de abertura é lixo de estado:
      // reabre com o mesmo lock, mas qualquer tentativa registrada bloqueia duplicação.
      if (!openingComplete) {
        const hasDeliveryEvidence = await hasFunnelDeliveryEvidence(
          db,
          conversationId,
          funnelId,
        );
        if (!hasDeliveryEvidence) {
          outcome = await enrollIfNew(db, channel, from, {
            repairMissingOpening: true,
            originSignal,
            conversation,
          });
          deferIntent = !await openingMessagesComplete(
            db,
            conversationId,
            funnelId,
          );
        }
      }
    } catch (error) {
      console.error("autoEnrollFunil leitura da abertura falhou:", error);
      // Se não der para confirmar que a abertura terminou, não deixe a rota lateral
      // pausar ou atravessar o funil principal nesta mensagem.
      deferIntent = true;
    }
  }
  if (deferIntent && adFunnelOrigin && conversation?.id) {
    const route = deferredAdRoute(content);
    if (route) {
      try {
        await enqueueDeferredAdRoute(
          db,
          conversation,
          route,
          options.sourceMessageId ?? null,
          funnelId,
        );
      } catch (error) {
        console.error(
          "autoEnrollFunil não conseguiu enfileirar a rota pós-abertura:",
          error,
        );
        await db.from("events").insert({
          source: "sales-funnel",
          event_type: "deferred_ad_route_failed",
          payload: {
            conversation_id: conversation.id,
            route,
            source_message_id: options.sourceMessageId ?? null,
          },
        });
      }
    }
  }

  // Resposta automática pausa com prazo; handoff humano não retoma sozinho. Vale também
  // para respostas posteriores. A primeira entrada do anúncio precisa enviar a abertura.
  if (
    openingReason && conversation?.id && !deferIntent &&
    !([RESTORED_5895_FUNNEL, SOCIAL_N8N_FUNNEL].includes(funnelId) &&
      openingReason === "intent_answered")
  ) {
    try {
      await autoPauseFunil(String(conversation.id), openingReason, {
        comPrazo: openingReason !== "human_handoff",
        adOrigin: true,
        funnel: funnelId,
      });
    } catch (error) {
      console.error("autoEnrollFunil pausa de sequência falhou:", error);
    }
  }

  return {
    adOrigin: true,
    humanHandoff: !deferIntent &&
      (humanHandoffWillHandle || automaticHandoff) &&
      outcome !== "blocked" &&
      outcome !== "no_contact" && outcome !== "no_conversation",
    deferIntent,
  };
}

export async function enrollIfNew(
  db: ReturnType<typeof admin>,
  channel: Json,
  from: string,
  options: EnrollOpeningOptions = {},
): Promise<EnrollOutcome> {
  const conv = options.conversation ?? await (async () => {
    const { data: contact, error: contactError } = await db.from("contacts")
      .select("id")
      .eq("channel_id", channel.id).eq("external_contact_id", from)
      .maybeSingle();
    if (contactError) throw contactError;
    if (!contact) return null;
    const { data: conversation, error: conversationError } = await db.from(
      "conversations",
    )
      .select("id, chatwoot_conversation_id, origem")
      .eq("contact_id", contact.id).neq("status", "resolved")
      .order("opened_at", { ascending: false }).limit(1).maybeSingle();
    if (conversationError) throw conversationError;
    return conversation as Json | null;
  })();
  if (!options.conversation && !conv) return "no_contact";
  if (!conv) return "no_conversation";
  if (!conv.chatwoot_conversation_id) return "no_conversation";

  // Rollout do funil de 7 dias: com MEGA_SORGO_7D_LIVE=true, todo lead novo dos canais
  // 5895/6836 entra no 7d em vez da régua restaurada de 30/09. O enqueue do 7d usa o
  // catálogo interno (41 peças) e recusa a conversa que já tem outro funil ativo — então
  // leads que já estão no funil antigo seguem nele até terminar. Import dinâmico porque
  // n8n-action-enqueue importa deste módulo (evita ciclo estático).
  if (sevenDayLiveMode() &&
    (isSevenDayWhatsAppChannel(channel) || isSevenDaySocialChannel(channel))) {
    const secret = optionalEnv("N8N_ACTION_SECRET");
    if (!secret) throw new Error("N8N_ACTION_SECRET ausente para enroll do 7d");
    const { handle: enqueueSevenDay } = await import("./n8n-action-enqueue.ts");
    const response = await enqueueSevenDay(
      new Request("http://internal/n8n-action-enqueue", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${secret}`,
        },
        body: JSON.stringify({
          request: {
            request_id: `7d-conversation:${conv.id}`,
            source: options.manual ? "macro" : "ad",
            chatwoot_conversation_id: Number(conv.chatwoot_conversation_id),
            action: "funil",
            funnel_version: MEGA_SORGO_7D_VERSION,
          },
          pieces: [],
        }),
      }),
    );
    const result = await response.json().catch(() => ({})) as Json;
    // Conversa já em outro funil (antigo running) não migra: fica no que está.
    if (result.error === "conversa já tem outro funil ativo") return "already";
    if (!response.ok || result.ok === false) {
      throw new Error(`enroll 7d: ${result.error ?? response.status}`);
    }
    console.log(
      "enrollIfNew 7d:",
      "conv",
      conv.chatwoot_conversation_id,
      result.duplicate ? "already" : "created",
      "accepted",
      result.accepted ?? 0,
    );
    return result.duplicate ? "already" : "created";
  }

  const funnelId = mainFunnelForChannel(channel);

  // Toda porta de inscrição do 5895 (anúncio, macro, saudação e watchdog)
  // converge no conteúdo do n8n. Uma falha do webhook fica para retentativa;
  // o roteiro local nunca entra como emissor alternativo.
  if ([RESTORED_5895_FUNNEL, SOCIAL_N8N_FUNNEL].includes(funnelId)) {
    const dispatched = await dispatchSoberanoAction({
      request_id: `funnel-conversation:${conv.id}`,
      source: options.manual ? "macro" : "ad",
      chatwoot_conversation_id: Number(conv.chatwoot_conversation_id),
      action: "funil",
      funnel_version: funnelId,
      repair_missing_opening: options.repairMissingOpening === true,
    });
    if (!dispatched.ok) throw new Error(`n8n funil: ${dispatched.error}`);
    return dispatched.duplicate ? "already" : "created";
  }

  const claimKey = `funil-enroll-${String(conv.id)}`;
  if (!await claimDeliveryWithTtl(db, claimKey, "funil-enroll", 2 * 60_000)) {
    return "in_progress";
  }

  try {
    const { data: existing, error: existingError } = await db.from(
      "sales_sequences",
    ).select("id,status")
      .eq("conversation_id", conv.id).eq("funnel", funnelId).maybeSingle();
    if (existingError) throw existingError;
    const forceEligible = options.force === true && existing &&
      ["completed", "cancelled"].includes(String(existing.status ?? ""));
    const repairRequested = options.repairMissingOpening === true;
    if (existing && !forceEligible && !repairRequested) return "already";

    const token = encodeURIComponent(segredoDaFamilia("envio"));
    const response = await handle(
      new Request(`http://internal/funil-enroll?token=${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatwoot_conversation_id: conv.chatwoot_conversation_id,
          force: forceEligible,
          repair_missing_opening: repairRequested,
          manual: options.manual === true,
          skip_opening: options.skipOpening === true,
          opening_reason: options.openingReason ?? null,
          origin_signal: options.originSignal ?? null,
        }),
      }),
    );
    const result = await response.json().catch(() => ({})) as Json;
    if (response.status === 422 && result.blocked) return "blocked";
    if (!response.ok || result.error) {
      throw new Error(`funil-enroll HTTP ${response.status}`);
    }
    const outcome = result.already === true ? "already" : "created";
    console.log(
      "enrollIfNew:",
      "conv",
      conv.chatwoot_conversation_id,
      outcome,
      "opening_skipped",
      options.skipOpening === true,
      "origin_signal",
      options.originSignal ?? "none",
    );
    return outcome;
  } finally {
    await releaseDelivery(db, claimKey);
  }
}

export async function recoverEligibleFunnels(
  db: ReturnType<typeof admin>,
  sinceHours = 48,
): Promise<{ scanned: number; eligible: number; enrolled: number }> {
  const since = new Date(Date.now() - sinceHours * 60 * 60 * 1000)
    .toISOString();
  const { data: conversations, error } = await db.from("conversations")
    .select(
      "id,channel_id,contact_id,chatwoot_conversation_id,origem,status,opened_at",
    )
    .neq("status", "resolved").gte("opened_at", since)
    .order("opened_at", { ascending: false }).limit(500);
  if (error) throw error;
  if (!conversations?.length) return { scanned: 0, eligible: 0, enrolled: 0 };

  const conversationIds = conversations.map((item: Json) => item.id);
  const contactIds = conversations.map((item: Json) => item.contact_id);
  const channelIds = conversations.map((item: Json) => item.channel_id);
  // Em lotes, e erro sobe em vez de virar lista vazia: com `existing` vazio por falha de
  // consulta, conversa já inscrita pareceria elegível de novo. Cada conversa cai num lote só,
  // então "a entrada mais recente por conversa" continua certa com a ordem por lote.
  const [existing, inbound, contacts, channels] = await Promise.all([
    consultaEmLotes<Json>(
      conversationIds,
      (lote) =>
        db.from("scheduled_messages").select("conversation_id")
          .eq("funnel", RESTORED_5895_FUNNEL)
          .eq("step", 0)
          .in("conversation_id", lote),
    ),
    consultaEmLotes<Json>(
      conversationIds,
      (lote) =>
        db.from("messages").select("conversation_id,content,sent_at")
          .in("conversation_id", lote)
          .eq("direction", "in").order("sent_at", { ascending: false }).limit(
            3000,
          ),
    ),
    consultaEmLotes<Json>(
      contactIds,
      (lote) =>
        db.from("contacts").select("id,external_contact_id").in("id", lote),
    ),
    consultaEmLotes<Json>(
      channelIds,
      (lote) => db.from("channels").select("*").in("id", lote),
    ),
  ]);
  const enrolledIds = new Set(
    (existing ?? []).map((item: Json) => String(item.conversation_id)),
  );
  const latestInbound = new Map<string, string>();
  const inboundCounts = new Map<string, number>();
  for (const item of inbound ?? []) {
    const key = String(item.conversation_id);
    if (!latestInbound.has(key)) {
      latestInbound.set(key, String(item.content ?? ""));
    }
    inboundCounts.set(key, (inboundCounts.get(key) ?? 0) + 1);
  }
  const contactMap = new Map(
    (contacts ?? []).map((item: Json) => [String(item.id), item]),
  );
  const channelMap = new Map(
    (channels ?? []).map((item: Json) => [String(item.id), item]),
  );
  let eligible = 0;
  let enrolled = 0;
  for (const conversation of conversations as Json[]) {
    if (
      enrolledIds.has(String(conversation.id)) ||
      !conversation.chatwoot_conversation_id
    ) continue;
    const channel = channelMap.get(String(conversation.channel_id)) as
      | Json
      | undefined;
    if (!channel || funnelVersionForChannel(channel) !== RESTORED_5895_FUNNEL) continue;
    if ((inboundCounts.get(String(conversation.id)) ?? 0) > 1 &&
      conversation.origem !== "anuncio") continue;
    const content = latestInbound.get(String(conversation.id)) ?? "";
    if (conversation.origem !== "anuncio" && !isDefaultAdMessage(content)) {
      continue;
    }
    eligible++;
    const contact = contactMap.get(String(conversation.contact_id)) as
      | Json
      | undefined;
    if (!contact?.external_contact_id || !channel) continue;
    const originSignal = conversation.origem === "anuncio"
      ? "persisted_ad_origin"
      : "default_ad_message";
    const outcome = await enrollIfNew(
      db,
      channel,
      String(contact.external_contact_id),
      { originSignal, conversation, repairMissingOpening: true },
    );
    if (outcome === "created") enrolled++;
  }
  return { scanned: conversations.length, eligible, enrolled };
}
