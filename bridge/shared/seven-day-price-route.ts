import {
  dispatchSoberanoAction,
  enabledN8nActions,
} from "./n8n-action-router.ts";
import { RESTORED_5895_FUNNEL } from "./funnel-identity.ts";

/** Encaminha a pergunta ao funil aprovado, preservando a fila e a cadência do n8n. */
export async function dispatchSevenDayPrice(
  conversationId: number,
  inboundMessageId?: string,
  deps = { enabled: enabledN8nActions, dispatch: dispatchSoberanoAction },
): Promise<void> {
  if (!deps.enabled().has("preco")) {
    throw new Error("funil de preço n8n indisponível");
  }
  const result = await deps.dispatch({
    request_id: inboundMessageId ??
      `7d-preco:${conversationId}:${crypto.randomUUID()}`,
    source: "intent",
    chatwoot_conversation_id: conversationId,
    action: "preco",
    funnel_version: RESTORED_5895_FUNNEL,
  });
  if (!result.ok) throw new Error(`n8n preço: ${result.error}`);
}
