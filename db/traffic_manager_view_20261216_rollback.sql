-- traffic_manager_view_20261216 되돌리기: 방문자 관제를 다시 원장 전용으로
begin;
drop policy if exists landing_events_select_viewer on public.landing_events;
drop policy if exists landing_events_select_owner on public.landing_events;
create policy landing_events_select_owner on public.landing_events
  for select to authenticated using (exists (select 1 from public.profiles p
    where p.user_id = auth.uid() and p.active and p.approved and p.role = 'owner'));
drop policy if exists visitor_ip_labels_manager_select on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_insert on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_update on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_delete on public.visitor_ip_labels;
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.get_longterm_scouts(integer)'::regprocedure);
  d := replace(d, 'and p.role in (''owner'',''manager'')', 'and p.role = ''owner''');
  d := replace(d, '-- 원장·매니저 계정 검증(12-16)', '-- 원장 계정 전용 검증');
  execute d;
end
$do$;
drop function if exists public.traffic_viewer_allowed();
commit;
