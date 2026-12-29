-- 정플비서 notion_note 변경 감사 로그 롤백 SQL (2026-12-30)
-- 되돌림 대상: db/staff_ai_notion_note_audit_20261230.sql
-- 안전 장치: 감사 기록이 남아 있으면 중단한다. 강제 삭제 시에만 트랜잭션 내에서
-- set_config('app.force_staff_ai_notion_audit_rollback', 'true', true) 후 실행한다.
begin;

do $$
declare
  v_cnt bigint := 0;
  v_force boolean := coalesce(current_setting('app.force_staff_ai_notion_audit_rollback', true), '') = 'true';
begin
  if to_regclass('public.staff_ai_chunks_audit') is not null then
    lock table public.staff_ai_chunks_audit in access exclusive mode;
    select count(*) into v_cnt from public.staff_ai_chunks_audit;
    if v_cnt > 0 and not v_force then
      raise exception 'staff_ai_chunks_audit rows exist (count=%); rollback stopped without deleting audit logs', v_cnt;
    end if;
  end if;
end;
$$;

drop trigger if exists staff_ai_chunks_audit_after on public.staff_ai_manual_chunks;
drop function if exists public.staff_ai_chunks_audit_trg();
drop policy if exists staff_ai_chunks_audit_select on public.staff_ai_chunks_audit;
drop table if exists public.staff_ai_chunks_audit;

commit;
