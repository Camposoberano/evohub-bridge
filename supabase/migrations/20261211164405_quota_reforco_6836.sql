-- Reforços disputam a mesma linha de quota das aberturas.
create table public.campaign_6836_followup_reservations (
  day date not null,
  campaign_id text not null,
  contact_key text not null,
  step_id text not null,
  primary key(day, campaign_id, contact_key, step_id)
);
alter table public.campaign_6836_followup_reservations enable row level security;
revoke all on public.campaign_6836_followup_reservations from public, anon, authenticated;
grant select, insert on public.campaign_6836_followup_reservations to service_role;

create function public.reserve_6836_followup_quota(p_campaign_id text, p_contact_key text, p_step_id text)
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
  if used >= 50 then return false; end if;
  insert into public.campaign_6836_followup_reservations(day,campaign_id,contact_key,step_id) values(local_day,p_campaign_id,p_contact_key,p_step_id);
  update public.campaign_6836_daily_quota set reserved = reserved + 1 where day = local_day;
  return true;
end $$;
revoke all on function public.reserve_6836_followup_quota(text,text,text) from public, anon, authenticated;
grant execute on function public.reserve_6836_followup_quota(text,text,text) to service_role;
