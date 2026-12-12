import { instGet, instPost } from "./uazapi.ts";
import type { HybridRoute } from "./hybrid.ts";

/** Acrescenta a etiqueta sem substituir as demais e confirma no chat. */
export async function marcarNumeroSemWhatsapp(route: HybridRoute, phone: string, api = { get: instGet, post: instPost }): Promise<void> {
  const catalog = await api.get("/labels", route.token);
  if (!catalog.ok || !Array.isArray(catalog.data)) throw Error("catálogo de etiquetas indisponível");
  const matches = catalog.data.filter((x: Record<string, unknown>) => String(x.name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase() === "nao compra");
  if (matches.length !== 1 || !matches[0].labelid) throw Error("etiqueta não compra ausente ou ambígua");
  const id = String(matches[0].labelid).split(":").at(-1)!;
  const result = await api.post("/chat/labels", route.token, { number: phone, add_labelid: id });
  if (!result.ok) throw Error("não foi possível aplicar etiqueta não compra");
  const detail = await api.post("/chat/details", route.token, { number: phone });
  if (!detail.ok) throw Error("não foi possível conferir etiqueta não compra");
  let labels: unknown = detail.data.wa_label;
  if (typeof labels === "string") { try { labels = JSON.parse(labels); } catch { throw Error("etiquetas inválidas"); } }
  if (!Array.isArray(labels) || !labels.some((x) => String(x).split(":").at(-1) === id)) throw Error("etiqueta não compra não confirmada");
}
