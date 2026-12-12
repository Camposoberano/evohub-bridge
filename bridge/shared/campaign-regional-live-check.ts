import {
  avaliarEtiquetas6836,
  avaliarHistorico5895,
} from "./campaign-regional-crosscheck.ts";
import { instGet, instPost, listInstances } from "./uazapi.ts";
import { validarClassificacaoRegional } from "./campaign-regional-classification.ts";

type Json = Record<string, unknown>;
type Response = { ok: boolean; data: Json; status?: number };
type Instance = { name: string; status: string; token: string };
export type CrosscheckApi = {
  list: () => Promise<Instance[]>;
  post: (path: string, token: string, body: unknown) => Promise<Response>;
  get: (path: string, token: string) => Promise<Response>;
};

/** Consulta sem cache; qualquer identidade não resolvida mantém o envio suspenso. */
export async function conferir5895AntesDoEnvio(
  phone: string,
  api: CrosscheckApi = { list: listInstances, post: instPost, get: instGet },
  expected?: { region: string; age: string },
  knownUnresolved: ReadonlyMap<string, string> = new Map(),
  historical: ReadonlyMap<string, string> = new Map(),
): Promise<string> {
  const instances = await api.list();
  const select = (name: string) => {
    const matching = instances.filter((i) =>
      i.name === name && i.status === "connected" && i.token
    );
    if (matching.length !== 1) {
      throw new Error(`instância ${name} indisponível ou ambígua`);
    }
    return matching[0].token;
  };
  const ownToken = select("6836"), otherToken = select("5895");
  const ownResponse = await api.post("/chat/details", ownToken, {
    number: phone,
  });
  if (
    !ownResponse.ok || !ownResponse.data || typeof ownResponse.data !== "object"
  ) {
    throw new Error("identidade do contato no 6836 indisponível");
  }
  if (expected && !validarClassificacaoRegional(phone, ownResponse.data.wa_lastMsgTimestamp, expected.region, expected.age, Date.now())) return "classificacao_desatualizada";
  const labels = await api.get("/labels", ownToken);
  if (!labels.ok || !Array.isArray(labels.data)) {
    throw new Error("catálogo de etiquetas indisponível");
  }
  const labelStatus = avaliarEtiquetas6836(
    ownResponse.data.wa_label,
    labels.data,
  );
  if (labelStatus !== "sem_etiqueta_de_protecao") return labelStatus;
  const chats: Json[] = [];
  const ids = new Set<string>();
  let offset = 0, total: number | null = null;
  for (let pageNumber = 0; pageNumber < 200; pageNumber++) {
    const response = await api.post("/chat/find", otherToken, {
      limit: 500,
      offset,
    });
    if (!response.ok || !Array.isArray(response.data?.chats)) {
      throw new Error("consulta do 5895 indisponível");
    }
    const pagination = response.data.pagination as Json | undefined;
    const count = Number(pagination?.totalRecords);
    if (
      pagination?.offset !== offset || !Number.isInteger(count) || count < 0 ||
      (total !== null && total !== count)
    ) {
      throw new Error("paginação do 5895 incompleta ou alterada");
    }
    total = count;
    for (const row of response.data.chats as Json[]) {
      const id = String(row.id ?? "");
      if (!id || ids.has(id)) {
        throw new Error("identificador de conversa 5895 ausente ou duplicado");
      }
      ids.add(id);
      chats.push(row);
    }
    if (pagination?.hasMore === false) {
      if (chats.length !== total) throw new Error("conversas 5895 incompletas");
      // A listagem pode omitir telefones que aparecem nos detalhes. Só aceita
      // o número quando o detalhe pertence exatamente ao mesmo chat e não é LID.
      for (let i = 0; i < chats.length; i++) {
        const chat = chats[i];
        const jid = String(chat.wa_chatid ?? "");
        const phone = String(chat.phone ?? "").replace(/\D/g, "");
        if (
          chat.wa_isGroup || jid.endsWith("@g.us") || /^(?!55)\d{8,15}@s\.whatsapp\.net$/.test(jid) ||
          /^55\d{10,11}$/.test(phone) ||
          /^55\d{10,11}@s\.whatsapp\.net$/.test(jid)
        ) continue;
        const confirmed = historical.get(String(chat.id ?? ""));
        if (confirmed) { chats[i] = { ...chat, phone: confirmed }; continue; }
        const identifier = jid || String(chat.wa_chatlid ?? "");
        if (!identifier) continue;
        if (knownUnresolved.get(String(chat.id ?? "")) === identifier) continue;
        let detail: Response | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          detail = await api.post("/chat/details", otherToken, { number: identifier });
          if (detail.status !== 429) break;
          await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
        }
        if (!detail?.ok) {
          throw new Error("detalhes de identidade 5895 indisponíveis");
        }
        const resolved = String(detail.data.phone ?? "").replace(/\D/g, "");
        const lidDigits = jid.endsWith("@lid")
          ? jid.split("@")[0].replace(/\D/g, "")
          : "";
        if (
          String(detail.data.id ?? "") === String(chat.id) &&
          /^55\d{10,11}$/.test(resolved) && resolved !== lidDigits
        ) {
          chats[i] = { ...chat, phone: resolved };
        }
      }
      for (const [id, confirmed] of historical) {
        chats.push({ id: `historico-confirmado:${id}`, phone: confirmed, wa_chatid: `${confirmed}@s.whatsapp.net` });
      }
      return avaliarHistorico5895(phone, ownResponse.data, chats, knownUnresolved);
    }
    const next = pagination?.nextOffset;
    if (
      pagination?.hasMore !== true || typeof next !== "number" ||
      !Number.isInteger(next) || next <= offset
    ) throw new Error("próxima página 5895 inválida");
    offset = next;
  }
  throw new Error("limite de páginas do 5895 atingido");
}
