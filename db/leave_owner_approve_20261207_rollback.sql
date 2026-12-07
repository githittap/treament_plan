-- db/leave_owner_approve_20261207.sql 되돌리기(원장은 다시 반려만). 이미 원장이 승인한 기록은 그대로 둠.
begin;
do $patch$
declare def text;
begin
  def:=pg_get_functiondef('public.process_leave_request(bigint,text)'::regprocedure);
  def:=replace(def,'(role_name not in (''chief'',''owner'') and not public.leave_manager_can_approve()) or r.status not in','(role_name<>''chief'' and not public.leave_manager_can_approve()) or r.status not in');
  def:=replace(def,'set status=''승인'',chief_by=case when role_name=''owner'' then lr.chief_by else (select p.name from public.profiles as p where p.user_id=auth.uid()) end,chief_at=case when role_name=''owner'' then lr.chief_at else now() end,owner_by=case when role_name=''owner'' then (select p.name from public.profiles as p where p.user_id=auth.uid()) else lr.owner_by end,owner_at=case when role_name=''owner'' then now() else lr.owner_at end where','set status=''승인'',chief_by=(select p.name from public.profiles as p where p.user_id=auth.uid()),chief_at=now() where');
  execute def;
  def:=pg_get_functiondef('public.process_leave_change(bigint,text)'::regprocedure);
  execute replace(def,'(p_action=''approve'' and role_name not in (''chief'',''owner'') and not public.leave_manager_can_approve())','(p_action=''approve'' and role_name<>''chief'' and not public.leave_manager_can_approve())');
end $patch$;
commit;
