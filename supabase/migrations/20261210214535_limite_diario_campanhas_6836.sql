-- Limite conservador por linha/dia para reservas de campanha. Usado por ambas
-- as funções de claim existentes porque fica na transição comum da fila.
create table if not exists public.campaign_6836_daily_quota (
  day date primary key,
  reserved integer not null check (reserved >= 0)
);
create table if not exists public.campaign_6836_quota_reservations (
  day date not null,
  queue_id uuid not null,
  primary key (day, queue_id)
);
alter table public.campaign_6836_daily_quota enable row level security;
alter table public.campaign_6836_quota_reservations enable row level security;
revoke all on public.campaign_6836_daily_quota from public, anon, authenticated;
revoke all on public.campaign_6836_quota_reservations from public, anon, authenticated;
grant all on public.campaign_6836_daily_quota to service_role;
grant all on public.campaign_6836_quota_reservations to service_role;

create or replace function public.reserve_6836_campaign_quota()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  local_day date := (pg_catalog.now() at time zone 'America/Fortaleza')::date;
  start_at timestamptz := local_day::timestamp at time zone 'America/Fortaleza';
  end_at timestamptz := (local_day + 1)::timestamp at time zone 'America/Fortaleza';
  used integer;
begin
  if new.channel_id is distinct from 'c48b43ec-83c2-46d8-bb38-d00e2fb9115f'::uuid
     or new.status is distinct from 'processing'
     or old.status = 'processing' then
    return new;
  end if;

  -- A linha diária e o bloqueio serializam inclusive réplicas diferentes.
  -- Registros anteriores à migração e processamentos herdados contam na base.
  insert into public.campaign_6836_daily_quota(day, reserved)
  select local_day, count(*)::integer from public.campaign_queue q
  where q.channel_id = new.channel_id
    and ((q.status = 'sent' and q.sent_at >= start_at and q.sent_at < end_at)
         or q.status = 'processing')
  on conflict (day) do nothing;

  select reserved into used from public.campaign_6836_daily_quota
    where day = local_day for update;
  if exists (select 1 from public.campaign_6836_quota_reservations
             where day = local_day and queue_id = new.id) then
    return new;
  end if;
  if used >= 50 then
    raise exception using errcode = 'P0001', message = 'limite diário compartilhado do 6836 atingido';
  end if;
  insert into public.campaign_6836_quota_reservations(day, queue_id)
    values (local_day, new.id);
  update public.campaign_6836_daily_quota set reserved = reserved + 1 where day = local_day;
  return new;
end
$$;
revoke all on function public.reserve_6836_campaign_quota() from public, anon, authenticated;
grant execute on function public.reserve_6836_campaign_quota() to service_role;
drop trigger if exists campaign_6836_reserve_quota on public.campaign_queue;
create trigger campaign_6836_reserve_quota before update of status on public.campaign_queue
for each row execute function public.reserve_6836_campaign_quota();
