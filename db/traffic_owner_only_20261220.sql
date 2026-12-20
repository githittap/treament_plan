-- 방문자 관제센터 매니저 권한 전면 철회 및 원장 단독 전환 (2026-12-20)
-- 대상: landing_events · visitor_ip_labels · app_settings(visitor_watch.* / mkstat.*) · get_longterm_scouts · get_longterm_scouts_v2 · search_traffic_by_query · traffic_viewer_allowed()
-- 제외: 마케팅비(marketing.manager_view_enabled · ai_billing_events 등) 및 타 매니저 권한 무변경
begin;

-- 1) landing_events: 매니저 포함 조회 정책 제거 → 원장 단독 복원
drop policy if exists landing_events_select_viewer on public.landing_events;
drop policy if exists landing_events_select_owner on public.landing_events;
create policy landing_events_select_owner on public.landing_events
  for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid()
      and p.active
      and p.approved
      and p.role = 'owner'
  ));

-- 2) visitor_ip_labels: 매니저 정책 4종 제거 (visitor_ip_labels_owner_all 유지)
drop policy if exists visitor_ip_labels_manager_select on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_insert on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_update on public.visitor_ip_labels;
drop policy if exists visitor_ip_labels_manager_delete on public.visitor_ip_labels;

-- 3) app_settings: 방문자 감시관·방문 통계 설정 키는 원장만 조회 가능 (RESTRICTIVE)
--    INSERT/UPDATE는 기존 app_settings_insert_owner / app_settings_update_owner로 이미 원장 전용
drop policy if exists app_settings_traffic_owner_only on public.app_settings;
create policy app_settings_traffic_owner_only on public.app_settings
  as restrictive
  for select to authenticated
  using (
    (key not like 'visitor_watch.%' and key not like 'mkstat.%')
    or (select public.my_role()) = 'owner'
  );

-- 4) 방문자 관제 RPC 3종: owner 단독 검증으로 회수 (#variable_conflict use_column 유지)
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
    d := replace(d, 'and p.role in (''owner'',''manager'')', 'and p.role = ''owner''');
    d := replace(d, '-- 원장·매니저 계정 검증(12-16)', '-- 원장 계정 전용 검증');
    if position('and p.role = ''owner''' in d) = 0 then
      raise exception '% 원장 단독 검사 문구 누락', fn;
    end if;
    if position('manager' in lower(d)) > 0 then
      raise exception '% 본문에 manager 문자열 잔존', fn;
    end if;
    if position('#variable_conflict use_column' in d) = 0 then
      raise exception '% #variable_conflict use_column 누락', fn;
    end if;
    execute d;
  end loop;
end
$do$;

-- 5) 공용 조회 도우미 함수 제거 (위 정책 제거 이후)
drop function if exists public.traffic_viewer_allowed();

commit;
