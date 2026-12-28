-- Stage 2: 🔥 강력차단 원클릭 3중 차단(IP + vid: + 비공유 fp2:/fp3:) 원자 RPC 및 파생 키 통합 복구·해제 (2026-12-26 R2)
-- 원칙:
--   1) 기존 Stage 1 RPC(visitor_ban_atomic, visitor_auto_ban_atomic)는 무변경 유지.
--   2) 구형 지문(fp:) 및 공유 기기(shared_fp2/shared_fp3: 서로 다른 유효 vid 3개 이상 또는 정규화 clarity_id 3개 이상)는 절대 차단하지 않음.
--   3) 비공인 IP·병원 보호(clinic_ignore: ip/net6/vid/fp2/fp3)·복구 면제(auto_ban_exempt) 보호를 트랜잭션 안에서 재검증(대문자 IP:/NET6: 포함).
--   4) 원본 IP 복구(return) 또는 해제(unban) 시 reentry_source_ip/strong_ban_source_ip(또는 레거시 메모 경계)로 연결된 vid:/fp2:/fp3: 함께 처리.
--   5) 광고 동기화(ad_sync)·메모 수정은 전체 ban_archive 덮어쓰기 없이 원자 부분 패치 RPC로만 수행.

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

create or replace function public._vw_ip_is_public(p_raw text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_nip text := public._vw_norm_ip(p_raw);
  v_inet inet;
begin
  if v_nip = '' then return false; end if;
  begin
    v_inet := v_nip::inet;
  exception when others then
    return false;
  end;
  if family(v_inet) = 4 then
    if v_inet <<= '0.0.0.0/8'::inet
       or v_inet <<= '10.0.0.0/8'::inet
       or v_inet <<= '100.64.0.0/10'::inet
       or v_inet <<= '127.0.0.0/8'::inet
       or v_inet <<= '169.254.0.0/16'::inet
       or v_inet <<= '172.16.0.0/12'::inet
       or v_inet <<= '192.168.0.0/16'::inet
       or v_inet <<= '224.0.0.0/3'::inet then
      return false;
    end if;
    return true;
  end if;
  if v_inet = '::1'::inet
     or v_inet = '::'::inet
     or v_inet <<= 'fc00::/7'::inet
     or v_inet <<= 'fe80::/10'::inet
     or v_inet <<= 'ff00::/8'::inet then
    return false;
  end if;
  return true;
end;
$fn$;

create or replace function public._vw_norm_fp2(p_raw text)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select case
    when lower(regexp_replace(coalesce(p_raw, ''), '^\s+|\s+$', '', 'g')) ~ '^fp2_[0-9a-f]{8,16}$'
      then lower(regexp_replace(coalesce(p_raw, ''), '^\s+|\s+$', '', 'g'))
    else ''
  end;
$fn$;

create or replace function public._vw_norm_fp3(p_raw text)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select case
    when lower(regexp_replace(coalesce(p_raw, ''), '^\s+|\s+$', '', 'g')) ~ '^fp3_[0-9a-f]{16}$'
      then lower(regexp_replace(coalesce(p_raw, ''), '^\s+|\s+$', '', 'g'))
    else ''
  end;
$fn$;

create or replace function public._vw_norm_cid(p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_s text := regexp_replace(coalesce(p_raw, ''), E'[\\r\\n]+', '', 'g');
begin
  v_s := btrim(v_s);
  if v_s = '' then return ''; end if;
  v_s := replace(replace(replace(replace(v_s, '%5e', '^'), '%5E', '^'), '%7c', '|'), '%7C', '|');
  v_s := btrim(split_part(split_part(v_s, '^', 1), '|', 1));
  if v_s = '' then return ''; end if;
  return left(v_s, 64);
end;
$fn$;

create or replace function public.visitor_strong_ban_atomic(
  p_ip text,
  p_memo text,
  p_net6 text default '',
  p_vid text default '',
  p_fp2 text default '',
  p_fp3 text default '',
  p_ip_archive jsonb default null,
  p_now_iso text default '',
  p_expected_ip_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ip text := public._vw_norm_ip(p_ip);
  v_vid_raw text := lower(btrim(coalesce(p_vid, '')));
  v_fp2_raw text := lower(btrim(coalesce(p_fp2, '')));
  v_fp3_raw text := lower(btrim(coalesce(p_fp3, '')));
  v_vid text := '';
  v_fp2 text := '';
  v_fp3 text := '';
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_ip_key text;
  v_memo text := coalesce(nullif(btrim(coalesce(p_memo, '')), ''), '🔥 강력차단');
  v_cur_ip_label text;
  v_ip_exists boolean := false;
  v_alias_keys text[] := array[]::text[];
  v_has_banned_alias boolean := false;
  v_prev_ip_arch jsonb := null;
  v_prev_ip_arch_status text := '';
  v_merged_keys text[] := array[]::text[];
  v_prev_k_json jsonb;
  v_prev_k text;
  v_prev_banned_at text;
  v_prev_ad_sync jsonb;
  v_merged_ad_sync jsonb;
  v_ip_is_upgrade boolean := false;
  v_ek text;
  v_cur_label text;
  v_vid_banned boolean := false;
  v_vid_skip text := '';
  v_fp2_banned boolean := false;
  v_fp2_skip text := '';
  v_fp3_banned boolean := false;
  v_fp3_skip text := '';
  v_derived_keys text[] := array[]::text[];
  v_arch_ok boolean;
  v_items jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_ip_arch_base jsonb;
  v_vid_count integer := 0;
  v_cid_count integer := 0;
  v_multi_fp integer := 0;
  v_fp_on_clinic boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role' and public.my_role() <> 'owner' then
    raise exception 'owner_only';
  end if;
  if v_ip = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_ip');
  end if;
  if not public._vw_ip_is_public(v_ip) then
    return jsonb_build_object('ok', false, 'reason', 'non_public_ip');
  end if;
  if v_vid_raw <> '' then
    if v_vid_raw !~ '^v_[a-z0-9_-]{3,32}$' then
      return jsonb_build_object('ok', false, 'reason', 'invalid_vid');
    end if;
    v_vid := v_vid_raw;
  end if;
  if v_fp2_raw <> '' then
    v_fp2 := public._vw_norm_fp2(v_fp2_raw);
    if v_fp2 = '' then
      return jsonb_build_object('ok', false, 'reason', 'invalid_fp2');
    end if;
  end if;
  if v_fp3_raw <> '' then
    v_fp3 := public._vw_norm_fp3(v_fp3_raw);
    if v_fp3 = '' then
      return jsonb_build_object('ok', false, 'reason', 'invalid_fp3');
    end if;
  end if;
  if p_ip_archive is not null and jsonb_typeof(p_ip_archive) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_archive_entry');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  if public._vw_ip_is_clinic(v_ip) then
    return jsonb_build_object('ok', false, 'reason', 'clinic_ignore');
  end if;

  select coalesce(array_agg(l.key), array[]::text[]) into v_alias_keys
  from public.visitor_ip_labels l
  where lower(btrim(l.key)) like 'ip:%'
    and public._vw_norm_ip(substring(btrim(l.key) from 4)) = v_ip;

  if exists (
    select 1 from public.visitor_ip_labels l
    where l.key = any(v_alias_keys) and l.label = 'clinic_ignore'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'clinic_ignore');
  end if;

  if exists (
    select 1 from public.visitor_ip_labels l
    where l.key = any(v_alias_keys) and l.label = 'auto_ban_exempt'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'auto_ban_exempt');
  end if;

  select exists (
    select 1 from public.visitor_ip_labels l
    where l.key = any(v_alias_keys) and l.label = 'banned'
  ) into v_has_banned_alias;

  v_ip_key := 'ip:' || v_ip;
  select l.label into v_cur_ip_label from public.visitor_ip_labels l where l.key = v_ip_key for update;
  v_ip_exists := found;
  if v_ip_exists and v_cur_ip_label = 'clinic_ignore' then
    return jsonb_build_object('ok', false, 'reason', 'clinic_ignore');
  end if;
  if v_ip_exists and v_cur_ip_label = 'auto_ban_exempt' then
    return jsonb_build_object('ok', false, 'reason', 'auto_ban_exempt');
  end if;
  if p_expected_ip_label is not null then
    if p_expected_ip_label = '' and (v_ip_exists or v_has_banned_alias) then
      return jsonb_build_object('ok', false, 'reason', 'stale');
    elsif p_expected_ip_label = 'banned' then
      if (v_ip_exists and v_cur_ip_label <> 'banned') or (not v_ip_exists and not v_has_banned_alias) then
        return jsonb_build_object('ok', false, 'reason', 'stale');
      end if;
    elsif p_expected_ip_label <> '' and (not v_ip_exists or v_cur_ip_label <> p_expected_ip_label) then
      return jsonb_build_object('ok', false, 'reason', 'stale');
    end if;
  end if;

  select r.p_ok, r.p_items into v_arch_ok, v_items from public._vw_read_archive_items() r;
  if not v_arch_ok then
    return jsonb_build_object('ok', false, 'reason', 'corrupted_archive');
  end if;

  if v_ip_exists then
    update public.visitor_ip_labels
    set label = 'banned', memo = v_memo, updated_at = v_now
    where key = v_ip_key;
  else
    insert into public.visitor_ip_labels (key, label, memo, updated_at)
    values (v_ip_key, 'banned', v_memo, v_now);
  end if;

  -- 1) 파생 브라우저 표식(vid:)
  if v_vid <> '' then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(btrim(l.key)) = 'vid:' || v_vid
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1 for update;
    if found then
      v_vid_skip := 'existing_label:' || v_cur_label;
    elsif not exists (
      select 1 from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_vid(e.detail->>'vid') = v_vid
    ) then
      v_vid_skip := 'vid_not_on_ip';
    elsif exists (
      select 1 from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_vid(e.detail->>'vid') ~ '^v_[a-z0-9_-]{3,32}$'
        and public._vw_norm_vid(e.detail->>'vid') <> v_vid
    ) then
      v_vid_skip := 'multiple_vids_on_ip';
    elsif exists (
      select 1 from public.landing_events e
      where public._vw_norm_vid(e.detail->>'vid') = v_vid
        and public._vw_ip_is_clinic(e.ip)
    ) then
      v_vid_skip := 'shared_with_clinic';
    else
      insert into public.visitor_ip_labels (key, label, memo, updated_at)
      values ('vid:' || v_vid, 'banned', '🔥 강력차단 동반 브라우저 (원본 ' || v_ip || ')', v_now);
      v_vid_banned := true;
      v_derived_keys := array_append(v_derived_keys, 'vid:' || v_vid);
    end if;
  end if;

  -- 2) 파생 비공유 정밀 지문 v2(fp2:) — 구형 fp: 불가, 공유 기기(유효 vid 3개↑ 또는 정규화 clarity_id 3개↑)·복수 fp2·병원 IP 공유 제외
  if v_fp2 <> '' then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(btrim(l.key)) = 'fp2:' || v_fp2
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1 for update;
    if found then
      v_fp2_skip := 'existing_label:' || v_cur_label;
    elsif not exists (
      select 1 from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_fp2(e.detail->>'device_fp_v2') = v_fp2
    ) then
      v_fp2_skip := 'fp2_not_on_ip';
    else
      select count(distinct public._vw_norm_fp2(e.detail->>'device_fp_v2')) into v_multi_fp
      from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_fp2(e.detail->>'device_fp_v2') <> '';
      if v_multi_fp > 1 then
        v_fp2_skip := 'multiple_fp2_on_ip';
      else
        select
          coalesce(bool_or(public._vw_ip_is_clinic(e.ip)), false),
          count(distinct public._vw_norm_vid(e.detail->>'vid')) filter (where public._vw_norm_vid(e.detail->>'vid') ~ '^v_[a-z0-9_-]{3,32}$'),
          count(distinct public._vw_norm_cid(e.detail->>'clarity_id')) filter (where public._vw_norm_cid(e.detail->>'clarity_id') <> '')
          into v_fp_on_clinic, v_vid_count, v_cid_count
        from public.landing_events e
        where public._vw_norm_fp2(e.detail->>'device_fp_v2') = v_fp2;
        if v_fp_on_clinic then
          v_fp2_skip := 'shared_with_clinic';
        elsif v_vid_count >= 3 or v_cid_count >= 3 then
          v_fp2_skip := 'shared_fp2';
        else
          insert into public.visitor_ip_labels (key, label, memo, updated_at)
          values ('fp2:' || v_fp2, 'banned', '🔥 강력차단 동반 정밀지문v2 (원본 ' || v_ip || ')', v_now);
          v_fp2_banned := true;
          v_derived_keys := array_append(v_derived_keys, 'fp2:' || v_fp2);
        end if;
      end if;
    end if;
  end if;

  -- 3) 파생 비공유 정밀 지문 v3(fp3:) — 동일 비공유/병원 보호/복수 fp3 검증
  if v_fp3 <> '' then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(btrim(l.key)) = 'fp3:' || v_fp3
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1 for update;
    if found then
      v_fp3_skip := 'existing_label:' || v_cur_label;
    elsif not exists (
      select 1 from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_fp3(e.detail->>'device_fp_v3') = v_fp3
    ) then
      v_fp3_skip := 'fp3_not_on_ip';
    else
      select count(distinct public._vw_norm_fp3(e.detail->>'device_fp_v3')) into v_multi_fp
      from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_fp3(e.detail->>'device_fp_v3') <> '';
      if v_multi_fp > 1 then
        v_fp3_skip := 'multiple_fp3_on_ip';
      else
        select
          coalesce(bool_or(public._vw_ip_is_clinic(e.ip)), false),
          count(distinct public._vw_norm_vid(e.detail->>'vid')) filter (where public._vw_norm_vid(e.detail->>'vid') ~ '^v_[a-z0-9_-]{3,32}$'),
          count(distinct public._vw_norm_cid(e.detail->>'clarity_id')) filter (where public._vw_norm_cid(e.detail->>'clarity_id') <> '')
          into v_fp_on_clinic, v_vid_count, v_cid_count
        from public.landing_events e
        where public._vw_norm_fp3(e.detail->>'device_fp_v3') = v_fp3;
        if v_fp_on_clinic then
          v_fp3_skip := 'shared_with_clinic';
        elsif v_vid_count >= 3 or v_cid_count >= 3 then
          v_fp3_skip := 'shared_fp3';
        else
          insert into public.visitor_ip_labels (key, label, memo, updated_at)
          values ('fp3:' || v_fp3, 'banned', '🔥 강력차단 동반 정밀지문v3 (원본 ' || v_ip || ')', v_now);
          v_fp3_banned := true;
          v_derived_keys := array_append(v_derived_keys, 'fp3:' || v_fp3);
        end if;
      end if;
    end if;
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(btrim(coalesce(v_elem->>'key', '')));
    if v_ek ~ '^(vid|fp2|fp3|fp):' then continue; end if;
    if v_ek = v_ip_key
       or public._vw_norm_ip(coalesce(nullif(btrim(coalesce(v_elem->>'ip', '')), ''), case when v_ek like 'ip:%' then substring(btrim(v_elem->>'key') from 4) else '' end)) = v_ip then
      if v_prev_ip_arch is null
         or (v_prev_ip_arch_status <> 'banned' and coalesce(v_elem->>'status', '') = 'banned') then
        v_prev_ip_arch := v_elem;
        v_prev_ip_arch_status := coalesce(v_elem->>'status', '');
      end if;
    end if;
  end loop;

  v_ip_is_upgrade := ((v_ip_exists and v_cur_ip_label = 'banned') or v_has_banned_alias) and v_prev_ip_arch is not null;
  v_merged_keys := v_derived_keys;
  if v_ip_is_upgrade and jsonb_typeof(v_prev_ip_arch->'strong_ban_keys') = 'array' then
    for v_prev_k_json in select value from jsonb_array_elements(v_prev_ip_arch->'strong_ban_keys') loop
      if jsonb_typeof(v_prev_k_json) <> 'string' then continue; end if;
      v_prev_k := lower(btrim(v_prev_k_json #>> '{}'));
      if v_prev_k <> '' and not (v_prev_k = any(v_merged_keys)) then
        v_merged_keys := array_append(v_merged_keys, v_prev_k);
      end if;
    end loop;
  end if;

  if v_ip_is_upgrade then
    v_prev_banned_at := nullif(btrim(coalesce(v_prev_ip_arch->>'banned_at', '')), '');
    v_prev_ad_sync := case when jsonb_typeof(v_prev_ip_arch->'ad_sync') = 'object' then v_prev_ip_arch->'ad_sync' else null end;
    v_merged_ad_sync := coalesce(
      v_prev_ad_sync,
      jsonb_build_object('naver', case when position(':' in v_ip) > 0 then 'ipv4_only' else 'pending' end, 'google', 'pending')
    );
    v_ip_arch_base := coalesce(p_ip_archive, '{}'::jsonb) || v_prev_ip_arch || jsonb_build_object(
      'key', v_ip_key,
      'ip', v_ip,
      'ip_version', case when position(':' in v_ip) > 0 then 6 else 4 end,
      'status', 'banned',
      'memo', v_memo,
      'banned_at', coalesce(v_prev_banned_at, nullif(coalesce(p_ip_archive->>'banned_at', ''), ''), v_now_iso),
      'strong_ban', true,
      'strong_ban_keys', to_jsonb(v_merged_keys),
      'strong_ban_upgraded_at', v_now_iso,
      'source', 'manual_owner_strong',
      'batch', 'hub_strong',
      'ad_sync', v_merged_ad_sync
    );
  else
    v_ip_arch_base := coalesce(p_ip_archive, '{}'::jsonb) || jsonb_build_object(
      'key', v_ip_key,
      'ip', v_ip,
      'ip_version', case when position(':' in v_ip) > 0 then 6 else 4 end,
      'status', 'banned',
      'memo', v_memo,
      'banned_at', coalesce(nullif(coalesce(p_ip_archive->>'banned_at', ''), ''), v_now_iso),
      'strong_ban', true,
      'strong_ban_keys', to_jsonb(v_merged_keys),
      'source', 'manual_owner_strong',
      'batch', 'hub_strong',
      'ad_sync', jsonb_build_object('naver', case when position(':' in v_ip) > 0 then 'ipv4_only' else 'pending' end, 'google', 'pending')
    );
  end if;
  v_new_items := v_new_items || jsonb_build_array(v_ip_arch_base);

  if v_vid_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'vid:' || v_vid, 'vid', v_vid, 'ip', '', 'observed_ip', v_ip,
      'reentry_source_ip', v_ip, 'strong_ban_source_ip', v_ip, 'ip_version', 0,
      'banned_at', v_now_iso, 'status', 'banned',
      'memo', '🔥 강력차단 동반 브라우저 (원본 ' || v_ip || ')',
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'),
      'source', 'manual_owner_strong_vid', 'batch', 'hub_strong_vid'
    ));
  end if;
  if v_fp2_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'fp2:' || v_fp2, 'fp2', v_fp2, 'ip', '', 'observed_ip', v_ip,
      'reentry_source_ip', v_ip, 'strong_ban_source_ip', v_ip, 'ip_version', 0,
      'banned_at', v_now_iso, 'status', 'banned',
      'memo', '🔥 강력차단 동반 정밀지문v2 (원본 ' || v_ip || ')',
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'),
      'source', 'manual_owner_strong_fp2', 'batch', 'hub_strong_fp2'
    ));
  end if;
  if v_fp3_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'fp3:' || v_fp3, 'fp3', v_fp3, 'ip', '', 'observed_ip', v_ip,
      'reentry_source_ip', v_ip, 'strong_ban_source_ip', v_ip, 'ip_version', 0,
      'banned_at', v_now_iso, 'status', 'banned',
      'memo', '🔥 강력차단 동반 정밀지문v3 (원본 ' || v_ip || ')',
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'),
      'source', 'manual_owner_strong_fp3', 'batch', 'hub_strong_fp3'
    ));
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(btrim(coalesce(v_elem->>'key', '')));
    if v_ek = v_ip_key then continue; end if;
    if v_ek !~ '^(vid|fp2|fp3|fp):' and public._vw_norm_ip(coalesce(nullif(btrim(coalesce(v_elem->>'ip', '')), ''), case when v_ek like 'ip:%' then substring(btrim(v_elem->>'key') from 4) else '' end)) = v_ip then continue; end if;
    if v_vid_banned and v_ek = 'vid:' || v_vid then continue; end if;
    if v_fp2_banned and v_ek = 'fp2:' || v_fp2 then continue; end if;
    if v_fp3_banned and v_ek = 'fp3:' || v_fp3 then continue; end if;
    v_new_items := v_new_items || jsonb_build_array(v_elem);
  end loop;

  insert into public.app_settings (key, value, updated_at)
  values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  return jsonb_build_object(
    'ok', true,
    'ip_banned', true,
    'upgraded', v_ip_is_upgrade,
    'vid_banned', v_vid_banned,
    'vid_skip_reason', v_vid_skip,
    'fp2_banned', v_fp2_banned,
    'fp2_skip_reason', v_fp2_skip,
    'fp3_banned', v_fp3_banned,
    'fp3_skip_reason', v_fp3_skip,
    'derived_keys', to_jsonb(v_merged_keys),
    'archive_updated', true
  );
end;
$fn$;

-- visitor_release_atomic 확장:
--   - 직접 vid:/fp2:/fp3: 복구·해제 지원
--   - 원본 IP 복구·해제 시 reentry_source_ip/strong_ban_source_ip(또는 레거시 메모 경계)로 파생된 vid:/fp2:/fp3: 통합 해제/복구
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
        v_elem := v_elem || jsonb_build_object('status', 'returned', 'returned_at', v_now_iso, 'memo', v_memo, 'false_ban_alert', false, 'ad_sync', jsonb_build_object('naver', 'removed', 'google', 'removed'));
      else
        v_elem := v_elem || jsonb_build_object('status', 'released', 'released_at', v_now_iso, 'false_ban_alert', false, 'ad_sync', jsonb_build_object('naver', 'removed', 'google', 'removed'));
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

  return jsonb_build_object(
    'ok', true,
    'action', p_action,
    'released_keys', to_jsonb(v_alias_keys),
    'released_vids', to_jsonb(v_released_vids),
    'released_fps', to_jsonb(v_released_fps)
  );
end;
$fn$;

-- visitor_patch_false_ban_atomic도 파생 fp2:/fp3: 항목을 오탐 대상으로 건드리지 않도록 방어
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
    v_patch := null;
    if lower(btrim(coalesce(v_elem->>'key', ''))) like 'vid:%'
       and coalesce(v_elem->>'status', '') = 'banned'
       and (p_updates ? lower(btrim(v_elem->>'key')))
       and jsonb_typeof(p_updates->lower(btrim(v_elem->>'key'))) = 'object'
       and exists (
         select 1 from public.visitor_ip_labels l
         where l.label = 'banned'
           and lower(btrim(l.key)) = lower(btrim(v_elem->>'key'))
       ) then
      v_patch := p_updates->lower(btrim(v_elem->>'key'));
    elsif v_ip <> ''
       and lower(btrim(coalesce(v_elem->>'key', ''))) !~ '^(vid|fp2|fp3):'
       and coalesce(v_elem->>'status', '') = 'banned'
       and (p_updates ? v_ip)
       and jsonb_typeof(p_updates->v_ip) = 'object'
       and exists (
         select 1 from public.visitor_ip_labels l
         where l.label = 'banned' and lower(btrim(l.key)) like 'ip:%'
           and public._vw_norm_ip(substring(btrim(l.key) from 4)) = v_ip
       ) then
      v_patch := p_updates->v_ip;
    end if;
    if v_patch is not null then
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

-- 광고 제외 동기화 결과(ad_sync) 부분 패치 원자 RPC — 전체 ban_archive 덮어쓰기 방지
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
      if v_naver not in ('pending', 'synced', 'removed', 'ipv4_only', 'not_applicable') then
        v_naver := coalesce(v_cur_sync->>'naver', 'pending');
      end if;
      if v_google not in ('pending', 'synced', 'removed', 'not_applicable') then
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

-- BAN 기록부 메모 단일 항목 부분 패치 원자 RPC — 전체 ban_archive 덮어쓰기 방지
create or replace function public.visitor_patch_ban_memo_atomic(
  p_target_key text,
  p_memo text,
  p_now_iso text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_raw text := btrim(coalesce(p_target_key, ''));
  v_low text := lower(v_raw);
  v_is_derived boolean := (v_low ~ '^(vid|fp2|fp3):');
  v_ip text := '';
  v_memo text := btrim(coalesce(p_memo, ''));
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_arch_ok boolean;
  v_items jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_ek text;
  v_patched integer := 0;
  v_label_updated integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and public.my_role() <> 'owner' then
    raise exception 'owner_only';
  end if;
  if v_raw = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_key');
  end if;
  if not v_is_derived then
    v_ip := public._vw_norm_ip(case when v_low like 'ip:%' then substring(v_raw from 4) else v_raw end);
    if v_ip = '' then
      return jsonb_build_object('ok', false, 'reason', 'invalid_ip');
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  select r.p_ok, r.p_items into v_arch_ok, v_items from public._vw_read_archive_items() r;
  if not v_arch_ok then
    return jsonb_build_object('ok', false, 'reason', 'corrupted_archive');
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(btrim(coalesce(v_elem->>'key', '')));
    if v_is_derived then
      if v_ek = v_low then
        v_elem := v_elem || jsonb_build_object('memo', v_memo);
        v_patched := v_patched + 1;
      end if;
    else
      if v_ek !~ '^(vid|fp2|fp3|fp):' and public._vw_norm_ip(coalesce(nullif(btrim(coalesce(v_elem->>'ip', '')), ''), case when v_ek like 'ip:%' then substring(btrim(v_elem->>'key') from 4) else '' end)) = v_ip then
        v_elem := v_elem || jsonb_build_object('memo', v_memo);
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

  if v_is_derived then
    update public.visitor_ip_labels set memo = v_memo, updated_at = v_now
    where lower(btrim(key)) = v_low and label = 'banned';
    get diagnostics v_label_updated = row_count;
  else
    update public.visitor_ip_labels set memo = v_memo, updated_at = v_now
    where lower(btrim(key)) like 'ip:%'
      and public._vw_norm_ip(substring(btrim(key) from 4)) = v_ip
      and label = 'banned';
    get diagnostics v_label_updated = row_count;
  end if;

  if v_patched = 0 and v_label_updated = 0 then
    return jsonb_build_object('ok', false, 'reason', 'stale');
  end if;

  return jsonb_build_object('ok', true, 'patched', v_patched, 'label_updated', v_label_updated, 'memo', v_memo);
end;
$fn$;

-- 동네환자 오차단 경고 해제(차단 유지) 원자 RPC — 전체 ban_archive 덮어쓰기 방지, visitor_ip_labels 무변경
create or replace function public.visitor_patch_keep_banned_atomic(
  p_ip text,
  p_now_iso text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ip text := public._vw_norm_ip(p_ip);
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_arch_ok boolean;
  v_items jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_ek text;
  v_patched integer := 0;
  v_found boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role' and public.my_role() <> 'owner' then
    raise exception 'owner_only';
  end if;
  if v_ip = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_ip');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  select r.p_ok, r.p_items into v_arch_ok, v_items from public._vw_read_archive_items() r;
  if not v_arch_ok then
    return jsonb_build_object('ok', false, 'reason', 'corrupted_archive');
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(btrim(coalesce(v_elem->>'key', '')));
    if v_ek !~ '^(vid|fp2|fp3|fp):'
       and public._vw_norm_ip(coalesce(nullif(btrim(coalesce(v_elem->>'ip', '')), ''), case when v_ek like 'ip:%' then substring(btrim(v_elem->>'key') from 4) else '' end)) = v_ip then
      v_found := true;
      v_elem := v_elem || jsonb_build_object(
        'false_ban_alert', false,
        'false_ban_reviewed', 'kept_banned',
        'false_ban_reviewed_at', v_now_iso
      );
      v_patched := v_patched + 1;
    end if;
    v_new_items := v_new_items || jsonb_build_array(v_elem);
  end loop;

  if not v_found then
    v_new_items := jsonb_build_array(jsonb_build_object(
      'ip', v_ip,
      'key', 'ip:' || v_ip,
      'ip_version', case when position(':' in v_ip) > 0 then 6 else 4 end,
      'banned_at', v_now_iso,
      'status', 'banned',
      'memo', '원장 차단 유지(경고 해제)',
      'false_ban_alert', false,
      'false_ban_reviewed', 'kept_banned',
      'false_ban_reviewed_at', v_now_iso,
      'ad_sync', jsonb_build_object('naver', case when position(':' in v_ip) > 0 then 'ipv4_only' else 'pending' end, 'google', 'pending'),
      'batch', 'hub_keep'
    )) || v_new_items;
  end if;

  insert into public.app_settings (key, value, updated_at)
  values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  return jsonb_build_object('ok', true, 'patched', v_patched, 'inserted', (not v_found));
end;
$fn$;

revoke all on function public._vw_ip_is_clinic(text) from public, anon;
revoke all on function public._vw_ip_is_public(text) from public, anon;
revoke all on function public._vw_norm_fp2(text) from public, anon;
revoke all on function public._vw_norm_fp3(text) from public, anon;
revoke all on function public._vw_norm_cid(text) from public, anon;
revoke all on function public.visitor_strong_ban_atomic(text, text, text, text, text, text, jsonb, text, text) from public, anon;
revoke all on function public.visitor_release_atomic(text, text, text, text) from public, anon;
revoke all on function public.visitor_patch_false_ban_atomic(jsonb, text) from public, anon;
revoke all on function public.visitor_patch_ad_sync_atomic(jsonb, text) from public, anon;
revoke all on function public.visitor_patch_ban_memo_atomic(text, text, text) from public, anon;
revoke all on function public.visitor_patch_keep_banned_atomic(text, text) from public, anon;

grant execute on function public._vw_ip_is_clinic(text) to authenticated, service_role;
grant execute on function public._vw_ip_is_public(text) to authenticated, service_role;
grant execute on function public._vw_norm_fp2(text) to authenticated, service_role;
grant execute on function public._vw_norm_fp3(text) to authenticated, service_role;
grant execute on function public._vw_norm_cid(text) to authenticated, service_role;
grant execute on function public.visitor_strong_ban_atomic(text, text, text, text, text, text, jsonb, text, text) to authenticated, service_role;
grant execute on function public.visitor_release_atomic(text, text, text, text) to authenticated, service_role;
grant execute on function public.visitor_patch_false_ban_atomic(jsonb, text) to authenticated, service_role;
grant execute on function public.visitor_patch_ad_sync_atomic(jsonb, text) to authenticated, service_role;
grant execute on function public.visitor_patch_ban_memo_atomic(text, text, text) to authenticated, service_role;
grant execute on function public.visitor_patch_keep_banned_atomic(text, text) to authenticated, service_role;
