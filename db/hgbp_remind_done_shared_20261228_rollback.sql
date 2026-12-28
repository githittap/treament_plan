-- 월말 휴진·단축 진료 0건 달 전 직원 공용 완료 RPC 롤백 (T8 · 2026-12-28)
begin;

drop function if exists public.hgbp_remind_mark_done(text);
drop function if exists public.hgbp_remind_clear_done();
delete from public.app_settings where key = 'hgbp.remind_done_ym';

commit;
