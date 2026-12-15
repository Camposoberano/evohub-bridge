import {
  claimDelivery,
  claimDeliveryWithTtl,
  type DbClient,
} from "./supabase.ts";

/** Identifica a mesma mensagem entre o eco Uazapi e o wamid Meta, sem usar telefone. */
export function canonicalInboundId(value?: string | null): string | null {
  const id = value?.trim();
  if (!id) return null;
  let candidate = id;
  if (id.toLowerCase().startsWith("wamid.")) {
    try {
      let encoded = id.slice(6).replace(/-/g, "+").replace(/_/g, "/");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) {
        return null;
      }
      encoded += "=".repeat((4 - encoded.length % 4) % 4);
      candidate = atob(encoded);
    } catch {
      return null;
    }
  }
  const match = candidate.match(
    /(?:^|[^0-9A-F])([0-9A-F]{16,64})[\x00-\x20]*$/i,
  );
  return match ? match[1].toUpperCase() : null;
}

/** Uma resposta por mensagem/intent entre provedores; sem ID, janela curta conservadora. */
export async function claimSevenDayIntent(
  db: DbClient,
  channelId: string,
  conversationId: number,
  intent: string,
  inboundId?: string,
): Promise<boolean> {
  const id = canonicalInboundId(inboundId);
  if (id) {
    return await claimDelivery(
      db,
      `7d-intent:${channelId}:${intent}:${id}`,
      "7d-intent",
    );
  }
  return await claimDeliveryWithTtl(
    db,
    `7d-intent-fallback:${channelId}:${conversationId}:${intent}`,
    "7d-intent-fallback",
    30_000,
  );
}
