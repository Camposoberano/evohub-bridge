# Integração dos rascunhos regionais — plano

**Objetivo:** tornar os 12 rascunhos consultáveis pelo motor de campanhas, sem enfileirar ou enviar.

**Arquitetura:** tabela privada de rascunhos, operação autenticada no handler, fluxo com abertura e espera; fila, histórico de 5895 e cota permanecem separados e protegidos.

1. Auditar identidades 5895 por telefone/LID e dados de conversas; manter inconclusivos em espera.
2. Criar migração para tabela de rascunhos com estado restrito a `draft`, RLS e acesso de serviço, sem dados pessoais.
3. Implementar a leitura autenticada pelo handler; testar caminho feliz e falhas sem afetar campanhas já existentes.
4. Validar 12 textos e fluxos; testar que nada entra na fila.
5. Publicar, inserir 12 rascunhos idempotentemente e verificar contagens, permissões e fila; não ativar e não enviar. Registrar pendências da checagem de 5895.
