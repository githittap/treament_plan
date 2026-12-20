-- traffic_owner_only_20261220 되돌리기: 방문자 관제를 원장·매니저 열람(비차단 딱지 편집) 상태로 복구
begin;

create or replace function public.traffic_viewer_allowed()
returns boolean language sql stable security definer set search_path to 'public','pg_temp' as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid()
      and p.active
      and p.approved
      and p.role in ('owner','manager')
  );
$$;
revoke all on function public.traffic_viewer_allowed() from public, anon;
grant execute on function public.traffic_viewer_allowed() to authenticated;

drop policy if exists landing_events_select_owner on public.landing_events;
drop policy if exists landing_events_select_viewer on public.landing_events;
create policy landing_events_select_viewer on public.landing_events
  for select to authenticated using (public.traffic_viewer_allowed());

drop policy if exists visitor_ip_labels_manager_select on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_insert on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_update on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_delete on public.visitor_ip_labels;
create policy visitor_ip_labels_manager_select on public.visitor_ip_labels
  for select to authenticated using (public.traffic_viewer_allowed());
create policy visitor_ip_labels_manager_insert on public.visitor_ip_labels
  for insert to authenticated with check (public.traffic_viewer_allowed() and label <> 'banned');
create policy visitor_ip_labels_manager_update on public.visitor_ip_labels
  for update to authenticated using (public.traffic_viewer_allowed() and label <> 'banned')
  with check (public.traffic_viewer_allowed() and label <> 'banned');
create policy visitor_ip_labels_manager_delete on public.visitor_ip_labels
  for delete to authenticated using (public.traffic_viewer_allowed() and label <> 'banned');

drop policy if exists app_settings_traffic_owner_only on public.app_settings;

do $do$
declare
  fn text;
  d text;
begin
  foreach fn in array array[
    'public.get_longterm_scouts(integer)',
    'public.get_longterm_scouts_v2(integer)',
    'public.search_traffic_by_query(text,integer)'
  ] loop
    d := pg_get_functiondef(fn::regprocedure);
    if position('and p.role = ''owner''' in d) > 0 then
      d := replace(d, 'and p.role = ''owner''', 'and p.role in (''owner'',''manager'')');
      d := replace(d, '-- 원장 계정 전용 검증', '-- 원장·매니저 계정 검증(12-16)');
      execute d;
    end if;
  end loop;
end
$do$;

commit;
