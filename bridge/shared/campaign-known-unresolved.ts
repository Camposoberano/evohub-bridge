import type { DbClient } from "./supabase.ts";

/** Exceções previamente registradas pelo operador; erro impede o envio. */
export async function carregarIdentidadesPendentes(db: DbClient): Promise<Map<string, string>> {
  const { data, error } = await db.storage.from("soberano-config").download("natal-6836-identidades-pendentes.json");
  if (error || !data) throw Error("lista de identidades pendentes indisponível");
  const parsed = JSON.parse(await data.text());
  if (parsed.version !== 1 || !Array.isArray(parsed.rows) || parsed.rows.length !== 10) throw Error("lista de identidades pendentes inválida");
  const result = new Map<string, string>();
  for (const row of parsed.rows) {
    if (typeof row.id !== "string" || !row.id || typeof row.jid !== "string" || !row.jid || result.has(row.id)) throw Error("identidade pendente inválida");
    result.set(row.id, row.jid);
  }
  return result;
}

/** Telefones confirmados no mesmo chat, mantidos como exclusão histórica. */
export async function carregarHistoricoConfirmado(db: DbClient): Promise<Map<string, string>> {
  const { data, error } = await db.storage.from("soberano-config").download("natal-6836-historico-confirmado.json");
  if (error || !data) throw Error("histórico confirmado indisponível");
  const parsed = JSON.parse(await data.text());
  if (parsed.version !== 1 || !Array.isArray(parsed.rows) || parsed.rows.length !== 127) throw Error("histórico confirmado inválido");
  const result = new Map<string, string>();
  for (const row of parsed.rows) {
    if (typeof row.id !== "string" || !row.id || typeof row.phone !== "string" || !/^55\d{10,11}$/.test(row.phone) || result.has(row.id)) throw Error("histórico confirmado ambíguo");
    result.set(row.id, row.phone);
  }
  return result;
}
