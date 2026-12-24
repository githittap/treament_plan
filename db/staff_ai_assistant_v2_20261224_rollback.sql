-- 직원 허브 AI 도우미 2차 롤백 SQL
-- 안전 장치: staff_ai_gaps 또는 staff_ai_quiz_logs에 기록된 실데이터가 있으면 중단한다.
-- 강제 삭제가 꼭 필요할 때만 트랜잭션에서 set_config('app.force_staff_ai_rollback','true',true) 후 실행한다.
begin;

do $$
declare
  v_gap_cnt int := 0;
  v_quiz_cnt int := 0;
  v_force boolean := coalesce(current_setting('app.force_staff_ai_rollback', true), '') = 'true';
begin
  if to_regclass('public.staff_ai_gaps') is not null then
    lock table public.staff_ai_gaps in access exclusive mode;
    select count(*)::int into v_gap_cnt from public.staff_ai_gaps;
  end if;
  if to_regclass('public.staff_ai_quiz_logs') is not null then
    lock table public.staff_ai_quiz_logs in access exclusive mode;
    select count(*)::int into v_quiz_cnt from public.staff_ai_quiz_logs;
  end if;
  if (v_gap_cnt > 0 or v_quiz_cnt > 0) and not v_force then
    raise exception 'staff_ai user logs exist (gaps=%, quiz=%); rollback stopped without deleting data', v_gap_cnt, v_quiz_cnt;
  end if;
end;
$$;

do $$
begin
  if to_regclass('public.manual_decks') is not null then
    drop trigger if exists manual_decks_sync_staff_ai on public.manual_decks;
  end if;
  if to_regclass('public.app_settings') is not null then
    drop trigger if exists app_settings_sync_staff_ai_workdocs on public.app_settings;
  end if;
end;
$$;

drop table if exists public.staff_ai_quiz_logs;
drop table if exists public.staff_ai_gaps;
drop table if exists public.staff_ai_protocols_quizzes;
drop table if exists public.staff_ai_manual_chunks;
drop table if exists public.staff_ai_settings;

drop function if exists public.staff_ai_quiz_staff_summary();
drop function if exists public.staff_ai_my_quiz_stats();
drop function if exists public.staff_ai_submit_quiz_answer(text, int);
drop function if exists public.staff_ai_gap_summary();
drop function if exists public.staff_ai_log_gap(text, text, text);
drop function if exists public.sync_workdocs_to_staff_ai();
drop function if exists public.staff_ai_sync_workdocs_json(text);
drop function if exists public.sync_manual_deck_to_staff_ai();
drop function if exists public.staff_ai_sync_one_manual_deck(uuid, text, text, jsonb, boolean);
drop function if exists public.staff_ai_chunks_stamp();
drop function if exists public.staff_ai_quiz_logs_stamp();
drop function if exists public.staff_ai_settings_guard();

drop function if exists public.staff_ai_collect_json_strings(jsonb, int);
drop function if exists public.staff_ai_workdoc_visible_to_me(boolean, text[]);
drop function if exists public.staff_ai_manual_deck_is_published(text);
drop function if exists public.staff_ai_map_dept(text);
drop function if exists public.staff_ai_mask_pii(text);

commit;
