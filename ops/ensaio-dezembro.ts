// Ensaio da campanha de dezembro em UM número, escolhido pela conversa do Chatwoot.
// Sem opção nenhuma só consulta. `--enviar` grava a campanha de teste e manda a abertura.
// `--limpar` remove a campanha de teste. `--desbloquear` tira bloqueio e marca de número morto.
//
// deno run -A --env-file=<.env> ops/ensaio-dezembro.ts --conversa=<id> [--enviar --final=<4 dígitos>]
Deno.env.set("SUPABASE_SCHEMA", "public");
const { admin } = await import("../bridge/shared/supabase.ts");
const { readCampaigns, writeCampaigns } = await import("../bridge/shared/campaigns.ts");
const { flowChannelFor } = await import("../bridge/shared/flow-inbound.ts");
const { runFlow } = await import("../bridge/shared/flow-runner.ts");
const { gravadorDeFluxo } = await import("../bridge/shared/flow-record.ts");
const { saveFlowPosition } = await import("../bridge/shared/flow-state.ts");
const { validarContatoAntesDaCampanha } = await import("../bridge/shared/campaign-preflight.ts");
const { isBotMutedForContact } = await import("../bridge/shared/bot-mute.ts");
const { accountForChannel } = await import("../bridge/shared/accounts.ts");
const { getDirectUazapiRoute } = await import("../bridge/shared/hybrid.ts");
const { isNumeroDaCasa } = await import("../bridge/handlers/uazapi-webhook.ts");
const { validateFlow } = await import("../bridge/shared/flow.ts");

const { CAMPANHA_ENSAIO_ID: ID } = await import("../bridge/shared/flow-followup.ts");

const CHANNEL = "cf316d59-f6da-4683-adcc-29095a805dde";
const arg = (n: string) => Deno.args.find((a) => a.startsWith(`--${n}=`))?.split("=")[1];
const tem = (n: string) => Deno.args.includes(`--${n}`);
const db = admin();

function ok<T>(r: { data: T; error: unknown }, o: string): NonNullable<T> {
  if (r.error || !r.data) throw new Error(`${o}: ${JSON.stringify(r.error ?? "vazio")}`);
  return r.data as NonNullable<T>;
}

const conversa = Number(arg("conversa"));
if (!conversa) throw new Error("informe --conversa=<id do Chatwoot>");
const canal = ok(
  await db.from("channels")
    .select("id,type,name,phone_number,phone_number_id,chatwoot_inbox_id,chatwoot_inbox_identifier")
    .eq("id", CHANNEL).single(),
  "canal",
) as Record<string, unknown>;
const conv = ok(
  await db.from("conversations").select("id,contact_id,status,outcome,labels")
    .eq("chatwoot_conversation_id", conversa).eq("channel_id", CHANNEL).single(),
  "conversa",
) as Record<string, unknown>;
const contato = ok(
  await db.from("contacts").select("id,external_contact_id,attributes").eq("id", conv.contact_id)
    .single(),
  "contato",
) as { id: string; external_contact_id: string; attributes: Record<string, unknown> | null };
const numero = contato.external_contact_id.replace(/\D/g, "");

if (tem("limpar")) {
  const state = await readCampaigns();
  state.campaigns = state.campaigns.filter((c) => c.id !== ID);
  await writeCampaigns(state);
  await saveFlowPosition(db, ID, numero, { stepId: null, done: true }, { channelId: CHANNEL });
  console.log("campanha de ensaio removida");
  Deno.exit(0);
}

if (tem("desbloquear")) {
  const {
    blocked: _b, blocked_reason: _r, blocked_at: _a, dead: _d, dead_reason: _dr, dead_at: _da,
    ...resto
  } = contato.attributes ?? {};
  const { error } = await db.from("contacts").update({ attributes: resto }).eq("id", contato.id);
  if (error) throw error;
  console.log("bloqueio e marca de número morto removidos; conferir etiqueta nao-compra e desfecho no Chatwoot");
  Deno.exit(0);
}

const base = JSON.parse(
  await Deno.readTextFile(new URL("./dezembro-5895-campanha.json", import.meta.url)),
);
const foto = ok(
  await db.from("funnel_media").select("url").eq("funnel", "mega-sorgo-7d-v1")
    .eq("slot", "p16b1_foto12_20261109").eq("active", true).limit(1).single(),
  "foto",
) as { url: string };
const campanha = {
  ...base,
  id: ID,
  name: "ENSAIO dezembro 5895",
  createdAt: new Date().toISOString(),
  pace: { horaInicio: 7, horaFim: 20 },
  followup: { endAt: new Date(Date.now() + 86_400_000).toISOString(), dailyCap: 3, ativo: true },
};
for (const step of campanha.flow.steps) {
  if (step.id === campanha.flow.startId) {
    step.imageUrl = foto.url;
    step.timeoutMin = 5;
  }
  if (step.handoffContexto) step.handoffContexto = { ...step.handoffContexto, campanha: ID };
}
const problemas = validateFlow(campanha.flow);
if (problemas.length) throw new Error(JSON.stringify(problemas));

const ch = await flowChannelFor(db, canal);
ch.uazapiOnly = true;
// Fora do servidor a allowlist híbrida não está no .env: usa a instância do próprio canal.
ch.route ??= await getDirectUazapiRoute(CHANNEL, String(canal.name));
// Número nosso: o servidor só processa a resposta enquanto ele estiver parado no ensaio.
const numeroDaCasa = await isNumeroDaCasa(db, numero);
// Mesma revalidação que o reforço fará no servidor, supondo nenhuma resposta a partir de agora.
const preflight = await validarContatoAntesDaCampanha({
  db,
  channelId: CHANNEL,
  channelName: String(canal.name),
  phone: numero,
  route: ch.route,
  allowOpenAndRecent: true,
  inboundDesde: Date.now(),
});
console.log(JSON.stringify({
  canal: canal.name,
  numeroFinal: numero.slice(-4),
  conversa: { status: conv.status, outcome: conv.outcome, labels: conv.labels },
  bloqueado: contato.attributes?.blocked === true,
  botMutado: await isBotMutedForContact(db, CHANNEL, numero),
  rota: ch.route?.instance ?? null,
  numeroDaCasa,
  reforcoPassaria: preflight,
  abertura: campanha.flow.steps[0],
}, null, 2));

if (!tem("enviar")) Deno.exit(0);
if (arg("final") !== numero.slice(-4)) throw new Error("--final não confere com o número");
if (!ch.route) throw new Error("sem rota uazapi");

const state = await readCampaigns();
if (!state.campaigns.length) throw new Error("campaigns.json vazio ou ilegível; não gravar");
state.campaigns = [...state.campaigns.filter((c) => c.id !== ID), campanha];
await writeCampaigns(state);
const r = await runFlow(
  campanha.flow,
  ch,
  numero,
  null,
  Date.now(),
  gravadorDeFluxo(db, canal, numero, await accountForChannel(CHANNEL)),
);
await saveFlowPosition(db, ID, numero, r.position, { channelId: CHANNEL });
console.log(`enviados=${r.enviados} falhas=${r.falhas} esperando=${r.position.stepId}`);
