-- Rollback Stage 2 strong ban helpers & RPCs safely:
--   1) Restores Stage 1 definitions of _vw_ip_is_clinic, visitor_release_atomic, and visitor_patch_false_ban_atomic FIRST
--      so no remaining function references dropped _vw_norm_fp2/_vw_norm_fp3 (prevents SQLSTATE 42883).
--   2) Drops Stage 2-only RPCs and helpers cleanly.

create or replace function public._vw_ip_is_clinic(p_ip text)
returns boolean
language plpgsql
stable
set search_path = ''
as $fn$
declare
  v_nip text := public._vw_norm_ip(p_ip);
  v_n6 text := '';
begin
  if v_nip = '' then return false; end if;
  if position(':' in v_nip) > 0 then
    v_n6 := public._vw_norm_net6(v_nip);
  end if;
  return exists (
    select 1 from public.visitor_ip_labels l
    where l.label = 'clinic_ignore'
      and (
        (lower(btrim(l.key)) like 'ip:%' and public._vw_norm_ip(substring(btrim(l.key) from 4)) = v_nip)
        or (v_n6 <> '' and lower(btrim(l.key)) like 'net6:%' and public._vw_norm_net6(substring(btrim(l.key) from 6)) = v_n6)
      )
  );
end;
$fn$;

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
  v_is_vid boolean := (lower(v_raw) like 'vid:%');
  v_vid text := '';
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
  v_structured_vids text[] := array[]::text[];
  v_released_vids text[] := array[]::text[];
  v_vk text;
  v_found_arch boolean := false;
  v_boundary_re text;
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

  if v_is_vid then
    v_vid := lower(btrim(substring(v_raw from 5)));
    if v_vid !~ '^v_[a-z0-9_-]{3,32}$' then
      return jsonb_build_object('ok', false, 'reason', 'invalid_vid');
    end if;
    v_vk := 'vid:' || v_vid;
    perform 1 from public.visitor_ip_labels where lower(btrim(key)) = v_vk and label = 'banned' for update;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'stale');
    end if;
    if p_action = 'return' then
      update public.visitor_ip_labels set label = 'auto_ban_exempt', memo = v_memo, updated_at = v_now where lower(btrim(key)) = v_vk and label = 'banned';
    else
      delete from public.visitor_ip_labels where lower(btrim(key)) = v_vk and label = 'banned';
    end if;
    v_released_vids := array[v_vk];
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
        'key', v_vk, 'ip', '', 'vid', v_vid, 'ip_version', 0,
        'banned_at', v_now_iso, 'returned_at', v_now_iso, 'status', 'returned', 'memo', v_memo,
        'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'), 'batch', 'hub_return_vid'
      )) || v_new_items;
    end if;
    insert into public.app_settings (key, value, updated_at)
    values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
    return jsonb_build_object('ok', true, 'action', p_action, 'released_vids', to_jsonb(v_released_vids));
  end if;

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

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    if lower(btrim(coalesce(v_elem->>'key', ''))) like 'vid:%' and btrim(coalesce(v_elem->>'reentry_source_ip', '')) <> '' then
      v_structured_vids := array_append(v_structured_vids, lower(btrim(v_elem->>'key')));
      if public._vw_norm_ip(v_elem->>'reentry_source_ip') = v_ip then
        v_linked_vids := array_append(v_linked_vids, lower(btrim(v_elem->>'key')));
      end if;
    end if;
  end loop;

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
    where lower(btrim(l.key)) like 'vid:%'
      and l.label = 'banned'
      and not (lower(btrim(l.key)) = any(v_structured_vids))
      and coalesce(l.memo, '') ~* v_boundary_re
  loop
    if not (lower(btrim(v_vk)) = any(v_linked_vids)) then
      v_linked_vids := array_append(v_linked_vids, lower(btrim(v_vk)));
    end if;
  end loop;

  foreach v_vk in array v_linked_vids loop
    if p_action = 'return' then
      update public.visitor_ip_labels set label = 'auto_ban_exempt', memo = v_memo, updated_at = v_now where lower(btrim(key)) = lower(btrim(v_vk)) and label = 'banned';
    else
      delete from public.visitor_ip_labels where lower(btrim(key)) = lower(btrim(v_vk)) and label = 'banned';
    end if;
    if found then
      v_released_vids := array_append(v_released_vids, lower(btrim(v_vk)));
    end if;
  end loop;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    if coalesce(v_elem->>'key', '') = any(v_alias_keys)
       or (lower(btrim(coalesce(v_elem->>'key', ''))) not like 'vid:%' and public._vw_norm_ip(v_elem->>'ip') = v_ip) then
      v_found_arch := true;
      if p_action = 'return' then
        v_elem := v_elem || jsonb_build_object('status', 'returned', 'returned_at', v_now_iso, 'memo', v_memo, 'false_ban_alert', false, 'ad_sync', jsonb_build_object('naver', 'removed', 'google', 'removed'));
      else
        v_elem := v_elem || jsonb_build_object('status', 'released', 'released_at', v_now_iso, 'false_ban_alert', false, 'ad_sync', jsonb_build_object('naver', 'removed', 'google', 'removed'));
      end if;
    elsif lower(btrim(coalesce(v_elem->>'key', ''))) = any(v_released_vids) then
      if p_action = 'return' then
        v_elem := v_elem || jsonb_build_object('status', 'returned', 'returned_at', v_now_iso, 'memo', v_memo);
      else
        v_elem := v_elem || jsonb_build_object('status', 'released', 'released_at', v_now_iso);
      end if;
    end if;
    v_new_items := v_new_items || jsonb_build_array(v_elem);
  end loop;

  if not v_found_arch and p_action = 'return' then
    v_new_items := jsonb_build_array(jsonb_build_object(
      'ip', v_ip, 'key', 'ip:' || v_ip, 'ip_version', case when position(':' in v_ip) > 0 then 6 else 4 end,
      'banned_at', v_now_iso, 'returned_at', v_now_iso, 'status', 'returned', 'memo', v_memo,
      'false_ban_alert', false, 'ad_sync', jsonb_build_object('naver', 'removed', 'google', 'removed'), 'batch', 'hub_return'
    )) || v_new_items;
  end if;

  insert into public.app_settings (key, value, updated_at)
  values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  return jsonb_build_object('ok', true, 'action', p_action, 'released_keys', to_jsonb(v_alias_keys), 'released_vids', to_jsonb(v_released_vids));
end;
$fn$;

create or replace function public.visitor_patch_false_ban_atomic(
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
  v_patched integer := 0;
  v_ip text;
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
    v_ip := public._vw_norm_ip(v_elem->>'ip');
    if v_ip <> ''
       and lower(btrim(coalesce(v_elem->>'key', ''))) not like 'vid:%'
       and coalesce(v_elem->>'status', '') = 'banned'
       and (p_updates ? v_ip)
       and jsonb_typeof(p_updates->v_ip) = 'object'
       and exists (
         select 1 from public.visitor_ip_labels l
         where l.label = 'banned' and lower(btrim(l.key)) like 'ip:%'
           and public._vw_norm_ip(substring(btrim(l.key) from 4)) = v_ip
       ) then
      v_patch := p_updates->v_ip;
      v_elem := v_elem || jsonb_build_object(
        'false_ban_alert', case when jsonb_typeof(v_patch->'false_ban_alert') = 'boolean' then (v_patch->'false_ban_alert')::boolean else false end,
        'false_ban_patient_prob', v_patch->'false_ban_patient_prob',
        'false_ban_risk_score', v_patch->'false_ban_risk_score'
      );
      v_patched := v_patched + 1;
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

revoke all on function public._vw_ip_is_clinic(text) from public, anon;
revoke all on function public.visitor_release_atomic(text, text, text, text) from public, anon;
revoke all on function public.visitor_patch_false_ban_atomic(jsonb, text) from public, anon;
grant execute on function public._vw_ip_is_clinic(text) to authenticated, service_role;
grant execute on function public.visitor_release_atomic(text, text, text, text) to authenticated, service_role;
grant execute on function public.visitor_patch_false_ban_atomic(jsonb, text) to authenticated, service_role;

drop function if exists public.visitor_patch_keep_banned_atomic(text, text);
drop function if exists public.visitor_patch_ban_memo_atomic(text, text, text);
drop function if exists public.visitor_patch_ad_sync_atomic(jsonb, text);
drop function if exists public.visitor_strong_ban_atomic(text, text, text, text, text, text, jsonb, text, text);
drop function if exists public._vw_norm_cid(text);
drop function if exists public._vw_norm_fp3(text);
drop function if exists public._vw_norm_fp2(text);
drop function if exists public._vw_ip_is_public(text);
