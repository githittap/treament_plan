-- 수기 출퇴근 승인 — 지문 기록 있는 날도 승인 한 번에 확정 (T8 · 2026-12-04 원장 「승인을 눌렀는데도 반영이 안되는데」)
-- 원인: 그날 지문 기록이 있으면 「지문인식오류」 소명 원장확정이 따로 있어야 확정됐음 → 승인이 오류로 튕기거나 「실장승인」에서 멈춤.
-- 바뀐 점: 승인하면 그날 열린 소명(대기·실장승인)을 「지문인식오류·원장확정」으로 함께 승인, 없으면 「수기 출퇴근 승인으로 정정」 소명을 만들어 승인한 뒤
--          인정 근태(attendance_issue_resolutions)에 수기 시각을 넣고 수기 건을 「원장확정」. 지문 원본 기록은 그대로 둠.
-- 되돌리기: db/manual_attendance_fp_oneclick_20261204_rollback.sql (앞 단계 본문으로)
begin;
create or replace function public.review_manual_attendance(p_id bigint, p_action text)
returns public.attendance_manual_entries
language plpgsql security definer set search_path to 'public' as $function$
declare r public.attendance_manual_entries; role_name text; actor_name text; v_issue_id bigint; n int;
begin
  if not exists(select 1 from public.profiles p where p.user_id=auth.uid() and p.active=true and p.approved=true) then raise exception 'active approved profile required'; end if;
  role_name:=coalesce(public.my_role(),''); select * into r from public.attendance_manual_entries where id=p_id; if not found then raise exception 'manual attendance not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(r.user_id::text||'|'||r.work_date::text,0)); select * into r from public.attendance_manual_entries where id=p_id for update; if not found then raise exception 'manual attendance disappeared'; end if;
  if r.status='원장확정' then raise exception 'confirmed manual attendance is immutable'; end if; if exists(select 1 from public.attendance_manual_entries newer where newer.supersedes_id=r.id and newer.status in ('대기','실장승인')) then raise exception 'obsolete manual attendance version'; end if;
  if r.user_id=auth.uid() then raise exception 'cannot review own manual attendance'; end if;
  select name into actor_name from public.profiles where user_id=auth.uid();
  if p_action='reject' and role_name in ('manager','chief','owner') and r.status in ('대기','실장승인') then update public.attendance_manual_entries set status='반려',chief_by=case when role_name in ('manager','chief') then actor_name else chief_by end,chief_at=case when role_name in ('manager','chief') then now() else chief_at end,owner_by=case when role_name='owner' then actor_name else owner_by end,owner_at=case when role_name='owner' then now() else owner_at end where id=p_id;
  elsif p_action='approve' and role_name in ('manager','chief','owner') and r.status in ('대기','실장승인') then
    select id into v_issue_id from public.attendance_issues where user_id=r.user_id and work_date=r.work_date and rule_label='지문인식오류' and status='원장확정' order by id desc limit 1;
    if exists(select 1 from public.attendance where user_id=r.user_id and work_date=r.work_date and source='fp') then
      if v_issue_id is null then
        -- 12-04: 승인 한 번이면 그날 지문 소명도 함께 승인(열린 소명이 있으면 그것, 없으면 「수기 승인 정정」 건을 만들어 승인)
        select id into v_issue_id from public.attendance_issues where user_id=r.user_id and work_date=r.work_date and status in ('대기','실장승인') and not exists(select 1 from public.attendance_issue_resolutions x where x.issue_id=attendance_issues.id) order by id desc limit 1;
        if v_issue_id is null then insert into public.attendance_issues(user_id,work_date,type,reason,rule_label) values(r.user_id,r.work_date,'정정','수기 출퇴근 승인으로 정정','자동') returning id into v_issue_id; end if;
        update public.attendance_issues set rule_label='지문인식오류',status='원장확정',chief_by=coalesce(chief_by,actor_name),chief_at=coalesce(chief_at,now()),owner_by=actor_name,owner_at=now() where id=v_issue_id;
      end if;
      if exists(select 1 from public.attendance_issue_resolutions old where old.issue_id=v_issue_id and (old.user_id is distinct from r.user_id or old.work_date is distinct from r.work_date or old.clock_in is distinct from r.clock_in or old.clock_out is distinct from r.clock_out or old.late_min is distinct from r.late_min or old.early_min is distinct from r.early_min or old.overtime_min is distinct from r.overtime_min)) then raise exception 'different recognition-error resolution already exists'; end if;
      insert into public.attendance_issue_resolutions(issue_id,user_id,work_date,clock_in,clock_out,late_min,early_min,overtime_min,approved_by) values(v_issue_id,r.user_id,r.work_date,r.clock_in,r.clock_out,r.late_min,r.early_min,r.overtime_min,auth.uid()) on conflict(issue_id) do nothing;
      if not exists(select 1 from public.attendance_issue_resolutions old where old.issue_id=v_issue_id and old.user_id=r.user_id and old.work_date=r.work_date and old.clock_in is not distinct from r.clock_in and old.clock_out is not distinct from r.clock_out and old.late_min=r.late_min and old.early_min=r.early_min and old.overtime_min=r.overtime_min) then raise exception 'recognition-error resolution could not be recorded'; end if;
      update public.attendance_manual_entries set status='원장확정',owner_by=actor_name,owner_at=now() where id=p_id;
    else
      insert into public.attendance(user_id,work_date,clock_in,clock_out,source,late_min,early_min,overtime_min,memo) values(r.user_id,r.work_date,r.clock_in,r.clock_out,'manual',r.late_min,r.early_min,r.overtime_min,r.reason) on conflict(user_id,work_date) do update set clock_in=excluded.clock_in,clock_out=excluded.clock_out,source='manual',late_min=excluded.late_min,early_min=excluded.early_min,overtime_min=excluded.overtime_min,memo=excluded.memo where public.attendance.source='manual'; get diagnostics n=row_count; if n<>1 then raise exception 'manual attendance finalization conflicted'; end if; update public.attendance_manual_entries set status='원장확정',owner_by=actor_name,owner_at=now() where id=p_id;
    end if;
  else raise exception 'manual attendance review is not allowed'; end if;
  insert into public.manual_attendance_status_history(entry_id,from_status,to_status,actor_id,actor_name) values(p_id,r.status,(select status from public.attendance_manual_entries where id=p_id),auth.uid(),actor_name); select * into r from public.attendance_manual_entries where id=p_id; return r;
end; $function$;
commit;
