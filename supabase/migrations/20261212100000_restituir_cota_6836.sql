-- Libera somente uma reserva de pré-envio e exclui o item na mesma transação.
create or replace function public.skip_6836_before_send(p_id uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare item public.campaign_queue%rowtype; day_local date := (pg_catalog.now() at time zone 'America/Fortaleza')::date; removed integer;
begin
  select * into item from public.campaign_queue where id=p_id for update;
  if not found or item.campaign_id <> 'natal-6836-2026' or item.channel_id <> 'c48b43ec-83c2-46d8-bb38-d00e2fb9115f'::uuid or item.status <> 'processing' then return false; end if;
  perform 1 from public.campaign_6836_daily_quota where day=day_local for update;
  delete from public.campaign_6836_quota_reservations where day=day_local and queue_id=p_id;
  get diagnostics removed = row_count;
  if removed=1 then update public.campaign_6836_daily_quota set reserved=reserved-1 where day=day_local and reserved>0; if not found then raise exception 'inconsistência na cota'; end if; end if;
  update public.campaign_queue set status='skipped',last_error=left(p_reason,300),updated_at=pg_catalog.now() where id=p_id;
  return true;
end $$;
revoke all on function public.skip_6836_before_send(uuid,text) from public, anon, authenticated;
grant execute on function public.skip_6836_before_send(uuid,text) to service_role;
