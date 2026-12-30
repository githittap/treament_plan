-- M5 (1b DB): 복구·해제 시 광고 제외 즉시 동기화 대기(remove_pending) 기록 및 부분 패치 허용 (2026-12-29)
-- 원칙:
--   1) visitor_release_atomic: IP 복구(return) 또는 해제(unban) 시 ad_sync를 즉시 'removed'로 단정하지 않고
--      IPv4는 naver='remove_pending', IPv6는 naver='ipv4_only', google='remove_pending' + requested_at 기록.
--      파생 키(vid:/fp2:/fp3:) 단독 복구는 'not_applicable' 유지.
--   2) visitor_patch_ad_sync_atomic: naver·google 허용 화이트리스트에 'remove_pending' 추가.
--   3) 두 RPC 모두 security definer set search_path = '' 및 public/anon 실행 차단, authenticated/service_role 허용 유지.

create or replace function public.visitor_release_atomic(
  p_ip text,
  p_action text,
  p_memo text default '',
  p_now_iso text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_raw text := btrim(coalesce(p_ip, ''));
  v_low text := lower(v_raw);
  v_is_vid boolean := (v_low like 'vid:%');
  v_is_fp2 boolean := (v_low like 'fp2:%');
  v_is_fp3 boolean := (v_low like 'fp3:%');
  v_vid text := '';
  v_fp text := '';
  v_ip text := '';
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_memo text := coalesce(nullif(btrim(coalesce(p_memo, '')), ''), '원장 복구(자동차단 제외)');
  v_arch_ok boolean;
  v_items jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_alias_keys text[] := array[]::text[];
  v_linked_vids text[] := array[]::text[];
  v_linked_fps text[] := array[]::text[];
  v_structured_keys text[] := array[]::text[];
  v_released_vids text[] := array[]::text[];
  v_released_fps text[] := array[]::text[];
  v_target_keys text[] := array[]::text[];
  v_vk text;
  v_found_arch boolean := false;
  v_boundary_re text;
  v_ek text;
  v_src_ip_txt text;
  v_kind text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and public.my_role() <> 'owner' then
    raise exception 'owner_only';
  end if;
  if p_action is null or p_action not in ('return', 'unban') or v_raw = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_args');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  select r.p_ok, r.p_items into v_arch_ok, v_items from public._vw_read_archive_items() r;
  if not v_arch_ok then
    return jsonb_build_object('ok', false, 'reason', 'corrupted_archive');
  end if;

  -- 직접 파생 키(vid:/fp2:/fp3:) 해제·복구
  if v_is_vid or v_is_fp2 or v_is_fp3 then
    if v_is_vid then
      v_vid := lower(btrim(substring(v_raw from 5)));
      if v_vid !~ '^v_[a-z0-9_-]{3,32}$' then
        return jsonb_build_object('ok', false, 'reason', 'invalid_vid');
      end if;
      v_vk := 'vid:' || v_vid;
      v_kind := 'vid';
    elsif v_is_fp2 then
      v_fp := public._vw_norm_fp2(substring(v_raw from 5));
      if v_fp = '' then
        return jsonb_build_object('ok', false, 'reason', 'invalid_fp2');
      end if;
      v_vk := 'fp2:' || v_fp;
      v_kind := 'fp2';
    else
      v_fp := public._vw_norm_fp3(substring(v_raw from 5));
      if v_fp = '' then
        return jsonb_build_object('ok', false, 'reason', 'invalid_fp3');
      end if;
      v_vk := 'fp3:' || v_fp;
      v_kind := 'fp3';
    end if;

    select coalesce(array_agg(l.key), array[]::text[]) into v_target_keys
    from public.visitor_ip_labels l
    where lower(btrim(l.key)) = v_vk and l.label = 'banned';
    if array_length(v_target_keys, 1) is null then
      return jsonb_build_object('ok', false, 'reason', 'stale');
    end if;
    perform 1 from public.visitor_ip_labels where key = any(v_target_keys) for update;
    if p_action = 'return' then
      update public.visitor_ip_labels set label = 'auto_ban_exempt', memo = v_memo, updated_at = v_now
      where key = any(v_target_keys) and label = 'banned';
    else
      delete from public.visitor_ip_labels where key = any(v_target_keys) and label = 'banned';
    end if;
    if v_is_vid then
      v_released_vids := v_target_keys;
    else
      v_released_fps := v_target_keys;
    end if;
    for v_elem in select value from jsonb_array_elements(v_items) loop
      if jsonb_typeof(v_elem) <> 'object' then continue; end if;
      if lower(btrim(coalesce(v_elem->>'key', ''))) = v_vk then
        v_found_arch := true;
        if p_action = 'return' then
          v_elem := v_elem || jsonb_build_object('status', 'returned', 'returned_at', v_now_iso, 'memo', v_memo, 'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'));
        else
          v_elem := v_elem || jsonb_build_object('status', 'released', 'released_at', v_now_iso);
        end if;
      end if;
      v_new_items := v_new_items || jsonb_build_array(v_elem);
    end loop;
    if not v_found_arch and p_action = 'return' then
      v_new_items := jsonb_build_array(jsonb_build_object(
        'key', v_vk, 'ip', '',
        'vid', case when v_is_vid then v_vid else '' end,
        'fp2', case when v_is_fp2 then v_fp else '' end,
        'fp3', case when v_is_fp3 then v_fp else '' end,
        'ip_version', 0, 'banned_at', v_now_iso, 'returned_at', v_now_iso, 'status', 'returned', 'memo', v_memo,
        'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'),
        'batch', 'hub_return_' || v_kind
      )) || v_new_items;
    end if;
    insert into public.app_settings (key, value, updated_at)
    values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
    return jsonb_build_object('ok', true, 'action', p_action, 'released_vids', to_jsonb(v_released_vids), 'released_fps', to_jsonb(v_released_fps));
  end if;

  -- IP 해제/복구: 구형 풀어 쓴 IPv6 별칭 키 + 파생 vid:/fp2:/fp3: 모두 원자 처리
  v_ip := public._vw_norm_ip(v_raw);
  if v_ip = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_ip');
  end if;

  select coalesce(array_agg(l.key), array[]::text[]) into v_alias_keys
  from public.visitor_ip_labels l
  where l.label = 'banned'
    and lower(btrim(l.key)) like 'ip:%'
    and public._vw_norm_ip(substring(btrim(l.key) from 4)) = v_ip;

  if array_length(v_alias_keys, 1) is null then
    return jsonb_build_object('ok', false, 'reason', 'stale');
  end if;

  perform 1 from public.visitor_ip_labels where key = any(v_alias_keys) for update;

  if p_action = 'return' then
    update public.visitor_ip_labels set label = 'auto_ban_exempt', memo = v_memo, updated_at = v_now
    where key = any(v_alias_keys) and label = 'banned';
  else
    delete from public.visitor_ip_labels
    where key = any(v_alias_keys) and label = 'banned';
  end if;

  -- 구조화 필드 reentry_source_ip / strong_ban_source_ip 우선 수집
  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(btrim(coalesce(v_elem->>'key', '')));
    v_src_ip_txt := btrim(coalesce(nullif(btrim(coalesce(v_elem->>'reentry_source_ip', '')), ''), coalesce(v_elem->>'strong_ban_source_ip', '')));
    if v_ek ~ '^(vid|fp2|fp3):' and v_src_ip_txt <> '' then
      v_structured_keys := array_append(v_structured_keys, v_ek);
      if public._vw_norm_ip(v_src_ip_txt) = v_ip then
        if v_ek like 'vid:%' then
          if not (v_ek = any(v_linked_vids)) then v_linked_vids := array_append(v_linked_vids, v_ek); end if;
        else
          if not (v_ek = any(v_linked_fps)) then v_linked_fps := array_append(v_linked_fps, v_ek); end if;
        end if;
      end if;
    end if;
  end loop;

  -- 구조화 출처 IP가 없는 레거시 파생 vid:/fp2:/fp3: 는 메모 경계 일치로 보조 수집
  select '(^|[^0-9a-fA-F:.])(' || string_agg(distinct public._vw_escape_re(tok), '|') || ')($|[^0-9a-fA-F:.])'
    into v_boundary_re
  from (
    select v_ip as tok
    union all
    select lower(btrim(substring(btrim(ak) from 4))) from unnest(v_alias_keys) ak
    where lower(btrim(ak)) like 'ip:%' and btrim(substring(btrim(ak) from 4)) <> ''
  ) t;
  for v_vk in
    select l.key from public.visitor_ip_labels l
    where lower(btrim(l.key)) ~ '^(vid|fp2|fp3):'
      and l.label = 'banned'
      and not (lower(btrim(l.key)) = any(v_structured_keys))
      and coalesce(l.memo, '') ~* v_boundary_re
  loop
    if lower(btrim(v_vk)) like 'vid:%' then
      if not (v_vk = any(v_linked_vids)) then v_linked_vids := array_append(v_linked_vids, v_vk); end if;
    else
      if not (v_vk = any(v_linked_fps)) then v_linked_fps := array_append(v_linked_fps, v_vk); end if;
    end if;
  end loop;

  foreach v_vk in array v_linked_vids loop
    if p_action = 'return' then
      update public.visitor_ip_labels set label = 'auto_ban_exempt', memo = v_memo, updated_at = v_now
      where lower(btrim(key)) = lower(btrim(v_vk)) and label = 'banned';
    else
      delete from public.visitor_ip_labels
      where lower(btrim(key)) = lower(btrim(v_vk)) and label = 'banned';
    end if;
    if found then
      v_released_vids := array_append(v_released_vids, lower(btrim(v_vk)));
    end if;
  end loop;

  foreach v_vk in array v_linked_fps loop
    if p_action = 'return' then
      update public.visitor_ip_labels set label = 'auto_ban_exempt', memo = v_memo, updated_at = v_now
      where lower(btrim(key)) = lower(btrim(v_vk)) and label = 'banned';
    else
      delete from public.visitor_ip_labels
      where lower(btrim(key)) = lower(btrim(v_vk)) and label = 'banned';
    end if;
    if found then
      v_released_fps := array_append(v_released_fps, lower(btrim(v_vk)));
    end if;
  end loop;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(btrim(coalesce(v_elem->>'key', '')));
    if coalesce(v_elem->>'key', '') = any(v_alias_keys)
       or (v_ek !~ '^(vid|fp2|fp3):' and public._vw_norm_ip(v_elem->>'ip') = v_ip) then
      v_found_arch := true;
      if p_action = 'return' then
        v_elem := v_elem || jsonb_build_object(
          'status', 'returned', 'returned_at', v_now_iso, 'memo', v_memo, 'false_ban_alert', false,
          'ad_sync', jsonb_build_object(
            'naver', case when position(':' in v_ip) > 0 then 'ipv4_only' else 'remove_pending' end,
            'google', 'remove_pending',
            'requested_at', v_now_iso
          )
        );
      else
        v_elem := v_elem || jsonb_build_object(
          'status', 'released', 'released_at', v_now_iso, 'false_ban_alert', false,
          'ad_sync', jsonb_build_object(
            'naver', case when position(':' in v_ip) > 0 then 'ipv4_only' else 'remove_pending' end,
            'google', 'remove_pending',
            'requested_at', v_now_iso
          )
        );
      end if;
    elsif (v_ek = any(v_released_vids)) or (v_ek = any(v_released_fps)) then
      if p_action = 'return' then
        v_elem := v_elem || jsonb_build_object('status', 'returned', 'returned_at', v_now_iso, 'memo', v_memo);
      else
        v_elem := v_elem || jsonb_build_object('status', 'released', 'released_at', v_now_iso);
      end if;
    end if;
    v_new_items := v_new_items || jsonb_build_array(v_elem);
  end loop;

  if not v_found_arch then
    if p_action = 'return' then
      v_new_items := jsonb_build_array(jsonb_build_object(
        'ip', v_ip, 'key', 'ip:' || v_ip, 'ip_version', case when position(':' in v_ip) > 0 then 6 else 4 end,
        'banned_at', v_now_iso, 'returned_at', v_now_iso, 'status', 'returned', 'memo', v_memo,
        'false_ban_alert', false,
        'ad_sync', jsonb_build_object(
          'naver', case when position(':' in v_ip) > 0 then 'ipv4_only' else 'remove_pending' end,
          'google', 'remove_pending',
          'requested_at', v_now_iso
        ),
        'batch', 'hub_return'
      )) || v_new_items;
    else
      v_new_items := jsonb_build_array(jsonb_build_object(
        'ip', v_ip, 'key', 'ip:' || v_ip, 'ip_version', case when position(':' in v_ip) > 0 then 6 else 4 end,
        'banned_at', v_now_iso, 'released_at', v_now_iso, 'status', 'released',
        'false_ban_alert', false,
        'ad_sync', jsonb_build_object(
          'naver', case when position(':' in v_ip) > 0 then 'ipv4_only' else 'remove_pending' end,
          'google', 'remove_pending',
          'requested_at', v_now_iso
        ),
        'batch', 'hub_release'
      )) || v_new_items;
    end if;
  end if;

  insert into public.app_settings (key, value, updated_at)
  values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  return jsonb_build_object(
    'ok', true,
    'action', p_action,
    'released_keys', to_jsonb(v_alias_keys),
    'released_vids', to_jsonb(v_released_vids),
    'released_fps', to_jsonb(v_released_fps)
  );
end;
$fn$;

create or replace function public.visitor_patch_ad_sync_atomic(
  p_updates jsonb,
  p_now_iso text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_arch_ok boolean;
  v_items jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_patch jsonb;
  v_cur_sync jsonb;
  v_next_sync jsonb;
  v_patched integer := 0;
  v_ip text;
  v_ek text;
  v_naver text;
  v_google text;
  v_synced_at text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and public.my_role() <> 'owner' then
    raise exception 'owner_only';
  end if;
  if p_updates is null or jsonb_typeof(p_updates) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_updates');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  select r.p_ok, r.p_items into v_arch_ok, v_items from public._vw_read_archive_items() r;
  if not v_arch_ok then
    return jsonb_build_object('ok', false, 'reason', 'corrupted_archive');
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(btrim(coalesce(v_elem->>'key', '')));
    v_ip := public._vw_norm_ip(coalesce(nullif(btrim(coalesce(v_elem->>'ip', '')), ''), case when v_ek like 'ip:%' then substring(btrim(v_elem->>'key') from 4) else '' end));
    if v_ip <> ''
       and v_ek !~ '^(vid|fp2|fp3|fp):'
       and (p_updates ? v_ip)
       and jsonb_typeof(p_updates->v_ip) = 'object' then
      v_patch := p_updates->v_ip;
      v_cur_sync := case when jsonb_typeof(v_elem->'ad_sync') = 'object' then v_elem->'ad_sync' else '{}'::jsonb end;
      v_naver := coalesce(v_patch->>'naver', v_cur_sync->>'naver', 'pending');
      v_google := coalesce(v_patch->>'google', v_cur_sync->>'google', 'pending');
      if v_naver not in ('pending', 'remove_pending', 'synced', 'removed', 'ipv4_only', 'not_applicable') then
        v_naver := coalesce(v_cur_sync->>'naver', 'pending');
      end if;
      if v_google not in ('pending', 'remove_pending', 'synced', 'removed', 'not_applicable') then
        v_google := coalesce(v_cur_sync->>'google', 'pending');
      end if;
      v_synced_at := coalesce(nullif(btrim(coalesce(v_patch->>'synced_at', '')), ''), v_now_iso);
      if v_naver <> coalesce(v_cur_sync->>'naver', '') or v_google <> coalesce(v_cur_sync->>'google', '') then
        v_next_sync := v_cur_sync || jsonb_build_object('naver', v_naver, 'google', v_google, 'synced_at', v_synced_at);
        v_elem := v_elem || jsonb_build_object('ad_sync', v_next_sync);
        v_patched := v_patched + 1;
      end if;
    end if;
    v_new_items := v_new_items || jsonb_build_array(v_elem);
  end loop;

  if v_patched > 0 then
    insert into public.app_settings (key, value, updated_at)
    values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
  end if;

  return jsonb_build_object('ok', true, 'patched', v_patched);
end;
$fn$;

revoke all on function public.visitor_release_atomic(text, text, text, text) from public, anon;
revoke all on function public.visitor_patch_ad_sync_atomic(jsonb, text) from public, anon;

grant execute on function public.visitor_release_atomic(text, text, text, text) to authenticated, service_role;
grant execute on function public.visitor_patch_ad_sync_atomic(jsonb, text) to authenticated, service_role;
