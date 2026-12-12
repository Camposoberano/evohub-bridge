-- 75 reservas compartilhadas por dia; distribuição aproximada 30/22/23 entre Sudeste, Centro-Oeste e Sul.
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
  if used >= 75 then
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
  if used >= 75 then return false; end if;
  insert into public.campaign_6836_followup_reservations(day,campaign_id,contact_key,step_id) values(local_day,p_campaign_id,p_contact_key,p_step_id);
  update public.campaign_6836_daily_quota set reserved = reserved + 1 where day = local_day;
  return true;
end $$;

create or replace function public.claim_campaign_queue_item(p_campaign_id text)
returns table (
  id uuid,
  campaign_id text,
  contact_key text,
  channel_id uuid,
  attempts integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed public.campaign_queue%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_campaign_id, 0)
  );

  if exists (
    select 1 from public.campaign_queue as active
    where active.campaign_id = p_campaign_id and active.status = 'processing'
  ) then
    return;
  end if;

  if p_campaign_id = 'natal-6836-2026' then
    update public.campaign_queue as q
    set status = 'processing', updated_at = pg_catalog.now()
    where q.id = (
      with categorized as (
        select base.id, base.contact_key,
          case
            when pg_catalog.substring(base.contact_key, 3, 2) in ('11','12','13','14','15','16','17','18','19','21','22','24','27','28','31','32','33','34','35','37','38') then 0
            when pg_catalog.substring(base.contact_key, 3, 2) in ('61','62','64','65','66','67') then 1
            when pg_catalog.substring(base.contact_key, 3, 2) in ('41','42','43','44','45','46','47','48','49','51','53','54','55') then 2
            else 3
          end as region
        from public.campaign_queue as base where base.campaign_id = p_campaign_id
      ), ranked as (
        select cat.id, cat.region, row_number() over (partition by cat.region order by pg_catalog.md5(cat.contact_key), cat.id) as n
        from categorized as cat
      )
      select pending.id from public.campaign_queue as pending
      join ranked on ranked.id = pending.id
      where pending.campaign_id = p_campaign_id and pending.status = 'pending' and pending.attempts < 3
      order by case when ranked.region = 3 then 1 else 0 end,
        case ranked.region when 0 then (ranked.n - 1) * 75 / 30 when 1 then (ranked.n - 1) * 75 / 22 when 2 then (ranked.n - 1) * 75 / 23 else ranked.n end,
        ranked.region, pending.id
      limit 1
      for update of pending skip locked
    )
    returning q.* into claimed;
  else
  update public.campaign_queue as q
  set status = 'processing', updated_at = pg_catalog.now()
  where q.id = (
    select pending.id from public.campaign_queue as pending
    where pending.campaign_id = p_campaign_id
      and pending.status = 'pending'
      and pending.attempts < 3
    order by pending.created_at
    limit 1
    for update skip locked
  )
  returning q.* into claimed;
  end if;

  if not found then
    return;
  end if;

  return query select
    claimed.id,
    claimed.campaign_id,
    claimed.contact_key,
    claimed.channel_id,
    claimed.attempts;
end
$$;

