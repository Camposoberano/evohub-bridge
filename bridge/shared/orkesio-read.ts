// Cliente de leitura para preparar a migração. Não altera o provedor ativo.
// Autenticação e respostas conforme https://orkesio.com/docs/api/whatsapp-web/.
import { interpretOrkesioSend } from "./orkesio-message.ts";
import { equivalentBrazilianPhoneKeys } from "./phone-keys.ts";
export type OrkesioNumberCheck =
  | { status: "available"; id: string; lid?: string }
  | { status: "unavailable" }
  | { status: "uncertain" };

type ResponseRecord = Record<string, unknown>;

export class OrkesioReadClient {
  private readonly base: string;

  constructor(
    base: string,
    private readonly token: string,
    private readonly inboxId: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    const parsed = new URL(base);
    if (
      parsed.protocol !== "https:" || parsed.username || parsed.password ||
      parsed.search || parsed.hash
    ) {
      throw new Error("URL Orkesio inválida");
    }
    this.base = parsed.toString().replace(/\/+$/, "");
    if (!token.trim()) throw new Error("Token Orkesio ausente");
    if (!inboxId.trim()) throw new Error("Inbox Orkesio ausente");
  }

  private async request(
    path: string,
    method: "GET" | "POST",
    body?: unknown,
  ): Promise<ResponseRecord> {
    const response = await this.fetcher(`${this.base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        token: this.token,
        inboxid: this.inboxId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`Orkesio indisponível (${response.status})`);
    }
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Resposta Orkesio inválida");
    }
    return data as ResponseRecord;
  }

  async inboxStatus(): Promise<ResponseRecord> {
    return await this.request("/inbox/status", "GET");
  }

  async messageById(id: string): Promise<ResponseRecord | null> {
    if (!id.trim()) throw new Error("Identificador da mensagem ausente");
    const data = await this.request(
      `/messages?message_id=${encodeURIComponent(id)}`,
      "GET",
    );
    if (!Array.isArray(data.messages)) {
      throw new Error("Histórico Orkesio inválido");
    }
    const matches = data.messages.filter((item: unknown) =>
      item && typeof item === "object" && (item as ResponseRecord).id === id
    );
    if (matches.length > 1) {
      throw new Error("Identificador de mensagem ambíguo");
    }
    return matches.length ? matches[0] as ResponseRecord : null;
  }

  async blockedContacts(): Promise<string[]> {
    const data = await this.request("/blocks", "GET");
    if (
      !Array.isArray(data.blocks) ||
      !data.blocks.every((item) => typeof item === "string")
    ) {
      throw new Error("Lista de bloqueios Orkesio inválida");
    }
    return data.blocks as string[];
  }

  async checkNumber(number: string): Promise<OrkesioNumberCheck> {
    const data = await this.request("/numbers/check", "POST", {
      numbers: [number],
    });
    if (!Array.isArray(data.results) || data.results.length !== 1) {
      return { status: "uncertain" };
    }
    const result = data.results[0] as ResponseRecord | null;
    if (!result || result.query !== number) {
      return { status: "uncertain" };
    }
    if (result.error) {
      const match = typeof result.error === "string"
        ? /^the number (\d+)@s\.whatsapp\.net is not on WhatsApp$/i.exec(
          result.error.trim(),
        )
        : null;
      if (
        result.on_whatsapp === false && match &&
        equivalentBrazilianPhoneKeys(number).includes(match[1])
      ) {
        return { status: "unavailable" };
      }
      return { status: "uncertain" };
    }
    if (result.on_whatsapp === false) return { status: "unavailable" };
    if (
      result.on_whatsapp === true && typeof result.id === "string" && result.id
    ) {
      return {
        status: "available",
        id: result.id,
        ...(typeof result.lid === "string" && result.lid
          ? { lid: result.lid }
          : {}),
      };
    }
    return { status: "uncertain" };
  }

  // Uma resposta pendente representa aceitação para envio, não entrega. Não repetir
  // automaticamente quando houver falha, timeout ou resposta sem ID/status válido.
  async sendMessage(
    payload: Record<string, unknown>,
  ): Promise<{ id: string; status: string }> {
    const data = await this.request("/messages", "POST", payload);
    const accepted = interpretOrkesioSend(data);
    if (!accepted) {
      throw new Error(
        "Envio Orkesio sem confirmação inequívoca; não reenviar automaticamente",
      );
    }
    return accepted;
  }
}
