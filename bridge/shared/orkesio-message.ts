// Contratos nativos de /messages. Ainda não ligados ao motor de produção.
import type { HybridMenuButton } from "./hybrid-menu.ts";
import type { HybridListSection } from "./hybrid-list.ts";

type Payload = Record<string, unknown>;
const sync = { async: false };

export function orkesioText(to: string, text: string): Payload {
  return { to, type: "text", text, options: sync };
}

export function orkesioMedia(
  to: string,
  url: string,
  type: "image" | "video" | "audio" | "voice" | "document",
  opts: {
    caption?: string;
    filename?: string;
    trackSource?: string;
    trackId?: string;
  } = {},
): Payload {
  return {
    to,
    type,
    url,
    ...(opts.caption && type !== "voice" ? { text: opts.caption } : {}),
    ...(opts.filename && type === "document"
      ? { filename: opts.filename }
      : {}),
    ...(opts.trackSource ? { track_source: opts.trackSource } : {}),
    ...(opts.trackId ? { track_id: opts.trackId } : {}),
    options: sync,
  };
}

export function orkesioButtons(
  to: string,
  text: string,
  buttons: HybridMenuButton[],
  imageUrl?: string,
): Payload {
  if (!buttons.length || buttons.length > 3) {
    throw new Error("Quantidade inválida de botões");
  }
  return {
    to,
    type: "buttons",
    text,
    ...(imageUrl ? { url: imageUrl } : {}),
    choices: buttons.map(({ id, title }) => ({ id, title })),
    options: sync,
  };
}

export function orkesioList(
  to: string,
  text: string,
  sections: HybridListSection[],
  buttonText: string,
  footer?: string,
): Payload {
  const choices = sections.flatMap((section) =>
    section.rows.map((row) => ({
      id: row.id,
      title: row.title,
      section: section.title,
      ...(row.description ? { description: row.description } : {}),
    }))
  );
  if (!choices.length || sections.some((s) => s.rows.length > 10)) {
    throw new Error("Lista inválida");
  }
  return {
    to,
    type: "list",
    text,
    button_text: buttonText,
    ...(footer ? { footer } : {}),
    choices,
    options: sync,
  };
}

// A aceitação pelo servidor não prova entrega ao aparelho. Resposta incompleta é incerta.
export function interpretOrkesioSend(
  data: unknown,
): { id: string; status: string } | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const row = data as Record<string, unknown>;
  if (
    typeof row.id !== "string" || !row.id.trim() ||
    typeof row.status !== "string"
  ) return null;
  if (
    !["pending", "sent", "delivered", "read", "played"].includes(row.status)
  ) return null;
  return { id: row.id, status: row.status };
}
