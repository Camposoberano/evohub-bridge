import type {
  VerificationAttempt,
  VerificationReceipt,
} from "./delivery-verification-reconcile.ts";

// A inbox é escolhida pelo chamador, nunca pelo conteúdo retornado pelo provedor.
// O LID também precisa vir da verificação atual do mesmo telefone na mesma inbox.
export function receiptFromOrkesio(
  attempt: VerificationAttempt,
  selectedInboxId: string,
  message: Record<string, unknown> | null,
  verifiedChatIds: string[],
): VerificationReceipt | null {
  if (
    !message || !attempt.providerMessageId ||
    selectedInboxId !== attempt.inboxId
  ) return null;
  if (message.id !== attempt.providerMessageId || message.direction !== "out") {
    return null;
  }
  if (
    typeof message.chat_id !== "string" ||
    !verifiedChatIds.includes(message.chat_id)
  ) return null;
  if (typeof message.status !== "string" || !message.status.trim()) return null;
  return {
    messageId: attempt.providerMessageId,
    inboxId: selectedInboxId,
    status: message.status,
    identityConfirmed: true,
  };
}
