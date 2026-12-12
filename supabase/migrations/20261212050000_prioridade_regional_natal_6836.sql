-- Prioriza Sudeste e Centro-Oeste, depois Sul, apenas na campanha Natal 6836.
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
      select pending.id from public.campaign_queue as pending
      where pending.campaign_id = p_campaign_id
        and pending.status = 'pending'
        and pending.attempts < 3
      order by
        case
          when pg_catalog.substring(pending.contact_key, 3, 2) in
            ('11','12','13','14','15','16','17','18','19','21','22','24','27','28','31','32','33','34','35','37','38','61','62','64','65','66','67') then 0
          when pg_catalog.substring(pending.contact_key, 3, 2) in
            ('41','42','43','44','45','46','47','48','49','51','53','54','55') then 1
          else 2
        end,
        pg_catalog.md5(pending.contact_key), pending.created_at, pending.id
      limit 1
      for update skip locked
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

