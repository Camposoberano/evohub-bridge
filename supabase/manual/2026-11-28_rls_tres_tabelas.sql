-- Fechar 3 tabelas abertas para a chave pública (auditoria 27/11/2026). APLICADO em 28/11/2026 05h19 UTC.
-- Rodar no terminal do Coolify, container supabase-db-*, FORA de 8–20h BRT:
--   psql -U supabase_admin -d postgres -f este_arquivo   (ou colar os comandos)
-- O bridge e o n8n usam a chave de serviço (service_role), que ignora RLS: nada muda para eles.

alter table public.scheduled_messages enable row level security;
alter table public.sales_sequences    enable row level security;
alter table public.funnel_media       enable row level security;

-- Conferir (deve mostrar t nas 3):
select relname, relrowsecurity from pg_class
 where relname in ('scheduled_messages','sales_sequences','funnel_media');

-- DESFAZER, se algo parar:
-- alter table public.scheduled_messages disable row level security;
-- alter table public.sales_sequences    disable row level security;
-- alter table public.funnel_media       disable row level security;
