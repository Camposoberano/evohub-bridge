-- Tentativas únicas de verificação para os contatos autorizados da campanha 5895.
-- Aplicar somente após testes integrados e revisão operacional.
create table if not exists public.delivery_verification_attempts (
  queue_id uuid primary key references public.campaign_queue(id),
  campaign_id text not null check (campaign_id = 'mega-sorgo-5895-dezembro-2026'),
  channel_id uuid not null,
  contact_key text not null check (contact_key ~ '^55[0-9]{10,11}$'),
  state text not null default 'authorized' check (state in ('authorized','sending','awaiting_receipt','reconciling','delivered','manual_review','uncertain','ineligible')),
  provider_message_id text,
  started_at timestamptz,
  sent_at timestamptz,
  checked_at timestamptz,
  receipt_status text,
  release_snapshot jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, contact_key),
  check (state <> 'awaiting_receipt' or (provider_message_id is not null and sent_at is not null))
);

-- Números brasileiros legados podem aparecer com ou sem o nono dígito.
-- Equivale à regra de equivalentBrazilianPhoneKeys; impede dupla autorização.
create unique index if not exists delivery_verification_phone_canonical_unique
  on public.delivery_verification_attempts (campaign_id,
    (case when length(contact_key)=13 and substring(contact_key from 5 for 2)='99'
      then overlay(contact_key placing '' from 5 for 1) else contact_key end));

alter table public.delivery_verification_attempts enable row level security;
revoke all on public.delivery_verification_attempts from public, anon, authenticated;
grant select, insert, update on public.delivery_verification_attempts to service_role;

-- Autoriza e recoloca somente um item da lista aprovada na fila, na mesma transação.
create or replace function public.authorize_delivery_verification_5895(p_queue_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare q public.campaign_queue%rowtype; inserted uuid;
begin
  select cq.* into q from public.campaign_queue cq
    join public.channels c on c.id=cq.channel_id and c.name='5895'
    where cq.id=p_queue_id and cq.campaign_id='mega-sorgo-5895-dezembro-2026'
      and cq.status='paused' and cq.last_error like 'Não confio:%'
      and cq.attempts=0 for update of cq;
  if not found then return false; end if;
  insert into public.delivery_verification_attempts(queue_id,campaign_id,channel_id,contact_key)
    values(q.id,q.campaign_id,q.channel_id,q.contact_key)
    on conflict do nothing returning queue_id into inserted;
  if inserted is null then return false; end if;
  update public.campaign_queue set status='pending',last_error=null,updated_at=now() where id=q.id;
  return true;
end $$;
revoke all on function public.authorize_delivery_verification_5895(uuid) from public, anon, authenticated;
grant execute on function public.authorize_delivery_verification_5895(uuid) to service_role;

create or replace function public.start_delivery_verification(p_queue_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare claimed uuid;
begin
  update public.delivery_verification_attempts a
     set state='sending', started_at=now(), updated_at=now()
    from public.campaign_queue q
   where a.queue_id=p_queue_id and a.state='authorized'
     and q.id=a.queue_id and q.status='processing'
     and q.campaign_id=a.campaign_id and q.channel_id=a.channel_id and q.contact_key=a.contact_key
  returning a.queue_id into claimed;
  return claimed is not null;
end $$;
revoke all on function public.start_delivery_verification(uuid) from public, anon, authenticated;
grant execute on function public.start_delivery_verification(uuid) to service_role;

comment on table public.delivery_verification_attempts is 'Uma tentativa autorizada por contato; envio incerto não deve ser repetido automaticamente.';
