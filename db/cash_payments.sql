-- 직원허브 현찰 수납(환자별) 테이블 및 RLS 정책
-- 권한: 데스크 부서 또는 manager / chief / owner

create table if not exists public.cash_payments (
  id bigint generated always as identity primary key,
  patient_name text not null check (char_length(btrim(patient_name)) between 1 and 80),
  chart_no text check (chart_no is null or char_length(btrim(chart_no)) <= 40),
  paid_on date not null default current_date,
  amount bigint not null check (amount > 0),
  memo text check (memo is null or char_length(memo) <= 500),
  created_by uuid not null default auth.uid() references public.profiles(user_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists cash_payments_patient_idx
  on public.cash_payments (patient_name, chart_no, paid_on desc, id desc);

create index if not exists cash_payments_paid_on_idx
  on public.cash_payments (paid_on desc, id desc);

create or replace function public.guard_cash_payments_fields()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  new.patient_name := btrim(coalesce(new.patient_name, ''));
  new.chart_no := nullif(btrim(coalesce(new.chart_no, '')), '');
  new.memo := nullif(btrim(coalesce(new.memo, '')), '');
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.guard_cash_payments_fields() from public, anon, authenticated;

drop trigger if exists guard_cash_payments_fields on public.cash_payments;
create trigger guard_cash_payments_fields
  before insert or update on public.cash_payments
  for each row execute function public.guard_cash_payments_fields();

alter table public.cash_payments enable row level security;

revoke all on table public.cash_payments from public, anon, authenticated;
grant select, insert, update, delete on table public.cash_payments to authenticated;
grant usage, select on sequence public.cash_payments_id_seq to authenticated;

drop policy if exists cash_payments_select_authorized on public.cash_payments;
create policy cash_payments_select_authorized
  on public.cash_payments for select to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid()
        and p.active
        and p.approved
        and (p.dept = '데스크' or p.role in ('manager', 'chief', 'owner'))
    )
  );

drop policy if exists cash_payments_insert_authorized on public.cash_payments;
create policy cash_payments_insert_authorized
  on public.cash_payments for insert to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid()
        and p.active
        and p.approved
        and (p.dept = '데스크' or p.role in ('manager', 'chief', 'owner'))
    )
  );

drop policy if exists cash_payments_update_authorized on public.cash_payments;
create policy cash_payments_update_authorized
  on public.cash_payments for update to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid()
        and p.active
        and p.approved
        and (p.dept = '데스크' or p.role in ('manager', 'chief', 'owner'))
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid()
        and p.active
        and p.approved
        and (p.dept = '데스크' or p.role in ('manager', 'chief', 'owner'))
    )
  );

drop policy if exists cash_payments_delete_authorized on public.cash_payments;
create policy cash_payments_delete_authorized
  on public.cash_payments for delete to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid()
        and p.active
        and p.approved
        and (p.dept = '데스크' or p.role in ('manager', 'chief', 'owner'))
    )
  );
