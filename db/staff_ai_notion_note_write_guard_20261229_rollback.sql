-- 정플비서 노션 지식노트 쓰기 정책·기본값 보강 롤백 SQL (2026-12-29)
-- 되돌림 대상: db/staff_ai_notion_note_write_guard_20261229.sql
begin;

drop trigger if exists staff_ai_chunks_visibility_default on public.staff_ai_manual_chunks;
drop function if exists public.staff_ai_chunks_visibility_default();

alter table public.staff_ai_manual_chunks
  alter column visibility_scope set default 'public_all';

drop policy if exists staff_ai_chunks_insert on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_insert on public.staff_ai_manual_chunks
  for insert to authenticated
  with check (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

drop policy if exists staff_ai_chunks_update on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_update on public.staff_ai_manual_chunks
  for update to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'))
  with check (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

drop policy if exists staff_ai_chunks_delete on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_delete on public.staff_ai_manual_chunks
  for delete to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

commit;
