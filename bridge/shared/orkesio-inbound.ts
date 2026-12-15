type Row = Record<string, unknown>;
const obj = (v: unknown): Row | null =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Row : null;

export type NativeInteractiveReply = {
  eventId: string;
  inboxId: string;
  inboxName: "5895" | "6836";
  messageId: string;
  chatId: string;
  phone: string;
  kind: "list" | "button";
  optionId: string;
  text: string;
  sentAt: string;
};

/** Interpreta somente eventos nativos bem formados das duas inboxes autorizadas.
 * Autenticação, verificação da identidade da inbox e deduplicação são do chamador. */
export function parseOrkesioInteractiveReply(
  input: unknown,
): NativeInteractiveReply | null {
  const root = obj(input),
    inbox = obj(root?.inbox),
    data = obj(root?.data),
    message = obj(data?.message),
    author = obj(message?.author);
  if (
    root?.type !== "message.received" || typeof root.id !== "string" ||
    !root.id ||
    !inbox || (inbox.name !== "5895" && inbox.name !== "6836") ||
    typeof inbox.id !== "string" || !inbox.id ||
    !message || message.type !== "interactive_reply" ||
    message.direction !== "in" ||
    (message.kind !== "button" && message.kind !== "list") ||
    typeof message.id !== "string" || !message.id ||
    typeof message.chat_id !== "string" || !message.chat_id ||
    typeof message.option_id !== "string" || !message.option_id ||
    typeof message.sent_at !== "string" ||
    !Number.isFinite(Date.parse(message.sent_at))
  ) return null;
  const phone = typeof author?.phone === "string"
    ? author.phone.replace(/\D/g, "")
    : "";
  if (!/^55\d{10,11}$/.test(phone)) return null;
  return {
    eventId: root.id,
    inboxId: inbox.id,
    inboxName: inbox.name,
    messageId: message.id,
    chatId: message.chat_id,
    phone,
    kind: message.kind,
    optionId: message.option_id,
    text: typeof message.text === "string" ? message.text : "",
    sentAt: message.sent_at,
  };
}
