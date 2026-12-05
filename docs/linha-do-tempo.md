# Linha do tempo do EvoHub

**Recorte:** `main` até `182cbc8` (PR 64, 05/12/2026), mais o que ficou registrado no `HANDOFF.md`,
no `CLAUDE.md` e nas auditorias de novembro. Datas em horário de Brasília/Fortaleza (UTC−3).
"Mesclado" quer dizer que entrou no `main`; "no ar" só quando o deploy foi conferido na época.
O que ainda falta fazer está em [`pendencias.md`](pendencias.md).

## Resumo por mês

| Período | O que aconteceu |
|---|---|
| Julho/2026 | Nasce a ponte EVO Hub ↔ Chatwoot ↔ Supabase; migração para a VPS Oracle; caixa 5895 recriada; operação de Facebook/Instagram. Ver [`docs/historico/`](historico/), [handoff de operação](HANDOFF-OPERACAO-2026-07-21.md), [handoff social](HANDOFF-SOCIAL-2026-07-21.md). |
| Agosto/2026 | Motor de fluxo (posição, ramificação, timeout); recuperação de clientes; campanha Sul Grupo A no 5895. Ver [motor de fluxo](motor-de-fluxo.md), [recuperação](RECUPERACAO-DE-CLIENTES.md). |
| Setembro/2026 | Backup e retenção de dados; Instagram da conta 4; campanhas 5895 Sudeste e 6836 Sul; mensageria híbrida (uazapi + oficial); isca em PDF. Ver [estratégia Sul](estrategia-disparo-sul.md), [auditoria híbrida](auditoria-mensageria-hibrida-e-replicacao.md). |
| 01–22/10 | Funil comercial do 5895 restaurado; recibos de vídeo; Embrapa/PDF; recuperação de entradas Instagram e uazapi; abridor por template oficial; rotação de disparos entre 5895, 0595 e 6836 (PRs 19–32). Detalhe na tabela de outubro abaixo. |
| 23/10–02/11 | Fase de estancar alertas e loops: n8n "200 vazio", watchdog anti-ping, fila do funil travada na cabeça, eco de deleção em loop, VPS sem CPU, bot agro (fazer.ai) no ar. |
| 03–16/11 | Funil de 7 dias do Mega Sorgo (ensaio, consentimento de vídeo, fotos reais) e go-live geral; Black Friday; janela do funil 07–20h; port do SECAP (fluxo visual, públicos, contatos). |
| 17–24/11 | Ajustes do 7d (perguntas, macros, preço por pacote no 6836), funil antigo desligado, campanha de 120 dias no 5895. |
| 25–28/11 | Organização e segurança: cadastro do Supabase fechado, Next atualizado, envio incerto deixa de pausar a campanha, senhas por família (não ativadas), auditoria e RLS nas 3 tabelas abertas, medição da landing. |
| 01–05/12 | Campanha de Natal no 5895, botões e preço corrigidos, oferta Black Friday vencida retirada, aviso de áudio não entendido. |

## Outubro (até 22/10)

| Data | O que | Fonte |
|---|---|---|
| 05–13/10 | Funil comercial, recuperação do 5895 e recibos de vídeo. | [Planos](superpowers/plans/), [restauração 5895](restauracao-funil-5895-execucao-2026-10-09.md), PR 19 |
| 14/10 | Retomada Embrapa e PDFs diferidos. | PRs 20, 21 |
| 16/10 | Entrada Instagram recuperada; reparo de contato excluído no Chatwoot. | PRs 22, 23 |
| 17/10 | Entradas uazapi atrasadas recuperadas; deploy conferido às 18h21. | PRs 24, 25 |
| 18/10 | Incidentes do 5895 deduplicados; auditoria diária de mensagens. | PR 26 |
| 20/10 | Template oficial como abridor de campanha fria; qualificação depois do vídeo. | `36ade17`, `36669d0`, `d307d05` |
| 21/10 | Monitor de reativação; paginação da campanha de botões; rodízio diário 5895/0595/6836; respostas interativas do 0595 recuperadas. | `dccb5ad`, PRs 29–32 |
| 22/10 | Falha transitória de preflight deixa de pausar a campanha inteira; lista por contato em `/reativacao`. | `92a449f`, `9ef2549`, `08c6e5c` |

## De 23/10 a 05/12

| Data | O que mudou | Commit / PR |
|---|---|---|
| 23/10 | Mapa da arquitetura, funções, comandos e primeira linha do tempo. | PR 33 |
| 24/10 | Entrada uazapi passa a casar canal pelo `owner` (o 0595 perdia mensagens); alerta `canal_nao_cadastrado` só para instâncias nossas. | `ca85ea2` |
| 24/10 | Webhook n8n que responde 2xx vazio passa a contar como despachado (comandos travavam). | `f2ed2af` |
| 24/10 | Limpeza da tabela `events` em lotes (o DELETE único estourava o tempo). | migration 0018 |
| 25/10 | Watchdog de entrada só alerta depois de 8 min (eram ~11 avisos falsos por noite). | `4000d77` |
| 25/10 | Relatório de preço entregue corrigido; caminho uazapi passa a registrar intenção comercial no funil. | `dd8fc5e`, `937f019` |
| 26/10 | Preço sem número no automático; lead que insiste vai direto para o Cícero. | `d746e8a` |
| 26/10 | Fila do funil não trava mais na cabeça (peça segurada empurra o horário); peça pendente com mais de 3 dias sai da fila. | `ef6a517`, `4bb21f9` |
| 28/10 | Teto diário próprio de cada campanha no rodízio; continuação agendada para vídeo de campanha. | PRs 34, 37 |
| 28–29/10 | Bot agro (fazer.ai) ligado no texto livre do funil, em instalação própria no soberano.pro. Go-live 29/10. | PRs 35, 36, 40 |
| 29/10 | Alerta de VPS do Grafana vira WhatsApp; fim do loop de eco de mensagem já entregue. | PRs 38, 39 |
| 30/10 | Filtro de etiquetas do Chatwoot em 1 condição (timeouts 500); aviso de deleção/edição/reação do aparelho não é reenviado (loop de 103 "Mensagem deletada"). Índice em `events.received_at`. | `095c415`, `a31803d` |
| 01/11 | Intenção adiada e velha não trava mais a fila do funil. | PR 42 |
| 02/11 | `page_id`/`ig_id` corrigidos sempre que o Hub diz outro valor; mídia incerta do 5895 expira em 72h; monitor de alertas roda mesmo com os loops pausados; erros do banco mostram a causa real; plano de migração para o n8n (Fase 0 feita); 0595 parado de verdade (o culpado era o auto-vídeo). | `dcc50f1`, `dfc7b93`, `76bc190`, `a561dfa`, `d57a451` |
| 03/11 | Webhooks novos do EVO Hub vinculados ao canal certo. | PRs 43, 44 |
| 04–05/11 | Parar a sequência de preço por conversa; polling social limitado por atividade; criação de conversa serializada por contato. | `c5f0fd2`, `5b053a1`, `f4a215b` |
| 07–09/11 | Funil de 7 dias do Mega Sorgo: desenho, ensaio isolado, consentimento antes do vídeo, áudio do Cícero na abertura, fotos reais, cadência real separada da acelerada. | `2a102df` … `d3126df` |
| 11/11 | Pedido de consentimento depois do PDF da Embrapa. | PR 45 |
| 12/11 | Black Friday despachada pela fila da VPS, com artes em rodízio. | `1050f15`, `3e45768` |
| 14–15/11 | Janela do funil 08–20h, depois 07h; blindagem contra modo turbo; vídeos e imagens temáticos no 7d. | PR 47, `41a7326`, `e8fdaac` |
| 15/11 | Port do SECAP, fases 1 a 4c: motor de fluxo de 8 nós, construtor visual, Públicos, verificação de WhatsApp, reconcile de contatos, prioridade por SLA. | PR 48, [runbook](RUNBOOK-DEPLOY-PORT-SECAP.md) |
| 16/11 | 7d no ar para todo lead novo do 5895 e 6836; abertura sai na hora; bot calado em lead do 7d. | `066915b`, `98928b7`, `4df7e75` |
| 17–18/11 | `/ai-gate` libera por padrão (só bloqueia bot desligado e 7d); clique de menu não repete mensagens antigas no 7d. | `a64b533`, `3860340` |
| 19/11 | Funil antigo desligado (o 7d é o único); pergunta não atropela o funil; oferta Black Friday só para lead que veio dela; macros do 5895/6836 apontam para o 7d. | `cc7044f`, `27e8671`, `b3816fb` |
| 20/11 | Black Friday 5895 termina (629 enviados). | registro no `HANDOFF.md` |
| 22/11 | Sem reenvio ambíguo no Chatwoot; entrada simultânea Meta + uazapi deduplicada; preço do 6836 em 4 cartões de pacote pela rota conectada; ordem do 7d preservada. | `7e9d5a2` … `7abbcc6` |
| 23–24/11 | Campanha de 120 dias no 5895 (rampa diária, fim em 06/12); pollers do Chatwoot afrouxados; imagens da Black Friday espelhadas no Chatwoot. | `10fdcfb`, `16d0d18`, `cbb3830` |
| 24/11 | Auditoria: repo público, `main` à frente do `master`, cadastro do Supabase aberto com autoconfirmação. | memória do projeto |
| 25/11 | **Cadastro do Supabase fechado** (`DISABLE_SIGNUP=true`), contas de teste apagadas, `minio-createbucket` removido. Docs organizados; Next 14.2.35 no painel. | PRs 50, 51 |
| 25/11 | Envio incerto de campanha fecha só aquele contato; a campanha segue. No ar 26/11. | PR 52 |
| 26/11 | Senha por família de rota (envio, manutenção) pronta no código, **não ativada** por decisão do dono. | PRs 53, 54 |
| 26/11 | Telefones de clientes em testes trocados por fictícios. | PR 55 |
| 27/11 | Auditoria só leitura: 3 tabelas (`scheduled_messages`, `sales_sequences`, `funnel_media`) legíveis com a chave pública. | relatório da auditoria |
| 28/11 | **RLS ligado nas 3 tabelas** (05h19 UTC, com OK do dono). Funil seguiu normal (496 peças enviadas depois). | [`supabase/manual/2026-11-28_rls_tres_tabelas.sql`](../supabase/manual/2026-11-28_rls_tres_tabelas.sql) |
| 28/11 | Medição da landing `/captar` e classificação comercial das conversas (UF, objetivo, resultado). | `f0806ad` |
| 01/12 | Conteúdo aprovado do 7d preservado. | `9975224` |
| 03/12 | Título do botão uazapi preservado; disparo de dezembro pela fila atual, com ensaio no número de teste. | PRs 56, 57 |
| 04/12 | **Campanha de Natal no 5895** (1.256 na fila; 1º envio 05/12 a partir das 07h); toque com só o título do botão segue o ramo certo; botão da campanha não aciona o menu antigo; oferta Black Friday vencida retirada do pedido de preço. Fluxo das campanhas BF e 120d arquivado na configuração. | PRs 58–62 |
| 05/12 | Áudio não transcrito vira nota privada + etiqueta `audio-nao-entendido`; "como faço pra comprar" conta como pedido de preço. SERVIDOR no ar em `4be027e` às 00h42. | PRs 63, 64 |

## Como atualizar

Para cada mudança registre data, commit/PR, o efeito e se o deploy foi conferido. Não chame de
"no ar" o que só foi mesclado. O estado do dia continua no topo do [`HANDOFF.md`](../HANDOFF.md);
esta página guarda o resumo, e [`pendencias.md`](pendencias.md) a lista do que falta.
