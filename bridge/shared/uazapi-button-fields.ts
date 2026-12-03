type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

/** Read the fields emitted for a UAZAPI template-button reply. */
export function uazapiButtonFields(message: Json): { id: string | null; title: string | null } {
  const content = object(message.content);
  return { id: text(message.buttonOrListid) || text(content.selectedID) || null, title: text(content.selectedDisplayText) || null };
}
