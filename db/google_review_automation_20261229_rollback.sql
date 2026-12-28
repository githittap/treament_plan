-- 구글 리뷰 자동 답글 로그 롤백 (T8 · 2026-12-29)
-- 데이터 손실 방지를 위해 행이 남아 있으면 중단함. 백업·명시 정리 후 실행.
begin;

do $$
begin
  if to_regclass('public.google_review_automation_log') is not null
     and exists (select 1 from public.google_review_automation_log) then
    raise exception 'google_review_automation_log rows exist; archive or delete explicitly before rollback';
  end if;
end;
$$;

drop policy if exists google_review_log_select_lead_pending on public.google_review_automation_log;
drop policy if exists google_review_log_update_owner on public.google_review_automation_log;
drop policy if exists google_review_log_select_owner on public.google_review_automation_log;

drop trigger if exists trg_google_review_log_privacy_scrub on public.google_review_automation_log;

drop function if exists public.google_review_manager_ack(uuid, text);
drop function if exists public.google_review_pending_alerts();
drop function if exists public.google_review_purge_expired_snippets();
drop function if exists public.google_review_log_privacy_scrub();

drop table if exists public.google_review_automation_log;

commit;
