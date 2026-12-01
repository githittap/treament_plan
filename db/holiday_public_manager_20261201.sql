-- 공휴일 행(어린이날 등) 넣기·고치기·지우기를 원장·실장 → 원장·실장·매니저로 넓힘 (T8 · 2026-12-01)
-- 원장 노션 261130-1(T0 노션1130 분배 B31): 「어린이날 추가 같은것은 실장, 매니저에게 맡긴다.」
-- 먼저 적용: db/holiday_editors_20261125.sql · db/holiday_fix_20261125b.sql
-- 하는 일:
--   1) holidays 넣기·고치기·지우기: 원장·실장 + 매니저(허브 접근이 막히지 않은 계정)는 공휴일 행 포함 모든 행.
--      데스크는 지금처럼 휴진·단축 행만 + 공휴일은 진료 방식만.
--   2) holidays_editor_guard: 공휴일 행의 날짜·이름·종류 변경을 매니저에게도 허용.
-- 되돌리기: db/holiday_public_manager_20261201_rollback.sql
begin;

create or replace function public.holidays_editor_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce(public.my_role(),'') in ('chief','owner','manager') then return new; end if;
  if old.kind is not distinct from '공휴일' or new.kind is not distinct from '공휴일' then
    if old.kind is distinct from '공휴일' or new.kind is distinct from '공휴일'
       or new.date is distinct from old.date or new.name is distinct from old.name then
      raise exception 'holiday_public_lead_only' using errcode='42501',
        hint='only chief/owner/manager can change date, name or kind of a public holiday row';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.holidays_editor_guard() from public, anon, authenticated;

drop policy if exists holidays_insert_approvers on public.holidays;
create policy holidays_insert_approvers on public.holidays for insert to authenticated
  with check (public.my_role() in ('chief','owner')
              or (public.my_role() = 'manager' and public.can_edit_clinic_hours())
              or (public.can_edit_clinic_hours() and kind in ('지정휴일','단축')));

drop policy if exists holidays_update_approvers on public.holidays;
create policy holidays_update_approvers on public.holidays for update to authenticated
  using (public.my_role() in ('chief','owner')
         or (public.my_role() = 'manager' and public.can_edit_clinic_hours())
         or (public.can_edit_clinic_hours() and kind in ('지정휴일','단축','공휴일')))
  with check (public.my_role() in ('chief','owner')
              or (public.my_role() = 'manager' and public.can_edit_clinic_hours())
              or (public.can_edit_clinic_hours() and kind in ('지정휴일','단축','공휴일')));

drop policy if exists holidays_delete_approvers on public.holidays;
create policy holidays_delete_approvers on public.holidays for delete to authenticated
  using (public.my_role() in ('chief','owner')
         or (public.my_role() = 'manager' and public.can_edit_clinic_hours())
         or (public.can_edit_clinic_hours() and kind in ('지정휴일','단축')));

commit;
