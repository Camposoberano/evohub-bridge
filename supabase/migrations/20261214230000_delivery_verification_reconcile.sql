-- Complemento para a instalação que já possui delivery_verification_attempts.
-- Não autoriza contatos nem inicia envios.
alter table public.delivery_verification_attempts
  add column if not exists release_snapshot jsonb,
  add column if not exists last_error text;

alter table public.delivery_verification_attempts
  drop constraint if exists delivery_verification_attempts_state_check;

alter table public.delivery_verification_attempts
  add constraint delivery_verification_attempts_state_check
  check (state in ('authorized','sending','awaiting_receipt','reconciling',
    'delivered','manual_review','uncertain','ineligible'));

notify pgrst, 'reload schema';
