-- 월말 휴진·단축 진료 0건 달 전 직원 공용 완료 RPC (T8 · 2026-12-28)
-- 원장·실장·매니저·데스크 활성 계정이 「이번 달 일정 없음(전 직원 완료)」을 누르면 app_settings에 기록해 전 직원·전 기기에서 숨김.
-- 먼저 적용: db/hr_settings.sql · db/holiday_editors_20261125.sql
-- 되돌리기: db/hgbp_remind_done_shared_20261228_rollback.sql
begin;

create or replace function public.hgbp_remind_mark_done(p_ym text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ym text := coalesce(p_ym, '');
begin
  if not coalesce(public.can_edit_clinic_hours(), false) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_ym !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_ym' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value, label, updated_at)
  values ('hgbp.remind_done_ym', v_ym, '월말 휴진·단축 없음 공용 확인 월', now())
  on conflict (key) do update
    set value = excluded.value,
        label = excluded.label,
        updated_at = excluded.updated_at;
  return v_ym;
end;
$$;

revoke all on function public.hgbp_remind_mark_done(text) from public, anon;
grant execute on function public.hgbp_remind_mark_done(text) to authenticated;

create or replace function public.hgbp_remind_clear_done()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(public.can_edit_clinic_hours(), false) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  delete from public.app_settings
  where key = 'hgbp.remind_done_ym';
end;
$$;

revoke all on function public.hgbp_remind_clear_done() from public, anon;
grant execute on function public.hgbp_remind_clear_done() to authenticated;

commit;
