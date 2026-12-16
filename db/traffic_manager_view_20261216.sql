-- 방문자 관제를 매니저에게 열기 (원장 12-16)
-- 매니저: 방문 기록·장기 정찰 보기 + 딱지(병원제외·경쟁·대행사·감시)·메모 쓰기.
-- 영구 차단(banned) 만들기·고치기·풀기는 지금처럼 원장만.
begin;

create or replace function public.traffic_viewer_allowed()
returns boolean language sql stable security definer set search_path to 'public','pg_temp' as $$
  select exists (select 1 from public.profiles p
    where p.user_id = auth.uid() and p.active and p.approved and p.role in ('owner','manager'));
$$;
revoke all on function public.traffic_viewer_allowed() from public, anon;
grant execute on function public.traffic_viewer_allowed() to authenticated;

drop policy if exists landing_events_select_owner on public.landing_events;
drop policy if exists landing_events_select_viewer on public.landing_events;
create policy landing_events_select_viewer on public.landing_events
  for select to authenticated using (public.traffic_viewer_allowed());

-- 원장 정책(visitor_ip_labels_owner_all)은 그대로 둔다. 매니저 몫만 더한다.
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

-- 장기 정찰 함수: 원장 전용 검사를 원장·매니저로 넓힘(본문은 그대로)
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.get_longterm_scouts(integer)'::regprocedure);
  if position('and p.role = ''owner''' in d) = 0 then raise exception 'get_longterm_scouts 원장 검사 문구를 찾지 못함'; end if;
  d := replace(d, 'and p.role = ''owner''', 'and p.role in (''owner'',''manager'')');
  d := replace(d, '-- 원장 계정 전용 검증', '-- 원장·매니저 계정 검증(12-16)');
  execute d;
end
$do$;

-- 장기 정찰 함수가 반환 칸 이름(city 등)과 내부 칸 이름이 겹쳐 늘 오류로 멈추던 것 수정(화면엔 「반복 방문 없음」으로만 보였음)
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.get_longterm_scouts(integer)'::regprocedure);
  if position('#variable_conflict' in d) = 0 then
    d := replace(d, E'AS $function$\nbegin', E'AS $function$\n#variable_conflict use_column\nbegin');
    if position('#variable_conflict' in d) = 0 then raise exception '함수 머리를 찾지 못함'; end if;
    execute d;
  end if;
end
$do$;

commit;
