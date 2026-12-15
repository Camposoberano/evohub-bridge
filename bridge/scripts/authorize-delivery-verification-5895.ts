// Uso após publicar o motor, aplicar a migration e ativar a flag de produção.
// --apply é obrigatório para modificar a fila; sem ele, apenas confere o arquivo.
import { admin, publicRpc, publicTable } from "../shared/supabase.ts";
import { equivalentBrazilianPhoneKeys } from "../shared/phone-keys.ts";

const file = Deno.args.find((x) => !x.startsWith("--"));
if (!file) throw Error("Informe o arquivo privado congelado de 797 contatos");
const frozen: unknown = JSON.parse(await Deno.readTextFile(file));
if (!Array.isArray(frozen) || frozen.length !== 797) {
  throw Error("A lista autorizada deve conter exatamente 797 itens");
}
const entries = frozen as Array<Record<string, unknown>>;
if (
  entries.some((x) =>
    typeof x.id !== "string" || typeof x.phone !== "string" ||
    !/^55\d{10,11}$/.test(x.phone)
  )
) throw Error("Lista contém identidade inválida");
const ids = new Set(entries.map((x) => String(x.id)));
const canonical = new Set(
  entries.map((x) =>
    [...equivalentBrazilianPhoneKeys(String(x.phone))].sort()[0]
  ),
);
if (ids.size !== 797 || canonical.size !== 797) {
  throw Error("Lista contém duplicatas");
}
if (!Deno.args.includes("--apply")) {
  console.log(
    "Lista conferida: 797 identidades únicas. Nenhuma alteração executada.",
  );
  Deno.exit(0);
}
const base = Deno.env.get("BRIDGE_PUBLIC_BASE");
if (!base || !base.startsWith("https://")) {
  throw Error("Endereço HTTPS do bridge ausente");
}
const response = await fetch(`${base.replace(/\/$/, "")}/version`, {
  signal: AbortSignal.timeout(15_000),
});
const version = await response.json();
if (
  !response.ok || !Array.isArray(version.features) ||
  !version.features.includes("verificacao-72h-5895-ativa")
) throw Error("Motor de produção ainda não confirma a integração ativa");
const db = admin();
const channels = await db.from("channels").select("id,name").eq("name", "5895");
if (channels.error || channels.data?.length !== 1) {
  throw channels.error ?? Error("Canal 5895 ambíguo");
}
let authorized = 0, unchanged = 0;
for (const entry of entries) {
  const q = await db.from("campaign_queue").select(
    "id,campaign_id,channel_id,contact_key,status,last_error,attempts",
  )
    .eq("id", entry.id).maybeSingle();
  if (q.error) throw q.error;
  if (
    !q.data || q.data.campaign_id !== "mega-sorgo-5895-dezembro-2026" ||
    q.data.channel_id !== channels.data[0].id ||
    q.data.contact_key !== entry.phone
  ) throw Error("Um item da lista divergiu; operação interrompida");
  if (
    q.data.status !== "paused" ||
    !String(q.data.last_error ?? "").startsWith("Não confio:") ||
    q.data.attempts !== 0
  ) {
    const existing = await publicTable(db, "delivery_verification_attempts")
      .select("queue_id").eq("queue_id", entry.id).maybeSingle();
    if (existing.error || !existing.data) {
      throw existing.error ??
        Error("Item alterado sem autorização correspondente");
    }
    unchanged++;
    continue;
  }
  const result = await publicRpc(db, "authorize_delivery_verification_5895", {
    p_queue_id: entry.id,
  });
  if (result.error || result.data !== true) {
    throw result.error ??
      Error("Autorização não confirmada; repita para continuar");
  }
  authorized++;
}
console.log(
  JSON.stringify({
    autorizadosAgora: authorized,
    jaAutorizados: unchanged,
    total: 797,
  }),
);
