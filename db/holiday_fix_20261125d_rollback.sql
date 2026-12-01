-- db/holiday_fix_20261125d.sql 되돌리기: 연차 일수 재확인 트리거를 걷음. 기록 고유번호(record_uid) 칸은 남김(되돌리기·복원이 계속 씀).
begin;
-- 0) 구글 자동 연동 스위치를 먼저 끔(계약서 「모든 롤백은 먼저 스위치를 끔」 · Astra 2026-12-01 B2) — 확인 뒤 원장·T2가 허브 설정에서 다시 켬.
do $off$
begin
  if to_regclass('public.app_settings') is not null then
    update public.app_settings set value='false' where key='gbp.sync_live';
    if not found then insert into public.app_settings(key,value) values('gbp.sync_live','false'); end if;
  end if;
end $off$;
drop trigger if exists leave_requests_days_check on public.leave_requests;
drop function if exists public.leave_requests_days_check();
commit;
