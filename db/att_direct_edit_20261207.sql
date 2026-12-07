-- 원장·실장·매니저가 직원의 하루 출퇴근을 직접 고침(직원별 출퇴근 기록 화면). 본인 기록과 확정된 달은 못 고침.
-- 지문 원본은 그대로 두고 승인 보정(attendance_issue_resolutions)으로 덮음. 앞뒤 값은 attendance_edit_log에 남음.
-- 되돌리기: db/att_direct_edit_20261207_rollback.sql
begin;
alter table public.attendance_edit_log drop constraint if exists attendance_edit_log_action_check;
alter table public.attendance_edit_log add constraint attendance_edit_log_action_check check (action in ('mark_add','mark_remove','group_change','recalc','month_step','direct_edit'));
create or replace function public.att_direct_edit(p_user uuid,p_date date,p_in time,p_out time,p_late int,p_early int,p_ot int,p_reason text)
returns void language plpgsql security definer set search_path to '' as $f$
declare rl text:=public.my_role(); nm text; why text:=coalesce(nullif(btrim(coalesce(p_reason,'')),''),'관리자 직접 수정');
  a public.attendance; old public.attendance_manual_entries; res public.attendance_issue_resolutions; w record; v_issue bigint; v_entry bigint; v_before jsonb;
begin
  if rl is null or rl not in ('manager','chief','owner') then raise exception '원장·실장·매니저만 고칠 수 있습니다.'; end if;
  if p_user is null or p_user=auth.uid() then raise exception '본인 출퇴근은 직접 고칠 수 없습니다.'; end if;
  if not exists(select 1 from public.profiles p where p.user_id=p_user and p.role in ('staff','manager','chief')) then raise exception '직원을 찾지 못했습니다.'; end if;
  if p_date is null or p_date>(now() at time zone 'Asia/Seoul')::date then raise exception '오늘까지의 날짜만 고칠 수 있습니다.'; end if;
  if p_in is null and p_out is null then raise exception '출근이나 퇴근 시각을 넣어 주세요.'; end if;
  if p_in is not null and p_out is not null and p_out<=p_in then raise exception '퇴근 시각이 출근 시각보다 늦어야 합니다.'; end if;
  if p_late is null or p_early is null or p_ot is null or least(p_late,p_early,p_ot)<0 or greatest(p_late,p_early,p_ot)>1440 then raise exception '지각·조퇴·연장은 0~1440분으로 넣어 주세요.'; end if;
  if char_length(why)>500 then raise exception '사유는 500자까지 넣을 수 있습니다.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text||'|'||p_date::text,0));
  if public.att_month_is_final(to_char(p_date,'YYYY-MM')) then raise exception '확정된 달입니다. 원장이 월 마감을 되돌린 뒤 고칠 수 있습니다.'; end if;
  select p.name into nm from public.profiles p where p.user_id=auth.uid();
  select * into a from public.attendance where user_id=p_user and work_date=p_date for update;
  select * into res from public.attendance_issue_resolutions where user_id=p_user and work_date=p_date order by approved_at desc,id desc limit 1 for update;
  select * into old from public.attendance_manual_entries where user_id=p_user and work_date=p_date and status in ('대기','실장승인','원장확정') order by id desc limit 1;
  v_before:=jsonb_build_object('attendance',case when a.id is null then null else to_jsonb(a) end,'resolution',case when res.id is null then null else to_jsonb(res) end,'manual',case when old.id is null then null else to_jsonb(old) end);
  for w in select id,status from public.attendance_manual_entries where user_id=p_user and work_date=p_date and status in ('대기','실장승인') for update loop
    update public.attendance_manual_entries set status='대체' where id=w.id;
    insert into public.manual_attendance_status_history(entry_id,from_status,to_status,actor_id,actor_name,reason) values(w.id,w.status,'대체',auth.uid(),nm,'관리자 직접 수정으로 대체');
  end loop;
  insert into public.attendance_manual_entries(user_id,work_date,clock_in,clock_out,late_min,early_min,overtime_raw_text,overtime_min,clockout_overtime_raw_text,clockout_overtime_min,reason,supersedes_id,status,half_day,overtime_plan_reason,overtime_actual_work,chief_by,chief_at,owner_by,owner_at)
  values(p_user,p_date,p_in,p_out,p_late,p_early,p_ot::text,p_ot,p_ot::text,p_ot,why,old.id,'원장확정',coalesce(old.half_day,'없음'),case when p_ot>0 then old.overtime_plan_reason end,case when p_ot>0 then old.overtime_actual_work end,
    case when rl<>'owner' then nm end,case when rl<>'owner' then now() end,nm,now()) returning id into v_entry;
  insert into public.manual_attendance_status_history(entry_id,from_status,to_status,actor_id,actor_name,reason) values(v_entry,null,'원장확정',auth.uid(),nm,why);
  if a.id is null then
    insert into public.attendance(user_id,work_date,clock_in,clock_out,source,late_min,early_min,overtime_min,memo) values(p_user,p_date,p_in,p_out,'manual',p_late,p_early,p_ot,why);
  elsif a.source='manual' then
    update public.attendance set clock_in=p_in,clock_out=p_out,late_min=p_late,early_min=p_early,overtime_min=p_ot,memo=why where id=a.id;
  end if;
  -- 보정은 지문이 없는 날에도 남겨, 나중에 지문 엑셀을 올려도 고친 값이 유지됨
  if res.id is not null then
    update public.attendance_issue_resolutions set clock_in=p_in,clock_out=p_out,late_min=p_late,early_min=p_early,overtime_min=p_ot,approved_by=auth.uid(),approved_at=clock_timestamp() where id=res.id;
  else
    select i.id into v_issue from public.attendance_issues i where i.user_id=p_user and i.work_date=p_date and i.status in ('대기','실장승인','원장확정') and not exists(select 1 from public.attendance_issue_resolutions x where x.issue_id=i.id) order by i.id desc limit 1;
    if v_issue is null then insert into public.attendance_issues(user_id,work_date,type,reason,rule_label) values(p_user,p_date,'정정',why,'자동') returning id into v_issue; end if;
    update public.attendance_issues set rule_label='지문인식오류',status='원장확정',chief_by=coalesce(chief_by,nm),chief_at=coalesce(chief_at,now()),owner_by=nm,owner_at=now() where id=v_issue;
    insert into public.attendance_issue_resolutions(issue_id,user_id,work_date,clock_in,clock_out,late_min,early_min,overtime_min,approved_by) values(v_issue,p_user,p_date,p_in,p_out,p_late,p_early,p_ot,auth.uid());
  end if;
  perform public.att_edit_log_write('direct_edit',p_user,p_date,to_char(p_date,'YYYY-MM'),jsonb_build_object('in',p_in,'out',p_out,'late',p_late,'early',p_early,'ot',p_ot,'reason',why,'entry_id',v_entry,'before',v_before));
end $f$;
revoke all on function public.att_direct_edit(uuid,date,time,time,int,int,int,text) from public,anon;
grant execute on function public.att_direct_edit(uuid,date,time,time,int,int,int,text) to authenticated;
commit;
