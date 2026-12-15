import { deliveryVerificationState } from "./delivery-verification-policy.ts";

export type VerificationAttempt = {
  queueId: string;
  inboxId: string;
  phone: string;
  providerMessageId: string | null;
  sentAt: string | null;
  state: string;
};
export type VerificationReceipt = {
  messageId: string;
  inboxId: string;
  status: string;
  identityConfirmed: boolean;
};
export type ReconcileDependencies = {
  readReceipt: (
    attempt: VerificationAttempt,
  ) => Promise<VerificationReceipt | null>;
  // Deve reler identidade, proteções e etiquetas; sucesso só após confirmar a remoção.
  releaseHold: (attempt: VerificationAttempt) => Promise<"released" | "review">;
  // Escrita condicional em awaiting_receipt, com auditoria e repetição idempotente.
  saveOutcome: (
    attempt: VerificationAttempt,
    status: "delivered" | "manual_review" | "uncertain",
    receipt: string | null,
  ) => Promise<boolean>;
};

export async function reconcileVerification(
  attempt: VerificationAttempt,
  now: number,
  deps: ReconcileDependencies,
): Promise<
  "not_due" | "delivered" | "manual_review" | "uncertain" | "unchanged"
> {
  if (attempt.state !== "awaiting_receipt") return "unchanged";
  const sent = Date.parse(attempt.sentAt ?? "");
  if (!attempt.providerMessageId || !Number.isFinite(sent) || sent > now) {
    await deps.saveOutcome(attempt, "uncertain", null);
    return "uncertain";
  }
  if (now - sent < 72 * 60 * 60 * 1000) return "not_due";
  let receipt: VerificationReceipt | null;
  try {
    receipt = await deps.readReceipt(attempt);
  } catch {
    return "uncertain";
  }
  if (
    !receipt || receipt.messageId !== attempt.providerMessageId ||
    receipt.inboxId !== attempt.inboxId || !receipt.identityConfirmed
  ) {
    return "uncertain";
  }
  const state = deliveryVerificationState({
    providerMessageId: attempt.providerMessageId,
    sentAt: attempt.sentAt,
    receipt: receipt.status,
    now,
  });
  if (state === "delivered") {
    const release = await deps.releaseHold(attempt);
    if (release !== "released") return "uncertain";
    return await deps.saveOutcome(attempt, "delivered", receipt.status)
      ? "delivered"
      : "unchanged";
  }
  if (state === "manual_review") {
    return await deps.saveOutcome(attempt, "manual_review", receipt.status)
      ? "manual_review"
      : "unchanged";
  }
  await deps.saveOutcome(attempt, "uncertain", receipt.status);
  return "uncertain";
}
