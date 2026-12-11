import {
  avaliarEtiquetas6836,
  avaliarHistorico5895,
} from "./campaign-regional-crosscheck.ts";
import { instGet, instPost, listInstances } from "./uazapi.ts";

type Json = Record<string, unknown>;
type Response = { ok: boolean; data: Json };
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
      return avaliarHistorico5895(phone, ownResponse.data, chats);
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
