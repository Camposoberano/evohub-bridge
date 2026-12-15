import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { releaseReview } from "../shared/delivery-verification-runtime.ts";
import type { DbClient } from "../shared/supabase.ts";

const phone = "5585999999999";
const attempt = {
  queueId: "q",
  inboxId: "c",
  phone,
  providerMessageId: "m",
  sentAt: "2026-12-14T00:00:00Z",
  state: "awaiting_receipt",
};
function fixture() {
  const tables: Record<string, any[]> = {
    channels: [{ id: "c", name: "5895", type: "whatsapp" }],
    contacts: [{
      id: "p",
      channel_id: "c",
      phone,
      external_contact_id: phone,
      updated_at: "v1",
      attributes: {
        delivery_review_hold: true,
        delivery_review_reason: "sem_recibo_60_dias",
        other: "kept",
      },
    }],
    conversations: [{
      id: "v",
      contact_id: "p",
      updated_at: "v1",
      labels: ["wa:Não confio", "wa:Sul"],
    }],
    delivery_verification_attempts: [{
      queue_id: "q",
      channel_id: "c",
      state: "reconciling",
      release_snapshot: null,
    }],
  };
  const db = {
    from(table: string) {
      let rows = tables[table], patch: any;
      const q: any = {
        select() {
          return q;
        },
        update(v: any) {
          patch = v;
          return q;
        },
        eq(k: string, v: any) {
          rows = rows.filter((x) => x[k] === v);
          return q;
        },
        is(k: string, v: any) {
          rows = rows.filter((x) => x[k] === v);
          return q;
        },
        in(k: string, v: any[]) {
          rows = rows.filter((x) => v.includes(x[k]));
          return q;
        },
        then(resolve: (x: any) => void) {
          if (patch) {
            rows.forEach((x) => Object.assign(x, structuredClone(patch)));
          }
          resolve({ data: structuredClone(rows), error: null });
        },
      };
      return q;
    },
    schema() {
      return { from: db.from };
    },
  } as unknown as DbClient;
  let providerLabels = ["x", "sul"];
  let failRemove = false;
  const api: any = {
    findContacts: async () => structuredClone(tables.contacts),
    tokenForInstance: async () => "t",
    instGet: async () => ({
      ok: true,
      data: [{ name: "Não confio", labelid: "x" }],
    }),
    instPost: async (path: string) => {
      if (path === "/chat/labels") {
        if (failRemove) return { ok: false };
        providerLabels = providerLabels.filter((x) => x !== "x");
      }
      return {
        ok: true,
        data: {
          wa_chatid: phone + "@s.whatsapp.net",
          wa_label: [...providerLabels],
        },
      };
    },
  };
  return {
    tables,
    db,
    api,
    labels: () => providerLabels,
    fail: (v: boolean) => {
      failRemove = v;
    },
  };
}

Deno.test("liberação comprovada preserva as demais etiquetas e atributos", async () => {
  const f = fixture();
  assertEquals(
    await releaseReview(
      f.db,
      f.tables.delivery_verification_attempts[0],
      attempt,
      f.api,
    ),
    "released",
  );
  assertEquals(f.labels(), ["sul"]);
  assertEquals(f.tables.conversations[0].labels, ["wa:Sul"]);
  assertEquals(f.tables.contacts[0].attributes.other, "kept");
  assertEquals(f.tables.contacts[0].attributes.delivery_review_hold, undefined);
  assertEquals(
    Boolean(f.tables.delivery_verification_attempts[0].release_snapshot),
    true,
  );
});
Deno.test("falha na etiqueta mantém trava e permite repetição segura", async () => {
  const f = fixture();
  f.fail(true);
  let threw = false;
  try {
    await releaseReview(
      f.db,
      f.tables.delivery_verification_attempts[0],
      attempt,
      f.api,
    );
  } catch {
    threw = true;
  }
  assertEquals(threw, true);
  assertEquals(f.tables.contacts[0].attributes.delivery_review_hold, true);
  f.fail(false);
  assertEquals(
    await releaseReview(
      f.db,
      f.tables.delivery_verification_attempts[0],
      attempt,
      f.api,
    ),
    "released",
  );
  assertEquals(f.labels(), ["sul"]);
});
Deno.test("outra razão de bloqueio não é removida", async () => {
  const f = fixture();
  f.tables.contacts[0].attributes.delivery_review_reason = "outra";
  assertEquals(
    await releaseReview(
      f.db,
      f.tables.delivery_verification_attempts[0],
      attempt,
      f.api,
    ),
    "review",
  );
  assertEquals(f.labels(), ["x", "sul"]);
});
