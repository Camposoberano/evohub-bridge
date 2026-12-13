// campaign-queue — enfileira os contatos de uma campanha e entrega um por vez, no ritmo.
//
// Existe porque `start-fluxo` é síncrono: com o intervalo humano que a operação exige (4 a 17
// minutos entre contatos), 200 contatos levariam 14 horas numa request HTTP. Enfileirar faz a
// chamada devolver na hora, e o loop consome — sobrevivendo a restart do container.
import { publicRpc, publicTable, type DbClient } from "./supabase.ts";
import { inicioDoDiaBrt } from "./campaign-pace.ts";

type Json = Record<string, unknown>;

/** Tentativas antes de desistir de um contato. Evita fila travada num número ruim. */
const MAX_TENTATIVAS = 3;
const PROCESSING_STALE_AFTER_MS = 4 * 60 * 60_000;

export type FilaItem = {
  id: string;
  campaign_id: string;
  contact_key: string;
  channel_id: string | null;
  attempts: number;
};

/** Reserva atomicamente o próximo contato e impede duas réplicas de enviar na mesma campanha. */
export async function reservarProximoItem(
  db: DbClient,
  campaignId: string,
): Promise<FilaItem | null> {
  const { data, error } = await publicRpc(db, "claim_campaign_queue_item", {
    p_campaign_id: campaignId,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return (row as FilaItem | null) ?? null;
}

/** Reserva sem permitir outro processamento simultâneo nas quatro filas da rotação. */
export async function reservarProximoItemRotacao(
  db: DbClient,
  campaignId: string,
): Promise<FilaItem | null> {
  const { data, error } = await publicRpc(db, "claim_rotating_campaign_queue_item", {
    p_campaign_id: campaignId,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return (row as FilaItem | null) ?? null;
}

/** Pendências realmente elegíveis, contadas no servidor para evitar o limite de 1.000. */
export async function pendentesElegiveis(db: DbClient, campaignId: string): Promise<number> {
  const { count, error } = await publicTable(db, "campaign_queue")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .lt("attempts", MAX_TENTATIVAS);
  if (error) throw error;
  return count ?? 0;
}

/**
 * Põe a lista na fila. Ignora repetido pelo unique (campaign_id, contact_key): disparar a
 * mesma campanha duas vezes para a mesma lista não duplica ninguém.
 */
export async function enfileirar(
  db: DbClient,
  campaignId: string,
  contatos: string[],
  channelId: string,
): Promise<number> {
  const linhas = [...new Set(contatos.map((c) => c.replace(/\D/g, "")))]
    .filter((c) => c.length >= 12)
    .map((contact_key) => ({
      campaign_id: campaignId,
      contact_key,
      channel_id: channelId,
      status: "pending",
    }));
  if (!linhas.length) return 0;
  const { error } = await publicTable(db, "campaign_queue")
    .upsert(linhas, { onConflict: "campaign_id,contact_key", ignoreDuplicates: true });
  if (error) throw error;
  return linhas.length;
}

/** Quantos já saíram hoje nesta campanha — base do teto diário. */
export async function enviadosHoje(
  db: DbClient,
  campaignId: string,
  now = Date.now(),
): Promise<number> {
  const { count, error } = await publicTable(db, "campaign_queue")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", "sent")
    .gte("sent_at", inicioDoDiaBrt(now));
  if (error) throw error;
  return count ?? 0;
}

/** Quando saiu o último — base do intervalo entre contatos. */
export async function ultimoEnvioAt(
  db: DbClient,
  campaignId: string,
): Promise<number | null> {
  const { data, error } = await publicTable(db, "campaign_queue")
    .select("sent_at")
    .eq("campaign_id", campaignId)
    .eq("status", "sent")
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const at = data?.sent_at ? Date.parse(String(data.sent_at)) : NaN;
  return Number.isFinite(at) ? at : null;
}

export async function marcarEnviado(
  db: DbClient,
  id: string,
  now = Date.now(),
  providerMessageIds?: string[],
): Promise<void> {
  const ids = [...new Set((providerMessageIds ?? []).map((id) => id.trim()).filter(Boolean))];
  const { data, error } = await publicTable(db, "campaign_queue").update({
    ...(providerMessageIds === undefined ? {} : { provider_message_ids: ids }),
    status: "sent",
    sent_at: new Date(now).toISOString(),
    updated_at: new Date(now).toISOString(),
  }).eq("id", id).eq("status", "processing").select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new Error(`item ${id} não estava mais em processamento ao marcar enviado`);
  }
}

/**
 * Devolve para a fila contando a tentativa. Ao atingir `MAX_TENTATIVAS` o item some do
 * `claim_campaign_queue_item` (filtro `attempts <`), então um número ruim não trava a campanha inteira.
 */
export async function marcarFalha(
  db: DbClient,
  item: FilaItem,
  erro: string,
): Promise<void> {
  const tentativas = item.attempts + 1;
  const { data, error } = await publicTable(db, "campaign_queue").update({
    status: tentativas >= MAX_TENTATIVAS ? "failed" : "pending",
    attempts: tentativas,
    last_error: erro.slice(0, 300),
    updated_at: new Date().toISOString(),
  }).eq("id", item.id).eq("status", "processing").select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new Error(`item ${item.id} não estava mais em processamento ao marcar falha`);
  }
}

/** Contato que não deve receber: já comprou, disse não, ou o bot está travado nele. */
export async function marcarPulado(
  db: DbClient,
  id: string,
  motivo: string,
): Promise<void> {
  const { data, error } = await publicTable(db, "campaign_queue").update({
    status: "skipped",
    last_error: motivo.slice(0, 300),
    updated_at: new Date().toISOString(),
  }).eq("id", id).eq("status", "processing").select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new Error(`item ${id} não estava mais em processamento ao marcar pulado`);
  }
}

/** Libera a reserva sem consumir tentativa quando o ritmo não permite enviar agora. */
export async function devolverReserva(
  db: DbClient,
  id: string,
): Promise<void> {
  const { data, error } = await publicTable(db, "campaign_queue").update({
    status: "pending",
    updated_at: new Date().toISOString(),
  }).eq("id", id).eq("status", "processing").select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new Error(`item ${id} não estava mais em processamento ao liberar reserva`);
  }
}

/**
 * Fecha como `failed` um item em processamento cujo resultado ficou incerto (o provedor pode ou
 * não ter aceitado a mensagem). O item nunca volta a `pending`, então o contato não recebe o
 * fluxo duas vezes — e SÓ ele sai da fila: os demais contatos da campanha seguem.
 *
 * Antes (RPC `pause_campaign_after_uncertain_send`) a incerteza de UM contato pausava a campanha
 * inteira da instância e ela não voltava sozinha (travou `reativacao-6836-uz` e
 * `reativacao-5895-of` em out/2026, e todo restart no meio de envio fazia o mesmo). A RPC continua
 * no banco, mas o bridge não a chama mais.
 */
export async function fecharItemIncerto(
  db: DbClient,
  id: string,
  motivo: string,
  antesDe: string | null = null,
): Promise<boolean> {
  const agora = new Date().toISOString();
  let q = publicTable(db, "campaign_queue")
    .update({
      status: "failed",
      last_error: ("resultado de envio incerto: " + (motivo || "sem detalhe")).slice(0, 300),
      updated_at: agora,
    })
    .eq("id", id)
    .eq("status", "processing");
  if (antesDe) q = q.lt("updated_at", antesDe);
  const { data, error } = await q.select("id");
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

/** Registra um envio cujo resultado ficou incerto, sem pausar o resto da campanha. */
export async function marcarResultadoIncerto(
  db: DbClient,
  id: string,
  motivo: string,
): Promise<void> {
  if (await fecharItemIncerto(db, id, motivo)) return;
  // Já marcado como enviado (ex.: o erro veio depois do marcarEnviado): só anota para conferência.
  const { data, error } = await publicTable(db, "campaign_queue")
    .update({
      last_error: ("confirme o registro do envio: " + (motivo || "sem detalhe")).slice(0, 300),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "sent")
    .select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new Error(`item ${id} não pôde ser associado a um resultado incerto`);
  }
}

/**
 * Processamentos abandonados pelo encerramento de um worker nunca voltam a pendente:
 * não é possível saber se o provedor aceitou a mensagem antes da queda. Fecha só esses itens
 * (a campanha segue) e devolve as campanhas afetadas, para log.
 */
export async function marcarProcessamentosAbandonados(
  db: DbClient,
  now = Date.now(),
): Promise<string[]> {
  const cutoff = new Date(now - PROCESSING_STALE_AFTER_MS).toISOString();
  const { data, error } = await publicTable(db, "campaign_queue")
    .select("id,campaign_id")
    .eq("status", "processing")
    .lt("updated_at", cutoff)
    .order("updated_at", { ascending: true })
    .limit(500);
  if (error) throw error;

  const affected = new Set<string>();
  for (const row of (data ?? []) as Json[]) {
    const changed = await fecharItemIncerto(
      db,
      String(row.id),
      "worker interrompido durante processamento",
      cutoff,
    );
    if (changed) affected.add(String(row.campaign_id));
  }
  return [...affected];
}

/** Campanhas com fila pendente — o loop varre só essas. */
export async function campanhasComFila(db: DbClient): Promise<string[]> {
  const { data, error } = await publicTable(db, "campaign_queue")
    .select("campaign_id")
    .eq("status", "pending")
    .lt("attempts", MAX_TENTATIVAS)
    .limit(1000);
  if (error) throw error;
  const ids = new Set(((data ?? []) as Json[]).map((r) => String(r.campaign_id)));

  // A API limita a resposta a 1.000 linhas. A campanha oficial 5895 tem mais
  // pendentes que isso e ocupa a página inteira, ocultando a fila de botões.
  // Incluímos apenas a fila 5895 que ficou invisível; não alteramos o despacho
  // de outras campanhas/canais.
  const buttons5895 = "reativacao-5895-uz";
  if (!ids.has(buttons5895)) {
    const { count, error: countError } = await publicTable(db, "campaign_queue")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", buttons5895)
      .eq("status", "pending")
      .lt("attempts", MAX_TENTATIVAS);
    if (countError) throw countError;
    if ((count ?? 0) > 0) ids.add(buttons5895);
  }

  return [...ids];
}

/**
 * Pausa: tira da fila sem perder o lugar.
 *
 * `paused` não estava previsto na migration, mas a coluna é `text` — e o `claim_campaign_queue_item`
 * filtra por `pending`, então basta mudar o rótulo para o loop parar de pegar. Quem já saiu
 * não volta atrás: pausar afeta só quem ainda não recebeu.
 */
export async function pausarCampanha(
  db: DbClient,
  campaignId: string,
): Promise<number> {
  const { data, error } = await publicTable(db, "campaign_queue")
    .update({ status: "paused", updated_at: new Date().toISOString() })
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .select("id");
  if (error) throw error;
  return (data ?? []).length;
}

/**
 * Retoma de onde parou. O teto do dia continua valendo — retomar não libera rajada para
 * compensar o tempo parado, que seria justamente o comportamento que a rampa evita.
 */
export async function retomarCampanha(
  db: DbClient,
  campaignId: string,
): Promise<number> {
  const { data, error } = await publicTable(db, "campaign_queue")
    .update({ status: "pending", updated_at: new Date().toISOString() })
    .eq("campaign_id", campaignId)
    .eq("status", "paused")
    .select("id");
  if (error) throw error;
  return (data ?? []).length;
}

/**
 * Cancela o que falta. Diferente de pausar: não há como desfazer pelo painel — o registro
 * fica como `skipped` com o motivo, para a conta de quem recebeu continuar fechando.
 */
export async function cancelarCampanha(
  db: DbClient,
  campaignId: string,
  motivo = "cancelada no painel",
): Promise<number> {
  const { data, error } = await publicTable(db, "campaign_queue")
    .update({
      status: "skipped",
      last_error: motivo,
      updated_at: new Date().toISOString(),
    })
    .eq("campaign_id", campaignId)
    .in("status", ["pending", "paused"])
    .select("id");
  if (error) throw error;
  return (data ?? []).length;
}

export type ResumoFila = {
  pendentes: number;
  pausados: number;
  enviados: number;
  falhas: number;
  pulados: number;
};

export async function resumoDaFila(
  db: DbClient,
  campaignId: string,
): Promise<ResumoFila> {
  // PostgREST limita cada resposta a 1.000 linhas neste projeto, mesmo com
  // `.limit(10_000)`. Contar no servidor evita truncar campanhas maiores.
  const conta = async (status: string): Promise<number> => {
    const { count, error } = await publicTable(db, "campaign_queue")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaignId)
      .eq("status", status);
    if (error) throw error;
    return count ?? 0;
  };
  const [pendentes, pausados, enviados, falhas, pulados] = await Promise.all([
    conta("pending"), conta("paused"), conta("sent"), conta("failed"),
    conta("skipped"),
  ]);
  return {
    pendentes,
    pausados,
    enviados,
    falhas,
    pulados,
  };
}
