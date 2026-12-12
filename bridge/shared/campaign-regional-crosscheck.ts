/** Avaliação conservadora de uma leitura completa e atual das duas linhas. */
type Chat = {
  id?: unknown;
  phone?: unknown;
  wa_chatid?: unknown;
  wa_chatlid?: unknown;
  wa_isGroup?: unknown;
};
type Label = { labelid?: unknown; name?: unknown };
const normalizar = (s: unknown) =>
  String(s ?? "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
export function avaliarEtiquetas6836(raw: unknown, catalog: Label[]): string {
  const map = new Map<string, string>();
  for (const l of catalog) {
    const id = String(l.labelid ?? ""), name = String(l.name ?? "");
    if (!id || !name || map.has(id)) return "catalogo_invalido";
    map.set(id, normalizar(name));
  }
  let labels: unknown = raw;
  if (typeof labels === "string") {
    try {
      labels = JSON.parse(labels);
    } catch {
      return "etiquetas_invalidas";
    }
  }
  if (!Array.isArray(labels)) return "etiquetas_invalidas";
  const protectedNames = new Set([
    "pago",
    "nao compra",
    "2027",
    "fornecedor",
    "numero duplicado apagar",
    "juazeiro",
  ]);
  for (const id of labels) {
    const name = map.get(String(id).split(":").at(-1) ?? "");
    if (!name) return "etiqueta_desconhecida";
    if (protectedNames.has(name) || /^589[56]/.test(name)) {
      return "contato_protegido";
    }
  }
  return "sem_etiqueta_de_protecao";
}
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
function aliases(value: unknown): Set<string> {
  const p = digits(value);
  if (!/^55\d{10,11}$/.test(p)) return new Set();
  const s = new Set([p]);
  if (/^55\d{10}$/.test(p)) s.add(p.slice(0, 4) + "9" + p.slice(4));
  else if (/^55\d{2}9\d{8}$/.test(p)) s.add(p.slice(0, 4) + p.slice(5));
  return s;
}
function phones(chat: Chat): Set<string> {
  const result = new Set<string>();
  for (const p of aliases(chat.phone)) result.add(p);
  const jid = String(chat.wa_chatid ?? "");
  if (jid.endsWith("@s.whatsapp.net")) {
    for (const p of aliases(jid.split("@")[0])) {
      result.add(p);
    }
  }
  return result;
}
function lid(chat: Chat): string {
  const raw = String(
    chat.wa_chatlid ||
      (String(chat.wa_chatid ?? "").endsWith("@lid") ? chat.wa_chatid : ""),
  ).toLowerCase();
  return raw.endsWith("@lid") ? raw : "";
}
export function avaliarHistorico5895(
  phone: string,
  own: Chat,
  chats: Chat[],
  knownUnresolved: ReadonlyMap<string, string> = new Map(),
): string {
  const keys = aliases(phone), ownPhones = phones(own), ownLid = lid(own);
  if (
    !keys.size || ![...ownPhones].some((p) => keys.has(p)) || own.wa_isGroup ||
    !ownLid
  ) return "identidade_6836_nao_confirmada";
  let unknown = false;
  for (const chat of chats) {
    const jid = String(chat.wa_chatid ?? "");
    if (chat.wa_isGroup || jid.endsWith("@g.us")) continue;
    // JIDs internacionais válidos fora do Brasil não podem corresponder à base brasileira.
    if (/^(?!55)\d{8,15}@s\.whatsapp\.net$/.test(jid) && !phones(chat).size) continue;
    const matchPhones = phones(chat), matchLid = lid(chat);
    if (
      [...matchPhones].some((p) => keys.has(p)) ||
      (matchLid && matchLid === ownLid)
    ) return "correspondencia_5895";
    // LIDs podem ser diferentes entre contas; sem telefone não se prova ausência.
    const expected = knownUnresolved.get(String(chat.id ?? ""));
    const identifier = String(chat.wa_chatid || chat.wa_chatlid || "");
    if (!matchPhones.size && (!expected || expected !== identifier)) unknown = true;
  }
  return unknown
    ? "identidade_5895_nao_resolvida"
    : "sem_correspondencia_identificada";
}
