#!/usr/bin/env node
// Prepara a campanha 5895 de dezembro. Sem --apply, só valida. Nunca envia mensagens.
// Uso: node ops/setup-5895-dezembro.mjs --audience=<arquivo.ndjson> --start=2026-12-05 [--apply]
import { readFile } from "node:fs/promises";
import { loadEnv } from "./prepare-isca-campaign.mjs";

const CHANNEL = "cf316d59-f6da-4683-adcc-29095a805dde";
const FOTO = { funnel: "mega-sorgo-7d-v1", slot: "p16b1_foto12_20261109" };
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const apply = process.argv.includes("--apply");
const audiencePath = arg("audience");
const startDay = arg("start");
if (!audiencePath || !/^2026-12-\d{2}$/.test(startDay ?? "")) {
  throw new Error("Informe --audience=<arquivo> e --start=2026-12-DD");
}
const START = `${startDay}T10:00:00.000Z`; // 07h Fortaleza
if (apply && Date.parse(START) <= Date.now()) throw new Error("Início precisa estar no futuro");

const campaign = JSON.parse(
  await readFile(new URL("./dezembro-5895-campanha.json", import.meta.url), "utf8"),
);
const env = await loadEnv("E:/Projetos_Novos/evohub");
const base = String(env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !key) throw new Error("Supabase não configurado");
const auth = { apikey: key, Authorization: `Bearer ${key}` };

async function request(path, options = {}) {
  const response = await fetch(base + path, {
    ...options,
    headers: { ...auth, ...(options.headers ?? {}) },
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error(`${path.split("?")[0]} HTTP ${response.status}`);
  return response;
}
const publico = { "Accept-Profile": "public" };

// Público: um telefone por pessoa (com e sem o 9º dígito), do contato mais antigo ao mais novo.
const identity = (n) => n.length === 13 && n[4] === "9" ? n.slice(0, 4) + n.slice(5) : n;
const rows = (await readFile(audiencePath, "utf8")).split("\n").filter(Boolean).map(JSON.parse);
const houseRows = await (await request("/rest/v1/channels?select=phone_number", { headers: publico })).json();
const house = new Set(
  houseRows.map((c) => identity(String(c.phone_number ?? "").replace(/\D/g, ""))).filter(Boolean),
);
const skipped = { invalido: 0, semContato5895: 0, atendimentoRecente: 0, numeroDaCasa: 0, repetido: 0 };
const seen = new Set();
const numbers = [];
for (const row of rows.sort((a, b) =>
  Date.parse(a.ultimo_recebimento) - Date.parse(b.ultimo_recebimento) ||
  String(a.numero).localeCompare(String(b.numero))
)) {
  const n = String(row.numero ?? "");
  if (!/^55\d{10,11}$/.test(n) || !Number.isFinite(Date.parse(row.ultimo_recebimento))) skipped.invalido++;
  else if (row.contato_5895 !== true) skipped.semContato5895++;
  else if (row.revisao_atendimento_recente === true) skipped.atendimentoRecente++;
  else if (house.has(identity(n))) skipped.numeroDaCasa++;
  else if (seen.has(identity(n))) skipped.repetido++;
  else {
    seen.add(identity(n));
    numbers.push(n);
  }
}

const photo = await (await request(
  `/rest/v1/funnel_media?select=url&funnel=eq.${FOTO.funnel}&slot=eq.${FOTO.slot}&active=is.true&limit=1`,
  { headers: publico },
)).json();
if (!photo[0]?.url) throw new Error("Foto da oferta não encontrada em funnel_media");
const head = await fetch(photo[0].url, { method: "HEAD", signal: AbortSignal.timeout(20000) });
if (!head.ok || !String(head.headers.get("content-type")).startsWith("image/")) {
  throw new Error("Foto da oferta inacessível");
}
campaign.flow.steps.find((s) => s.id === campaign.flow.startId).imageUrl = photo[0].url;
Object.assign(campaign, { createdAt: new Date().toISOString(), paceStartAt: START });

const configPath = "/storage/v1/object/soberano-config/campaigns.json";
const currentText = await (await request(configPath)).text();
const state = JSON.parse(currentText);
if (!Array.isArray(state.campaigns)) throw new Error("Configuração de campanhas inválida");
if (state.campaigns.some((c) => c.id === campaign.id)) {
  throw new Error("Campanha já existe; não duplicar a preparação");
}
const queued = await (await request(
  `/rest/v1/campaign_queue?select=id&campaign_id=eq.${campaign.id}&limit=1`,
  { headers: publico },
)).json();
if (queued.length) throw new Error("A fila desta campanha já contém registros");

console.log(JSON.stringify({
  apply, campaignId: campaign.id, arquivo: rows.length, naFila: numbers.length, fora: skipped,
  inicioFortaleza: `${startDay} 07:00`, pace: campaign.pace, followup: campaign.followup,
}, null, 2));
if (!apply) process.exit(0);

const json = { "Content-Type": "application/json" };
await request(`/storage/v1/object/soberano-config/backups/campaigns-before-${campaign.id}.json`, {
  method: "POST", headers: json, body: currentText,
});
state.campaigns.push(campaign);
await request(configPath, {
  method: "POST", headers: { ...json, "x-upsert": "true" }, body: JSON.stringify(state),
});

// A reserva da fila ordena só por created_at: um instante distinto por contato preserva a ordem.
const base0 = Date.now() - numbers.length * 1000;
for (let i = 0; i < numbers.length; i += 200) {
  await request("/rest/v1/campaign_queue", {
    method: "POST",
    headers: { ...json, "Content-Profile": "public", Prefer: "return=minimal" },
    body: JSON.stringify(numbers.slice(i, i + 200).map((contact_key, j) => ({
      campaign_id: campaign.id, contact_key, channel_id: CHANNEL, status: "pending",
      created_at: new Date(base0 + (i + j) * 1000).toISOString(),
    }))),
  });
}
console.log(`Campanha preparada: ${numbers.length} na fila, primeiro envio a partir de ${START}.`);
