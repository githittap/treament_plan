-- cash_payments 롤백 스크립트
drop trigger if exists guard_cash_payments_fields on public.cash_payments;
drop function if exists public.guard_cash_payments_fields();
drop table if exists public.cash_payments;
