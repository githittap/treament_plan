-- 직원허브 「업데이트 내역」 — 원장·매니저만 읽음, 글 고치기·숨기기는 원장만.
-- 새 글은 배포한 AI가 서비스 계정으로 넣음(로그인 사용자는 못 넣고 못 지움).
-- 되돌리기: 화면을 먼저 되돌린 뒤 drop table public.hub_updates; drop function public.hub_updates_stamp();
begin;
create table if not exists public.hub_updates (
  id bigint generated always as identity primary key,
  released_at timestamptz not null default now(),
  kind text not null check (kind in ('새 기능','바뀜','고침')),
  area text not null default '' check (char_length(area)<=40),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null default '' check (char_length(body)<=2000),
  hidden boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists idx_hub_updates_released on public.hub_updates(released_at desc, id desc);

create or replace function public.hub_updates_stamp() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
revoke all on function public.hub_updates_stamp() from public, anon, authenticated;
drop trigger if exists hub_updates_stamp on public.hub_updates;
create trigger hub_updates_stamp before update on public.hub_updates for each row execute function public.hub_updates_stamp();

alter table public.hub_updates enable row level security;
revoke all on table public.hub_updates from public, anon, authenticated;
grant select on table public.hub_updates to authenticated;
grant update (title, body, hidden) on table public.hub_updates to authenticated;
grant select, insert, update on table public.hub_updates to service_role;

drop policy if exists hub_updates_select on public.hub_updates;
create policy hub_updates_select on public.hub_updates for select to authenticated
  using (public.my_role()='owner' or (public.my_role()='manager' and not hidden));
drop policy if exists hub_updates_update on public.hub_updates;
create policy hub_updates_update on public.hub_updates for update to authenticated
  using (public.my_role()='owner') with check (public.my_role()='owner');
drop policy if exists employee_hub_access_gate on public.hub_updates;
create policy employee_hub_access_gate on public.hub_updates as restrictive for all to authenticated
  using (public.employee_hub_access_allowed()) with check (public.employee_hub_access_allowed());
commit;
