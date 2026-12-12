/** Classifica a origem sem registrar conteúdo ou credenciais do erro. */
export function inboundErrorReason(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (/n8n/.test(message)) {
    if (/\b404\b|not registered/.test(message)) return "Rota da ação no n8n não encontrada";
    if (/await_response|timeout|timed out/.test(message)) return "Ação do n8n expirou";
    return "Ação do n8n falhou";
  }
  if (/await_response|timeout|timed out/.test(message)) return "Consulta à UAZAPI expirou";
  if (/chatwoot|502|503/.test(message)) return "Chatwoot indisponível";
  if (/token|credencia/.test(message)) return "Credencial da instância indisponível";
  return error instanceof Error ? error.name : "Falha desconhecida";
}
