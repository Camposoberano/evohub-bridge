import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { inboundErrorReason } from "../shared/inbound-error-reason.ts";
Deno.test("erros n8n não são confundidos com falha no Chatwoot ou UAZAPI", () => {
  assertEquals(inboundErrorReason(new Error("n8n preco: n8n HTTP 404")), "Rota da ação no n8n não encontrada");
  assertEquals(inboundErrorReason(new Error("n8n preco: n8n HTTP 503")), "Ação do n8n falhou");
  assertEquals(inboundErrorReason(new Error("n8n preco: timeout")), "Ação do n8n expirou");
  assertEquals(inboundErrorReason(new Error("chatwoot HTTP 503")), "Chatwoot indisponível");
  assertEquals(inboundErrorReason(new Error("uazapi await_response")), "Consulta à UAZAPI expirou");
});
