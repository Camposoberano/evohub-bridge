import { admin } from "../shared/supabase.ts";
import { entregaEmRevisao, contatoComEntregaEmRevisao } from "../shared/campaign-preflight.ts";
import { optionalEnv } from "../shared/env.ts";
import { confereSegredo, segredoDaFamilia } from "../shared/segredo-bridge.ts";
import {
  RESTORED_5895_FUNNEL,
  SOCIAL_N8N_FUNNEL,
  funnelVersionForChannel,
} from "../shared/funnel-identity.ts";
import { isN8nManagedFunnel } from "../shared/social-window-hold.ts";
import { isWithinFunnelSendHours } from "../shared/business-hours.ts";
import { handle as sendOutbound } from "./send-outbound.ts";
import { isContactBlocked, isContactExcludedFromAutomation } from "../shared/lead-block.ts";
import { bloqueioDaConversa, motivoDoBloqueio } from "../shared/gate-comercial.ts";
import { MEGA_SORGO_7D_VERSION } from "../shared/mega-sorgo-7d-content.ts";
import { isSevenDaySocialChannel, isSevenDayWhatsAppChannel, sevenDayConversationAllowed } from "../shared/mega-sorgo-7d-gate.ts";
import { isSevenDaySendHour } from "../shared/mega-sorgo-7d-schedule.ts";
import { isSevenDayNightTest, isSevenDayNightTestWindow } from "../shared/mega-sorgo-7d-night-test.ts";
import { transitionSevenDaySequence } from "../shared/mega-sorgo-7d-state.ts";

type Json = Record<string, unknown>;
const QUEUE_LIMIT = 200;
const SCAN_PER_EDGE = 500;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function queueBaseVersion(funnel: unknown): string | null {
  if (!isN8nManagedFunnel(funnel)) return null;
  return String(funnel).split(":")[0];
}

export function queueBlockReason(conversation: {
  contacts?: Record<string, unknown> | null;
  outcome?: unknown;
  labels?: unknown;
  bot_muted_at?: unknown;
}): string | null {
  if (isContactBlocked(conversation.contacts) ||
    isContactExcludedFromAutomation(conversation.contacts)) return "contato excluído";
  const commercialBlock = bloqueioDaConversa(conversation);
  if (commercialBlock) return motivoDoBloqueio(commercialBlock);
  if (conversation.bot_muted_at) return "atendimento-humano";
  return null;
}

/** Só um desfecho comercial definitivo encerra a peça do 5895. */
export function shouldCancelTerminal5895(funnel: unknown, blocked: string | null): boolean {
  return queueBaseVersion(funnel) === RESTORED_5895_FUNNEL &&
    (blocked === "nao-compra" || blocked === "ja-comprou");
}

/** A mesma regra de bloqueio usada pelo envio, aplicada antes de ocupar a fila. */
export function blockedByEarlierFailedStep(candidate: Json, failed: Json[]): boolean {
  const payload = candidate.payload && typeof candidate.payload === "object" ? candidate.payload as Json : {};
  const sequence = String(payload.__funnel_sequence_id ?? "");
  return failed.some((previous) => {
    if (previous.conversation_id !== candidate.conversation_id || previous.funnel !== candidate.funnel || previous.status !== "failed" || Number(previous.step) >= Number(candidate.step)) return false;
    const old = previous.payload && typeof previous.payload === "object" ? previous.payload as Json : {};
    return !sequence || old.__funnel_sequence_id === sequence;
  });
}

/** Lista IDs, nunca payload, para o workflow não carregar conteúdo nem segredo do banco. */
async function due(): Promise<Response> {
  if (!isWithinFunnelSendHours()) {
    const db = admin();
    const nowIso = new Date().toISOString();
    const ids = new Map<string, Json>();
    // Abertura do 7d (dia 1) dispara QUALQUER hora — o lead acabou de escrever (janela aberta).
    const opening = await db.from("scheduled_messages")
      .select("id")
      .eq("status", "pending").like("funnel", `${MEGA_SORGO_7D_VERSION}%`)
      .eq("day", 1).lte("send_at", nowIso)
      .order("send_at", { ascending: true }).limit(QUEUE_LIMIT);
    if (opening.error) return json({ ok: false, error: "falha ao consultar abertura 7d" }, 503);
    for (const row of (opening.data ?? []) as Json[]) ids.set(String(row.id), { id: row.id });
    // Ensaio noturno controlado (5004/5005) — inalterado.
    if (isSevenDayNightTestWindow()) {
      const { data, error } = await db.from("scheduled_messages")
        .select("id,chatwoot_conversation_id")
        .eq("status", "pending").eq("funnel", MEGA_SORGO_7D_VERSION)
        .in("chatwoot_conversation_id", [5004, 5005])
        .lte("send_at", nowIso)
        .order("send_at", { ascending: true }).limit(20);
      if (error) return json({ ok: false, error: "falha ao consultar teste noturno" }, 503);
      for (
        const row of ((data ?? []) as Json[])
          .filter((r: Json) => isSevenDayNightTest(Number(r.chatwoot_conversation_id)))
      ) ids.set(String(row.id), { id: row.id });
    }
    return json([...ids.values()]);
  }
  const db = admin();
  const now = new Date().toISOString();
  const versions = [RESTORED_5895_FUNNEL, SOCIAL_N8N_FUNNEL];
  const results = [];
  // A VPS tem 2 vCPU; uma versão adicional não deve dobrar a rajada de consultas.
  for (const version of versions) {
    results.push(...await Promise.all([true, false].map((ascending) => db.from("scheduled_messages")
      .select("id,conversation_id,send_at,funnel")
      .eq("status", "pending")
      .like("funnel", `${version}%`)
      .lte("send_at", now)
      .order("send_at", { ascending }).limit(SCAN_PER_EDGE))));
  }
  if (results.some((result) => result.error)) {
    return json({ ok: false, error: "falha ao consultar fila" }, 503);
  }
  // No 7d, o respiro pode deixar uma etapa posterior com send_at anterior.
  // Buscar todas as pendentes por step impede que a etapa posterior ocupe a
  // única vaga da conversa e bloqueie a cadeia com previous-step-not-sent.
  if (isSevenDaySendHour()) {
    // PostgREST limita cada resposta a 1000 linhas, independentemente do limit.
    const sevenDayRows: Json[] = [];
    for (let offset = 0; offset < 5000; offset += 1000) {
      const page = await db.from("scheduled_messages")
        .select("id,conversation_id,send_at,funnel,step,payload")
        .eq("status", "pending").eq("funnel", MEGA_SORGO_7D_VERSION)
        .order("step", { ascending: true }).order("id", { ascending: true })
        .range(offset, offset + 999);
      if (page.error) return json({ ok: false, error: "falha ao consultar fila 7d" }, 503);
      sevenDayRows.push(...(page.data ?? []) as Json[]);
      if ((page.data ?? []).length < 1000) break;
    }
    const firstByConversation = new Map<string, Json>();
    for (const row of sevenDayRows) {
      const key = String(row.conversation_id);
      if (!firstByConversation.has(key)) firstByConversation.set(key, row);
    }
    // Ações com etapa anterior falha precisam de conciliação, não de uma
    // tentativa idêntica a cada minuto que ocupa a fila e gera alertas.
    const failed: Json[] = [];
    for (let offset = 0; offset < 5000; offset += 1000) {
      const page = await db.from("scheduled_messages")
        .select("conversation_id,funnel,step,status,payload")
        .eq("status", "failed").eq("funnel", MEGA_SORGO_7D_VERSION)
        .order("id", { ascending: true }).range(offset, offset + 999);
      if (page.error) return json({ ok: false, error: "falha ao consultar bloqueios da fila 7d" }, 503);
      failed.push(...(page.data ?? []) as Json[]);
      if ((page.data ?? []).length < 1000) break;
      if (offset === 4000) return json({ ok: false, error: "limite de bloqueios da fila 7d" }, 503);
    }
    results.push({ data: [...firstByConversation.values()]
      .filter((row) => Date.parse(String(row.send_at)) <= Date.now() && !blockedByEarlierFailedStep(row, failed)), error: null });
  }
  const unique = new Map<string, Json>();
  for (const result of results) {
    for (const row of (result.data ?? []) as Json[]) unique.set(String(row.id), row);
  }
  const seenConversations = new Set<string>();
  const rows = [...unique.values()]
    .filter((row: Json) => isN8nManagedFunnel(row.funnel))
    .sort((a: Json, b: Json) =>
      Date.parse(String(a.send_at)) - Date.parse(String(b.send_at)))
    .filter((row: Json) => {
      const conversationId = String(row.conversation_id);
      if (seenConversations.has(conversationId)) return false;
      seenConversations.add(conversationId);
      return true;
    });
  const selected = [
    ...rows.filter((row) => String(row.funnel).startsWith(RESTORED_5895_FUNNEL)).slice(0, 90),
    ...rows.filter((row) => String(row.funnel).startsWith(SOCIAL_N8N_FUNNEL)).slice(0, 90),
    ...rows.filter((row) => String(row.funnel).startsWith(MEGA_SORGO_7D_VERSION)).slice(0, 20),
  ];
  const selectedIds = new Set(selected.map((row) => String(row.id)));
  for (const row of rows) {
    if (selected.length >= QUEUE_LIMIT) break;
    if (!selectedIds.has(String(row.id))) selected.push(row);
  }
  const ids = selected
    .map((row: Json) => ({ id: row.id }));
  return json(ids);
}

/** Envia somente uma peça existente após resolver sua conversa e seu canal reais. */
async function send(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null) as Json | null;
  const id = String(body?.scheduled_message_id ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(id)) {
    return json({ ok: false, error: "scheduled_message_id inválido" }, 400);
  }
  const db = admin();
  const { data: row, error: rowError } = await db.from("scheduled_messages")
    .select("id,conversation_id,chatwoot_conversation_id,funnel,day,step,type,payload,send_at,status")
    .eq("id", id).maybeSingle();
  if (rowError) return json({ ok: false, error: "falha ao consultar peça" }, 503);
  if (!row || !queueBaseVersion(row.funnel)) {
    return json({ ok: false, error: "peça n8n não encontrada" }, 404);
  }
  const isSevenDay = queueBaseVersion(row.funnel) === MEGA_SORGO_7D_VERSION;
  const nightTest = isSevenDay && isSevenDayNightTest(Number(row.chatwoot_conversation_id));
  // Disparo do 7d (dia 1) = resposta ao lead que acabou de escrever: fura a janela, envia
  // QUALQUER hora. A trava 08h–20h vale só pra cadência (dia 2+).
  const sevenDayOpening = isSevenDay && Number(row.day) === 1;
  if (!isWithinFunnelSendHours() && !nightTest && !sevenDayOpening) {
    return json({ ok: true, sent: false, blocked: "horario-comercial" });
  }
  if (row.status === "sent") return json({ ok: true, sent: true, duplicate: true });
  if (row.status !== "pending") {
    return json({ ok: true, sent: false, blocked: "peça não pendente" });
  }
  if (Date.parse(String(row.send_at)) > Date.now()) {
    return json({ ok: true, sent: false, not_due: true });
  }
  if (isSevenDay && !sevenDayConversationAllowed(Number(row.chatwoot_conversation_id))) {
    return json({ ok: true, sent: false, blocked: "teste-7d-nao-autorizado" });
  }
  // Cadência (dia 2+) só na janela; a abertura (dia 1) pode à noite.
  if (isSevenDay && !sevenDayOpening && !isSevenDaySendHour() && !nightTest) {
    return json({ ok: true, sent: false, blocked: "fora-janela-7d" });
  }
  const { data: conversation, error: conversationError } = await db.from("conversations")
    .select("id,channel_id,chatwoot_conversation_id,outcome,labels,bot_muted_at,contacts(*)")
    .eq("id", row.conversation_id).maybeSingle();
  if (conversationError || !conversation) {
    return json({ ok: false, error: "falha ao consultar conversa" }, 503);
  }
  if (Number(conversation.chatwoot_conversation_id) !== Number(row.chatwoot_conversation_id)) {
    return json({ ok: false, error: "conversa inválida" }, 422);
  }
  const { data: channel, error: channelError } = await db.from("channels")
    .select("id,type,name,external_id,phone_number")
    .eq("id", conversation.channel_id).maybeSingle();
  // Cobertura IG do 7d: a peça pode estar num canal social (instagram/facebook) habilitado
  // na allowlist do 7d, além dos WhatsApp 5895/6836. Sem isso o despacho (due()+send()) daria
  // 422 e a peça nunca sairia.
  if (channelError || !channel || (isSevenDay
    ? !(isSevenDayWhatsAppChannel(channel) || isSevenDaySocialChannel(channel))
    : funnelVersionForChannel(channel) !== queueBaseVersion(row.funnel))) {
    return json({ ok: false, error: "canal ou versão não autorizada" }, 422);
  }
  if (isSevenDay) {
    const { data: sequence, error: sequenceError } = await db.from("sales_sequences")
      .select("status").eq("conversation_id", conversation.id)
      .eq("funnel", MEGA_SORGO_7D_VERSION).maybeSingle();
    if (sequenceError || sequence?.status !== "running") {
      return json({ ok: true, sent: false, blocked: "sequencia-7d-pausada" });
    }
  }
  // Não interrompe a resposta imediata ao cliente (dia 1), mas segura a cadência
  // espontânea futura até uma revisão de entrega. Não muda outcome nem silencia o bot.
  if (isSevenDay && !sevenDayOpening) {
    try {
      const contact = (conversation.contacts ?? {}) as Json;
      const phone = [contact.phone, contact.external_contact_id]
        .map((value) => String(value ?? "").replace(/\D/g, ""))
        .find((value) => /^55\d{10,11}$/.test(value));
      const held = contatoComEntregaEmRevisao(contact.attributes) ||
        (phone ? await entregaEmRevisao(db, phone) : false);
      if (held) {
        await transitionSevenDaySequence(db, String(conversation.id), "paused", "entrega-sem-confirmacao");
        return json({ ok: true, sent: false, blocked: "entrega-sem-confirmacao" });
      }
    } catch (error) {
      console.error("n8n-queue: revisão de entrega indisponível", error);
      return json({ ok: false, error: "falha ao conferir revisão de entrega" }, 503);
    }
  }
  const blocked = queueBlockReason(conversation);
  if (isSevenDay && ["nao-compra", "ja-comprou"].includes(String(blocked))) {
    await transitionSevenDaySequence(db, String(conversation.id), "cancelled", String(blocked));
    return json({ ok: true, sent: false, blocked, cancelled: true });
  }
  if (isSevenDay && blocked === "atendimento-humano") {
    await transitionSevenDaySequence(db, String(conversation.id), "paused", blocked);
    return json({ ok: true, sent: false, blocked });
  }
  if (shouldCancelTerminal5895(row.funnel, blocked)) {
    const { data: cancelled, error: cancelError } = await db.from("scheduled_messages")
      .update({ status: "cancelled" }).eq("id", id).eq("status", "pending")
      .select("id").maybeSingle();
    if (cancelError) return json({ ok: false, error: "falha ao cancelar peça obsoleta" }, 503);
    if (!cancelled) return json({ ok: true, sent: false, blocked: "peça não pendente" });
    const { error: auditError } = await db.from("events").insert({
      source: "n8n-queue",
      event_type: "5895_obsolete_queue_cancelled",
      payload: {
        scheduled_message_id: id,
        chatwoot_conversation_id: row.chatwoot_conversation_id,
        reason: blocked,
      },
    });
    if (auditError) console.error("n8n-queue: falha ao auditar cancelamento", auditError.code);
    return json({ ok: true, sent: false, blocked, cancelled: true });
  }
  if (blocked) return json({ ok: true, sent: false, blocked });
  const result = await sendOutbound(new Request(
    `http://internal/send-outbound?token=${encodeURIComponent(segredoDaFamilia("envio"))}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chatwoot_conversation_id: Number(row.chatwoot_conversation_id),
        type: row.type,
        payload: row.payload,
        funnel: row.funnel,
        funnel_day: row.day,
        funnel_step: row.step,
        scheduled_message_id: id,
      }),
    },
  ));
  return new Response(await result.text(), {
    status: result.status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function handle(req: Request): Promise<Response> {
  const secret = optionalEnv("N8N_ACTION_SECRET");
  if (!secret) return json({ ok: false, error: "integração n8n não configurada" }, 503);
  const authorization = req.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  if (!confereSegredo(token, [secret], "n8n-queue")) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  if (req.method === "GET") return due();
  if (req.method === "POST") return send(req);
  return json({ ok: false, error: "method not allowed" }, 405);
}
