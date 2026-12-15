// hybrid — rota híbrida AUTO-DISCOVERY: cruza phone_number do canal oficial com
// números conectados no uazapi. Se o mesmo número está no oficial E no uazapi,
// mensagens de serviço saem pelo não-oficial (R$0). Templates sempre pela oficial.
// Se uazapi falhar (offline, bloqueio web), fallback automático pra sendMeta.
//
// Zero config: não precisa de JSON manual. Basta conectar o número no uazapi
// (coexistência) e o bridge detecta sozinho.
import {
  instPost as uazInstPost,
  listInstances,
  tokenForInstance,
  uazapiConfigured,
} from "./uazapi.ts";
import { waitForVideoReceipt } from "./async-video-receipt.ts";
import { waitForOrkesioVideoReceipt } from "./orkesio-video-receipt.ts";
import { orkesioClientForInstance, orkesioNativeEnabled } from "./orkesio-runtime.ts";
import { orkesioButtons, orkesioList, orkesioMedia, orkesioText } from "./orkesio-message.ts";
import { optionalEnv } from "./env.ts";
import { admin } from "./supabase.ts";
import { configuredChannel, readHybridConfig } from "./hybrid-config.ts";
import {
  buildHybridMenuPayload,
  type HybridMenuButton,
} from "./hybrid-menu.ts";
import {
  buildHybridListPayload,
  type HybridListSection,
} from "./hybrid-list.ts";

type Json = Record<string, unknown>;
type UazInstance = {
  name: string;
  number: string | null;
  status: string;
  token: string;
};

export type HybridRoute = {
  provider: "uazapi";
  instance: string;
  token: string;
  channelId: string;
};

// Cache das instâncias uazapi (recarrega a cada 60s).
let instCache: UazInstance[] = [];
let ts = 0;
const TTL_MS = 60_000;

type HybridPolicy = {
  channelAllowlist: Set<string>;
  instanceAllowlist: Set<string>;
};

async function refreshInstances() {
  const now = Date.now();
  if (instCache.length && now - ts <= TTL_MS) return;
  try {
    instCache = await listInstances();
    ts = now;
  } catch (e) {
    console.warn("hybrid: erro listando uazapi:", String(e).slice(0, 100));
  }
}

// Normaliza número pra comparação: só dígitos, sem +/espaço/traço.
function norm(n: string | null | undefined): string {
  return (n ?? "").replace(/\D/g, "");
}

function parseAllowlist(value: string | undefined): Set<string> {
  if (!value?.trim()) return new Set();
  return new Set(
    value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => item.toLowerCase()),
  );
}

function hybridPolicy(): HybridPolicy {
  return {
    channelAllowlist: parseAllowlist(optionalEnv("HYBRID_CHANNEL_ALLOWLIST")),
    instanceAllowlist: parseAllowlist(optionalEnv("HYBRID_INSTANCE_ALLOWLIST")),
  };
}

function channelMatchesAllowlist(
  allowlist: Set<string>,
  channelId: string,
  phoneNumberId?: string,
  channelPhone?: string,
): boolean {
  if (allowlist.size === 0) return true;
  const normalizedPhone = norm(channelPhone);
  const candidates = [
    channelId,
    phoneNumberId,
    channelPhone,
    normalizedPhone,
  ]
    .filter((value): value is string => !!value)
    .map((value) => value.toLowerCase());
  return candidates.some((value) => allowlist.has(value));
}

function instanceMatchesAllowlist(
  allowlist: Set<string>,
  instance: UazInstance,
): boolean {
  if (allowlist.size === 0) return true;
  const candidates = [
    instance.name,
    instance.number ?? "",
    norm(instance.number),
  ]
    .filter(Boolean)
    .map((value) => value.toLowerCase());
  return candidates.some((value) => allowlist.has(value));
}

// Descobre se o canal oficial tem espelho uazapi pelo número.
// channelPhone = phone_number do canal (display_phone_number da Meta, ex: "+55 11 91036-3320")
// Cruza contra os números conectados nas instâncias uazapi.
export async function getHybridRoute(
  channelId: string,
  phoneNumberId?: string,
  channelPhone?: string,
): Promise<HybridRoute | null> {
  if (!uazapiConfigured() || !channelPhone) return null;
  const stored = configuredChannel(await readHybridConfig(), channelId);
  if (stored?.enabled === false) return null;
  const policy = hybridPolicy();
  if (
    !stored &&
    policy.channelAllowlist.size === 0 && policy.instanceAllowlist.size === 0
  ) {
    console.warn(
      "hybrid: rota desativada; configure HYBRID_CHANNEL_ALLOWLIST ou HYBRID_INSTANCE_ALLOWLIST",
    );
    return null;
  }
  if (
    !stored &&
    !channelMatchesAllowlist(
      policy.channelAllowlist,
      channelId,
      phoneNumberId,
      channelPhone,
    )
  ) {
    return null;
  }
  await refreshInstances();
  const target = norm(channelPhone);
  if (!target || target.length < 10) return null;
  const match = instCache.find((i) =>
    i.status === "connected" &&
    norm(i.number) === target &&
    (stored?.instance ? i.name === stored.instance : true) &&
    (stored ? true : instanceMatchesAllowlist(policy.instanceAllowlist, i))
  );
  if (!match) return null;
  return {
    provider: "uazapi",
    instance: match.name,
    token: match.token,
    channelId,
  };
}

// Rota direta pra canal uazapi-nativo (sem par Meta oficial — ex.: Campo Soberano).
// getHybridRoute() exige um channel.phone_number cruzando com uma instância uazapi
// conectada ao MESMO número que já atende pelo canal oficial; canais uazapi-only não
// têm esse par e resolvem a instância direto pelo nome/external_id do canal.
export async function getDirectUazapiRoute(
  channelId: string,
  instanceName: string,
): Promise<HybridRoute | null> {
  const token = await tokenForInstance(instanceName);
  if (!token) return null;
  return { provider: "uazapi", instance: instanceName, token, channelId };
}

// Rota uazapi por external_id (nome da instância) com allowlist. Portado do hub CECAPE: usado
// pela verificação de públicos (checar presença no WhatsApp). Instância só é liberada se estiver
// no allowlist OU for external_id de um canal nosso — barra sair por instância de outro cliente
// na uazapi compartilhada.
export async function getUazapiRouteByExternalId(
  channelId: string,
  externalId: string | undefined,
): Promise<HybridRoute | null> {
  if (!externalId) return null;
  if (!uazapiConfigured()) return null;
  const x = externalId.toLowerCase();
  const liberado = hybridPolicy().instanceAllowlist.has(x) ||
    (await externalIdsDosCanais()).has(x);
  if (!liberado) return null;
  return await getDirectUazapiRoute(channelId, externalId);
}

// Conjunto de external_id dos canais WhatsApp (nossa tabela). Cache curto pra não bater no banco
// a cada chamada; `invalidarCacheCanais()` zera na hora após provisionar um canal.
let _canaisCache: { set: Set<string>; at: number } | null = null;
export function invalidarCacheCanais(): void {
  _canaisCache = null;
}
async function externalIdsDosCanais(): Promise<Set<string>> {
  if (_canaisCache && Date.now() - _canaisCache.at < 60_000) return _canaisCache.set;
  try {
    const { data } = await admin().from("channels")
      .select("external_id").eq("type", "whatsapp").not("external_id", "is", null);
    const set = new Set(
      ((data ?? []) as { external_id: string }[])
        .map((r) => String(r.external_id).toLowerCase()).filter(Boolean),
    );
    _canaisCache = { set, at: Date.now() };
    return set;
  } catch {
    // Falha de leitura NÃO deve liberar tudo: devolve o que tem em cache, ou vazio.
    return _canaisCache?.set ?? new Set();
  }
}

export type SendResult = {
  ok: boolean;
  status: number;
  data: unknown;
  via: "uazapi" | "official";
};

export class UncertainDeliveryError extends Error {
  constructor(cause: unknown) {
    super("Provedor não confirmou o envio; segunda rota e repetição automática bloqueadas", { cause });
    this.name = "UncertainDeliveryError";
  }
}

// Uazapi trabalha com número telefônico. IDs numéricos da Meta (LID/BSUID) também
// podem ter 10-15 dígitos, mas não são números e não devem sair pela rota híbrida.
// O projeto opera no Brasil, então aceitamos apenas E.164 brasileiro válido.
export function isHybridRecipient(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return /^55\d{10,11}$/.test(digits);
}

// Envia texto via uazapi. Retorna null se falhar (caller faz fallback pro oficial).
export async function hybridSendText(
  route: HybridRoute,
  to: string,
  text: string,
): Promise<SendResult | null> {
  try {
    if (orkesioNativeEnabled(route.instance)) {
      const client = await orkesioClientForInstance(route.instance, route.token);
      const data = await client.sendMessage(orkesioText(to, text));
      await recordRouteEvent(route, "send_success", "text", to, 200);
      return { ok: true, status: 200, data, via: "uazapi" };
    }
    const r = await uazInstPost("/send/text", route.token, {
      number: to,
      text,
    });
    if (!r.ok) {
      if (r.status >= 500 || r.status === 408) throw new UncertainDeliveryError(`HTTP ${r.status}`);
      console.warn("hybrid text falhou, fallback oficial:", r.status);
      await recordRouteEvent(route, "fallback_requested", "text", to, r.status);
      return null;
    }
    await recordRouteEvent(route, "send_success", "text", to, r.status);
    return { ok: true, status: r.status, data: r.data, via: "uazapi" };
  } catch (e) {
    await recordRouteEvent(route, "send_uncertain", "text", to, 0);
    throw new UncertainDeliveryError(e);
  }
}

// Envia mídia via uazapi. Retorna null pra fallback.
export async function hybridSendMedia(
  route: HybridRoute,
  to: string,
  mediaUrl: string,
  mediaType: string,
  opts: {
    caption?: string;
    fileName?: string;
    isVoice?: boolean;
    asyncReceipt?: { trackId: string; startedAt: number; maxWaitMs?: number; trackSource?: string };
  },
): Promise<SendResult | null> {
  const startedAt = Date.now();
  try {
    if (orkesioNativeEnabled(route.instance)) {
      const kind = opts.isVoice || mediaType === "audio" ? "voice" : mediaType;
      if (!["voice", "image", "video", "document"].includes(kind)) throw new Error("Tipo de mídia Orkesio não suportado");
      const client = await orkesioClientForInstance(route.instance, route.token);
      const data = await client.sendMessage(orkesioMedia(to, mediaUrl, kind as "voice" | "image" | "video" | "document", {
        caption: opts.caption, filename: opts.fileName,
        trackSource: opts.asyncReceipt?.trackSource, trackId: opts.asyncReceipt?.trackId,
      }));
      if (opts.asyncReceipt) {
        const receipt = await waitForOrkesioVideoReceipt(client, { recipient: to, mediaUrl, trackId: opts.asyncReceipt.trackId, providerId: data.id, startedAt: opts.asyncReceipt.startedAt }, { maxWaitMs: opts.asyncReceipt.maxWaitMs });
        return { ok: true, status: 200, data: { message_id: receipt.id, provider_status: receipt.status, confirmed_from: "provider_message_history" }, via: "uazapi" };
      }
      await recordRouteEvent(route, "send_success", mediaType, to, 200);
      return { ok: true, status: 200, data, via: "uazapi" };
    }
    const body: Json = {
      number: to,
      file: mediaUrl,
      type: mediaType === "document" ? "document" : mediaType,
      text: opts.caption || undefined,
    };
    if (opts.asyncReceipt) {
      body.async = true;
      body.track_source = opts.asyncReceipt.trackSource ?? "evohub-5895-funnel";
      body.track_id = opts.asyncReceipt.trackId;
    }
    // `docName`, não `fileName`: é o nome do campo na uazapi (openapi-bundled.json,
    // POST /send/media). Com o nome errado o documento chegava sem nome no WhatsApp.
    if (mediaType === "document") body.docName = opts.fileName ?? "arquivo";
    const endpoint = "/send/media";
    if (opts.isVoice || mediaType === "audio") {
      body.type = "ptt";
      delete body.ptt;
      delete body.text;
    }
    console.log(
      "hybrid-media-req:",
      endpoint,
      mediaType,
    );
    const r = await uazInstPost(endpoint, route.token, body);
    if (!r.ok) {
      if (r.status >= 500 || r.status === 408) throw new UncertainDeliveryError(`HTTP ${r.status}`);
      console.warn(
        "hybrid media falhou, fallback oficial:",
        r.status,
        JSON.stringify(r.data).slice(0, 300),
      );
      await recordRouteEvent(
        route,
        "fallback_requested",
        mediaType,
        to,
        r.status,
      );
      return null;
    }
    if (opts.asyncReceipt) {
      const queued = (r.data ?? {}) as Json;
      const providerId = typeof queued.id === "string" ? queued.id : null;
      const receipt = await waitForVideoReceipt(route, {
        recipient: to,
        mediaUrl,
        trackId: opts.asyncReceipt.trackId,
        providerId,
        startedAt: opts.asyncReceipt.startedAt,
      }, { maxWaitMs: opts.asyncReceipt.maxWaitMs });
      await recordRouteEvent(route, "send_success", mediaType, to, r.status);
      return {
        ok: true,
        status: r.status,
        data: {
          message_id: receipt.id,
          provider_status: receipt.status,
          confirmed_from: "uazapi_message_history",
        },
        via: "uazapi",
      };
    }
    await recordRouteEvent(route, "send_success", mediaType, to, r.status);
    return { ok: true, status: r.status, data: r.data, via: "uazapi" };
  } catch (e) {
    const receipt = opts.asyncReceipt ? null : await confirmedMediaReceipt(
      route,
      to,
      mediaUrl,
      mediaType,
      startedAt,
    ).catch(() => null);
    if (receipt) {
      await recordRouteEvent(route, "receipt_reconciled", mediaType, to, 200);
      return receipt;
    }
    await recordRouteEvent(route, "send_uncertain", mediaType, to, 0);
    throw e instanceof UncertainDeliveryError ? e : new UncertainDeliveryError(e);
  }
}

async function confirmedMediaReceipt(
  route: HybridRoute,
  to: string,
  mediaUrl: string,
  mediaType: string,
  startedAt: number,
): Promise<SendResult | null> {
  const recipient = to.replace(/\D/g, "");
  if (!/^55\d{10,11}$/.test(recipient)) return null;
  const messages: Json[] = [];
  for (let offset = 0; offset <= 400; offset += 200) {
    const page = await uazInstPost("/message/find", route.token, {
      chatid: `${recipient}@s.whatsapp.net`,
      limit: 200,
      offset,
    });
    if (!page.ok) return null;
    const found = Array.isArray((page.data as Json).messages)
      ? (page.data as Json).messages as Json[]
      : [];
    messages.push(...found);
    if (found.length < 200) break;
  }
  const matches = messages.filter((message) => {
    const sentAt = Number(message.messageTimestamp);
    const sendPayload = (message.sendPayload ?? {}) as Json;
    return message.fromMe === true &&
      String(message.messageType).toLowerCase().includes(mediaType) &&
      sendPayload.file === mediaUrl &&
      ["Delivered", "Read", "Played"].includes(String(message.status)) &&
      sentAt >= startedAt - 30_000 && sentAt <= Date.now() + 30_000;
  });
  if (matches.length !== 1) return null;
  const message = matches[0];
  return {
    ok: true,
    status: 200,
    via: "uazapi",
    data: {
      message_id: message.id == null ? null : String(message.id),
      provider_status: message.status,
      reconciled_from: "uazapi_message_history",
    },
  };
}

// Envia botões nativos pela rota híbrida. A uazapi devolve o título selecionado
// em algumas versões; o webhook normaliza esse título para o id comercial.
export async function hybridSendMenu(
  route: HybridRoute,
  to: string,
  text: string,
  buttons: HybridMenuButton[],
  imageUrl?: string,
): Promise<SendResult | null> {
  try {
    if (orkesioNativeEnabled(route.instance)) {
      const client = await orkesioClientForInstance(route.instance, route.token);
      const data = await client.sendMessage(orkesioButtons(to, text, buttons.slice(0, 3), imageUrl));
      await recordRouteEvent(route, "send_success", "interactive", to, 200);
      return { ok: true, status: 200, data, via: "uazapi" };
    }
    const r = await uazInstPost(
      "/send/menu",
      route.token,
      buildHybridMenuPayload(to, text, buttons, imageUrl),
    );
    if (!r.ok) {
      if (r.status >= 500 || r.status === 408) throw new UncertainDeliveryError(`HTTP ${r.status}`);
      console.warn(
        "hybrid menu falhou, fallback oficial:",
        r.status,
        JSON.stringify(r.data).slice(0, 300),
      );
      await recordRouteEvent(
        route,
        "fallback_requested",
        "interactive",
        to,
        r.status,
      );
      return null;
    }
    await recordRouteEvent(route, "send_success", "interactive", to, r.status);
    return { ok: true, status: r.status, data: r.data, via: "uazapi" };
  } catch (e) {
    await recordRouteEvent(route, "send_uncertain", "interactive", to, 0);
    throw new UncertainDeliveryError(e);
  }
}

// Envia lista nativa (type:"list") pela rota híbrida — navegação de catálogo/menu com
// várias seções/linhas (uazapi /send/menu, formato choices "[Seção]"/"texto|id|descrição").
export async function hybridSendList(
  route: HybridRoute,
  to: string,
  text: string,
  sections: HybridListSection[],
  buttonLabel: string,
  footerText?: string,
): Promise<SendResult | null> {
  try {
    if (orkesioNativeEnabled(route.instance)) {
      const client = await orkesioClientForInstance(route.instance, route.token);
      const data = await client.sendMessage(orkesioList(to, text, sections, buttonLabel, footerText));
      await recordRouteEvent(route, "send_success", "list", to, 200);
      return { ok: true, status: 200, data, via: "uazapi" };
    }
    const r = await uazInstPost(
      "/send/menu",
      route.token,
      buildHybridListPayload(to, text, sections, buttonLabel, footerText),
    );
    if (!r.ok) {
      if (r.status >= 500 || r.status === 408) throw new UncertainDeliveryError(`HTTP ${r.status}`);
      console.warn(
        "hybrid list falhou, fallback oficial:",
        r.status,
        JSON.stringify(r.data).slice(0, 300),
      );
      await recordRouteEvent(route, "fallback_requested", "list", to, r.status);
      return null;
    }
    await recordRouteEvent(route, "send_success", "list", to, r.status);
    return { ok: true, status: r.status, data: r.data, via: "uazapi" };
  } catch (e) {
    await recordRouteEvent(route, "send_uncertain", "list", to, 0);
    throw new UncertainDeliveryError(e);
  }
}

async function recordRouteEvent(
  route: HybridRoute,
  eventType:
    | "send_success"
    | "fallback_requested"
    | "send_uncertain"
    | "receipt_reconciled",
  messageType: string,
  recipient: string,
  status: number,
): Promise<void> {
  try {
    const digits = recipient.replace(/\D/g, "");
    await admin().from("events").insert({
      source: "hybrid",
      event_type: eventType,
      channel_id: route.channelId,
      payload: {
        provider: route.provider,
        instance: route.instance,
        message_type: messageType,
        provider_status: status,
        recipient_suffix: digits.slice(-4),
      },
      occurred_at: new Date().toISOString(),
    });
  } catch (error) {
    console.warn("hybrid event falhou:", String(error).slice(0, 100));
  }
}
