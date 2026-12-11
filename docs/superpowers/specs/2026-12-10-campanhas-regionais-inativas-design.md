# Rascunhos regionais seguros do 6836

O usuário aprovou registrar 12 campanhas por mês e região como rascunhos inativos, sem disparo, mantendo a cota conjunta de 50 no 6836 e exigindo conferência do 5895 antes de qualquer envio.

Guardar os rascunhos em uma tabela própria, sem números de telefone e sem escrever `campaigns.json` nem `campaign_queue`; o estado suportado nesta etapa é apenas `draft`. O handler autenticado de campanhas lista os rascunhos, com identificador, mês, região, fluxo e limites, sem modificar o comportamento das campanhas existentes. Os textos e os fluxos são os 12 aprovados e validados localmente. As cinco faixas de atividade permanecem nas listas privadas atualizadas; os contatos não são congelados como fila nem repetidos entre meses.

Não implementar acionamento ou ativação enquanto não houver verificação segura, imediata e abrangente do histórico e das identidades do 5895. Falhas, ausência de identidade, rótulos e retornos ambíguos mantêm o contato suspenso. O limite por linha implantado não é substituído ou enfraquecido. Nenhuma mensagem será enviada nesta etapa.

Proteção: tabela com RLS, privilégios apenas para service_role e restrição de status; falhas na leitura dos rascunhos devem ser informadas ao chamador da operação específica, sem derrubar a consulta de status existente. Testar os 12 fluxos, a imutabilidade da fila, autenticação e privilégios; aplicar migração sem usar um arquivo de estado compartilhado.
