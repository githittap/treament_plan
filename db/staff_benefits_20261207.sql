-- 직원별 복지비(입사지원금·직원복지비·재계약 장려금) 지급 일정. 원장·매니저만 보고 고침(실장·직원·부원장은 읽기도 안 됨).
-- 되돌리기: db/staff_benefits_20261207_rollback.sql
begin;
create table if not exists public.staff_benefits(
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  kind text not null check (char_length(btrim(kind)) between 1 and 30),
  amount integer not null check (amount>0),
  first_pay date not null,
  last_pay date not null,
  hire_date date,
  note text not null default '' check (char_length(note)<=300),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  check (last_pay>=first_pay),
  unique (user_id,kind,first_pay)
);
alter table public.staff_benefits enable row level security;
revoke all on public.staff_benefits from anon,authenticated;
grant select,insert,update,delete on public.staff_benefits to authenticated;
drop policy if exists staff_benefits_owner_manager on public.staff_benefits;
create policy staff_benefits_owner_manager on public.staff_benefits for all to authenticated
  using ((select public.my_role()) in ('owner','manager')) with check ((select public.my_role()) in ('owner','manager'));
create or replace function public.staff_benefits_touch() returns trigger language plpgsql set search_path to '' as $f$
begin new.updated_by:=auth.uid(); new.updated_at:=now(); return new; end $f$;
revoke all on function public.staff_benefits_touch() from public;
drop trigger if exists staff_benefits_touch on public.staff_benefits;
create trigger staff_benefits_touch before insert or update on public.staff_benefits for each row execute function public.staff_benefits_touch();
commit;
