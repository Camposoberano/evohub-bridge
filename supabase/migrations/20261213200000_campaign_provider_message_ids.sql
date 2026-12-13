-- Associa cada abertura de campanha aos identificadores efetivamente retornados pelo provedor.
alter table public.campaign_queue
  add column if not exists provider_message_ids text[] not null default '{}';
alter table public.campaign_queue
  add column if not exists delivery_audited_at timestamptz;
