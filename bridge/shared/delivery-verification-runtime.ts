import { findContacts } from "./campaign-preflight.ts";
import { equivalentBrazilianPhoneKeys } from "./phone-keys.ts";
import { orkesioClientForInstance } from "./orkesio-runtime.ts";
import { receiptFromOrkesio } from "./orkesio-verification-receipt.ts";
import {
  reconcileVerification,
  type VerificationAttempt,
} from "./delivery-verification-reconcile.ts";
import { type DbClient, publicTable } from "./supabase.ts";
import { instGet, instPost, tokenForInstance } from "./uazapi.ts";

type Row = Record<string, any>;
const CAMPAIGN = "mega-sorgo-5895-dezembro-2026";
const HOUR = 3_600_000;
const bare = (s: unknown) => String(s ?? "").split(":").at(-1) ?? "";
const normalized = (s: unknown) =>
  String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim()
    .toLowerCase();

function ids(value: unknown): string[] {
  if (typeof value === "string") value = JSON.parse(value);
  if (!Array.isArray(value)) throw Error("etiquetas do WhatsApp indisponíveis");
  return value.map(bare);
}

function samePhone(phone: string, value: unknown): boolean {
  const digits = String(value ?? "").split("@")[0].replace(/\D/g, "");
  return equivalentBrazilianPhoneKeys(phone).includes(digits);
}

async function oneUpdate(query: any, message: string): Promise<void> {
  const { data, error } = await query.select("id");
  if (error || data?.length !== 1) throw error ?? Error(message);
}

/** Remove somente a revisão por recibo, após salvar o estado anterior e reler cada etiqueta. */
export async function releaseReview(
  db: DbClient,
  row: Row,
  attempt: VerificationAttempt,
  api = { findContacts, tokenForInstance, instGet, instPost },
): Promise<"released" | "review"> {
  const { data: channels, error: channelError } = await db.from("channels")
    .select("id,name,type")
    .eq("type", "whatsapp").in("name", ["5895", "6836"]);
  if (channelError) throw channelError;
  if (
    !Array.isArray(channels) ||
    !channels.some((c: Row) => c.name === "5895" && c.id === row.channel_id)
  ) return "review";
  if (new Set(channels.map((c: Row) => c.name)).size !== channels.length) {
    return "review";
  }
  const contacts = await api.findContacts(
    db,
    attempt.phone,
    channels.map((c: Row) => String(c.id)),
  );
  if (
    !contacts.length ||
    contacts.some((c) =>
      !samePhone(attempt.phone, c.phone) &&
      !samePhone(attempt.phone, c.external_contact_id)
    )
  ) return "review";
  const held = contacts.filter((c) =>
    (c.attributes as Row | null)?.delivery_review_hold === true
  );
  if (
    (!held.length && !row.release_snapshot) ||
    held.some((c) =>
      (c.attributes as Row).delivery_review_reason !== "sem_recibo_60_dias"
    )
  ) return "review";
  if (row.release_snapshot) {
    const originallyHeld = (row.release_snapshot.contacts ?? []).filter((
      c: Row,
    ) => c.attributes?.delivery_review_hold === true).map((c: Row) =>
      String(c.id)
    );
    if (
      !originallyHeld.length ||
      held.some((c) => !originallyHeld.includes(String(c.id)))
    ) return "review";
  }
  const { data: conversations, error: conversationError } = await db.from(
    "conversations",
  )
    .select("id,contact_id,labels,updated_at").in(
      "contact_id",
      contacts.map((c) => c.id),
    );
  if (conversationError) throw conversationError;
  if ((conversations ?? []).some((c: Row) => !Array.isArray(c.labels))) {
    return "review";
  }

  const providerStates: Array<
    { name: string; token: string; id: string; labels: string[] }
  > = [];
  for (const channel of channels as Row[]) {
    if (!contacts.some((c) => c.channel_id === channel.id)) continue;
    const token = await api.tokenForInstance(String(channel.name));
    if (!token) return "review";
    const catalog = await api.instGet("/labels", token);
    if (!catalog.ok || !Array.isArray(catalog.data)) return "review";
    const matches = (catalog.data as Row[]).filter((l) =>
      normalized(l.name) === "nao confio"
    );
    if (matches.length !== 1 || !matches[0].labelid) return "review";
    const detail = await api.instPost("/chat/details", token, {
      number: attempt.phone,
    });
    if (
      !detail.ok ||
      (!samePhone(attempt.phone, detail.data.wa_chatid) &&
        !samePhone(attempt.phone, detail.data.phone))
    ) return "review";
    providerStates.push({
      name: String(channel.name),
      token,
      id: bare(matches[0].labelid),
      labels: ids(detail.data.wa_label),
    });
  }
  // Snapshot é durável antes de qualquer mudança externa, permitindo auditoria e recuperação.
  const snapshot = {
    contacts,
    conversations: conversations ?? [],
    provider: providerStates.map(({ token: _token, ...rest }) => rest),
  };
  if (!row.release_snapshot) {
    const { data: saved, error: saveError } = await publicTable(
      db,
      "delivery_verification_attempts",
    )
      .update({ release_snapshot: snapshot }).eq("queue_id", row.queue_id).eq(
        "state",
        "reconciling",
      ).is("release_snapshot", null).select("queue_id");
    if (saveError || saved?.length !== 1) {
      throw saveError ?? Error("snapshot não gravado");
    }
  }

  for (const state of providerStates) {
    if (!state.labels.includes(state.id)) continue;
    const removed = await api.instPost("/chat/labels", state.token, {
      number: attempt.phone,
      remove_labelid: state.id,
    });
    if (!removed.ok) throw Error("remoção de etiqueta não confirmada");
    const after = await api.instPost("/chat/details", state.token, {
      number: attempt.phone,
    });
    if (
      !after.ok ||
      (!samePhone(attempt.phone, after.data.wa_chatid) &&
        !samePhone(attempt.phone, after.data.phone))
    ) throw Error("identidade mudou durante atualização");
    const afterIds = ids(after.data.wa_label);
    if (
      afterIds.includes(state.id) ||
      state.labels.some((id) => id !== state.id && !afterIds.includes(id))
    ) throw Error("etiquetas não preservadas");
  }
  for (const conversation of conversations ?? []) {
    if (!conversation.labels.includes("wa:Não confio")) continue;
    await oneUpdate(
      db.from("conversations").update({
        labels: conversation.labels.filter((x: unknown) =>
          x !== "wa:Não confio"
        ),
        updated_at: new Date().toISOString(),
      })
        .eq("id", conversation.id).eq("updated_at", conversation.updated_at),
      "conversa modificada durante revisão",
    );
  }
  for (const contact of held) {
    const attrs = { ...(contact.attributes as Row) };
    delete attrs.delivery_review_hold;
    delete attrs.delivery_review_reason;
    delete attrs.delivery_review_at;
    attrs.delivery_review_released_at = new Date().toISOString();
    attrs.delivery_review_released_reason = "recibo_5895_apos_72h";
    await oneUpdate(
      db.from("contacts").update({
        attributes: attrs,
        updated_at: new Date().toISOString(),
      })
        .eq("id", contact.id).eq("updated_at", contact.updated_at),
      "contato modificado durante revisão",
    );
  }
  return "released";
}

/** Uma rodada pequena e idempotente, apenas após 72h e exclusivamente no 5895. */
export async function reconcileDue5895(
  db: DbClient,
  now = Date.now(),
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const due = new Date(now - 72 * HOUR).toISOString();
  const yesterday = new Date(now - 20 * HOUR).toISOString();
  const stale = new Date(now - 10 * 60_000).toISOString();
  // Uma interrupção deixa o registro em reconciling; após 10 min ele volta para nova conferência.
  const reset = await publicTable(db, "delivery_verification_attempts").update({
    state: "awaiting_receipt",
    updated_at: new Date(now).toISOString(),
  })
    .eq("campaign_id", CAMPAIGN).eq("state", "reconciling").lt(
      "updated_at",
      stale,
    );
  if (reset.error) throw reset.error;
  const { data: rows, error } = await publicTable(
    db,
    "delivery_verification_attempts",
  ).select("*")
    .eq("campaign_id", CAMPAIGN).eq("state", "awaiting_receipt").lte(
      "sent_at",
      due,
    )
    .or(`checked_at.is.null,checked_at.lt.${yesterday}`).order("sent_at").limit(
      5,
    );
  if (error) throw error;
  for (const row of rows ?? []) {
    const claimed = await publicTable(db, "delivery_verification_attempts")
      .update({ state: "reconciling", updated_at: new Date().toISOString() })
      .eq("queue_id", row.queue_id).eq("state", "awaiting_receipt").select(
        "queue_id",
      );
    if (claimed.error) throw claimed.error;
    if (claimed.data?.length !== 1) continue;
    const attempt: VerificationAttempt = {
      queueId: row.queue_id,
      inboxId: row.channel_id,
      phone: row.contact_key,
      providerMessageId: row.provider_message_id,
      sentAt: row.sent_at,
      state: "awaiting_receipt",
    };
    let outcome = "uncertain";
    try {
      outcome = await reconcileVerification(attempt, now, {
        readReceipt: async (a) => {
          const { data: channel, error: channelError } = await db.from(
            "channels",
          ).select("id,name").eq("id", row.channel_id).maybeSingle();
          if (channelError || channel?.name !== "5895") {
            throw channelError ?? Error("canal divergente");
          }
          const token = await tokenForInstance("5895");
          if (!token) throw Error("5895 desconectado");
          const client = await orkesioClientForInstance("5895", token);
          const verified = await client.checkNumber(a.phone);
          if (verified.status !== "available") return null;
          const message = await client.messageById(a.providerMessageId!);
          return receiptFromOrkesio(
            a,
            channel.id,
            message,
            [verified.id, verified.lid].filter((x): x is string => Boolean(x)),
          );
        },
        releaseHold: async (a) => await releaseReview(db, row, a),
        saveOutcome: async (_a, status, receipt) => {
          const result = await publicTable(db, "delivery_verification_attempts")
            .update({
              state: status,
              receipt_status: receipt,
              checked_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq("queue_id", row.queue_id).eq("state", "reconciling").select(
              "queue_id",
            );
          if (result.error) throw result.error;
          return result.data?.length === 1;
        },
      });
    } catch (error) {
      console.error("revisão 72h falhou", String(error).slice(0, 150));
    }
    // Ausência de prova/falha temporária volta à fila de revisão, sem retirar trava.
    if (outcome === "uncertain" || outcome === "not_due") {
      const released = await publicTable(db, "delivery_verification_attempts")
        .update({
          state: "awaiting_receipt",
          checked_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("queue_id", row.queue_id).eq("state", "reconciling");
      if (released.error) throw released.error;
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  return counts;
}
