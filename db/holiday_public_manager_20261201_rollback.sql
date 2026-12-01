-- 되돌리기: 공휴일 행은 다시 원장·실장만(2026-12-01 이전 운영 상태 그대로)
begin;
-- 0) 구글 자동 연동 스위치를 먼저 끔(계약서 「모든 롤백은 먼저 스위치를 끔」 · Astra 2026-12-01 B2) — 확인 뒤 원장·T2가 허브 설정에서 다시 켬.
do $off$
begin
  if to_regclass('public.app_settings') is not null then
    update public.app_settings set value='false' where key='gbp.sync_live';
    if not found then insert into public.app_settings(key,value) values('gbp.sync_live','false'); end if;
  end if;
end $off$;

create or replace function public.holidays_editor_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce(public.my_role(),'') in ('chief','owner') then return new; end if;
  if old.kind is not distinct from '공휴일' or new.kind is not distinct from '공휴일' then
    if old.kind is distinct from '공휴일' or new.kind is distinct from '공휴일'
       or new.date is distinct from old.date or new.name is distinct from old.name then
      raise exception 'holiday_public_lead_only' using errcode='42501',
        hint='only chief/owner can change date, name or kind of a public holiday row';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.holidays_editor_guard() from public, anon, authenticated;

drop policy if exists holidays_insert_approvers on public.holidays;
create policy holidays_insert_approvers on public.holidays for insert to authenticated
  with check (public.my_role() in ('chief','owner')
              or (public.can_edit_clinic_hours() and kind in ('지정휴일','단축')));

drop policy if exists holidays_update_approvers on public.holidays;
create policy holidays_update_approvers on public.holidays for update to authenticated
  using (public.my_role() in ('chief','owner')
         or (public.can_edit_clinic_hours() and kind in ('지정휴일','단축','공휴일')))
  with check (public.my_role() in ('chief','owner')
              or (public.can_edit_clinic_hours() and kind in ('지정휴일','단축','공휴일')));

drop policy if exists holidays_delete_approvers on public.holidays;
create policy holidays_delete_approvers on public.holidays for delete to authenticated
  using (public.my_role() in ('chief','owner')
         or (public.can_edit_clinic_hours() and kind in ('지정휴일','단축')));

commit;
