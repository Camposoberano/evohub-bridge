// Ponte EVO Hub <-> Chatwoot — servidor HTTP único (container Deno, deploy via Coolify).
// Rotas:
//   POST /hub-webhook        webhooks do EVO Hub (Meta -> Chatwoot + Postgres)
//   POST /chatwoot-webhook   webhooks do Chatwoot (saída -> /meta/*)
//   POST /connect-channel    botão do dashboard (cria canal + inbox + mapa)
//   GET  /sync-facebook      fallback por pull para Messenger/Instagram (cron)
//   POST /metrics-rollup     rollup diário (agendado)
//   POST /llm-orchestrate    roteamento e persistência de tentativas multi-LLM
//   GET  /health             health-check
import {
  confereSegredo,
  segredoDaFamilia,
  segredoParaChamadaInterna,
} from "./shared/segredo-bridge.ts";
import {
  dispatchDeferredFunnelIntent,
  handle as hubWebhook,
} from "./handlers/hub-webhook.ts";
import { handle as chatwootWebhook } from "./handlers/chatwoot-webhook.ts";
import { handle as connectChannel } from "./handlers/connect-channel.ts";
import { handle as connectUazapi } from "./handlers/connect-uazapi.ts";
import { handle as conversationOutcome } from "./handlers/conversation-outcome.ts";
import { handle as conversationClassification } from "./handlers/conversation-classification.ts";
import { handle as landingAnalytics } from "./handlers/landing-analytics.ts";
import { handle as channelHealth } from "./handlers/channel-health.ts";
import { handle as mediaRetention } from "./handlers/media-retention.ts";
import { handle as uazapi } from "./handlers/uazapi.ts";
import { handle as uazapiWebhook } from "./handlers/uazapi-webhook.ts";
import {
  handle as inboundIncidents,
  runInboundWatchdog,
} from "./handlers/inbound-incidents.ts";
import {
  janelaProfunda,
  recuperarEntradaUazapi,
} from "./shared/catchup-uazapi.ts";
import { handle as sendOutbound } from "./handlers/send-outbound.ts";
import { handle as n8nActionEnqueue } from "./handlers/n8n-action-enqueue.ts";
import { handle as n8nActionSendNow } from "./handlers/n8n-action-send-now.ts";
import { handle as n8nQueue } from "./handlers/n8n-queue.ts";
import { handle as n8nReconcile5895 } from "./handlers/n8n-reconcile-5895.ts";
import {
  handle as funilEnroll,
  recoverEligibleFunnels,
} from "./handlers/funil-enroll.ts";
import {
  dispatchRecovery,
  handle as funilControl,
} from "./handlers/funil-control.ts";
import { pumpRecoveryChain } from "./shared/recovery-chain.ts";
import { accountForChannel } from "./shared/accounts.ts";
import { reconcileDue5895 } from "./shared/delivery-verification-runtime.ts";
import { handle as metaTemplates } from "./handlers/meta-templates.ts";
import { handle as flows } from "./handlers/flows.ts";
import { handle as jevTest } from "./handlers/jev-test.ts";
import { handle as audiences } from "./handlers/audiences.ts";
import { handle as customerReconcile } from "./handlers/customer-reconcile.ts";
import { handle as campaign } from "./handlers/campaign.ts";
import { handle as chatwootAccounts } from "./handlers/chatwoot-accounts.ts";
import {
  handle as channelSync,
  syncChannels,
} from "./handlers/channel-sync.ts";
import { handle as clientes } from "./handlers/clientes.ts";
import { handle as syncFacebook } from "./handlers/sync-facebook.ts";
import { handle as syncComments } from "./handlers/sync-comments.ts";
import { handle as syncChatwootOut } from "./handlers/sync-chatwoot-out.ts";
import {
  readSyncOutState,
  syncOutSinceMinutes,
  writeSyncOutState,
} from "./shared/sync-out-state.ts";
import { handle as labelWindow } from "./handlers/label-window.ts";
import { handle as syncLabels } from "./handlers/sync-labels.ts";
import { handle as syncWaLabels } from "./handlers/sync-wa-labels.ts";
import { handle as metricsRollup } from "./handlers/metrics-rollup.ts";
import { handle as llmOrchestrate } from "./handlers/llm-orchestrate.ts";
import { handle as relatorio } from "./handlers/relatorio.ts";
import { handle as hybridRoutes } from "./handlers/hybrid-routes.ts";
import { handle as hybridOps } from "./handlers/hybrid-ops.ts";
import { handle as funnelOps } from "./handlers/funnel-ops.ts";
import { handle as repairOfficial5895 } from "./handlers/repair-official-5895.ts";
import { handle as funnelQueuePump } from "./handlers/funil-queue-pump.ts";
import { handle as aiGate } from "./handlers/ai-gate.ts";
import { handle as grafanaAlert } from "./handlers/grafana-alert.ts";
import {
  handle as operationalHealth,
  runOperationalAudit,
} from "./handlers/operational-health.ts";
import { optionalEnv } from "./shared/env.ts";
import {
  clearMacroRequestId,
  currentMacroRequestId,
} from "./shared/macro-command-id.ts";
import { timingSafeEqual } from "./shared/hmac.ts";
import { agendarLoop } from "./shared/loop-guard.ts";
import { describeError } from "./shared/error-detail.ts";
import {
  admin,
  claimDelivery,
  claimDeliveryWithTtl,
  publicTable,
  publicRpc,
  releaseDelivery,
} from "./shared/supabase.ts";
import { tokenForInstance, uazapiConfigured } from "./shared/uazapi.ts";
import { enrichStep } from "./shared/enrich.ts";
import { avatarStep } from "./shared/avatar-sync.ts";
import {
  envAcct,
  getConversationLabels,
  setConversationLabels,
} from "./shared/chatwoot.ts";
import { pumpFunnelQueue } from "./shared/funnel-queue.ts";
import { reconcileNewAdFunnels } from "./shared/ad-funnel-watchdog.ts";
import {
  limparPausa,
  pausasVencidas,
  podeRetomar,
} from "./shared/funil-pausa.ts";
import {
  maintainFunnels,
  resumeSequenceRebased,
} from "./shared/funnel-recovery.ts";
import { BOT_MUTE_LABEL, reconcileBotMute } from "./shared/bot-mute.ts";
import { efeitosDoFluxo, flowChannelFor, pumpDeferredEmbrapaPdf, pumpFlowTimeouts, pumpFlowWaits, varsDoContato } from "./shared/flow-inbound.ts";
import { repairWhatsAppNamesStep } from "./shared/whatsapp-name-sync.ts";
import { reconcileResponsePriorities } from "./shared/reply-priority.ts";
import { pumpCampaignAutoVideos } from "./shared/campaign-auto-video.ts";
import { PACE_PADRAO, podeEnviarAgora } from "./shared/campaign-pace.ts";
import {
  chooseCampaignRotation,
  ROTATION_CAMPAIGNS,
  type CampaignRotationSnapshot,
} from "./shared/campaign-rotation.ts";
import {
  devolverReserva,
  enviadosHoje,
  marcarEnviado,
  marcarFalha,
  marcarProcessamentosAbandonados,
  marcarPulado,
  marcarResultadoIncerto,
  pausarCampanha,
  pendentesElegiveis,
  reservarProximoItem,
  reservarProximoItemRotacao,
  ultimoEnvioAt,
} from "./shared/campaign-queue.ts";
import { validarContatoAntesDaCampanha } from "./shared/campaign-preflight.ts";
import { marcarNumeroSemWhatsapp } from "./shared/campaign-invalid-whatsapp.ts";
import { getDirectUazapiRoute } from "./shared/hybrid.ts";
import { conferir5895AntesDoEnvio } from "./shared/campaign-regional-live-check.ts";
import { carregarHistoricoConfirmado, carregarIdentidadesPendentes } from "./shared/campaign-known-unresolved.ts";
import { runFlow } from "./shared/flow-runner.ts";
import { gravadorDeFluxo } from "./shared/flow-record.ts";
import { saveFlowPosition } from "./shared/flow-state.ts";
import { isBotMutedForContact } from "./shared/bot-mute.ts";
import {
  bloqueioPorContato,
  etiquetaBlackFridayPorContato,
  motivoDoBloqueio,
} from "./shared/gate-comercial.ts";
import { readCampaigns } from "./shared/campaigns.ts";
import { runDeclineGuard } from "./shared/decline-guard.ts";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const routes: Record<string, (req: Request) => Promise<Response>> = {
  "/hub-webhook": hubWebhook,
  "/chatwoot-webhook": chatwootWebhook,
  "/connect-channel": connectChannel,
  "/connect-uazapi": connectUazapi,
  "/conversation-outcome": conversationOutcome,
  "/conversation-classification": conversationClassification,
  "/landing-analytics": landingAnalytics,
  "/channel-health": channelHealth,
  "/media-retention": mediaRetention,
  "/uazapi": uazapi,
  "/uazapi-webhook": uazapiWebhook,
  "/inbound-incidents": inboundIncidents,
  "/send-outbound": sendOutbound,
  "/n8n-action-enqueue": n8nActionEnqueue,
  "/n8n-action-send-now": n8nActionSendNow,
  "/n8n-queue": n8nQueue,
  "/n8n-reconcile-5895": n8nReconcile5895,
  "/funil-enroll": funilEnroll,
  "/funil-control": funilControl,
  "/meta-templates": metaTemplates,
  "/flows": flows,
  "/jev-test": jevTest,
  "/audiences": audiences,
  "/customer-reconcile": customerReconcile,
  "/campaign": campaign,
  "/chatwoot-accounts": chatwootAccounts,
  "/channel-sync": channelSync,
  "/clientes": clientes,
  "/sync-facebook": syncFacebook,
  "/sync-comments": syncComments,
  "/sync-chatwoot-out": syncChatwootOut,
  "/label-window": labelWindow,
  "/sync-labels": syncLabels,
  "/sync-wa-labels": syncWaLabels,
  "/metrics-rollup": metricsRollup,
  "/llm-orchestrate": llmOrchestrate,
  "/relatorio": relatorio,
  "/hybrid-routes": hybridRoutes,
  "/hybrid-ops": hybridOps,
  "/funnel-ops": funnelOps,
  "/repair-official-5895": repairOfficial5895,
  "/funil-queue-pump": funnelQueuePump,
  "/operational-health": operationalHealth,
  "/ai-gate": aiGate,
  "/grafana-alert": grafanaAlert,
};

const port = Number(Deno.env.get("PORT") ?? "8000");
const version = {
  app: "evohub-bridge",
  features: [
    ...(optionalEnv("DELIVERY_VERIFICATION_ENABLED") === "true" ? ["verificacao-72h-5895-ativa"] : []),
    "disparo-dezembro-reforco-travado",
    "uazapi-template-button-visible-title",
    "seven-day-approved-photos-no-short-clips",
    "wa-6836-n8n-shared-funnel",
    "sync-facebook",
    "social-outgoing-activity-bounded",
    "wa-conversation-create-claim",
    "sync-instagram",
    "auto-sync-loop",
    "whatsapp-media",
    "wa-media-graph-direct",
    "llm-orchestrate-v1",
    "conversation-outcome",
    "conversation-classification",
    "landing-analytics",
    "channel-health",
    "wa-status-capture",
    "media-retention",
    "uazapi",
    "rollup-loop",
    "media-retention-bucket",
    "meta-templates",
    "campaign-gated",
    "bf-rotating-image-buttons",
    "bf-uazapi-only-flow",
    "outbound-media-caption-fix",
    "template-header-media",
    "audio-ptt-ogg",
    "message-echoes-coexistence",
    "echo-no-resend-loop",
    "native-inbox-headless",
    "template-from-chat",

    "ffmpeg-ld-fix",
    "multi-account-chatwoot",
    "fb-sync-cursor",
    "label-window",
    "funil-v2",
    "list-type",
    "menu-acao",
    "text-sequence-pacing",
    "button-title-fix",
    "fase-ordem-imagem-legenda",
    "logo-fixa-fase1",
    "offsets-anti-batch-cron",
    "imagem-botao-combinados",
    "funil-fase1-sem-imagem-solta",
    "funil-fase4-botao-imagem",
    "funil-enroll-force-token",
    "anti-dup-lista-interativo",
    "funil-audio-ptt-ogg",
    "funil-fast-test-mode",
    "funil-turbo-test-mode",
    "funil-audio-media-id-ptt",
    "funil-clique-nao-trava",
    "funil-auto-enroll",
    "funil-send-failed-log",
    "funil-keyword-sem-acento",
    "sync-comments-fb-ig",
    "avatar-sync-uazapi",
    "janela-72h-ctwa",
    "gate-pre-envio-nota-privada",
    "pricing-category-capture",
    "bsuid-proof-inbound",
    "intent-preco-texto-audio",
    "preco-sequencia-v2",
    "preco-v3-area-primeiro",
    "preco-v4-anti-dup-pagamento",
    "preco-v4-1-pagamento-cartao-boleto",
    "preco-v5-imagem-por-pacote",
    "video-sequence-5-videos",
    "plantio-pdf-resumos-lista",
    "nutricao-bromatologica-lista",
    "data-cleanup-30d",
    "comment-reply-fase2",
    "hybrid-routes-uazapi",
    "funil-control-pause-stop-resume",
    "funil-auto-pause-on-intent",
    "funil-command-private-note",
    "macro-command-poll-15s",
    "llm-openai-execute-cache",
    "repair-official-5895-single-inbox",
    "uazapi-device-echo-to-chatwoot",
    "funnel-queue-pump",
    "dashboard-funnel-operations",
    "dashboard-hybrid-channel-control",
    "hybrid-route-observability",
    "funnel-auto-night-6am",
    "funnel-eligible-lead-recovery",
    "price-planting-direct-cta",
    "macro-command-ack-before-consume",
    "meta-message-id-required-for-price",
    "price-natural-area-labels",
    "commercial-intent-once-per-day",
    "commercial-media-delivery-proof",
    "dashboard-commercial-sequences",
    "daily-intent-normalized-contact",
    "persistent-contact-profile-enrichment",
    "funnel-pause-reason-audit",
    "funnel-final-business-hours-gate",
    "dashboard-queue-grouped-by-conversation",
    "social-channel-auth-fallback",
    "facebook-instagram-comment-replies",
    "social-comments-realtime-webhook",
    "social-comment-isolated-conversation",
    "social-webhook-safe-retry",
    "social-outgoing-failure-note",
    "social-comments-pagination",
    "social-comment-keyword-autoreply",
    "latest-open-conversation-selection",
    "chatwoot-admin-send-fallback",
    "chatwoot-stale-source-incoming-fallback",
    "meta-window-terminal-failure",
    "chatwoot-out-5s-single-flight",
    "funnel-silence-followup",
    "funnel-auto-resume-after-intent",
    "funnel-completion-reconciliation",
    "funnel-48h-business-cadence",
    "funnel-business-clock-pause",
    "customer-recovery-macros-v1",
    "customer-recovery-label-tracking",
    "chatwoot-callback-fast-ack",
    "social-funnel-private-messages",
    "social-price-quick-replies",
    "meta-thread-control-terminal-block",
    "social-outgoing-single-claim",
    "social-recovery-and-video-macros",
    "instagram-price-reply-payload-fallback",
    "hybrid-price-button-title-fallback",
    "social-video-sequence-resilient",
    "outbound-full-payload-dedup",
    "facebook-meta-ai-button-prefix",
    "facebook-persistent-postback-buttons",
    "social-price-postback-sync-handoff",
    "outbound-dedup-real-2min-ttl",
    "social-click-scoped-dedup",
    "social-other-area-reply-recognition",
    "social-reply-recent-prompt-search",
    "social-sales-contact-card",
    "social-sales-lead-qualification",
    "social-planting-nutrition-flows",
    "facebook-list-persistent-buttons",
    "instagram-audio-mp3-fallback",
    "audio-transcription-provider-fallback",
    "lead-source-attribution",
    "landing-whatsapp-funnel-events",
    "lead-profile-autocapture",
    "channel-owner-tracking",
    "operational-monitor-7d",
    "catalog-manual-entry-only",
    "catalog-mega-sorgo-journey-isolation",
    "catalog-product-price-source",
    "report-auth-token-or-jwt",
    "msg-type-alias-normalization",
    "outbound-echo-dedup",
    "provider-echo-canonical-dedup",
    "first-response-trigger",
    "message-funnel-link",
    "outcome-label-pago-nao-compra",
    "completion-labels-by-funnel",
    "funil-fase5-logistica-e-pacote-2kg",
    "recovery-chain-1-2-4-7",
    "recovery-chain-funil-abandonado",
    "version-uptime",
    "social-window-gate-24h",
    "meta-window-403-subcode-2534022",
    "social-token-health-alarm",
    "inbound-claim-release-on-error",
    "inbound-survives-chatwoot-failure",
    "social-attachment-subfields",
    "media-relay-retry-404",
    "ig-attachment-hub-auth",
    "ig-share-link-inbound",
    "operational-alert-delivery",
    "monitor-token-silence-inbound-loss",
    "internal-number-no-automation",
    "uazapi-inbound-sem-canal-alerta",
    "connect-uazapi-provisionamento",
    "conta-chatwoot-admin-proprio",
    "audio-saida-por-hash",
    "retencao-por-bucket",
    "channel-sync-preenche-id-social",
    "funil-pausa-com-prazo",
    "audio-social-m4a",
    "ancoragem-preco-abertura",
    "alerta-uazapi-desconectada",
    "consulta-em-lotes-sem-414",
    "midia-funil-checada",
    "uazapi-catchup-entrada",
    "catchup-heartbeat-e-varredura-profunda",
    "etiqueta-trava-disparo",
    "pediu-humano-pausa-e-alerta",
    "isca-digital-fim-funil",
    "isca-oferta-imagem-sim-nao",
    "ai-lane-contact-auth-gate",
    "funil-anuncios-5895-cinco-momentos",
    "funil-completo-5895-30-09",
    "funil-botoes-historicos-roteados",
    "funil-espelho-eco-sem-duplicidade",
    "funil-5895-despacho-unico-n8n",
    "funil-5895-logistica-sem-pausa",
    "funil-5895-resposta-logistica-adiada",
    "funnel-queue-stale-head-of-line-fix",
    "stop-price-sequence",
    "flow-passive-reply-wait",
    "flow-image-chatwoot-mirror",
  ],
  build: "2026-12-03-disparo-dezembro",
};

// Momento em que ESTE processo subiu. `build` e `features` são escritos à mão e não mudam
// quando o commit só mexe em lógica — foi o que aconteceu em 04/08: três correções no ar
// e nenhum jeito de confirmar de fora se o deploy pegou. Uptime baixo prova container novo.
const STARTED_AT = new Date().toISOString();

// Instagram não entrega webhook de mensagens (Meta/Hub só manda object=page para
// Messenger). /sync-facebook é o único caminho de entrada pro IG, então roda em loop
// interno aqui — sem depender de cron externo no Coolify. Pra Facebook é só redundância
// (a entrada já chega por webhook); duplicados são ignorados pelo dedup do próprio sync.
function startSyncLoop() {
  const token = segredoParaChamadaInterna();
  // since_minutes curto (10min) descartava pra sempre msg de conversa parada antes da Graph
  // entregar webhook (sem cursor persistente). Dedup é por meta_message_id, então janela
  // larga não duplica nada -- só evita descarte. 1440 (24h) cobre qualquer gap/instabilidade.
  // IG-inbound é o ÚNICO caminho de entrada do Instagram (sem webhook), então a latência de
  // entrada = o intervalo. Ficava em 10s, mas numa VPS de 2 vCPU isso é ~6 ticks/min de chamada
  // Graph + um evento `sync_completed` por tick (heartbeat lido por operational-health). 30s corta
  // ~3x o volume e a latência de DM continua ok. TETO: operational-health alerta
  // `instagramSyncStale` se o último sync_completed inbound tem >2min — manter o intervalo < 2min.
  for (const [channelType, mode, intervaloMs] of [
    ["instagram", "inbound", 30_000],
    ["instagram", "outgoing", 30_000],
    ["facebook", "both", 30_000],
  ] as const) {
    const url = `http://internal/sync-facebook?token=${
      encodeURIComponent(token)
    }&since_minutes=1440&channel_type=${channelType}&mode=${mode}`;
    agendarLoop(`sync-${channelType}-${mode}`, async () => {
      const res = await syncFacebook(new Request(url));
      const body = await res.json();
      if (!res.ok || body.errors?.length || body.inserted > 0 ||
        body.outgoing_sent > 0 || body.media_repaired > 0) {
        console.log(`sync-${channelType}-${mode} (auto):`, JSON.stringify(body));
      }
    }, { intervaloMs, primeiraEmMs: 1_000, travaMaximaMs: 90_000 });
  }
}

// Comentários de posts/anúncios (FB Pages + Instagram) — fallback por pull (Graph) a cada
// 5min para cobrir atraso ou ausência de entrega do webhook pelo Hub. Cada comentário vira conversa no Chatwoot
// (contato cmt-fb-*/cmt-ig-*). Kill-switch: COMMENTS_SYNC_ENABLED=false.
const COMMENTS_INTERVAL_MS = 5 * 60_000;
function startCommentsLoop() {
  if (optionalEnv("COMMENTS_SYNC_ENABLED") === "false") return; // ligado por padrão
  const token = segredoParaChamadaInterna();
  const url = `http://internal/sync-comments?token=${
    encodeURIComponent(token)
  }&since_minutes=1440`;
  const run = async () => {
    try {
      const res = await syncComments(new Request(url));
      const body = await res.json();
      if (body.inserted > 0 || body.errors?.length) {
        console.log("sync-comments (auto):", JSON.stringify(body));
      }
    } catch (e) {
      console.error("sync-comments (auto) erro:", e);
    }
  };
  agendarLoop("comments", run, {
    intervaloMs: COMMENTS_INTERVAL_MS,
    primeiraEmMs: 90_000,
  });
}

// Saída do WhatsApp por PULL — fallback pro webhook do Chatwoot quando ele para de
// disparar (Sidekiq travado / webhook pausado por downtime). O webhook continua sendo a
// via imediata; o pull normal usa janela curta para não reler meia hora de conversas a cada
// poucos segundos. Na partida e depois de erro, uma rodada recupera os mesmos 30min que o
// comportamento anterior cobria.
const SYNC_OUT_INTERVAL_MS = boundedEnvInt(
  "SYNC_OUT_POLL_INTERVAL_MS",
  30_000,
  5_000,
  5 * 60_000,
);
const SYNC_OUT_STEADY_SINCE_MINUTES = boundedEnvInt(
  "SYNC_OUT_STEADY_SINCE_MINUTES",
  2,
  1,
  30,
);
const SYNC_OUT_STARTUP_SINCE_MINUTES = boundedEnvInt(
  "SYNC_OUT_STARTUP_SINCE_MINUTES",
  30,
  1,
  1440,
);
function startChatwootOutLoop() {
  if (optionalEnv("SYNC_OUT_ENABLED") === "false") {
    console.log("sync-chatwoot-out loop OFF (SYNC_OUT_ENABLED=false)");
    return;
  }
  const token = segredoParaChamadaInterna();
  let running = false;
  let forceRecovery = false;
  let lastSuccessfulAt: string | null = null;
  const run = async () => {
    if (running) return;
    running = true;
    const sinceMinutes = forceRecovery
      ? SYNC_OUT_STARTUP_SINCE_MINUTES
      : syncOutSinceMinutes(
        lastSuccessfulAt,
        SYNC_OUT_STEADY_SINCE_MINUTES,
        SYNC_OUT_STARTUP_SINCE_MINUTES,
      );
    const mode = sinceMinutes > SYNC_OUT_STEADY_SINCE_MINUTES
      ? "recovery"
      : "steady";
    try {
      const url = `http://internal/sync-chatwoot-out?token=${
        encodeURIComponent(token)
      }&since_minutes=${sinceMinutes}`;
      const res = await syncChatwootOut(new Request(url));
      const body = await res.json();
      if (res.ok) {
        lastSuccessfulAt = new Date().toISOString();
        forceRecovery = false;
        writeSyncOutState(lastSuccessfulAt).catch((error) =>
          console.error("sync-chatwoot-out state erro:", error)
        );
      } else {
        forceRecovery = true;
      }
      if (body.dispatched > 0 || body.errors?.length) {
        console.log(
          "sync-chatwoot-out (auto):",
          JSON.stringify({ ...body, mode }),
        );
      }
    } catch (e) {
      forceRecovery = true;
      console.error("sync-chatwoot-out (auto) erro:", e);
    } finally {
      running = false;
    }
  };
  readSyncOutState().then((state) => {
    lastSuccessfulAt = state.lastSuccessfulAt ?? null;
    void run();
  }).catch(() => {
    void run();
  });
  setInterval(run, SYNC_OUT_INTERVAL_MS);
  console.log(
    `sync-chatwoot-out loop ON (${SYNC_OUT_INTERVAL_MS}ms, ` +
      `steady=${SYNC_OUT_STEADY_SINCE_MINUTES}min, ` +
      `recovery=${SYNC_OUT_STARTUP_SINCE_MINUTES}min)`,
  );
}

function boundedEnvInt(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = Number(optionalEnv(key) ?? fallback);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

// Etiqueta de janela 24h por conversa (WA/FB/IG) — sem isso o atendente não sabe na tela
// quem pode receber texto livre e quem só com template/dentro do prazo. 5min é granularidade
// suficiente (o aviso "fechando" já dá 1h de antecedência).
const LABEL_WINDOW_INTERVAL_MS = 5 * 60_000;
function startLabelWindowLoop() {
  const token = segredoParaChamadaInterna();
  const url = `http://internal/label-window?token=${encodeURIComponent(token)}`;
  const tick = async () => {
    const res = await labelWindow(new Request(url));
    const body = await res.json();
    if (body.labeled > 0 || body.errors?.length) {
      console.log("label-window (auto):", JSON.stringify(body));
    }
  };
  agendarLoop("label-window", tick, { intervaloMs: LABEL_WINDOW_INTERVAL_MS });
}

// Espelha as etiquetas do Chatwoot em conversations.labels e deriva outcome (won/lost).
// O comercial marca venda/não-compra por etiqueta; sem isso o banco fica sem taxa de
// conversão. 10min basta: é dado de análise, não de operação.
// Kill-switch: SYNC_LABELS_ENABLED=false.
const SYNC_LABELS_INTERVAL_MS = 10 * 60_000;
function startSyncLabelsLoop() {
  if (optionalEnv("SYNC_LABELS_ENABLED") === "false") {
    console.log("sync-labels loop OFF (SYNC_LABELS_ENABLED=false)");
    return;
  }
  const token = segredoParaChamadaInterna();
  const url = `http://internal/sync-labels?token=${encodeURIComponent(token)}`;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const res = await syncLabels(new Request(url));
      const body = await res.json();
      if (
        body.labels_updated > 0 || body.outcome_set > 0 || body.errors?.length
      ) {
        console.log("sync-labels (auto):", JSON.stringify(body));
      }
    } catch (e) {
      console.error("sync-labels (auto) erro:", e);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 60_000); // primeira passada ~1min após subir, pra fazer o backfill
  setInterval(tick, SYNC_LABELS_INTERVAL_MS);
}

// Mesmo que o anterior, mas para as etiquetas aplicadas dentro do WhatsApp (uazapi) —
// o time marca "Pago"/"Não COMPRA" por lá, que é mais rápido que abrir o Chatwoot.
// Intervalo maior: /chat/find devolve até 2000 chats por instância, é chamada cara.
// Kill-switch: SYNC_WA_LABELS_ENABLED=false.
const SYNC_WA_LABELS_INTERVAL_MS = 15 * 60_000;
function startSyncWaLabelsLoop() {
  if (optionalEnv("SYNC_WA_LABELS_ENABLED") === "false") {
    console.log("sync-wa-labels loop OFF (SYNC_WA_LABELS_ENABLED=false)");
    return;
  }
  if (!uazapiConfigured()) {
    console.log("sync-wa-labels loop OFF (uazapi não configurado)");
    return;
  }
  const token = segredoParaChamadaInterna();
  const url = `http://internal/sync-wa-labels?token=${
    encodeURIComponent(token)
  }`;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const res = await syncWaLabels(new Request(url));
      const body = await res.json();
      if (
        body.labels_updated > 0 || body.outcome_set > 0 || body.errors?.length
      ) {
        console.log("sync-wa-labels (auto):", JSON.stringify(body));
      }
    } catch (e) {
      console.error("sync-wa-labels (auto) erro:", e);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 120_000); // 2min após subir, depois do sync do Chatwoot
  setInterval(tick, SYNC_WA_LABELS_INTERVAL_MS);
}

// Rollup diário de daily_metrics — loop interno (sem cron externo). Roda a cada 24h
// (dia anterior) + uma vez ~1min após subir, pra começar a preencher o histórico.
const ROLLUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
function startRollupLoop() {
  const run = async () => {
    try {
      // /metrics-rollup passou a exigir auth (defeito 9 da auditoria 08/2026) -- o loop
      // interno precisa do mesmo token de cron que os outros loops (ex: startRetentionLoop).
      const token = segredoParaChamadaInterna();
      const res = await metricsRollup(
        new Request(
          `http://internal/metrics-rollup?token=${encodeURIComponent(token)}`,
        ),
      );
      console.log("metrics-rollup (auto):", JSON.stringify(await res.json()));
    } catch (e) {
      console.error("metrics-rollup (auto) erro:", e);
    }
  };
  agendarLoop("rollup", run, {
    intervaloMs: ROLLUP_INTERVAL_MS,
    primeiraEmMs: 60_000,
  });
}

// Retenção de mídia — loop diário. Dry-run por padrão (só conta); apaga de verdade
// se MEDIA_RETENTION_ENABLED=true. Usa o token de cron interno.
function startRetentionLoop() {
  const token = segredoParaChamadaInterna();
  const url = `http://internal/media-retention?token=${
    encodeURIComponent(token)
  }`;
  const run = async () => {
    try {
      const res = await mediaRetention(new Request(url));
      const body = await res.json();
      if (body.expired > 0 || body.removed > 0) {
        console.log("media-retention (auto):", JSON.stringify(body));
      }
    } catch (e) {
      console.error("media-retention (auto) erro:", e);
    }
  };
  agendarLoop("retention", run, {
    intervaloMs: 24 * 60 * 60 * 1000,
    primeiraEmMs: 120_000,
    travaMaximaMs: 2 * 60 * 60_000,
  });
}

// Enriquecimento de clientes (uazapi) — loop sempre-on, resumível. Só roda se
// ENRICH_ENABLED=true + ENRICH_INSTANCE=<nome da instância uazapi de trabalho>.
// Ritmo: 1 passo por ENRICH_INTERVAL_MS (default 10s) -> check em lote, depois details 1 a 1.
function startEnrichLoop() {
  if (optionalEnv("ENRICH_ENABLED") === "false") return; // ligado por padrão; kill-switch = false
  const instName = optionalEnv("ENRICH_INSTANCE") ?? "5895"; // chip de trabalho default
  if (!instName || !uazapiConfigured()) {
    console.warn("enrich: faltou ENRICH_INSTANCE/uazapi");
    return;
  }
  // Delay ROTACIONA aleatoriamente entre min e max (mais humano, anti-ban). Compat: se só
  // ENRICH_INTERVAL_MS estiver setado, usa ele como min e max (fixo).
  const min = Number(
    optionalEnv("ENRICH_MIN_MS") ?? optionalEnv("ENRICH_INTERVAL_MS") ??
      "40000",
  );
  const max = Number(
    optionalEnv("ENRICH_MAX_MS") ?? optionalEnv("ENRICH_INTERVAL_MS") ??
      "60000",
  );
  let tok = "";
  const tick = async () => {
    try {
      if (!tok) tok = (await tokenForInstance(instName)) ?? "";
      if (tok) {
        const res = await enrichStep(admin(), tok);
        if (res !== "idle") console.log("enrich:", res);
      } else console.warn("enrich: instância não encontrada", instName);
    } catch (e) {
      console.error("enrich erro:", e);
    }
    const delay = min + Math.floor(Math.random() * Math.max(1, max - min + 1));
    setTimeout(tick, delay);
  };
  setTimeout(tick, 5000);
  console.log(
    `enrich loop ON (instância=${instName}, ${min}-${max}ms rotacionando)`,
  );
}

// Avatar dos contatos — a API oficial Meta não expõe foto de perfil; a instância uazapi de
// trabalho (mesma do enrich) consulta a foto de qualquer número e o loop grava no Chatwoot.
// 1 contato por tick, 60-90s aleatório (anti-ban). Kill-switch: AVATAR_SYNC_ENABLED=false.
function startAvatarLoop() {
  if (optionalEnv("AVATAR_SYNC_ENABLED") === "false") return; // ligado por padrão
  const instName = optionalEnv("ENRICH_INSTANCE") ?? "5895";
  if (!uazapiConfigured()) {
    console.warn("avatar-sync: uazapi não configurado");
    return;
  }
  let tok = "";
  const tick = async () => {
    try {
      if (!tok) tok = (await tokenForInstance(instName)) ?? "";
      if (tok) {
        const r = await avatarStep(admin(), tok);
        if (r !== "idle") console.log("avatar-sync:", r);
      } else console.warn("avatar-sync: instância não encontrada", instName);
    } catch (e) {
      console.error("avatar-sync erro:", e);
    }
    const delay = 60_000 + Math.floor(Math.random() * 30_000);
    setTimeout(tick, delay);
  };
  setTimeout(tick, 30_000);
  console.log(`avatar-sync loop ON (instância=${instName})`);
}

// Limpeza de events e deliveries antigos (>30 dias). Roda 1x/dia, 3min após subir.
// Apaga `events` antigos EM LOTES. Um único DELETE do passivo (1,1M linhas medidas em
// 29/08, ver migration 0013) estoura o statement_timeout (57014): o delete nunca completa,
// a limpeza registrava `events=null`, a tabela só crescia e as consultas do monitor
// passaram a estourar também (o 57014 do operational-monitor). Lote pequeno porque `.in()`
// com muitos ids estoura a URL (414/502, ver memória `in-sem-lote-url-estoura`). Teto de
// tempo por rodada pra não segurar o loop; o resto drena na rodada seguinte.
async function purgeOldEventsInBatches(
  db: ReturnType<typeof admin>,
  cutoff: string,
): Promise<number> {
  const BATCH = 300;
  const DEADLINE = Date.now() + 120_000;
  let total = 0;
  while (Date.now() < DEADLINE) {
    const { data: rows, error } = await db.from("events")
      .select("id").lt("received_at", cutoff)
      .neq("source", "marketing-consent")
      .order("received_at", { ascending: true }).limit(BATCH);
    // Erro do PostgREST é objeto plano; embrulha em Error com a causa legível (senão o catch
    // do loop logava "[object Object]" e o 57014/timeout ficava invisível).
    if (error) throw new Error(`purge events select: ${describeError(error)}`);
    const ids = ((rows ?? []) as Array<{ id: unknown }>).map((r) => r.id);
    if (ids.length === 0) break;
    const { error: delErr } = await db.from("events").delete().in("id", ids);
    if (delErr) throw new Error(`purge events delete: ${describeError(delErr)}`);
    total += ids.length;
    if (ids.length < BATCH) break;
  }
  return total;
}

function startDataCleanupLoop() {
  const run = async () => {
    const db = admin();
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
    try {
      const evDel = await purgeOldEventsInBatches(db, cutoff);
      // deliveries é pequena (um dia ~1,7k linhas) e o delete único não estoura.
      const { count: dlDel } = await db.from("deliveries").delete({
        count: "exact",
      }).lt("received_at", cutoff);
      if (evDel > 0 || (dlDel ?? 0) > 0) {
        console.log(
          `data-cleanup: events=${evDel} deliveries=${dlDel} (antes de ${
            cutoff.slice(0, 10)
          })`,
        );
      }
    } catch (e) {
      console.error("data-cleanup erro:", describeError(e));
    }
  };
  agendarLoop("data-cleanup", run, {
    intervaloMs: 24 * 60 * 60 * 1000,
    primeiraEmMs: 180_000,
    travaMaximaMs: 2 * 60 * 60_000,
  });
}

// Macro commands via labels — Chatwoot macros add labels (cmd-*), mas NÃO disparam
// webhook. Loop poll a cada 15s usa filter API do Chatwoot pra buscar conversas com
// qualquer cmd-* label, executa funil-control e remove a label.
// Kill-switch: MACRO_POLL_ENABLED=false.
// 45s (era 15s): cada `conversations/filter` custa ~3,4s de CPU no Chatwoot (medido 24/11);
// os 3 pollers de filtro + sync-out eram ~98% da carga do web do Chatwoot numa VPS de 2 vCPU.
const MACRO_POLL_INTERVAL_MS = boundedEnvInt("MACRO_POLL_INTERVAL_MS", 45_000, 10_000, 5 * 60_000);
// Trava do laço: quando o destino responde "não-terminal" (ex.: n8n devolve HTTP 200 fora
// do contrato), a etiqueta ficava e o loop retentava a cada 15s PARA SEMPRE — em 23/10 a
// conv 3509 (já paga) ficou presa em `cmd-enviar-plantio`, 4 chamadas por tick sem fim,
// martelando n8n e Chatwoot. Agora conta as falhas por (conversa+etiqueta) no processo e,
// passado o teto, para de retentar essa combinação (registra evento 1x; etiqueta fica para
// revisão humana). O contador zera em sucesso/terminal e some no redeploy.
const MACRO_MAX_ATTEMPTS = 6;
const macroFailstreak = new Map<string, number>();
const macroGivenUp = new Set<string>();
const CMD_LABELS: Record<string, string> = {
  "cmd-funil-pause": "pause",
  "cmd-funil-stop": "stop",
  "cmd-funil-resume": "resume",
  "cmd-iniciar-funil": "funil",
  "cmd-enviar-preco": "preco",
  "cmd-parar-preco": "stop-preco",
  "cmd-enviar-video": "video",
  "cmd-enviar-plantio": "plantio",
  "cmd-enviar-nutricao": "nutricao",
  "cmd-recuperar-1": "recuperacao-1",
  "cmd-recuperar-2": "recuperacao-2",
  "cmd-recuperar-3": "recuperacao-3",
  "cmd-recuperar-4": "recuperacao-4",
  "cmd-abrir-catalogo": "catalogo",
  "cmd-voltar-mega-sorgo": "catalogo-sair",
  // Destrava do bot. Entra aqui, e não no loop do bot-off, porque é comando de uma vez
  // (consumido e apagado) e não estado — quem guarda o estado é a etiqueta `bot-off`.
  // A macro "Bot OFF" não precisa de entrada nenhuma: ela só põe a etiqueta de estado.
  "bot-on": "bot-on",
};
const CMD_LABEL_KEYS = Object.keys(CMD_LABELS);

// Payload do filter API — conversas com QUALQUER cmd label.
//
// Uma única condição `equal_to` com todos os valores (o Chatwoot traduz values[]
// de equal_to pra `tags.name IN (...)`), em vez de 16 condições `equal_to` OR'd.
// Mesma semântica, fração do custo: o OR de 16 condições fazia o Chatwoot levar
// ~15s e estourar o timeout (500) nesta VPS sobrecarregada — 100% das chamadas
// falhavam e o controle por etiqueta ficava morto. Medido no container:
// 16-OR = 15s/500 (10/10); 1-cond-IN = 143ms-1,3s e 200 (10/10).
const CMD_FILTER_PAYLOAD = JSON.stringify({
  payload: [{
    attribute_key: "labels",
    filter_operator: "equal_to",
    values: CMD_LABEL_KEYS,
    query_operator: null,
  }],
});

function startMacroCommandLoop() {
  if (optionalEnv("MACRO_POLL_ENABLED") === "false") return;
  // O conjunto em memória zera num redeploy. Persistir os comandos esgotados evita
  // que a reinicialização faça seis novas tentativas de preço ou vídeo.
  let restoredGivenUp = false;
  const restoreGivenUp = async () => {
    if (restoredGivenUp) return;
    const { data, error } = await admin().from("events")
      .select("payload")
      .eq("event_type", "macro_command_stuck")
      .gte("received_at", new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString())
      .order("received_at", { ascending: false })
      .limit(1000);
    if (error) throw error;
    for (const row of data ?? []) {
      const payload = row.payload as Record<string, unknown> | null;
      const id = Number(payload?.chatwoot_conversation_id);
      const label = payload?.label;
      if (Number.isInteger(id) && id > 0 && typeof label === "string" &&
        Object.hasOwn(CMD_LABELS, label)) {
        macroGivenUp.add(`${id}:${label}`);
      }
    }
    restoredGivenUp = true;
    console.log("macro-poll: comandos esgotados restaurados", macroGivenUp.size);
  };
  const secret = segredoDaFamilia("envio");
  const acct = envAcct();
  const baseUrl = acct.url.replace(/\/+$/, "");
  const filterUrl =
    `${baseUrl}/api/v1/accounts/${acct.accountId}/conversations/filter`;

  const tick = async () => {
    try {
      await restoreGivenUp();
      const res = await fetch(filterUrl, {
        method: "POST",
        headers: {
          "api_access_token": acct.token,
          "Content-Type": "application/json",
        },
        body: CMD_FILTER_PAYLOAD,
      });
      if (!res.ok) {
        console.warn("macro-poll: filter", res.status);
        return;
      }
      const json = await res.json();
      const convs = (json.payload ?? []) as Array<Record<string, unknown>>;
      if (convs.length === 0) return;
      console.log("macro-poll: found", convs.length, "conv(s) with cmd labels");

      for (const conv of convs) {
        const labels = (conv.labels ?? []) as string[];
        const cmdLabel = labels.find((l) => CMD_LABEL_KEYS.includes(l));
        if (!cmdLabel) continue;
        const cwConvId = conv.id as number;
        const action = CMD_LABELS[cmdLabel];
        const macroKey = `${cwConvId}:${cmdLabel}`;
        console.log("macro-poll:", cmdLabel, "conv", cwConvId, "->", action);

        // Combinação que já esgotou as tentativas neste processo: não martela mais.
        if (macroGivenUp.has(macroKey)) continue;

        try {
          const macroDb = admin();

          // Conversa já encerrada (paga/perdida) não roda comando de funil — só limpa a
          // etiqueta presa (caso 3509, que estava `won`). Mata o loop na origem, sem
          // depender do teto de tentativas.
          const { data: convRow } = await macroDb.from("conversations")
            .select("outcome").eq("chatwoot_conversation_id", cwConvId)
            .maybeSingle();
          if (
            convRow && (convRow.outcome === "won" || convRow.outcome === "lost")
          ) {
            console.warn(
              "macro-poll: conversa",
              cwConvId,
              "já",
              convRow.outcome,
              "- limpando etiqueta",
              cmdLabel,
            );
            try {
              const fresh = await getConversationLabels(cwConvId, acct);
              const cleaned = fresh.filter((l) => l !== cmdLabel);
              if (cleaned.length !== fresh.length) {
                await setConversationLabels(cwConvId, cleaned, acct);
              }
              await clearMacroRequestId(macroDb, cwConvId, cmdLabel);
            } catch (e) {
              console.warn("macro-poll cleanup(won):", String(e).slice(0, 120));
            }
            macroFailstreak.delete(macroKey);
            continue;
          }

          const requestId = await currentMacroRequestId(
            macroDb,
            cwConvId,
            cmdLabel,
          );
          const r = await fetch(
            `http://localhost:${port}/funil-control?token=${
              encodeURIComponent(secret)
            }`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action,
                chatwoot_conversation_id: cwConvId,
                request_id: requestId,
              }),
            },
          );
          const result = await r.json().catch(() => ({}));
          console.log(
            "macro-poll result:",
            JSON.stringify(result).slice(0, 200),
          );
          if (!r.ok || result.ok !== true) {
            if (result.terminal === true) {
              console.warn(
                "macro-poll: falha terminal, removendo comando",
                cmdLabel,
                "conv",
                cwConvId,
              );
              macroFailstreak.delete(macroKey);
            } else {
              const streak = (macroFailstreak.get(macroKey) ?? 0) + 1;
              macroFailstreak.set(macroKey, streak);
              if (streak >= MACRO_MAX_ATTEMPTS) {
                // Teto estourado: o destino nunca confirma (provável n8n fora do contrato,
                // "n8n HTTP 200"). Para de retentar esta combinação neste processo e deixa
                // a etiqueta para revisão humana. Um evento (NÃO alerta de WhatsApp),
                // deduplicado por 6h, avisa quem investiga.
                macroGivenUp.add(macroKey);
                macroFailstreak.delete(macroKey);
                console.error(
                  "macro-poll: comando travado após",
                  streak,
                  "tentativas — parando de retentar",
                  cmdLabel,
                  "conv",
                  cwConvId,
                );
                try {
                  const marca = `macro-stuck-${cwConvId}-${cmdLabel}`;
                  if (
                    await claimDeliveryWithTtl(
                      macroDb,
                      marca,
                      "macro-stuck",
                      6 * 60 * 60_000,
                    )
                  ) {
                    await macroDb.from("events").insert({
                      source: "macro-command-poll",
                      event_type: "macro_command_stuck",
                      payload: {
                        chatwoot_conversation_id: cwConvId,
                        label: cmdLabel,
                        action,
                        attempts: streak,
                        last_error: String(result.error ?? "").slice(0, 160),
                      },
                    }).then(() => {}, () => {});
                  }
                } catch { /* best effort */ }
              } else {
                console.warn(
                  "macro-poll: comando mantido para nova tentativa",
                  cmdLabel,
                  "conv",
                  cwConvId,
                  `(tentativa ${streak}/${MACRO_MAX_ATTEMPTS})`,
                );
              }
              continue;
            }
          }

          // Só consome a etiqueta depois que o destino confirma a execução.
          // Em falha, ela permanece e o próximo tick tenta novamente.
          try {
            const freshLabels = await getConversationLabels(cwConvId, acct);
            const cleaned = freshLabels.filter((l) => l !== cmdLabel);
            if (cleaned.length !== freshLabels.length) {
              await setConversationLabels(cwConvId, cleaned, acct);
            }
            await clearMacroRequestId(macroDb, cwConvId, cmdLabel);
          } catch (e) {
            console.warn("macro-poll cleanup:", String(e).slice(0, 120));
          }
          macroFailstreak.delete(macroKey);
        } catch (e) {
          console.error("macro-poll exec erro:", e);
        }
      }
    } catch (e) {
      console.error("macro-poll erro:", e);
    }
  };
  agendarLoop("macro-command-poll", tick, {
    intervaloMs: MACRO_POLL_INTERVAL_MS,
    primeiraEmMs: 10_000,
  });
  console.log("macro-command-poll loop ON (15s, filter API)");
}

// Trava do bot (`bot-off`) — terceira família de etiqueta, com regra própria.
//
// Diferente de cmd-* (consumida e apagada) e de pago/nao-compra (persistente, mas ação
// única): esta é persistente E de mão dupla. A etiqueta É o estado, então o que importa
// não é o evento de marcar, é a foto de quem está marcado agora — quem ganhou a etiqueta
// desde o último tick trava, e quem perdeu destrava. Por isso não usa claimDelivery: não
// existe "já processei", existe "o Chatwoot diz que hoje são estas".
//
// Destravar reprograma o funil (resumeSequenceRebased): as peças pausadas ficaram com
// send_at no passado e voltariam todas de uma vez.
// Kill-switch: BOT_MUTE_POLL_ENABLED=false.
const BOT_MUTE_POLL_INTERVAL_MS = boundedEnvInt("BOT_MUTE_POLL_INTERVAL_MS", 60_000, 10_000, 5 * 60_000);
const BOT_MUTE_FILTER_PAYLOAD = JSON.stringify({
  payload: [{
    attribute_key: "labels",
    filter_operator: "equal_to",
    values: [BOT_MUTE_LABEL],
    query_operator: null,
  }],
});

function startBotMuteLoop() {
  if (optionalEnv("BOT_MUTE_POLL_ENABLED") === "false") return;
  const acct = envAcct();
  const baseUrl = acct.url.replace(/\/+$/, "");
  const filterUrl =
    `${baseUrl}/api/v1/accounts/${acct.accountId}/conversations/filter`;

  const tick = async () => {
    try {
      const res = await fetch(filterUrl, {
        method: "POST",
        headers: {
          "api_access_token": acct.token,
          "Content-Type": "application/json",
        },
        body: BOT_MUTE_FILTER_PAYLOAD,
      });
      if (!res.ok) {
        // Sem a foto do Chatwoot não dá pra distinguir "ninguém travado" de "não
        // consegui perguntar" — reconciliar com lista vazia destravaria todo mundo.
        console.warn("bot-mute-poll: filter", res.status);
        return;
      }
      const json = await res.json();
      const convs = (json.payload ?? []) as Array<Record<string, unknown>>;
      const cwIds = convs.map((c) => Number(c.id)).filter(Number.isFinite);

      const db = admin();
      const { muted, unmuted } = await reconcileBotMute(db, cwIds);
      if (!muted.length && !unmuted.length) return;
      console.log(
        "bot-mute-poll:",
        JSON.stringify({ travadas: muted.length, destravadas: unmuted.length }),
      );

      for (const conversationId of unmuted) {
        try {
          const retomadas = await resumeSequenceRebased(db, conversationId);
          if (retomadas > 0) {
            await db.from("events").insert({
              source: "funil",
              event_type: "auto_resumed",
              payload: {
                conversation_id: conversationId,
                reason: "bot-off removido",
                resumed_messages: retomadas,
              },
            });
          }
        } catch (e) {
          console.error("bot-mute-poll: retomada falhou", conversationId, e);
        }
      }
    } catch (e) {
      console.error("bot-mute-poll erro:", e);
    }
  };
  agendarLoop("bot-mute-poll", tick, {
    intervaloMs: BOT_MUTE_POLL_INTERVAL_MS,
    primeiraEmMs: 25_000,
  });
  console.log(`bot-mute-poll loop ON (20s, label ${BOT_MUTE_LABEL})`);
}

// Etiquetas de resultado ("pago"/"nao-compra") — diferente do poll de cmd-* acima, essas
// etiquetas são PERSISTENTES (o atendente marca e ela fica visível como status). Por isso
// não removemos a etiqueta depois de rodar; a idempotência vem de um claim em `deliveries`
// (mesmo primitivo usado em toda dedup do bridge) -- ação roda 1x por conversa/etiqueta,
// não a cada tick de 20s. Falha na chamada libera o claim pro próximo tick tentar de novo.
const OUTCOME_LABEL_POLL_INTERVAL_MS = boundedEnvInt("OUTCOME_LABEL_POLL_INTERVAL_MS", 120_000, 10_000, 10 * 60_000);
const OUTCOME_LABELS: Record<string, string> = {
  "pago": "marcar-pago",
  "nao-compra": "marcar-nao-compra",
};
const OUTCOME_LABEL_KEYS = Object.keys(OUTCOME_LABELS);
// Uma condição `labels IN (...)` (ver CMD_FILTER_PAYLOAD): mesma semântica, mais barato.
const OUTCOME_FILTER_PAYLOAD = JSON.stringify({
  payload: [{
    attribute_key: "labels",
    filter_operator: "equal_to",
    values: OUTCOME_LABEL_KEYS,
    query_operator: null,
  }],
});

function startOutcomeLabelLoop() {
  if (optionalEnv("MACRO_POLL_ENABLED") === "false") return;
  const secret = segredoDaFamilia("envio");
  const acct = envAcct();
  const baseUrl = acct.url.replace(/\/+$/, "");
  const filterUrl =
    `${baseUrl}/api/v1/accounts/${acct.accountId}/conversations/filter`;
  const db = admin();

  const tick = async () => {
    try {
      const res = await fetch(filterUrl, {
        method: "POST",
        headers: {
          "api_access_token": acct.token,
          "Content-Type": "application/json",
        },
        body: OUTCOME_FILTER_PAYLOAD,
      });
      if (!res.ok) {
        console.warn("outcome-label-poll: filter", res.status);
        return;
      }
      const json = await res.json();
      const convs = (json.payload ?? []) as Array<Record<string, unknown>>;

      for (const conv of convs) {
        const labels = (conv.labels ?? []) as string[];
        const label = labels.find((l) => OUTCOME_LABEL_KEYS.includes(l));
        if (!label) continue;
        const cwConvId = conv.id as number;
        const action = OUTCOME_LABELS[label];
        const claimKey = `outcome-label-${cwConvId}-${label}`;
        // já processado antes -- etiqueta fica visível, mas a ação (cancelar funil, marcar
        // outcome, bloquear contato) só roda uma vez.
        if (!await claimDelivery(db, claimKey, "outcome-label")) continue;

        try {
          const r = await fetch(
            `http://localhost:${port}/funil-control?token=${
              encodeURIComponent(secret)
            }`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action,
                chatwoot_conversation_id: cwConvId,
              }),
            },
          );
          const result = await r.json().catch(() => ({}));
          if (!r.ok || result.ok !== true) {
            console.warn(
              "outcome-label-poll: falha, libera pra retry",
              label,
              cwConvId,
              JSON.stringify(result).slice(0, 150),
            );
            await releaseDelivery(db, claimKey);
            continue;
          }
          console.log(
            "outcome-label-poll:",
            label,
            "conv",
            cwConvId,
            "->",
            action,
            "ok",
          );
        } catch (e) {
          console.error("outcome-label-poll exec erro:", e);
          await releaseDelivery(db, claimKey);
        }
      }
    } catch (e) {
      console.error("outcome-label-poll erro:", e);
    }
  };
  agendarLoop("outcome-label-poll", tick, {
    intervaloMs: OUTCOME_LABEL_POLL_INTERVAL_MS,
    primeiraEmMs: 12_000,
  });
  console.log(
    "outcome-label-poll loop ON (20s, filter API) -- etiquetas pago/nao-compra",
  );
}

Deno.serve({ port }, async (req) => {
  const reqUrl = new URL(req.url);
  const { pathname } = reqUrl;

  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (pathname === "/health") return new Response("ok");
  if (pathname === "/version") {
    return new Response(
      JSON.stringify({
        ...version,
        started_at: STARTED_AT,
        uptime_s: Math.round((Date.now() - Date.parse(STARTED_AT)) / 1000),
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  }
  if (pathname === "/hybrid-diag") {
    // Era a única rota do arquivo sem autenticação — respondia 200 para qualquer um na
    // internet devolvendo, entre outras coisas, o `chatwoot_inbox_identifier` de cada canal.
    // Esse identifier NÃO é um dado inócuo: é com ele que o próprio bridge cria contato e
    // mensagem em `/public/api/v1/inboxes/{identifier}/...` (shared/chatwoot.ts), rota que
    // não pede header nenhum. Ou seja, era credencial de escrita nas inboxes do Chatwoot,
    // exposta publicamente.
    //
    // Aceita Bearer OU ?token= de propósito: é rota de diagnóstico manual, e exigir JWT do
    // painel tiraria a possibilidade de consultar pelo terminal. Mesmo padrão do
    // /label-window.
    if (req.method !== "GET") {
      return new Response("method not allowed", { status: 405, headers: CORS });
    }
    if (!diagAutorizado(req, reqUrl)) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { ...CORS, "Content-Type": "application/json" },
      });
    }
    try {
      const db = admin();
      const { data: ch } = await db.from("channels")
        .select(
          "id,name,phone_number,phone_number_id,chatwoot_inbox_id,type,status",
        )
        .eq("type", "whatsapp").not("phone_number_id", "is", null);
      const inst = uazapiConfigured()
        ? await (await import("./shared/uazapi.ts")).listInstances()
        : [];
      const norm = (n: string | null) => (n ?? "").replace(/\D/g, "");
      const diag = (ch ?? []).map((c: Record<string, unknown>) => {
        const cp = norm(c.phone_number as string | null);
        const match = inst.find((i: Record<string, unknown>) =>
          i.status === "connected" && norm(i.number as string | null) === cp
        );
        return {
          channel: c.name,
          phone: c.phone_number,
          phone_norm: cp || "(vazio)",
          chatwoot_inbox_id: c.chatwoot_inbox_id ?? null,
          // `chatwoot_inbox_identifier` sai daqui de vez: o diagnóstico (canal -> telefone ->
          // instância uazapi casada) não precisa dele, e ele é credencial de escrita.
          uaz_match: match ? (match as Record<string, unknown>).name : null,
        };
      });
      const instList = inst.map((i: Record<string, unknown>) => ({
        name: i.name,
        number: i.number,
        norm: norm(i.number as string | null),
        status: i.status,
      }));
      return new Response(
        JSON.stringify({ channels: diag, uazapi_instances: instList }, null, 2),
        {
          headers: { ...CORS, "Content-Type": "application/json" },
        },
      );
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e).slice(0, 200) }), {
        status: 500,
        headers: { ...CORS, "Content-Type": "application/json" },
      });
    }
  }
  const h = routes[pathname];
  if (!h) return new Response("not found", { status: 404 });

  const res = await h(req);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
});

// Sync de status dos canais oficiais (Hub -> base) a cada 5 min: pending->active quando
// conecta, detecta queda. Complementa o webhook channel_connected (que pode falhar).
function startChannelSyncLoop() {
  const run = async () => {
    try {
      const r = await syncChannels(admin());
      if (r.updated) console.log("channel-sync:", JSON.stringify(r));
    } catch (e) {
      console.error("channel-sync erro:", e);
    }
  };
  agendarLoop("channel-sync", run, {
    intervaloMs: 5 * 60 * 1000,
    primeiraEmMs: 45_000,
  });
}

/**
 * Devolve ao funil quem foi pausado por pedir preço e não fechou dentro do prazo.
 *
 * Sem isso a pausa era definitiva: em 10/09 havia 3.555 peças e 144 sequências paradas,
 * mais de duzentas acumuladas num único dia. O lead que demonstrou o maior interesse — o
 * que pergunta quanto custa — era justamente o que sumia da sequência.
 *
 * A cada 10 minutos. Não precisa ser mais fino: o prazo é medido em horas.
 */
function startFunnelResumeLoop() {
  const tick = async () => {
    try {
      const db = admin();
      const conversas = await pausasVencidas(db);
      if (!conversas.length) return;
      let retomadas = 0, puladas = 0;
      for (const id of conversas) {
        const { data: conv } = await db.from("conversations")
          .select("outcome,bot_muted_at").eq("id", id).maybeSingle();
        if (
          !podeRetomar(
            conv as
              | { outcome?: string | null; bot_muted_at?: string | null }
              | null,
          )
        ) {
          // Já comprou, desistiu ou está com o bot travado: some o marcador, não a conversa.
          await limparPausa(db, id);
          puladas++;
          continue;
        }
        try {
          const n = await resumeSequenceRebased(db, id);
          // Só limpa DEPOIS de confirmar: falhar antes disso transformaria um erro passageiro
          // em lead perdido para sempre, que é exatamente o defeito que este laço conserta.
          await limparPausa(db, id);
          if (n > 0) retomadas++;
        } catch (e) {
          console.error("funil-retomada:", id, String(e).slice(0, 120));
        }
      }
      console.log(
        "funil-retomada:",
        JSON.stringify({ vencidas: conversas.length, retomadas, puladas }),
      );
    } catch (e) {
      console.error("funil-retomada loop erro:", String(e).slice(0, 150));
    }
  };
  setTimeout(tick, 60_000);
  setInterval(tick, 10 * 60_000);
  console.log("funil-retomada loop ON (10min)");
}

function startFunnelQueueLoop() {
  // Mesma trava do campaign-queue: tick de 30s mandando até 10 peças com mídia passa do
  // intervalo com folga, e rodadas sobrepostas dobram o ritmo do funil.
  let rodando = false;
  const run = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const result = await pumpFunnelQueue(10, dispatchDeferredFunnelIntent);
      if (result.found) {
        console.log("funnel-queue-pump:", JSON.stringify(result));
      }
    } catch (e) {
      console.error("funnel-queue-pump erro:", e);
    } finally {
      rodando = false;
    }
  };
  setTimeout(run, 20_000);
  setInterval(run, 30_000);
  console.log("funnel-queue-pump loop ON (30s)");
}

function startAdFunnelWatchdogLoop() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await reconcileNewAdFunnels();
      if (result.missing > 0) {
        console.log("ad-funnel-watchdog:", JSON.stringify(result));
      }
    } catch (error) {
      console.error("ad-funnel-watchdog erro:", error);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 10_000);
  setInterval(tick, 20_000);
  console.log("ad-funnel-watchdog loop ON (20s)");
}

// Cadeia automática de recuperação (1·2·4·7 dias). DESLIGADA por padrão: ligar significa
// mandar mensagem sozinha pra centenas de leads parados, e essa decisão é do dono da conta,
// não default de deploy. Liga com RECOVERY_CHAIN_ENABLED=true.
async function runRecoveryChain() {
  if (optionalEnv("RECOVERY_CHAIN_ENABLED") !== "true") return null;
  const teto = Number(optionalEnv("RECOVERY_CHAIN_MAX_PER_ROUND") ?? "5");
  return await pumpRecoveryChain(
    admin(),
    async (conv, cwConvId, variation) => {
      const acct = await accountForChannel(String(conv.channel_id ?? ""));
      const response = await dispatchRecovery(
        admin(),
        conv,
        cwConvId,
        variation,
        acct,
        { automatic: true },
      );
      return response;
    },
    Date.now(),
    Number.isFinite(teto) && teto > 0 ? teto : 5,
  );
}

// Rotação das campanhas 5895, 0595 e 6836: um contato por vez, com teto por número.
// O intervalo global ocupa a janela restante e encurta quando um número está atrasado.
// Kill-switch: CAMPAIGN_QUEUE_ENABLED=false.
const CAMPAIGN_QUEUE_INTERVAL_MS = 60_000;
const BLACK_FRIDAY_5895_CAMPAIGN_ID = "black-friday-mega-sorgo-5895-2026-11-12";
const AUDIENCE_120D_5895_CAMPAIGN_ID = "mega-sorgo-5895-120d-2026-11-24";
const DEZEMBRO_5895_CAMPAIGN_ID = "mega-sorgo-5895-dezembro-2026";
const isRecentAudienceCampaign = (id: string): boolean =>
  id === BLACK_FRIDAY_5895_CAMPAIGN_ID || id === AUDIENCE_120D_5895_CAMPAIGN_ID ||
  id === DEZEMBRO_5895_CAMPAIGN_ID;
const TRES_DIAS_MS = 3 * 24 * 60 * 60_000;

/** Descarta antes do envio e devolve a vaga da campanha 6836. */
async function pularItemAntesDoEnvio(db: ReturnType<typeof admin>, campaignId: string, id: string, motivo: string): Promise<void> {
  if (campaignId !== "natal-6836-2026") return await marcarPulado(db, id, motivo);
  const result = await publicRpc(db, "skip_6836_before_send", { p_id: id, p_reason: motivo });
  if (result.error || result.data !== true) throw result.error ?? Error("falha ao liberar vaga");
}

function startCampaignQueueLoop() {
  if (optionalEnv("CAMPAIGN_QUEUE_ENABLED") === "false") return;
  // Trava de reentrância. `setInterval` dispara de 60 em 60s SEM esperar a rodada anterior
  // terminar, e uma rodada que manda vídeo de 14 MB com as pausas do fluxo passa disso com
  // folga. Duas rodadas simultâneas liam `enviadosHoje` e `ultimoEnvioAt` antes de qualquer
  // uma gravar, as duas decidiam "pode enviar", e o ritmo virava rajada.
  //
  // A reserva transacional impede duas réplicas de processar qualquer uma das quatro filas
  // ao mesmo tempo. Este bloqueio local também evita ticks sobrepostos no processo.
  let rodando = false;
  const run = async () => {
    if (rodando) return;
    rodando = true;
    let tentarProximo = false;
    try {
      const db = admin();
      const abandonadas = await marcarProcessamentosAbandonados(db);
      for (const idAbandonada of abandonadas) {
        console.error(
          "campaign-queue: item com resultado incerto após worker interrompido fechado como failed (campanha segue)",
          idAbandonada,
        );
      }
      const state = await readCampaigns();
      // Campanha ainda não cadastrada (código publicado antes do setup) fica fora da rodada.
      const cadastradas = ROTATION_CAMPAIGNS.filter((id) =>
        state.campaigns.some((c) => c.id === id && c.flow)
      );
      const rotationSnapshots = await Promise.all(cadastradas.map(async (campaignId) => {
        const camp = state.campaigns.find((c) => c.id === campaignId)!;
        const [pending, sentToday, lastSentAt] = await Promise.all([
          pendentesElegiveis(db, campaignId),
          enviadosHoje(db, campaignId),
          ultimoEnvioAt(db, campaignId),
        ]);
        return {
          campaignId, pending, sentToday, lastSentAt,
          createdAt: Date.parse(camp.paceStartAt ?? camp.createdAt),
          pace: { ...PACE_PADRAO, ...(camp.pace ?? {}) },
        } satisfies CampaignRotationSnapshot;
      }));
      const rotation = chooseCampaignRotation(rotationSnapshots, Date.now());
      const campanhas = rotation ? [rotation.campaignId] : [];
      for (const campaignId of campanhas) {
        const camp = state.campaigns.find((c) => c.id === campaignId);
        if (!camp?.flow) continue;

        const item = (isRecentAudienceCampaign(campaignId) || campaignId === "natal-6836-2026")
          ? await reservarProximoItem(db, campaignId)
          : await reservarProximoItemRotacao(db, campaignId);
        if (!item) continue;

        let runFlowIniciado = false;
        try {
          const { data: canal } = await db.from("channels")
            .select(
              "id,type,name,phone_number,phone_number_id,chatwoot_inbox_id,chatwoot_inbox_identifier",
            )
            .eq("id", item.channel_id).maybeSingle();
          if (!canal) {
            await pularItemAntesDoEnvio(db, campaignId, item.id, "canal não encontrado");
            continue;
          }
          // Bot travado à mão vale mais que qualquer campanha. item.contact_key é o
          // TELEFONE (external_contact_id), não um id de conversa. Passá-lo a
          // mutedConversationIds, que faz `.in("id", ...)` contra o uuid da conversa, fazia
          // o Postgres rejeitar o número como uuid (22P02) e lançar erro para TODO contato —
          // derrubava a campanha inteira antes de enviar. Resolve pelo par (canal, contato).
          const muted = await isBotMutedForContact(
            db,
            String(canal.id),
            item.contact_key,
          );
          if (muted) {
            await pularItemAntesDoEnvio(db, campaignId, item.id, "bot-off");
            continue;
          }

          // Quem já pagou e quem disse que não compra não entram em campanha. A etiqueta é
          // posta pelo atendente no WhatsApp/Chatwoot; aqui ela é LIDA antes do disparo.
          // Sem saber o desfecho a campanha não manda: erro de consulta devolve o item para
          // a fila em vez de virar "ninguém comprou" — foi assim que a recuperação saiu para
          // 224 conversas em 12/09, 6 delas com venda ganha.
          let bloqueioComercial;
          try {
            if (isRecentAudienceCampaign(campaignId)) {
              const exclusao = await etiquetaBlackFridayPorContato(
                db,
                String(canal.id),
                item.contact_key,
              );
              if (exclusao) {
                await pularItemAntesDoEnvio(db, campaignId, item.id, "etiqueta-" + exclusao);
                continue;
              }
            }
            bloqueioComercial = await bloqueioPorContato(
              db,
              String(canal.id),
              item.contact_key,
            );
          } catch (e) {
            await marcarFalha(
              db,
              item,
              `etiqueta indisponível: ${String(e).slice(0, 120)}`,
            );
            continue;
          }
          if (bloqueioComercial) {
            await pularItemAntesDoEnvio(
              db,
              campaignId,
              item.id,
              motivoDoBloqueio(bloqueioComercial),
            );
            continue;
          }

          const ch = await flowChannelFor(db, canal as Record<string, unknown>);
          if (isRecentAudienceCampaign(campaignId)) {
            ch.uazapiOnly = true;
          }
          let deliveryVerification = false;
          if (campaignId === DEZEMBRO_5895_CAMPAIGN_ID && optionalEnv("DELIVERY_VERIFICATION_ENABLED") === "true") {
            const { data: attempt, error } = await publicTable(db, "delivery_verification_attempts")
              .select("queue_id,state,campaign_id,channel_id,contact_key")
              .eq("queue_id", item.id).maybeSingle();
            if (error) throw error;
            if (attempt) {
              if (attempt.state !== "authorized" || attempt.campaign_id !== campaignId ||
                attempt.channel_id !== item.channel_id || attempt.contact_key !== item.contact_key ||
                String(canal.name) !== "5895") throw Error("tentativa de verificação indisponível ou divergente");
              deliveryVerification = true;
            }
          }
          let preflight;
          try {
            preflight = await validarContatoAntesDaCampanha({
              db,
              channelId: String(canal.id),
              channelName: String(canal.name ?? ""),
              phone: item.contact_key,
              route: ch.route,
              allowOpenAndRecent: isRecentAudienceCampaign(campaignId),
              inboundDesde: campaignId === DEZEMBRO_5895_CAMPAIGN_ID
                ? Date.now() - TRES_DIAS_MS
                : undefined,
              deliveryVerificationAuthorized: deliveryVerification,
            });
          } catch (error) {
            const motivo = error instanceof Error
              ? error.message
              : String(error);
            // Falha TRANSITÓRIA de revalidação (ex.: rota uazapi piscou por um tick, instância
            // flapou) devolve só este item pra fila e tenta no próximo tick — NÃO pausa a campanha
            // inteira. Pausar tudo por um hiccup deixou 1.183 contatos do 0595 parados até retomar
            // na mão (21/10), mesmo com a instância "connected". A rampa/janela já limitam o ritmo.
            await devolverReserva(db, item.id);
            console.warn(
              "campaign-preflight: revalidação indisponível, item devolvido à fila",
              campaignId,
              item.contact_key.slice(-4),
              motivo,
            );
            continue;
          }
          if (!preflight.eligible) {
            if (deliveryVerification && preflight.reason === "número não está mais no WhatsApp") {
              let motivo = preflight.reason;
              try {
                const route = ch.route ?? await getDirectUazapiRoute(String(canal.id), String(canal.name ?? ""));
                if (!route) throw Error("rota indisponível");
                await marcarNumeroSemWhatsapp(route, item.contact_key);
              } catch (error) {
                motivo += "; etiqueta não compra pendente";
                console.warn("verificação: etiqueta não compra pendente", item.contact_key.slice(-4), String(error).slice(0, 120));
              }
              const { error } = await publicTable(db, "delivery_verification_attempts")
                .update({ state: "ineligible", updated_at: new Date().toISOString() })
                .eq("queue_id", item.id).eq("state", "authorized");
              if (error) throw error;
              await pularItemAntesDoEnvio(db, campaignId, item.id, motivo);
              tentarProximo = true;
              continue;
            }
            if (campaignId === "natal-6836-2026" && preflight.reason === "número não está mais no WhatsApp") {
              let motivo = preflight.reason;
              try {
                const route = ch.route ?? await getDirectUazapiRoute(String(canal.id), String(canal.name ?? ""));
                if (!route) throw Error("rota indisponível");
                await marcarNumeroSemWhatsapp(route, item.contact_key);
              } catch (error) {
                motivo += "; etiqueta não compra pendente";
                console.warn("campaign-queue: etiqueta não compra pendente", item.contact_key.slice(-4), String(error).slice(0, 120));
              }
              const released = await publicRpc(db, "skip_6836_before_send", { p_id: item.id, p_reason: motivo });
              if (released.error || released.data !== true) throw released.error ?? Error("falha ao liberar vaga");
              tentarProximo = true;
              continue;
            }
            if (deliveryVerification) {
              const { error } = await publicTable(db, "delivery_verification_attempts")
                .update({ state: "ineligible", updated_at: new Date().toISOString() })
                .eq("queue_id", item.id).eq("state", "authorized");
              if (error) throw error;
            }
            await pularItemAntesDoEnvio(db, campaignId, item.id, preflight.reason);
            console.log(
              "campaign-preflight: contato pulado",
              campaignId,
              item.contact_key.slice(-4),
              preflight.reason,
            );
            continue;
          }

          const gravador = gravadorDeFluxo(
            db,
            canal as Record<string, unknown>,
            item.contact_key,
            await accountForChannel(String(canal.id)),
          );
          // A decisão inicial evita reservar quando já sabemos que é cedo. Revalidamos
          // depois da reserva e do preflight: outra réplica pode ter concluído um envio
          // enquanto este worker aguardava chamadas externas.
          const freshSnapshots = await Promise.all(cadastradas.map(async (id) => {
            const source = rotationSnapshots.find((snapshot) => snapshot.campaignId === id)!;
            const [pending, sentToday, lastSentAt] = await Promise.all([
              pendentesElegiveis(db, id), enviadosHoje(db, id), ultimoEnvioAt(db, id),
            ]);
            return {
              ...source,
              pending: pending + (id === campaignId ? 1 : 0),
              sentToday, lastSentAt,
            };
          }));
          const checkedAt = Date.now();
          const decisionNow = chooseCampaignRotation(freshSnapshots, checkedAt);
          if (decisionNow?.campaignId !== campaignId) {
            await devolverReserva(db, item.id);
            continue;
          }

          if (campaignId.startsWith("regional-6836-") || campaignId === "natal-6836-2026") {
            let result: string;
            try {
              const marked = campaignId === "natal-6836-2026" ? await carregarIdentidadesPendentes(db) : new Map<string, string>();
              const historical = campaignId === "natal-6836-2026" ? await carregarHistoricoConfirmado(db) : new Map<string, string>();
              result = await conferir5895AntesDoEnvio(item.contact_key, undefined, undefined, marked, historical);
            } catch (error) {
              await devolverReserva(db, item.id);
              console.warn("campanha regional: conferência 5895 indisponível", String(error).slice(0, 160));
              continue;
            }
            if (result === "correspondencia_5895") {
              await pularItemAntesDoEnvio(db, campaignId, item.id, "correspondência no 5895");
              continue;
            }
            if (result !== "sem_correspondencia_identificada") {
              await devolverReserva(db, item.id);
              console.warn("campanha regional: identidade não comprovada", result);
              continue;
            }
          }

          if (deliveryVerification) {
            const started = await publicRpc(db, "start_delivery_verification", { p_queue_id: item.id });
            if (started.error || started.data !== true) throw started.error ?? Error("tentativa já iniciada ou indisponível");
          }
          runFlowIniciado = true;
          // Variáveis do contato: perfil + snapshot do público (migration 0030, se houver).
          // Efeitos dos nós de lógica (ação/api/transfer). varsDoContato é tolerante: sem snapshot
          // ou sem a tabela, cai nas vars de perfil (nome/primeiro_nome/telefone).
          const vars = await varsDoContato(
            db,
            String(canal.id),
            item.contact_key,
            campaignId,
          );
          const efeitos = efeitosDoFluxo(
            db,
            canal as Record<string, unknown>,
            item.contact_key,
            vars,
            null,
            camp.flow,
          );
          const providerMessageIds: string[] = [];
          const r = await runFlow(
            camp.flow,
            ch,
            item.contact_key,
            null,
            checkedAt,
            async (step, providerMessageId) => {
              // Captura antes do espelhamento: falha no Chatwoot não pode apagar o recibo.
              if (providerMessageId) providerMessageIds.push(providerMessageId);
              await gravador(step, providerMessageId);
            },
            vars,
            efeitos,
          );
          await saveFlowPosition(db, campaignId, item.contact_key, r.position, {
            channelId: String(canal.id),
          });
          if (r.enviados > 0) {
            await marcarEnviado(db, item.id, Date.now(), providerMessageIds);
            if (deliveryVerification) {
              const safeId = r.enviados === 1 && providerMessageIds.length === 1 ? providerMessageIds[0] : null;
              const { data: recorded, error } = await publicTable(db, "delivery_verification_attempts")
                .update({ state: safeId ? "awaiting_receipt" : "uncertain", provider_message_id: safeId, sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
                .eq("queue_id", item.id).eq("state", "sending").select("queue_id");
              if (error || recorded?.length !== 1) throw error ?? Error("registro de verificação não confirmado");
            }
            if (providerMessageIds.length < r.enviados) {
              console.warn("campaign-queue: envio aceito sem todos os IDs do provedor", campaignId, item.contact_key.slice(-4));
            }
            console.log(
              "campaign-queue:",
              campaignId,
              item.contact_key.slice(-4),
              `enviados=${r.enviados} parou=${r.position.stepId ?? "fim"}`,
            );
          } else {
            await marcarFalha(
              db,
              item,
              `nenhuma peça saiu (falhas=${r.falhas})`,
            );
          }
        } catch (e) {
          // Erro do PostgREST/Supabase é objeto simples, não Error: String(e) virava
          // "[object Object]" e escondia a causa. Guarda a mensagem real em last_error.
          const msg = e instanceof Error
            ? e.message
            : (e && typeof e === "object" ? JSON.stringify(e) : String(e));
          if (runFlowIniciado) {
            try {
              await marcarResultadoIncerto(db, item.id, msg);
            } catch (registroErro) {
              console.error(
                "campaign-queue: não foi possível registrar resultado incerto",
                item.id,
                registroErro,
              );
            }
          } else {
            await marcarFalha(db, item, msg);
          }
          console.error("campaign-queue erro:", item.contact_key.slice(-4), e);
        }
      }
    } catch (e) {
      console.error("campaign-queue loop erro:", e);
    } finally {
      rodando = false;
      if (tentarProximo) setTimeout(run, 1000);
    }
  };
  setTimeout(run, 120_000);
  setInterval(run, CAMPAIGN_QUEUE_INTERVAL_MS);
  console.log("campaign-queue loop ON (1min, rotação por número)");
}

const DECLINE_GUARD_INTERVAL_MS = 5 * 60_000;

// Marca outcome=lost pra quem clica um botão de recusa explícito num fluxo de campanha —
// sem isso, a próxima campanha (e a que vier depois dela) precisaria repetir a varredura
// manual de exclusão feita pra sul-grupo-b-6836. Ver shared/decline-guard.ts.
function startDeclineGuardLoop() {
  const run = async () => {
    try {
      const result = await runDeclineGuard(admin());
      if (result.marked) {
        console.log("decline-guard:", JSON.stringify(result));
      }
    } catch (e) {
      console.error("decline-guard loop erro:", e);
    }
  };
  agendarLoop("decline-guard", run, {
    intervaloMs: DECLINE_GUARD_INTERVAL_MS,
    primeiraEmMs: 90_000,
  });
  console.log("decline-guard loop ON (5min)");
}

function startFunnelRecoveryLoop() {
  const run = async () => {
    try {
      // Só recuperar uma abertura muito recente perdida pelo webhook. Evita que o deploy
      // reinscreva uma fila histórica de anúncios; mensagens novas entram pelo webhook.
      const result = await recoverEligibleFunnels(admin(), 0.25);
      const maintenance = await maintainFunnels(admin());
      const chain = await runRecoveryChain();
      if (
        result.eligible || result.enrolled || maintenance.completed ||
        maintenance.resumed || maintenance.followups || chain?.sent ||
        chain?.reconciled || chain?.failed || chain?.encerradas
      ) {
        console.log(
          "funnel-recovery:",
          JSON.stringify({ eligible: result, maintenance, chain }),
        );
      }
    } catch (e) {
      console.error("funnel-recovery erro:", e);
    }
  };
  agendarLoop("funnel-recovery", run, {
    intervaloMs: 5 * 60_000,
    primeiraEmMs: 60_000,
  });
  console.log(
    "funnel-recovery loop ON (5min, follow-up 10h úteis + auto-resume)",
  );
}

// Fluxos cuja espera venceu seguem sozinhos pelo caminho de timeout. 2 min é folgado: a
// régua real é o `timeoutMin` de cada pergunta (tipicamente horas), e este loop só decide
// quando olhar. Kill-switch: FLOW_TIMEOUT_ENABLED=false.
const FLOW_TIMEOUT_INTERVAL_MS = 2 * 60_000;

function startFlowTimeoutLoop() {
  if (optionalEnv("FLOW_TIMEOUT_ENABLED") === "false") return;
  // Trava de reentrância: este loop também envia (segue o fluxo de quem não respondeu), e
  // sobreposição faria o lead receber a continuação duas vezes.
  let rodando = false;
  const run = async () => {
    if (rodando) return;
    rodando = true;
    try {
      try {
        const r = await pumpFlowTimeouts(admin());
        if (r.seguiram > 0) {
          console.log("flow-timeout:", JSON.stringify(r));
        }
      } catch (e) {
        console.error("flow-timeout loop erro:", e);
      }
      const videos = await pumpCampaignAutoVideos(admin());
      if (videos.sent || videos.failed) {
        console.log("campaign-auto-video:", JSON.stringify(videos));
      }
    } catch (e) {
      console.error("flow-timeout loop erro:", e);
    } finally {
      rodando = false;
    }
  };
  setTimeout(run, 90_000);
  setInterval(run, FLOW_TIMEOUT_INTERVAL_MS);
  console.log("flow-timeout loop ON (2min)");
}

// Sweeper dos nós `wait` (pausa por tempo): sem ele um fluxo parado num "espera 2 dias" fica
// pendurado pra sempre. Gated FLOW_WAIT_ENABLED=true (default OFF — nós wait são opt-in).
const FLOW_WAIT_INTERVAL_MS = 2 * 60_000;

function startFlowWaitLoop() {
  if (optionalEnv("FLOW_WAIT_ENABLED") !== "true") return;
  // Trava de reentrância: este loop também envia (retoma o fluxo após a pausa).
  let rodando = false;
  const run = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const r = await pumpFlowWaits(admin());
      if (r.seguiram > 0) console.log("flow-wait:", JSON.stringify(r));
    } catch (e) {
      console.error("flow-wait loop erro:", e);
    } finally {
      rodando = false;
    }
  };
  setTimeout(run, 100_000);
  setInterval(run, FLOW_WAIT_INTERVAL_MS);
  console.log("flow-wait loop ON (2min)");
}

// Reparo de nome de contato: busca o perfil na uazapi, confirma a inbox e escreve nome+avatar
// de volta no Chatwoot (só na conta principal). Uma escrita por ciclo. Gated
// WHATSAPP_NAME_REPAIR_ENABLED=true (default OFF — toca o Chatwoot, ligar só após validar).
const WA_NAME_REPAIR_INTERVAL_MS = 3 * 60_000;

function startWhatsAppNameRepairLoop() {
  if (optionalEnv("WHATSAPP_NAME_REPAIR_ENABLED") !== "true") return;
  let rodando = false;
  const run = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const r = await repairWhatsAppNamesStep(admin());
      if (r === "updated") console.log("whatsapp-name-sync: atualizou um contato");
    } catch (e) {
      console.error("whatsapp-name-sync loop erro:", e);
    } finally {
      rodando = false;
    }
  };
  setTimeout(run, 120_000);
  setInterval(run, WA_NAME_REPAIR_INTERVAL_MS);
  console.log("whatsapp-name-sync loop ON (3min)");
}

// Escala a Prioridade nativa do Chatwoot por tempo sem resposta humana (migration 0029). Gated
// RESPONSE_PRIORITY_ENABLED=true (default OFF — toca prioridade no Chatwoot, ligar após validar).
const RESPONSE_PRIORITY_INTERVAL_MS = 2 * 60_000;

function startResponsePriorityLoop() {
  if (optionalEnv("RESPONSE_PRIORITY_ENABLED") !== "true") return;
  let rodando = false;
  const run = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const r = await reconcileResponsePriorities(admin());
      if (r.changed > 0) console.log("reply-priority:", JSON.stringify(r));
    } catch (e) {
      console.error("reply-priority loop erro:", e);
    } finally {
      rodando = false;
    }
  };
  setTimeout(run, 140_000);
  setInterval(run, RESPONSE_PRIORITY_INTERVAL_MS);
  console.log("reply-priority loop ON (2min)");
}

// Pedidos "Quero" recebidos fora do expediente: um PDF por minuto, somente 08h–20h.
function startDeferredEmbrapaPdfLoop() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await pumpDeferredEmbrapaPdf(admin());
      if (result.sent || result.blocked || result.failed) {
        console.log("embrapa-pdf-deferred:", JSON.stringify(result));
      }
    } catch (error) {
      console.error("embrapa-pdf-deferred loop erro:", error);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 30_000);
  setInterval(tick, 60_000);
  console.log("embrapa-pdf-deferred loop ON (1min, 08h–20h BRT)");
}

// Bearer ou ?token=, comparado em tempo constante. Mesmo segredo já usado pelos loops
// internos (SYNC_SECRET, com CHATWOOT_WEBHOOK_SECRET como retaguarda).
function diagAutorizado(req: Request, url: URL): boolean {
  const bearer =
    (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1] ??
      "";
  const informado = bearer || url.searchParams.get("token") || "";
  const esperado = segredoParaChamadaInterna();
  return confereSegredo(informado, [esperado], "server");
}

// Entrada que não veio pelo webhook (sincronização de histórico na reconexão, 6836 em 11/09).
// Desliga com UAZAPI_CATCHUP_ENABLED=false.
function startUazapiCatchupLoop() {
  if (optionalEnv("UAZAPI_CATCHUP_ENABLED") === "false") {
    console.log("uazapi-catchup loop OFF (UAZAPI_CATCHUP_ENABLED=false)");
    return;
  }
  // O resumo sai em TODA rodada, mesmo zerada. Antes o laço só falava quando havia
  // recuperação ou falha, e uma varredura morta ficava igual a uma varredura ociosa: a rede
  // de segurança podia estar furada há dias sem ninguém ter como saber de fora.
  const run = async () => {
    try {
      const { resumo, resultados } = await recuperarEntradaUazapi(admin(), {
        apply: true,
      });
      console.log("uazapi-catchup:", JSON.stringify(resumo));
      if (resultados.some((r) => r.recuperadas || r.falhas || r.truncado)) {
        console.log("uazapi-catchup detalhe:", JSON.stringify(resultados));
      }
    } catch (error) {
      console.error("uazapi-catchup erro:", error);
    }
  };
  agendarLoop("uazapi-catchup", run, {
    intervaloMs: 15 * 60_000,
    primeiraEmMs: 180_000,
  });

  // Varredura profunda 1x/dia. A janela curta do laço só estica para trás quando a instância
  // caiu; falha de ingestão do NOSSO lado (11/09: webhook recebido, ingestão falha, achado só
  // ~10h depois) não move a janela e some se ninguém passar largo de vez em quando.
  const runProfundo = async () => {
    try {
      const { resumo, resultados } = await recuperarEntradaUazapi(admin(), {
        apply: true,
        janelaFixa: janelaProfunda(Date.now()),
      });
      console.log("uazapi-catchup-profundo:", JSON.stringify(resumo));
      if (resultados.some((r) => r.recuperadas || r.falhas || r.truncado)) {
        console.log(
          "uazapi-catchup-profundo detalhe:",
          JSON.stringify(resultados),
        );
      }
    } catch (error) {
      console.error("uazapi-catchup-profundo erro:", error);
    }
  };
  agendarLoop("uazapi-catchup-profundo", runProfundo, {
    intervaloMs: 24 * 60 * 60_000,
    primeiraEmMs: 30 * 60_000,
  });

  console.log("uazapi-catchup loop ON (15min + varredura profunda 1x/dia)");
}

function startOperationalMonitorLoop() {
  const run = async () => {
    try {
      const result = await runOperationalAudit(admin());
      console.log(
        "operational-monitor:",
        JSON.stringify({
          ok: result.ok,
          issues: result.issues,
          checked_at: result.checked_at,
        }),
      );
    } catch (error) {
      console.error("operational-monitor erro:", error);
    }
  };
  agendarLoop("operational-monitor", run, {
    intervaloMs: 15 * 60_000,
    primeiraEmMs: 90_000,
  });
  console.log("operational-monitor loop ON (15min)");
}

function startInboundWatchdogLoop() {
  agendarLoop("inbound-watchdog", async () => {
    try {
      await runInboundWatchdog(admin());
    } catch (error) {
      console.error("inbound-watchdog erro:", error);
    }
  }, {
    intervaloMs: 2 * 60_000,
    primeiraEmMs: 60_000,
  });
  console.log("inbound-watchdog loop ON (2min)");
}

function startDeliveryVerificationLoop() {
  if (optionalEnv("DELIVERY_VERIFICATION_ENABLED") !== "true") return;
  let busy = false;
  agendarLoop("delivery-verification-5895", async () => {
    const hour = Number(new Intl.DateTimeFormat("en-US", {timeZone: "America/Fortaleza", hour: "2-digit", hourCycle: "h23"}).format(new Date()));
    if (hour !== 9 || busy) return;
    busy = true;
    try {
      const counts = await reconcileDue5895(admin());
      if (Object.keys(counts).length) console.log("revisão 72h 5895:", JSON.stringify(counts));
    } catch (error) { console.error("revisão 72h 5895 indisponível:", String(error).slice(0, 180)); }
    finally { busy = false; }
  }, {intervaloMs: 60_000, primeiraEmMs: 30_000});
}

// O monitor operacional roda SEMPRE, fora do kill-switch: ele só observa e ALERTA (canal
// caído, fila presa, inbound perdido) — não dispara nem reprocessa. Pausar a operação
// (AUTO_LOOPS_ENABLED=false) não pode deixar o sistema cego justo quando algo pode quebrar.
// inbound-watchdog continua DENTRO do kill-switch: ele reprocessa entrada (efeito colateral).
startOperationalMonitorLoop();
if (optionalEnv("AUTO_LOOPS_ENABLED") === "false") {
  console.log(
    "background loops OFF (AUTO_LOOPS_ENABLED=false) — operational-monitor segue ON",
  );
} else {
  startSyncLoop();
  startCommentsLoop();
  startAvatarLoop();
  startChatwootOutLoop();
  startLabelWindowLoop();
  startSyncLabelsLoop();
  startSyncWaLabelsLoop();
  startRollupLoop();
  startRetentionLoop();
  startEnrichLoop();
  startChannelSyncLoop();
  startDataCleanupLoop();
  startMacroCommandLoop();
  startOutcomeLabelLoop();
  startDeclineGuardLoop();
  startBotMuteLoop();
  startFunnelQueueLoop();
  startAdFunnelWatchdogLoop();
  startFunnelResumeLoop();
  startFunnelRecoveryLoop();
  startFlowTimeoutLoop();
  startFlowWaitLoop();
  startWhatsAppNameRepairLoop();
  startResponsePriorityLoop();
  startDeferredEmbrapaPdfLoop();
  startCampaignQueueLoop();
  startDeliveryVerificationLoop();
  startInboundWatchdogLoop();
  startUazapiCatchupLoop();
}
console.log(`bridge ouvindo na porta ${port}`);
