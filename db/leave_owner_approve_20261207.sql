-- 연차 신청과 취소·변경 요청을 원장도 바로 승인할 수 있게 함. 원장이 승인하면 신청서 「대표원장」 칸에 기록(owner_by·owner_at).
-- 운영 함수 본문에서 해당 줄만 바꿈(예상한 글이 없으면 멈춤 · 이미 적용됐으면 건너뜀).
-- 되돌리기: db/leave_owner_approve_20261207_rollback.sql
begin;
do $patch$
declare def text; a text; b text;
begin
  def:=pg_get_functiondef('public.process_leave_request(bigint,text)'::regprocedure);
  if position('role_name not in (''chief'',''owner'') and not public.leave_manager_can_approve()) or r.status' in def)=0 then
    a:='(role_name<>''chief'' and not public.leave_manager_can_approve()) or r.status not in';
    b:='(role_name not in (''chief'',''owner'') and not public.leave_manager_can_approve()) or r.status not in';
    if position(a in def)=0 then raise exception 'leave approve gate text not found'; end if;
    def:=replace(def,a,b);
    a:='set status=''승인'',chief_by=(select p.name from public.profiles as p where p.user_id=auth.uid()),chief_at=now() where';
    b:='set status=''승인'',chief_by=case when role_name=''owner'' then lr.chief_by else (select p.name from public.profiles as p where p.user_id=auth.uid()) end,chief_at=case when role_name=''owner'' then lr.chief_at else now() end,owner_by=case when role_name=''owner'' then (select p.name from public.profiles as p where p.user_id=auth.uid()) else lr.owner_by end,owner_at=case when role_name=''owner'' then now() else lr.owner_at end where';
    if position(a in def)=0 then raise exception 'leave approve stamp text not found'; end if;
    execute replace(def,a,b);
  end if;
  def:=pg_get_functiondef('public.process_leave_change(bigint,text)'::regprocedure);
  a:='(p_action=''approve'' and role_name<>''chief'' and not public.leave_manager_can_approve())';
  b:='(p_action=''approve'' and role_name not in (''chief'',''owner'') and not public.leave_manager_can_approve())';
  if position(b in def)=0 then
    if position(a in def)=0 then raise exception 'leave change gate text not found'; end if;
    execute replace(def,a,b);
  end if;
end $patch$;
commit;
