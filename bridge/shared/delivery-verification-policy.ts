// Política pura da tentativa autorizada; ainda não conectada ao motor.
const HOURS_72 = 72 * 60 * 60 * 1000;
export type VerificationStatus =
  | "awaiting_receipt"
  | "delivered"
  | "manual_review"
  | "uncertain";

export function deliveryVerificationState(input: {
  providerMessageId?: string | null;
  sentAt?: string | null;
  receipt?: string | null;
  now: number;
}): VerificationStatus {
  if (!input.providerMessageId?.trim() || !input.sentAt) return "uncertain";
  const sent = Date.parse(input.sentAt);
  if (!Number.isFinite(sent) || sent > input.now) return "uncertain";
  const receipt = input.receipt?.toLowerCase();
  if (["delivered", "read", "played"].includes(receipt ?? "")) {
    return "delivered";
  }
  if (
    receipt !== "sent" && receipt !== "pending" && receipt !== "queued" &&
    receipt !== undefined && receipt !== null
  ) return "uncertain";
  return input.now - sent >= HOURS_72 ? "manual_review" : "awaiting_receipt";
}

export function eligibleForVerification(input: {
  explicitlyApproved: boolean;
  reviewHold: boolean;
  previousAttempt: boolean;
  paid: boolean;
  noPurchase: boolean;
  optedOut: boolean;
  blocked: boolean;
  whatsapp: "available" | "unavailable" | "uncertain";
}): boolean {
  return input.explicitlyApproved && input.reviewHold &&
    !input.previousAttempt &&
    !input.paid && !input.noPurchase && !input.optedOut && !input.blocked &&
    input.whatsapp === "available";
}
