import { type DbClient, publicTable } from "./supabase.ts";

/** Os rascunhos não são campanhas ativas e nunca são enfileirados aqui. */
export async function listarRascunhosRegionais(
  db: DbClient,
): Promise<unknown[]> {
  const { data, error } = await publicTable(db, "campaign_6836_regional_drafts")
    .select("id,mes,ano,regiao,status,flow,updated_at")
    .order("id");
  if (error) {
    throw new Error(
      `Não foi possível consultar os rascunhos: ${error.message}`,
    );
  }
  if (!Array.isArray(data)) throw new Error("Resposta inválida dos rascunhos");
  return data;
}
