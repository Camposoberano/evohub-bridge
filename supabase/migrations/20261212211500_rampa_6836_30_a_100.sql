-- Rampa única para todas as campanhas e reforços do 6836 (Fortaleza).
create table if not exists public.campaign_6836_quota_config (
  singleton boolean primary key default true check (singleton),
  start_day date not null,
  initial_limit integer not null check (initial_limit > 0),
  daily_increment integer not null check (daily_increment >= 0),
  maximum_limit integer not null check (maximum_limit >= initial_limit)
);
alter table public.campaign_6836_quota_config enable row level security;
revoke all on public.campaign_6836_quota_config from public, anon, authenticated;
grant select on public.campaign_6836_quota_config to service_role;
insert into public.campaign_6836_quota_config(singleton,start_day,initial_limit,daily_increment,maximum_limit)
values (true,'2026-12-13',30,5,100)
on conflict (singleton) do update set start_day=excluded.start_day,initial_limit=excluded.initial_limit,daily_increment=excluded.daily_increment,maximum_limit=excluded.maximum_limit;
create or replace function public.campaign_6836_daily_limit(p_day date)
returns integer language sql stable security invoker set search_path='' as $$
  select least(maximum_limit,initial_limit+daily_increment*greatest(0,p_day-start_day)) from public.campaign_6836_quota_config where singleton=true
$$;
revoke all on function public.campaign_6836_daily_limit(date) from public, anon, authenticated;
grant execute on function public.campaign_6836_daily_limit(date) to service_role;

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
  if used >= coalesce(public.campaign_6836_daily_limit(local_day),0) then
    raise exception using errcode = 'P0001', message = 'limite diário compartilhado do 6836 atingido';
  end if;
  insert into public.campaign_6836_quota_reservations(day, queue_id)
    values (local_day, new.id);
  update public.campaign_6836_daily_quota set reserved = reserved + 1 where day = local_day;
  return new;
end
$$;

create or replace function public.reserve_6836_followup_quota(p_campaign_id text, p_contact_key text, p_step_id text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  local_day date := (pg_catalog.now() at time zone 'America/Fortaleza')::date;
  start_at timestamptz := local_day::timestamp at time zone 'America/Fortaleza';
  end_at timestamptz := (local_day + 1)::timestamp at time zone 'America/Fortaleza';
  used integer;
begin
  if p_campaign_id is null or p_contact_key is null or p_step_id is null or p_campaign_id <> 'natal-6836-2026' or p_contact_key !~ '^55[0-9]{10,11}$' or p_step_id <> 'dez_oferta' then
    raise exception 'reserva de reforço inválida';
  end if;
  insert into public.campaign_6836_daily_quota(day, reserved)
  select local_day, count(*)::integer from public.campaign_queue q
  where q.channel_id = 'c48b43ec-83c2-46d8-bb38-d00e2fb9115f'::uuid
    and ((q.status = 'sent' and q.sent_at >= start_at and q.sent_at < end_at) or q.status = 'processing')
  on conflict (day) do nothing;
  select reserved into used from public.campaign_6836_daily_quota where day = local_day for update;
  if exists(select 1 from public.campaign_6836_followup_reservations where day = local_day and campaign_id = p_campaign_id and contact_key = p_contact_key and step_id = p_step_id) then
    return false;
  end if;
  if used >= coalesce(public.campaign_6836_daily_limit(local_day),0) then return false; end if;
  insert into public.campaign_6836_followup_reservations(day,campaign_id,contact_key,step_id) values(local_day,p_campaign_id,p_contact_key,p_step_id);
  update public.campaign_6836_daily_quota set reserved = reserved + 1 where day = local_day;
  return true;
end $$;

