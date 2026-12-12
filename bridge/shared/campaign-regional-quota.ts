import { publicRpc, publicTable, type DbClient } from "./supabase.ts";
import { inicioDoDiaBrt } from "./campaign-pace.ts";
const CHANNEL = "c48b43ec-83c2-46d8-bb38-d00e2fb9115f";
/** Estimativa de prévia; apenas a reserva transacional garante o teto efetivo. */
export async function cotaRegionalDisponivel(db: DbClient, now = Date.now()): Promise<number> {
  const start = inicioDoDiaBrt(now);
  const day = new Date(now - 3 * 3600000).toISOString().slice(0, 10);
  const [limit, quota, sent, processing] = await Promise.all([
    publicRpc(db, "campaign_6836_daily_limit", { p_day: day }),
    publicTable(db, "campaign_6836_daily_quota").select("reserved").eq("day", day).maybeSingle(),
    publicTable(db, "campaign_queue").select("id", { count: "exact", head: true }).eq("channel_id", CHANNEL).eq("status", "sent").gte("sent_at", start),
    publicTable(db, "campaign_queue").select("id", { count: "exact", head: true }).eq("channel_id", CHANNEL).eq("status", "processing"),
  ]);
  if (limit.error || quota.error || sent.error || processing.error || sent.count == null || processing.count == null) throw Error("Cota do 6836 indisponível");
  const cap = Number(limit.data);
  if (!Number.isInteger(cap) || cap <= 0) throw Error("Limite do 6836 inválido");
  const reserved = Number(quota.data?.reserved ?? 0);
  if (!Number.isInteger(reserved) || reserved < 0) throw Error("Cota do 6836 inválida");
  return Math.max(0, cap - Math.max(reserved, sent.count + processing.count));
}
