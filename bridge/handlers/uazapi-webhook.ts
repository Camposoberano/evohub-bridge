// uazapi-webhook — recebe eventos do uazapi e grava em events (source=uazapi).
// Alimenta o monitor de eventos do painel e ingesta inbound de mensagens no Chatwoot.
// Auth: ?token=<UAZAPI_WEBHOOK_TOKEN|CHATWOOT_WEBHOOK_SECRET>.
import { confereSegredo } from "../shared/segredo-bridge.ts";
import { admin, claimDelivery, releaseDelivery } from "../shared/supabase.ts";
import { timingSafeEqual } from "../shared/hmac.ts";
import { env, optionalEnv } from "../shared/env.ts";
import { type InboundAttachment, ingestInbound } from "../shared/inbound.ts";
import { inboundErrorReason } from "../shared/inbound-error-reason.ts";
import { decemberFlowClickKeys, isDecemberPriceOrVideoClick, reserveDecemberFlowClick } from "../shared/december-click-ownership.ts";
import { accountForChannel } from "../shared/accounts.ts";
import { instPost, listInstances, tokenForInstance } from "../shared/uazapi.ts";
import { redactSecrets, sufixoContato } from "../shared/redact.ts";
import { isBotMutedForContact } from "../shared/bot-mute.ts";
import { aiLaneEnabled, routeContactToAiLane } from "../shared/ai-lane.ts";
import { isNegativeIntent } from "../shared/negative-intent.ts";
import { marketingConsentChoice, recordMarketingConsent } from "../shared/marketing-consent.ts";
import { stopContactAutomation } from "../shared/stop-contact.ts";
import { ensureNoPurchaseLabels } from "../shared/commercial-outcome-labels.ts";
import { continueFlowOnReply, toqueEsperadoPelaCampanhaDezembro } from "../shared/flow-inbound.ts";
import { esperaDeEnsaio } from "../shared/flow-followup.ts";
import { findWaitingFlow } from "../shared/flow-state.ts";
import { BOTAO_CAMPANHA_DEZEMBRO } from "../shared/flow-followup.ts";
import {
  isLogisticaIntent,
  isNutricaoIntent,
  isPlantioIntent,
  isPrecoIntent,
  isVideoIntent,
  transcribeAudio,
} from "../shared/intent.ts";
import { autoEnrollFunil } from "./funil-enroll.ts";
import { sendFirstAdFunnelPieceNow } from "../shared/ad-opening.ts";
import { autoPauseFunil } from "../shared/funnel-state.ts";
import { isRestoredFunnelButton } from "../shared/restored-funnel-buttons.ts";
import { uazapiButtonFields } from "../shared/uazapi-button-fields.ts";
import {
  normalizeHybridButtonReply,
  normalizeHybridMenuClick,
} from "../shared/hybrid-menu.ts";
import {
  avisarAudioNaoEntendido,
  handleHumanRequest,
  handleMenuClick,
  handleNutricaoClick,
  handlePlantioClick,
  handlePrecoClick,
  recordInboundCommercialIntent,
  resumeCampaign,
} from "./hub-webhook.ts";
import { classificarIntencaoComercial } from "../shared/funil-comercial.ts";
import {
  handleCatalogClick,
  handleQualificationReply,
  isCatalogJourneyActive,
  routeCatalogText,
  sendCatalogJourneyReminder,
} from "./catalog.ts";
import { catalogTextClaimKey, clickDomain } from "../shared/journey-router.ts";
import { confirmedVideoNotice } from "../shared/uazapi-video-status.ts";
import { reconcile5895VideoNotice } from "../shared/reconcile-5895.ts";

type Json = Record<string, unknown>;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") {
    return new Response("method not allowed", { status: 405 });
  }
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const expected = optionalEnv("UAZAPI_WEBHOOK_TOKEN") ??
    env("CHATWOOT_WEBHOOK_SECRET");
  // Durante a rotação gradual, aceita-se também o segredo anterior deste webhook.
  // Não reaproveitar a rotação global do Chatwoot para um terceiro segredo.
  const previous = optionalEnv("UAZAPI_WEBHOOK_TOKEN_ANTIGO");
  if (!confereSegredo(token, [expected, previous], "uazapi-webhook")) {
    return new Response("unauthorized", { status: 401 });
  }

  let p: Json;
  try {
    p = await req.json();
  } catch {
    return new Response("bad json", { status: 400 });
  }

  const eventType = rotuloDeEvento(p);
  const db = admin();
  const eventId = crypto.randomUUID();
  const { error: eventError } = await db.from("events").insert({
    id: eventId,
    source: "uazapi",
    event_type: eventType,
    payload: redactSecrets(p),
  });
  if (eventError) {
    // A Uazapi pode tentar novamente quando não recebe 200. Confirmar antes de
    // responder evita perder um recibo de entrega em uma falha transitória do banco.
    console.error("uazapi-webhook: persistência do evento falhou", eventError.code ?? "database_error");
    return new Response("temporarily unavailable", { status: 503 });
  }

  const videoNotice = confirmedVideoNotice(eventType, p);
  if (videoNotice) {
    // O cron de um minuto permanece como recuperação se este processo cair.
    // Não reter o webhook enquanto a consulta ao histórico do provedor ocorre.
    reconcile5895VideoNotice(videoNotice, db).catch((error) =>
      console.error(
        "uazapi-webhook: reconciliação do vídeo falhou",
        error instanceof Error ? error.name : "unknown",
      )
    );
  }

  if (isInboundUazapiEvent(eventType, p)) {
    processInboundUazapiEvent(db, p, eventId).catch((e) =>
      console.error("uazapi-webhook handleInbound erro:", eventId, inboundErrorReason(e))
    );
  }

  return new Response("ok", { status: 200 });
}

// `p.event` da uazapi às vezes é um OBJETO (recibo de leitura, por exemplo), não uma
// string. O `as string` que havia aqui é só um cast: o objeto passava direto e o Postgres o
// serializava inteiro dentro de `events.event_type`, um campo que deveria guardar um rótulo
// curto. Duas consequências, medidas em 30/08:
//
//  1. telefone do cliente, IDs e URLs de mídia iam parar no rótulo, que aparece em qualquer
//     listagem de eventos — o oposto da minimização que o resto do código já pratica;
//  2. como cada linha ganhava um valor único e gigante, o índice
//     idx_events_type(source, event_type, received_at) ficava inútil para essas linhas.
//
// E havia um efeito colateral silencioso: a guarda de `ReadReceipt` em
// isInboundUazapiEvent comparava contra o objeto e nunca casava.
const TAMANHO_MAXIMO_ROTULO = 120;

export function rotuloDeEvento(p: Json): string {
  for (const candidato of [p.event, p.type, p.EventType]) {
    if (typeof candidato === "string" && candidato.trim()) {
      return candidato.trim().slice(0, TAMANHO_MAXIMO_ROTULO);
    }
  }
  return "uazapi_event";
}

function isInboundUazapiEvent(eventType: string, p: Json): boolean {
  const data = (p.data ?? {}) as Json;
  if (eventType === "message.exchange") return true;
  if (eventType === "messages_update" || eventType === "ReadReceipt") {
    return false;
  }
  if (data.direction === "incoming") return true;
  if (Array.isArray(data.messages) && data.messages.length > 0) return true;
  if (data.message) return true;
  if (Array.isArray(p.messages) && p.messages.length > 0) return true;
  if (p.message) return true;
  return false;
}

export async function processInboundUazapiEvent(
  db: ReturnType<typeof admin>,
  p: Json,
  rawEventId = "",
): Promise<void> {
  try {
    await handleInbound(db, p, rawEventId);
  } catch (error) {
    await db.from("events").insert({
      source: "uazapi",
      event_type: "inbound_processing_failed",
      payload: {
        raw_event_id: rawEventId || null,
        reason: inboundErrorReason(error),
      },
    }).then(() => {}, () => {});
    throw error;
  }
}

async function handleInbound(db: ReturnType<typeof admin>, p: Json, rawEventId = "") {
  const data = (p.data && typeof p.data === "object") ? p.data as Json : p;
  const instanceName = firstString(
    (p.instanceData as Json | undefined)?.instance,
    p.instance,
    data.instance,
    data.instanceName,
    data.instance_id,
  );
  if (!instanceName) {
    console.warn("uazapi-webhook sem instance", p);
    return;
  }

  const channel = await findChannelForInstance(db, instanceName, data);
  if (!channel) {
    // A uazapi é COMPARTILHADA (multi-tenant): tanto o webhook quanto o catch-up (que usa o
    // admintoken e varre `/instance/all`) enxergam instâncias de OUTROS clientes — ex.:
    // INSTITUTO BELEM. Sem este filtro, a entrada de um terceiro sem canal nosso virava
    // alerta `canal_nao_cadastrado` no nosso WhatsApp (falso positivo). EVO_UAZAPI_INSTANCES
    // lista, por nome e separado por vírgula, as instâncias que SÃO nossas; fora dela, não é
    // problema do EvoHub e não alertamos. Sem a env, mantém o comportamento antigo (alerta).
    const allowRaw = optionalEnv("EVO_UAZAPI_INSTANCES");
    if (allowRaw) {
      const allow = new Set(
        allowRaw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
      );
      if (!allow.has(instanceName.trim().toLowerCase())) {
        console.warn(
          "uazapi-webhook sem canal p/ instancia de outro tenant (ignorada):",
          instanceName,
        );
        return;
      }
    }
    // Número novo conectado na uazapi sem linha em `channels`: a mensagem do cliente chega
    // aqui e não tem onde ser gravada. Antes isso morria num console.warn que some do log
    // em horas -- mesma forma de perda silenciosa que engoliu 73 mensagens em 29/08.
    // Agora vira evento, e o monitor transforma em alerta de WhatsApp (canal_nao_cadastrado).
    console.warn("uazapi-webhook sem canal para instancia", instanceName);
    // Um evento por instância por hora: a instância órfã recebe em rajada e não adianta
    // gravar 200 linhas iguais -- o que importa é o nome dela chegar no alerta.
    const marca = `sem-canal-${instanceName}-${
      new Date().toISOString().slice(0, 13)
    }`;
    if (await claimDelivery(db, marca, "uazapi-sem-canal")) {
      await db.from("events").insert({
        source: "uazapi",
        event_type: "inbound_sem_canal",
        payload: {
          instance: instanceName,
          // sem telefone: o alerta precisa do NOME da instância pra cadastrar o canal,
          // e número de cliente em log/alerta é dado pessoal viajando à toa.
          detectado_em: new Date().toISOString(),
        },
      }).then(() => {}, (e: unknown) => {
        console.error("uazapi-webhook: falha ao registrar sem-canal:", e);
      });
    }
    return;
  }

  const messages = extractUazapiMessages(data);
  if (messages.length === 0) {
    console.warn("uazapi-webhook sem mensagens inbound", instanceName);
    return;
  }

  const acct = await accountForChannel(channel.id as string);
  // Textos e cliques não precisam de credencial da instância. Uma consulta lenta ao
  // /instance/all jamais deve impedir a resposta do cliente de entrar.
  let instanceToken: string | null = null;
  let tokenLookupDone = false;
  for (const rawMsg of messages) {
    if (!tokenLookupDone && requiresInstanceToken(rawMsg)) {
      tokenLookupDone = true;
      instanceToken = await tokenForInstance(instanceName);
    }
    const msg = await parseUazapiMessage(rawMsg, p, instanceToken ?? undefined);
    // Saida gerada pela API ja foi criada no Chatwoot pelo webhook de origem.
    // Saida digitada no aparelho precisa entrar como echo na conversa.
    if (msg.direction === "outgoing" && msg.wasSentByApi) continue;
    if (msg.isGroup) continue;
    if (!msg.from) {
      console.warn(
        "uazapi-webhook mensagem sem remetente",
        instanceName,
        msg.metaMessageId,
      );
      continue;
    }

    // Uma recusa explícita interrompe o contato antes de roteamento de clique e da
    // sincronização com Chatwoot, que pode ser lenta. A rotina idempotente é repetida
    // depois da ingestão para cobrir um contato recém-criado.
    const recusaExplicita = msg.direction === "incoming" && isNegativeIntent(msg.content);
    if (recusaExplicita) {
      try {
        await stopContactAutomation(db, String(channel.id), msg.from, "explicit-reply");
      } catch (error) {
        console.error("uazapi: bloqueio antecipado da recusa falhou:", error);
      }
    }

    // Clique interativo precisa responder primeiro. A sincronização com Chatwoot
    // pode sofrer latência e não deve segurar uma ação de compra/novo tamanho.
    let ownedDecemberClick = false;
    let skipDecemberReplay = false;
    let decemberCompletedKey: string | null = null;
    if (msg.direction === "incoming" && msg.menuClickId && !recusaExplicita) {
      try {
        // A Uazapi manda o título no lugar do id, e "Ver preço" vira clique do menu antigo.
        // Botão de campanha que o fluxo está esperando é respondido só pelo fluxo.
        const keys = msg.metaMessageId && isDecemberPriceOrVideoClick(msg.menuClickId)
          ? decemberFlowClickKeys(String(channel.id), msg.metaMessageId) : null;
        let wasOwned = false;
        if (keys) {
          const { data, error } = await db.from("deliveries").select("delivery_id")
            .eq("delivery_id", keys.owner).maybeSingle();
          if (error) throw error;
          wasOwned = Boolean(data);
        }
        const doFluxo = wasOwned || await toqueEsperadoPelaCampanhaDezembro(
          db,
          String(channel.id),
          msg.from,
          msg.menuClickId,
          msg.content,
        );
        if (doFluxo && keys) {
          const ownership = await reserveDecemberFlowClick(wasOwned,
            () => claimDelivery(db, keys.owner, "december-flow-click"));
          ownedDecemberClick = ownership === "owner";
          skipDecemberReplay = ownership === "replay";
          decemberCompletedKey = keys.completed;
        }
        const clickClaimed = !doFluxo && await claimDelivery(
          db,
          `uazapi-click-${channel.id}-${msg.metaMessageId ?? msg.menuClickId}`,
          "uazapi-click",
        );
        if (clickClaimed) {
          await handleUazapiClick(
            db,
            channel as Json,
            msg.from,
            msg.menuClickId,
            acct,
            msg.metaMessageId ?? undefined,
          );
        }
      } catch (e) {
        // Sem saber quem é dono do clique, não despacha por outro caminho.
        skipDecemberReplay = true;
        console.error("uazapi-webhook click erro:", rawEventId, inboundErrorReason(e));
        await db.from("events").insert({
          source: "uazapi",
          event_type: "inbound_action_failed",
          channel_id: channel.id,
          payload: {
            raw_event_id: rawEventId || null,
            meta_message_id: msg.metaMessageId ?? null,
            reason: inboundErrorReason(e),
          },
        }).then(() => {}, () => {});
      }
    }

    // Uma mensagem quebrada não pode derrubar o resto do lote. O claim já foi devolvido
    // pelo ingestInbound, então a retentativa do webhook volta a ser possível; o evento
    // existe pra essa perda aparecer em vez de sumir no log do container.
    try {
      const ingest = await ingestInbound(db, channel as Json, {
        from: msg.from,
        name: msg.name,
        metaMessageId: msg.metaMessageId,
        msgType: msg.msgType,
        content: msg.content,
        buttonClickId: msg.menuClickId,
        attachments: msg.attachments,
        sentAt: msg.sentAt,
        outgoing: msg.direction === "outgoing",
        acct,
        referral: msg.referral,
      });
      // O catchup antigo salvava cliques de lista com conteúdo vazio. No replay,
      // reparar o texto visível sem criar outra mensagem.
      if (!ingest.inserted && msg.menuClickId && msg.content && msg.metaMessageId) {
        await db.from("messages").update({ content: msg.content })
          .eq("channel_id", channel.id)
          .eq("meta_message_id", msg.metaMessageId)
          .eq("content", "");
      }
    } catch (e) {
      console.error("uazapi-webhook: ingest falhou", rawEventId, inboundErrorReason(e));
      await db.from("events").insert({
        source: "uazapi",
        event_type: "inbound_ingest_failed",
        channel_id: channel.id,
        payload: {
          meta_message_id: msg.metaMessageId ?? null,
          raw_event_id: rawEventId || null,
          from_suffix: sufixoContato(msg.from),
          msg_type: msg.msgType,
          direction: msg.direction,
          reason: inboundErrorReason(e),
        },
      }).then(() => {}, () => {});
      continue;
    }

    if (msg.direction === "incoming") {
      // Reentrega do mesmo clique já pertence ao fluxo; nunca direcionar a outra rota.
      if (skipDecemberReplay) continue;
      if (marketingConsentChoice(msg.menuClickId)) continue;
      if (recusaExplicita) {
        try {
          await recordMarketingConsent({ db, channelId: String(channel.id), phone: msg.from,
            choice: "no", inboundMessageId: msg.metaMessageId });
        } catch (error) {
          console.error("falha ao registrar opt-out WhatsApp:", error);
        }
        try {
          const result = await stopContactAutomation(
            db,
            String(channel.id),
            msg.from,
            "explicit-reply",
          );
          const labels = await ensureNoPurchaseLabels(db, String(channel.id), msg.from);
          if (labels.errors.length) console.warn("uazapi: etiquetas de recusa pendentes", labels.errors);
          console.log(
            "uazapi: contato bloqueado por desinteresse",
            JSON.stringify(result),
          );
        } catch (e) {
          console.error("uazapi: falha ao encerrar desinteresse", e);
        }
        continue;
      }

      // Número NOSSO falando com número NOSSO: alerta operacional, teste entre instâncias,
      // repasse interno. A mensagem é ingerida (fica no histórico), mas nada de automação —
      // sem isso o alerta que cai no 11910 aciona o bot de intenção, que responde pro 5895,
      // que ingere de volta: laço entre dois números da casa.
      if (msg.from && await isNumeroDaCasa(db, msg.from)) {
        try {
          if (esperaDeEnsaio(await findWaitingFlow(db, msg.from, String(channel.id)))) {
            await continueFlowOnReply(
              db,
              channel as Json,
              msg.from,
              msg.menuClickId ?? null,
              msg.content,
            );
            continue;
          }
        } catch (error) {
          console.error("uazapi: resposta do ensaio falhou", error);
        }
        console.log(
          "entrada de número interno: automação ignorada,",
          sufixoContato(msg.from),
        );
        continue;
      }

      // Bot travado à mão (label bot-off): a mensagem já foi ingerida acima. Daqui pra
      // baixo é resposta automática — qualificação, catálogo e intenção — e nada disso
      // deve sair por cima do atendente que calou o bot.
      if (
        msg.from &&
        await isBotMutedForContact(db, String(channel.id), msg.from)
      ) {
        console.log(
          "bot-mute: entrada uazapi ignorada pelo bot,",
          sufixoContato(msg.from),
        );
        continue;
      }

      // A origem Meta vem antes das rotas de preço, catálogo e fluxo conversacional.
      // Algumas delas consomem a primeira entrada e impediam a inscrição do funil.
      if (msg.fromAd && msg.from) {
        try {
          await autoEnrollFunil(db, channel as Json, msg.from, "", true, {
            sourceMessageId: msg.metaMessageId ?? null,
          });
          const { data: contact } = await db.from("contacts").select("id")
            .eq("channel_id", channel.id)
            .eq("external_contact_id", msg.from).maybeSingle();
          if (contact) {
            const { data: conversation } = await db.from("conversations")
              .select("id").eq("contact_id", contact.id)
              .neq("status", "resolved")
              .order("opened_at", { ascending: false }).limit(1).maybeSingle();
            if (conversation?.id) {
              await sendFirstAdFunnelPieceNow(db, String(conversation.id));
            }
          }
        } catch (error) {
          console.error("uazapi: abertura imediata do anúncio falhou", error);
        }
      }

      // Lead no meio de um fluxo conversacional responde à pergunta do fluxo, não ao bot
      // de intenção. Vem antes de tudo e consome a mensagem.
      if (msg.from) {
        try {
          if (
            await continueFlowOnReply(
              db,
              channel as Json,
              msg.from,
              msg.menuClickId ?? null,
              msg.content,
            )
          ) {
            if (ownedDecemberClick && decemberCompletedKey) await claimDelivery(db, decemberCompletedKey, "december-flow-complete");
            continue;
          }
          if (ownedDecemberClick) throw new Error("fluxo de dezembro não confirmou tratamento");
        } catch (e) {
          console.error("uazapi flow-inbound erro:", e);
          if (ownedDecemberClick) {
            await db.from("events").insert({ source: "uazapi", event_type: "inbound_action_failed", channel_id: channel.id,
              payload: { raw_event_id: rawEventId || null, meta_message_id: msg.metaMessageId ?? null, reason: "Fluxo da campanha requer revisão" } }).then(() => {}, () => {});
            continue;
          }
        }
      }

      // Campanha gated: a resposta do lead libera a sequência. Precisa acontecer aqui
      // também, e não só no webhook oficial — campanha disparada pela rota híbrida sai
      // pelo uazapi, então é por aqui que a resposta chega. Sem isto o lead respondia ao
      // disparo e a sequência não continuava.
      if (msg.from) {
        try {
          await resumeCampaign(db, channel as Json, msg.from);
        } catch (e) {
          console.error("uazapi resumeCampaign erro:", e);
        }
      }

      // Resposta livre no meio da qualificação do catálogo (região/hectares/plantio) tem
      // prioridade sobre a detecção de intenção — não é um clique, então não passou por
      // handleUazapiClick acima.
      let consumedByQualification = false;
      if (!msg.menuClickId && msg.from) {
        try {
          consumedByQualification = await handleQualificationReply(
            db,
            channel as Json,
            msg.from,
            msg.content,
            acct,
          );
        } catch (e) {
          console.error("uazapi-webhook qualificação erro:", e);
        }
      }

      let consumedByCatalog = false;
      if (!msg.menuClickId && !consumedByQualification) {
        try {
          const catalogActive = await isCatalogJourneyActive(
            db,
            channel as Json,
            msg.from,
          );
          if (catalogActive) {
            // Marcar como consumida mesmo quando esta for uma reentrega. Sem
            // isso, a copia rejeitada pelo claim continuaria para o Mega Sorgo.
            consumedByCatalog = true;
            const claimed = await claimDelivery(
              db,
              catalogTextClaimKey({
                channelId: String(channel.id),
                from: msg.from,
                metaMessageId: msg.metaMessageId,
                sentAt: msg.sentAt,
                content: msg.content,
              }),
              "catalog-text",
            );
            if (claimed) {
              let catalogIntentText = msg.content;
              if (isAudioType(msg.msgType) && msg.attachments?.length) {
                const audio = msg.attachments[0];
                const transcription = await transcribeAudio(
                  audio.bytes,
                  audio.contentType,
                );
                if (transcription) catalogIntentText = transcription;
              }
              await routeCatalogText(
                db,
                channel as Json,
                msg.from,
                catalogIntentText,
                acct,
              );
            }
          }
        } catch (e) {
          console.error("uazapi-webhook catalog route erro:", e);
        }
      }

      // Clique já tratado acima (handleUazapiClick) não deve rodar de novo pela detecção de
      // intenção em texto livre — o texto visível do clique (ex.: "Fotos e vídeos", "Solicitar
      // orçamento") pode casar por acidente com isVideoIntent/isPrecoIntent/etc e disparar o
      // funil errado por cima da resposta certa. Isso vale pros cliques antigos (menu_/preco_/
      // tam_/pag_/plantio_/nutricao_) e pros novos do catálogo — todos já têm handler dedicado.
      if (
        !msg.menuClickId && !consumedByQualification && !consumedByCatalog
      ) {
        try {
          await handleUazapiIntent(db, channel as Json, msg, acct);
        } catch (e) {
          console.error("uazapi-webhook intent erro:", e);
        }
      }
    }
  }
}

async function handleUazapiClick(
  db: ReturnType<typeof admin>,
  channel: Json,
  from: string,
  id: string,
  acct: Awaited<ReturnType<typeof accountForChannel>>,
  inboundMessageId?: string,
): Promise<void> {
  if (marketingConsentChoice(id)) {
    await handleMenuClick(db, channel, from, id, acct, inboundMessageId);
    return;
  }
  // Botão da campanha de dezembro é respondido só pelo fluxo; sem isto o clique
  // inscrevia o lead no funil antes de o fluxo consumir a resposta.
  if (id.startsWith(BOTAO_CAMPANHA_DEZEMBRO)) return;
  const domain = clickDomain(id);
  if (
    domain === "mega_sorgo" &&
    await isCatalogJourneyActive(db, channel, from)
  ) {
    await sendCatalogJourneyReminder(db, channel, from, acct);
    console.log("uazapi-webhook: clique Mega Sorgo bloqueado no catálogo", id);
    return;
  }

  try {
    await autoEnrollFunil(db, channel, from, id, false, {
      responseWillHandle: id !== "menu_humano",
      humanHandoffWillHandle: id === "menu_humano",
    });
  } catch (error) {
    console.error("uazapi-webhook click auto-enroll erro:", error);
  }

  if (id.startsWith("menu_") || isRestoredFunnelButton(id)) {
    // Espelha o caminho Meta (hub-webhook handleWhatsApp): clique no menu de preço/uso é
    // intenção comercial do lead. Sem isto o funil 5895 (uazapi) não registrava
    // `intencao_identificada` e o relatório via o topo do funil quase zerado.
    if (id === "menu_preco") {
      await recordInboundCommercialIntent(db, channel, from, "preco", inboundMessageId);
    } else if (id === "menu_uso") {
      await recordInboundCommercialIntent(db, channel, from, "interesse_geral", inboundMessageId);
    }
    await handleMenuClick(db, channel, from, id, acct, inboundMessageId);
  } else if (
    id.startsWith("preco_") || id.startsWith("tam_") || id.startsWith("pag_")
  ) {
    await handlePrecoClick(db, channel, from, id, acct, inboundMessageId);
  } else if (id.startsWith("plantio_")) {
    await handlePlantioClick(db, channel, from, id, acct, inboundMessageId);
  } else if (id.startsWith("nutricao_")) {
    await handleNutricaoClick(db, channel, from, id, acct, inboundMessageId);
  } else if (
    id.startsWith("grp_") || id.startsWith("cat_") ||
    id.startsWith("prod_") || id.startsWith("acao_") || id.startsWith("pg_") ||
    id.startsWith("quali_obj_")
  ) {
    await handleCatalogClick(db, channel, from, id, acct);
  } else {
    console.warn("uazapi-webhook: clique sem handler", id);
    return;
  }
  console.log("uazapi-webhook: clique processado", id, sufixoContato(from));
}

async function handleUazapiIntent(
  db: ReturnType<typeof admin>,
  channel: Json,
  msg: Awaited<ReturnType<typeof parseUazapiMessage>>,
  acct: Awaited<ReturnType<typeof accountForChannel>>,
): Promise<void> {
  if (!msg.from) return;
  const from = msg.from;
  let intentText = msg.content;
  let audioSemTexto = isAudioType(msg.msgType);
  if (isAudioType(msg.msgType) && msg.attachments?.length) {
    const audio = msg.attachments[0];
    const transcription = await transcribeAudio(audio.bytes, audio.contentType);
    if (!transcription) {
      console.warn(
        "uazapi-webhook: áudio recebido, mas não foi transcrito",
        msg.metaMessageId,
      );
    } else {
      intentText = transcription;
      audioSemTexto = false;
      console.log(
        "uazapi-webhook: áudio transcrito",
        msg.metaMessageId,
        JSON.stringify(transcription.slice(0, 160)),
      );
    }
  }

  // Intenção comercial do lead por TEXTO/ÁUDIO (preco | uso | interesse_geral | duvida_tecnica),
  // mesma classificação do caminho Meta (hub-webhook:589). O detector estreito abaixo só cobre
  // preco/video/plantio/nutricao e decide a RESPOSTA do bot; aqui registramos a intenção comercial
  // pro funil independentemente disso. Dedup por messageId é feito dentro de recordInboundCommercialIntent.
  const commercialIntent = classificarIntencaoComercial(intentText);
  if (commercialIntent) {
    await recordInboundCommercialIntent(
      db,
      channel,
      from,
      commercialIntent,
      msg.metaMessageId ?? null,
    );
  }

  const intent = isPrecoIntent(intentText)
    ? { name: "preco", menu: "menu_preco" }
    : isVideoIntent(intentText)
    ? { name: "video", menu: "menu_depoimento" }
    : isPlantioIntent(intentText)
    ? { name: "plantio", menu: "menu_plantio" }
    : isNutricaoIntent(intentText)
    ? { name: "nutricao", menu: "menu_nutricao" }
    : isLogisticaIntent(intentText)
    ? { name: "logistica", menu: "menu_logistica" }
    : null;
  let enrollment: Awaited<ReturnType<typeof autoEnrollFunil>> | null = null;
  try {
    enrollment = await autoEnrollFunil(
      db,
      channel,
      from,
      intentText,
      msg.fromAd,
      {
        responseWillHandle: Boolean(intent),
        sourceMessageId: msg.metaMessageId ?? null,
      },
    );
  } catch (error) {
    console.error("uazapi-webhook auto-enroll erro:", error);
  }

  if (audioSemTexto) {
    try {
      await avisarAudioNaoEntendido(
        db,
        channel,
        from,
        acct,
        msg.metaMessageId ?? null,
      );
    } catch (error) {
      console.error("uazapi-webhook audio-sem-texto erro:", error);
    }
  }

  if (enrollment?.deferIntent) {
    console.log(
      "uazapi-webhook: rota adiada até a abertura do funil",
      sufixoContato(from),
    );
    return;
  }

  if (!intent) {
    if (enrollment?.humanHandoff) {
      const messageId = msg.metaMessageId ?? msg.sentAt ?? null;
      const handoffClaimId = messageId
        ? `ad-question-handoff-${channel.id}-${from}-${messageId}`
        : null;
      const claimed = await claimDelivery(
        db,
        handoffClaimId,
        "ad-question-handoff",
      );
      if (claimed) {
        try {
          if (isLogisticaIntent(intentText)) {
            await handleHumanRequest(db, channel, from, "whatsapp", acct, {
              tipo_pedido: "logistica",
              pergunta: intentText.slice(0, 400),
              message_id: messageId,
            });
          } else {
            await handleMenuClick(
              db,
              channel,
              from,
              "menu_humano",
              acct,
              messageId ?? undefined,
            );
          }
        } catch (error) {
          await releaseDelivery(db, handoffClaimId);
          throw error;
        }
      }
    }
    // Texto livre sem porta determinística → lane de IA (quando ligada). Mesmo boundary
    // do webhook oficial; não entra se o lead já pediu humano no fluxo de anúncio.
    if (!enrollment?.humanHandoff && aiLaneEnabled()) {
      try {
        await routeContactToAiLane(db, String(channel.id), from, acct);
      } catch (e) {
        console.error("uazapi ai-lane enter erro:", e);
      }
    }
    return;
  }

  // A resposta logística de um anúncio complementa o funil restaurado; não é
  // uma solicitação para parar as cinco fases ou atribuir atendimento humano.
  if (intent.name === "logistica" && enrollment?.adOrigin !== true) return;

  const intentKey = msg.metaMessageId ?? new Date().toISOString();
  const claimed = await claimDelivery(
    db,
    `intent-${intent.name}-${channel.id}-${from}-${intentKey}`,
    "intent",
  );
  if (!claimed) return;

  const { data: contact } = await db.from("contacts").select("id")
    .eq("channel_id", channel.id).eq("external_contact_id", from).maybeSingle();
  if (contact) {
    const { data: conversation } = await db.from("conversations").select("id")
      .eq("contact_id", contact.id).neq("status", "resolved")
      .order("opened_at", { ascending: false }).limit(1).maybeSingle();
    if (conversation?.id && intent.name !== "logistica") {
      await autoPauseFunil(conversation.id as string, intent.name, {
        adOrigin: enrollment?.adOrigin === true,
      });
    }
  }

  await handleMenuClick(
    db, channel, from, intent.menu, acct, msg.metaMessageId ?? undefined,
  );
  console.log(
    "uazapi-webhook: intent disparado",
    intent.name,
    sufixoContato(from),
  );
}

// Cache curto: a lista de números próprios muda quando alguém cadastra canal, não a cada
// mensagem.
let numerosDaCasa: Set<string> | null = null;
let numerosDaCasaEm = 0;

export function normalizarNumero(valor: string): string {
  return String(valor ?? "").replace(/\D/g, "");
}

export async function isNumeroDaCasa(
  db: ReturnType<typeof admin>,
  numero: string,
): Promise<boolean> {
  const alvo = normalizarNumero(numero);
  if (!alvo) return false;
  if (!numerosDaCasa || Date.now() - numerosDaCasaEm > 60_000) {
    const { data } = await db.from("channels").select("phone_number");
    numerosDaCasa = new Set(
      (data ?? [])
        .map((c: Json) => normalizarNumero(String(c.phone_number ?? "")))
        .filter((n: string) => n.length >= 10),
    );
    numerosDaCasaEm = Date.now();
  }
  return numerosDaCasa.has(alvo);
}

async function findChannelForInstance(
  db: ReturnType<typeof admin>,
  instanceName: string,
  data: Json,
) {
  const normalizedInstanceName = instanceName.trim();
  const { data: byExternalId } = await db.from("channels").select("*").eq(
    "external_id",
    normalizedInstanceName,
  ).maybeSingle();
  if (byExternalId) return byExternalId;

  const { data: byName } = await db.from("channels").select("*").eq(
    "name",
    normalizedInstanceName,
  ).maybeSingle();
  if (byName) return byName;

  const chat = getJson(data, "chat");
  const sender = getJson(data, "sender");
  const waFastId = getString(chat, "wa_fastid") ?? getString(data, "wa_fastid");
  const waChatId = getString(chat, "wa_chatid") ?? getString(data, "wa_chatid");

  // `owner` é o NOSSO número (a conta que recebeu) — casa com `channels`. Já os campos
  // phone/wa_chatid/jid do chat são do CLIENTE. Precisa vir PRIMEIRO: quando o nome da
  // instância não bate com o canal (ex.: instância "0595 cecape" x canal "0595"), o match
  // caía no número do cliente, nenhuma linha de `channels` batia e a entrada do cliente era
  // descartada como "sem canal" (29 eventos do 0595 em 23/10). Ver findChannelForInstance.
  const ownerNumber = firstString(
    getString(chat, "owner"),
    getString(data, "owner"),
  );
  const instanceNumber = firstString(
    ownerNumber,
    getString(data, "number"),
    getString(data, "phone"),
    getString(chat, "phone"),
    getString(chat, "wa_chatid"),
    getString(chat, "jid"),
    getString(data, "chatid"),
    getString(data, "chat_id"),
    getString(sender, "jid"),
    getString(sender, "lid"),
    getString(sender, "sender_pn"),
    waChatId,
    waFastId,
  );

  let targetDigits = instanceNumber ? normDigits(instanceNumber) : "";
  if (!targetDigits) {
    const instanceDigits = normDigits(normalizedInstanceName);
    if (instanceDigits.length >= 10) {
      targetDigits = instanceDigits;
    }
  }

  if (!targetDigits) {
    const inst = (await listInstances()).find((i) =>
      i.name === normalizedInstanceName ||
      normDigits(i.name) === normDigits(normalizedInstanceName)
    );
    if (inst?.number) targetDigits = normDigits(inst.number);
  }

  if (!targetDigits) return null;

  const { data: channels } = await db.from("channels").select("*").eq(
    "type",
    "whatsapp",
  );
  const channelList = (channels ?? []) as Json[];
  return channelList.find((ch) => {
    const phoneDigits = normDigits(getString(ch, "phone_number") ?? "");
    const displayDigits = normDigits(getString(ch, "display_name") ?? "");
    const nameDigits = normDigits(getString(ch, "name") ?? "");
    const externalDigits = normDigits(getString(ch, "external_id") ?? "");
    return (
      phoneDigits === targetDigits ||
      displayDigits === targetDigits ||
      nameDigits === targetDigits ||
      externalDigits === targetDigits
    );
  }) ?? null;
}

function extractUazapiMessages(data: Json): Json[] {
  if (Array.isArray(data.messages) && data.messages.length > 0) {
    return data.messages as Json[];
  }
  if (data.message && typeof data.message === "object") {
    return [data.message as Json];
  }
  return [data];
}

async function parseUazapiMessage(
  message: Json,
  context: Json,
  instanceToken?: string,
) {
  const fromMe = isTruthy(
    message.fromMe,
    message.from_me,
    message.isFromMe,
    message.IsFromMe,
    getJson(message, "key")?.fromMe,
    getJson(context, "key")?.fromMe,
    getJson(context, "event")?.IsFromMe,
    getJson(context, "event")?.fromMe,
  );
  let fromRaw = firstString(
    getString(message, "sender_pn"),
    getString(getJson(message, "sender"), "sender_pn"),
    getString(context, "sender_pn"),
    getString(getJson(context, "sender"), "sender_pn"),
    message.from,
    getString(message, "sender"),
    getString(message, "sender_lid"),
    getString(context, "from"),
    getString(context, "sender"),
    getString(getJson(message, "sender"), "jid"),
    getString(getJson(context, "sender"), "jid"),
    getString(getJson(message, "chat"), "jid"),
    getString(getJson(context, "chat"), "jid"),
  );
  const wasSentByApi = isTruthy(
    message.wasSentByApi,
    message.was_sent_by_api,
    getJson(message, "metadata")?.wasSentByApi,
    getJson(context, "message")?.wasSentByApi,
  );
  if (fromMe) {
    // Em mensagens enviadas pelo aparelho, o remetente e o proprio numero;
    // para abrir a conversa correta precisamos usar o destinatario/chatid.
    fromRaw = firstString(
      getString(message, "recipient_pn"),
      getString(context, "recipient_pn"),
      getString(message, "to"),
      getString(message, "chatid"),
      getString(message, "chat_id"),
      getString(getJson(message, "chat"), "wa_chatid"),
      getString(getJson(message, "chat"), "jid"),
      getString(getJson(context, "chat"), "wa_chatid"),
      getString(getJson(context, "chat"), "jid"),
      getString(context, "chatid"),
      getString(getJson(context, "event"), "Chat"),
      fromRaw,
    );
  }
  const from = fromRaw ? fromRaw.replace(/@.*$/, "") : undefined;
  // Nome do LEAD, nunca o nosso.
  //
  // `senderName` e quem ASSINA a mensagem. No eco da nossa propria saida (fromMe) isso vem
  // como o nome do nosso perfil — "Campo Soberano" — e gravar esse valor sobrescrevia o
  // nome do produtor no contato. Medido em 20/08: 668 de 1024 contatos com o nome da
  // empresa, e so nos canais WhatsApp (Facebook/Instagram entram por sync-facebook.ts e
  // ficaram intactos).
  //
  // O `chat` do payload traz o nome do OUTRO LADO nos dois sentidos, entao vem primeiro.
  // `senderName` fica como ultimo recurso e so quando a mensagem e do lead.
  const chatInfo = getJson(context, "chat") ?? getJson(message, "chat");
  const name = firstString(
    getString(chatInfo, "wa_name"),
    getString(chatInfo, "name"),
    getString(chatInfo, "lead_name"),
    fromMe ? undefined : getString(message, "name"),
    fromMe ? undefined : getString(message, "senderName"),
    fromMe ? undefined : getString(getJson(message, "sender"), "name"),
    fromMe ? undefined : getString(context, "name"),
    fromMe ? undefined : getString(getJson(context, "sender"), "name"),
  );
  const metaMessageId = firstString(
    getString(message, "id"),
    getString(message, "messageid"),
    getString(context, "id"),
    getString(context, "messageid"),
    getString(message, "message_id"),
    getString(context, "message_id"),
    getString(message, "uuid"),
    getString(context, "uuid"),
    getString(getJson(message, "key"), "id"),
    getString(getJson(context, "key"), "id"),
    getString(getJson(getJson(message, "message"), "key"), "id"),
    getString(getJson(getJson(context, "message"), "key"), "id"),
    getString(getJson(message, "message"), "id"),
    getString(getJson(context, "message"), "id"),
  );
  const downloadMessageId = firstString(
    getString(message, "messageid"),
    getString(context, "messageid"),
    getString(message, "message_id"),
    getString(context, "message_id"),
    metaMessageId?.split(":").pop(),
  );
  const sentAt = firstString(
    getString(message, "messageTimestamp"),
    getString(message, "timestamp"),
    getString(context, "timestamp"),
    getString(message, "ts"),
    getString(context, "ts"),
    getString(message, "createdAt"),
    getString(context, "createdAt"),
  );
  const direction = firstString(
    getString(message, "direction"),
    getString(context, "direction"),
  ) ?? (fromMe ? "outgoing" : "incoming");
  const messageContent = getJson(message, "content");
  const buttonFields = uazapiButtonFields(message);
  const rawMenuClickId = firstString(
    buttonFields.id,
    getString(messageContent, "buttonOrListid"),
    getString(messageContent, "selectedRowID"),
    getString(getJson(messageContent, "singleSelectReply"), "selectedRowID"),
    getString(getJson(messageContent, "buttonReply"), "selectedButtonId"),
  );
  const msgType = firstString(
    getString(message, "mediaType"),
    getString(message, "messageType"),
    messageContent?.PTT === true ? "ptt" : undefined,
    getString(messageContent, "mimetype"),
    getString(getJson(message, "media"), "type"),
    getString(getJson(context, "media"), "type"),
    getString(message, "type"),
  ) ?? "text";

  const content = firstString(
    buttonFields.title,
    getString(message, "content"),
    getString(getJson(message, "content"), "text"),
    getString(getJson(message, "content"), "body"),
    getString(getJson(message, "content"), "title"),
    getString(message, "text"),
    getString(message, "vote"),
    getString(context, "text"),
    getString(message, "body"),
    getString(context, "body"),
  ) ?? "";
  // Algumas versões da UazAPI devolvem apenas o título visível do botão no
  // conteúdo. Só títulos exatos de respostas são aceitos neste fallback.
  const menuClickId = normalizeHybridMenuClick(rawMenuClickId) ??
    normalizeHybridButtonReply(content);

  let attachments = await downloadUazapiAttachment(
    instanceToken,
    downloadMessageId,
    msgType,
  );
  // URLs de mídia do WhatsApp podem conter o arquivo ainda criptografado.
  // Quando temos credenciais para descriptografar, nunca persistimos esse fallback.
  const allowRawUrl = !instanceToken || !downloadMessageId;
  if (!attachments) {
    attachments = await buildUazapiAttachment(message, allowRawUrl);
  }
  if (!attachments) {
    attachments = await buildUazapiAttachment(context, allowRawUrl);
  }
  if (!attachments) {
    attachments = await buildUazapiAttachment(
      { content: getJson(message, "content"), type: msgType },
      allowRawUrl,
    );
  }

  const referral = adReferralPayload(message, context);
  return {
    from,
    name,
    metaMessageId,
    sentAt,
    direction,
    wasSentByApi,
    isGroup: Boolean(message.isGroup) ||
      Boolean(getJson(context, "chat")?.wa_isGroup),
    msgType,
    content,
    attachments,
    fromAd: Boolean(referral) || hasAdReferral(message, context),
    referral,
    menuClickId,
  };
}

async function downloadUazapiAttachment(
  token: string | undefined,
  messageId: string | undefined,
  msgType: string,
): Promise<InboundAttachment[] | undefined> {
  if (!token || !messageId || !isMediaType(msgType)) return undefined;

  try {
    const result = await instPost("/message/download", token, {
      id: messageId,
      return_base64: true,
      return_link: false,
      generate_mp3: isAudioType(msgType),
    });
    if (!result.ok) {
      console.warn(
        "uazapi-webhook: download de mídia falhou",
        result.status,
        messageId,
      );
      return undefined;
    }

    const data = result.data as Json;
    const base64Value = firstString(data.base64Data, data.base64);
    if (!base64Value) {
      console.warn("uazapi-webhook: download sem base64", messageId);
      return undefined;
    }

    const base64 = base64Value.replace(/^data:[^;]+;base64,/, "");
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      console.warn(
        "uazapi-webhook: mídia fora do limite",
        messageId,
        bytes.byteLength,
      );
      return undefined;
    }

    const mimetype = firstString(data.mimetype) ??
      (isAudioType(msgType) ? "audio/mpeg" : "application/octet-stream");
    return [{
      filename: `${normalizedMediaType(msgType)}${extensionForMime(mimetype)}`,
      contentType: mimetype,
      bytes,
      sourceUrl: firstString(data.fileURL),
    }];
  } catch (e) {
    console.error(
      "uazapi-webhook: erro ao descriptografar mídia",
      messageId,
      e,
    );
    return undefined;
  }
}

async function buildUazapiAttachment(
  obj: Json,
  allowUrl = true,
): Promise<InboundAttachment[] | undefined> {
  const media = obj.media as Json | undefined;
  if (media) {
    const base64 = firstString(media.base64 as string | undefined);
    if (base64) {
      let bytes: Uint8Array;
      try {
        bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      } catch {
        return undefined;
      }
      if (bytes.byteLength > MAX_ATTACHMENT_BYTES) return undefined;
      const mimetype = firstString(media.mimetype as string | undefined) ??
        "application/octet-stream";
      const filename = firstString(media.filename as string | undefined) ??
        `${
          firstString(
            media.type as string | undefined,
            obj.type as string | undefined,
          ) ?? "arquivo"
        }${extensionForMime(mimetype)}`;
      return [{
        filename,
        contentType: mimetype,
        bytes,
        sourceUrl: firstString(media.url as string | undefined),
      }];
    }
  }

  const content = getJson(obj, "content");
  if (content && allowUrl) {
    const url = firstString(
      content.URL as string | undefined,
      content.url as string | undefined,
    );
    if (url) {
      const mimetype = firstString(content.mimetype as string | undefined) ??
        firstString(content.type as string | undefined) ??
        "application/octet-stream";
      const filename = firstString(
        content.filename as string | undefined,
        content.fileName as string | undefined,
        firstString(
          content.type as string | undefined,
          obj.type as string | undefined,
        ) ?? "arquivo",
      ) + extensionForMime(mimetype);

      let bytes = new Uint8Array(0);
      try {
        const res = await fetch(url);
        if (res.ok) {
          const arrayBuffer = await res.arrayBuffer();
          bytes = new Uint8Array(arrayBuffer);
        } else {
          console.warn(
            "buildUazapiAttachment: download falhou com status",
            res.status,
            url,
          );
        }
      } catch (e) {
        console.error("buildUazapiAttachment: erro ao baixar", url, e);
      }

      return [{
        filename,
        contentType: mimetype,
        bytes,
        sourceUrl: url,
      }];
    }
  }

  return undefined;
}

function normalizedMediaType(msgType: string): string {
  const normalized = msgType.toLowerCase();
  if (isAudioType(normalized)) return "audio";
  if (normalized.includes("image")) return "imagem";
  if (normalized.includes("video")) return "video";
  if (normalized.includes("document")) return "documento";
  return "arquivo";
}

function isAudioType(msgType: string): boolean {
  const normalized = msgType.toLowerCase();
  return normalized.includes("audio") || normalized.includes("ptt");
}

function isMediaType(msgType: string): boolean {
  const normalized = msgType.toLowerCase();
  return ["audio", "ptt", "image", "video", "document", "sticker"]
    .some((type) => normalized.includes(type));
}

export function requiresInstanceToken(message: Json): boolean {
  const content = getJson(message, "content");
  const type = firstString(
    message.mediaType,
    message.messageType,
    content?.PTT === true ? "ptt" : undefined,
    content?.mimetype,
    getJson(message, "media")?.type,
    message.type,
  ) ?? "text";
  return isMediaType(type);
}

function hasAdReferral(message: Json, context: Json): boolean {
  if (
    getJson(message, "referral") ||
    getJson(context, "referral") ||
    getJson(getJson(message, "contextInfo"), "externalAdReply") ||
    getJson(getJson(context, "contextInfo"), "externalAdReply")
  ) return true;

  const sourceType = firstString(
    getString(message, "source_type"),
    getString(context, "source_type"),
    getString(getJson(message, "referral"), "source_type"),
    getString(getJson(context, "referral"), "source_type"),
  )?.toLowerCase();
  return sourceType === "ad" || sourceType === "ads";
}

function adReferralPayload(message: Json, context: Json): Json | undefined {
  const nestedMessage = getJson(message, "message");
  const content = getJson(message, "content");
  const direct = getJson(message, "referral") ?? getJson(context, "referral") ??
    getJson(content, "referral") ?? getJson(nestedMessage, "referral");
  if (direct) return direct;
  const external =
    getJson(getJson(message, "contextInfo"), "externalAdReply") ??
      getJson(getJson(context, "contextInfo"), "externalAdReply") ??
      getJson(getJson(content, "contextInfo"), "externalAdReply") ??
      getJson(getJson(nestedMessage, "contextInfo"), "externalAdReply");
  if (external) return { externalAdReply: external, source_type: "ad" };
  const sourceType = firstString(
    getString(message, "source_type"),
    getString(context, "source_type"),
  );
  return sourceType?.toLowerCase() === "ad" ||
      sourceType?.toLowerCase() === "ads"
    ? { source_type: sourceType }
    : undefined;
}

function firstString(...values: Array<unknown>): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function getJson(obj: Json | undefined, key: string): Json | undefined {
  const value = obj?.[key];
  return typeof value === "object" && value !== null
    ? value as Json
    : undefined;
}

function getString(obj: Json | undefined, key: string): string | undefined {
  const value = obj?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isTruthy(...values: Array<unknown>): boolean {
  return values.some((value) =>
    value === true ||
    (typeof value === "string" &&
      ["true", "1", "yes"].includes(value.trim().toLowerCase()))
  );
}

function normDigits(value: string | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

function extensionForMime(mime: string): string {
  if (mime === "image/jpeg") return ".jpg";
  if (mime === "image/png") return ".png";
  if (mime === "image/gif") return ".gif";
  if (mime === "image/webp") return ".webp";
  if (mime === "audio/mpeg") return ".mp3";
  if (mime === "audio/mp4" || mime === "video/mp4") return ".mp4";
  if (mime === "audio/ogg") return ".ogg";
  if (mime === "application/pdf") return ".pdf";
  return "";
}
