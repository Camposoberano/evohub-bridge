import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  deliveryVerificationState,
  eligibleForVerification,
} from "../shared/delivery-verification-policy.ts";
import { travaEntregaImpedeTentativa } from "../shared/campaign-preflight.ts";

Deno.test("exceção é restrita à causa de revisão autorizada", () => {
  assertEquals(
    travaEntregaImpedeTentativa({
      delivery_review_hold: true,
      delivery_review_reason: "sem_recibo_60_dias",
    }, true),
    false,
  );
  assertEquals(
    travaEntregaImpedeTentativa({
      delivery_review_hold: true,
      delivery_review_reason: "sem_recibo_60_dias",
    }, false),
    true,
  );
  assertEquals(
    travaEntregaImpedeTentativa({
      delivery_review_hold: true,
      delivery_review_reason: "outro_motivo",
    }, true),
    true,
  );
  assertEquals(
    travaEntregaImpedeTentativa({ delivery_review_hold: true }, true),
    true,
  );
});
Deno.test("comprovante, janela de 72 horas e incerteza são distintos", () => {
  const sentAt = "2026-12-14T12:00:00Z",
    at = Date.parse(sentAt),
    base = { providerMessageId: "id", sentAt };
  assertEquals(
    deliveryVerificationState({ ...base, receipt: "read", now: at + 1000 }),
    "delivered",
  );
  assertEquals(
    deliveryVerificationState({
      ...base,
      receipt: "sent",
      now: at + 72 * 3600000 - 1,
    }),
    "awaiting_receipt",
  );
  assertEquals(
    deliveryVerificationState({
      ...base,
      receipt: "sent",
      now: at + 72 * 3600000,
    }),
    "manual_review",
  );
  assertEquals(
    deliveryVerificationState({
      ...base,
      providerMessageId: null,
      receipt: "read",
      now: at + 1000,
    }),
    "uncertain",
  );
  assertEquals(
    deliveryVerificationState({ ...base, receipt: "failed", now: at + 1000 }),
    "uncertain",
  );
});
Deno.test("exceção não ultrapassa bloqueios ou uma tentativa prévia", () => {
  const base = {
    explicitlyApproved: true,
    reviewHold: true,
    previousAttempt: false,
    paid: false,
    noPurchase: false,
    optedOut: false,
    blocked: false,
    whatsapp: "available" as const,
  };
  assertEquals(eligibleForVerification(base), true);
  for (
    const k of [
      "previousAttempt",
      "paid",
      "noPurchase",
      "optedOut",
      "blocked",
    ] as const
  ) assertEquals(eligibleForVerification({ ...base, [k]: true }), false);
  assertEquals(
    eligibleForVerification({ ...base, whatsapp: "uncertain" }),
    false,
  );
});
