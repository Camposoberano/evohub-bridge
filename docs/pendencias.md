# O que falta fazer no EvoHub

**Atualizado em 05/12/2026** a partir do topo do [`HANDOFF.md`](../HANDOFF.md), das auditorias de
24 e 27/11 e dos PRs abertos. O que já foi feito está na [linha do tempo](linha-do-tempo.md).
Ao concluir um item, risque aqui e registre na linha do tempo. Estado de produção muda rápido:
confira no banco/serviço antes de agir.

## 1. Depende do dono

- [ ] **Pôr crédito no Gemini (erro 402) e na OpenAI (erro 429).** Sem isso nenhum áudio de cliente
      vira texto (todo áudio cai no aviso `audio-nao-entendido`) e o agente agro falha em áudio e
      parte do chat.
- [ ] **Atender as conversas paradas** listadas no `HANDOFF.md` de 05/12 (pedido pelo catálogo sem
      resposta, cliente que pagou e pede rastreio, pedido de 4 kg com dados, reclamação de
      germinação). Conferir o estado antes.
- [ ] **Reconectar o 6836 oficial** na Meta pelo painel do EVO Hub (token 401 desde 12/11). Enquanto
      isso, preço/vídeo do 7d no 6836 não saem pela rota oficial.
- [ ] **Token social 401** (Mega Sorgo Santa Elisa e sorgo brasileiro), visto em 04/12: reconectar.
- [ ] **Decidir as propostas ainda não aprovadas:** parar o funil de quem pagou, reclamou ou recusou;
      preço em uma mensagem só, com pergunta no fim; lista de retorno com data para quem diz "agora
      não"; alerta no WhatsApp do dono quando a transcrição cair; alerta de lead quente.
- [ ] **PR 49 aberto** (cobertura Instagram do 7d, desligado por padrão): mesclar ou fechar.
- [ ] **Trabalho do Codex (motor de 4 etapas)** só existe no commit local
      `backup/dezembro-wip-20261203`; o repo é público, então só sobe com decisão do dono.

## 2. Campanha e funil (operação)

- [ ] Acompanhar a **campanha de Natal 5895** (`mega-sorgo-5895-dezembro-2026`): até 44/dia,
      07–20h, aberturas até 26/12, reforço até 30/12. Olhar falhas, toques, pedidos de consultor e
      avisos de áudio. Pausar ou mudar só a pedido do dono.
- [ ] Não usar mais a mensagem pronta "Safrinha válida até 30/11" no Chatwoot (apagar ou atualizar).
- [ ] **Peças vencidas do funil 7d** (~550 no alerta) e **sequências 7d antigas em `running`** sem peça
      pendente (excluem ~66 contatos dos públicos): limpar com critério combinado.
- [ ] **11 leads de anúncio sem a 1ª peça** (alerta do watchdog): conferir e matricular à mão se for o caso.
- [ ] Conferir ao vivo o que entrou em 05/12 e ainda não foi visto funcionando: aviso de áudio,
      "como faço pra comprar", "Não quero receber", reforço de 72h, resposta única em "Tirar dúvida".

## 3. Código (bugs conhecidos)

- [ ] Áudio de cliente aparece em dobro no Chatwoot (uazapi + eco oficial).
- [ ] Eco `[unsupported]` ao lado de mensagens com botão (eco interativo da Meta): filtrar no bridge.
- [ ] `due()` do 7d congela a conversa inteira quando uma peça fica `failed`; deveria pular a peça.
- [ ] Preço/vídeo do 7d em `handleMenuClick` vai pela rota oficial; rotear pela uazapi quando o
      oficial está caído.
- [ ] Macro de preço fora do 7d ainda despacha para o n8n desligado (visto só no código).
- [ ] ~40 lugares com `String(e)` em erro do banco; trocar por `describeError` ao mexer em cada um.
- [ ] Envio incerto agora vira `failed` por contato (PR 52); se o número cair de verdade a fila não
      para sozinha. Avaliar um alerta para muitos incertos seguidos.

## 4. Segurança e organização (adiado por decisão do dono)

- [ ] **Repo público.** Para privar: trocar o Git source dos 2 apps no Coolify (SERVIDOR e PAINEL) de
      "Public GitHub" para o GitHub App, fazer um deploy de teste e só então privar. O histórico do
      Git ainda guarda telefones antigos.
- [ ] **Senhas por família de rota** (PR 53) prontas mas não ativadas. Ativar só se o dono pedir;
      passos no `CLAUDE.md`, seção Segurança.
- [ ] **Backup automático do banco sem prova** de que roda: conferir e documentar onde fica.
- [ ] **Sem CI:** os testes (`deno test`) só rodam à mão; 3 testes falham há tempo.
- [ ] `deno.json` com `"lock": false`: dependências do bridge não travadas.
- [ ] `master` (padrão do GitHub) 64 commits atrás do `main`: igualar ou trocar o padrão para `main`.
- [ ] Painel de anúncios (`dist-dashboard/`) sem domínio próprio; `painel.soberano.pro` serve o
      Portainer, não enviar para lá.
- [ ] Landing `/captar`: 0 eventos registrados desde 28/11; conferir quando houver visita real.

## Já resolvido (para não refazer)

- Cadastro público do Supabase fechado (25/11). Conferir: `/auth/v1/settings` → `disable_signup: true`.
- RLS ligado em `scheduled_messages`, `sales_sequences` e `funnel_media` (28/11); SQL em
  [`supabase/manual/2026-11-28_rls_tres_tabelas.sql`](../supabase/manual/2026-11-28_rls_tres_tabelas.sql).
- Envio incerto não pausa mais a campanha inteira (PR 52).
- Oferta Black Friday vencida retirada do código e do fluxo das campanhas (04/12).
