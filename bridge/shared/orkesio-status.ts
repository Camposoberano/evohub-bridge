// Normalização pura; não autentica o webhook e não grava eventos.
type Row = Record<string, unknown>;
export type OrkesioStatusEvent = {
  eventId: string;
  inboxId: string;
  status: string;
  at: string;
  messageIds: string[];
};

export function parseOrkesioStatus(value: unknown): OrkesioStatusEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const root = value as Row,
    inbox = root.inbox as Row | null,
    data = root.data as Row | null;
  if (
    root.type !== "message.status" || typeof root.id !== "string" || !root.id ||
    !inbox || typeof inbox.id !== "string" || !inbox.id || !data ||
    typeof data.status !== "string" ||
    !["sent", "delivered", "read", "played", "failed"].includes(data.status) ||
    typeof data.at !== "string" || !Number.isFinite(Date.parse(data.at)) ||
    !Array.isArray(data.messages) || !data.messages.length
  ) return null;
  const ids = data.messages.map((
    m: unknown,
  ) => (m && typeof m === "object" ? (m as Row).id : null));
  if (!ids.every((id: unknown) => typeof id === "string" && id.length > 0)) {
    return null;
  }
  return {
    eventId: root.id,
    inboxId: inbox.id,
    status: data.status,
    at: data.at,
    messageIds: [...new Set(ids as string[])],
  };
}
