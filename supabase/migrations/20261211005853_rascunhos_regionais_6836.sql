-- Rascunhos separados das campanhas ativas; não possuem fila ou contatos.
create table if not exists public.campaign_6836_regional_drafts (
  id text primary key,
  mes smallint not null check (mes between 1 and 12),
  ano integer not null check (ano between 2026 and 2100),
  regiao text not null check (regiao in ('Sul', 'Sudeste', 'Centro-Oeste', 'Nordeste')),
  status text not null default 'draft' check (status = 'draft'),
  flow jsonb not null check (jsonb_typeof(flow) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ano, mes, regiao)
);
alter table public.campaign_6836_regional_drafts enable row level security;
revoke all on public.campaign_6836_regional_drafts from public, anon, authenticated;
grant select, insert, update on public.campaign_6836_regional_drafts to service_role;
