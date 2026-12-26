-- 방문자 영구차단·동반 브라우저(vid:)·자동BAN·해제/복구·오차단패치 단일 트랜잭션 원자 RPC (2026-12-26 R2)
-- 보강: Postgres 네이티브 inet/cidr IPv4·IPv6·/64 비교, JSONB 손상/비객체 거부, NULL action 거부,
--       트랜잭션 내 VID↔IP 귀속/병원망 중복 확인, 자동BAN 원본 수동차단·VID·관측IP 재검증,
--       구형 IPv6 별칭·직접 vid: 해제·레거시 메모 연결 VID 통합 해제, 오차단 필드 부분 패치.

drop function if exists public.visitor_auto_ban_atomic(text, text, jsonb, text, text);

create or replace function public._vw_norm_ip(p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_s text := lower(btrim(coalesce(p_raw, '')));
  v_inet inet;
begin
  if v_s = '' then return ''; end if;
  begin
    v_inet := v_s::inet;
  exception when others then
    return '';
  end;
  if family(v_inet) = 6 and v_inet <<= '::ffff:0:0/96'::inet then
    return host(set_masklen((v_inet - '::ffff:0.0.0.0'::inet + '0.0.0.0'::inet), 32));
  end if;
  return host(v_inet);
end;
$fn$;

create or replace function public._vw_norm_net6(p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_s text := lower(btrim(coalesce(p_raw, '')));
  v_base text;
  v_prefix text;
  v_inet inet;
begin
  if v_s = '' or position(':' in v_s) = 0 then return ''; end if;
  if position('/' in v_s) > 0 then
    v_base := split_part(v_s, '/', 1);
    v_prefix := btrim(split_part(v_s, '/', 2));
    if v_prefix <> '64' then return ''; end if;
    v_s := btrim(v_base);
  end if;
  -- 축약형 4덩어리(예: 2001:db8:1:2) 지원
  if v_s ~ '^[0-9a-f]{1,4}(:[0-9a-f]{1,4}){3}$' then
    v_s := v_s || '::';
  end if;
  begin
    v_inet := v_s::inet;
  exception when others then
    return '';
  end;
  if family(v_inet) <> 6 or v_inet <<= '::ffff:0:0/96'::inet then
    return '';
  end if;
  return text(network(set_masklen(v_inet, 64)));
end;
$fn$;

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
        (l.key like 'ip:%' and public._vw_norm_ip(substring(l.key from 4)) = v_nip)
        or (v_n6 <> '' and l.key like 'net6:%' and public._vw_norm_net6(substring(l.key from 6)) = v_n6)
      )
  );
end;
$fn$;

create or replace function public._vw_read_archive_items(out p_ok boolean, out p_items jsonb)
language plpgsql
set search_path = ''
as $fn$
declare
  v_raw text;
  v_arch jsonb;
begin
  select s.value into v_raw from public.app_settings s where s.key = 'visitor_watch.ban_archive' for update;
  if not found or v_raw is null or btrim(v_raw) = '' then
    p_ok := true;
    p_items := '[]'::jsonb;
    return;
  end if;
  begin
    v_arch := v_raw::jsonb;
  exception when others then
    p_ok := false;
    p_items := null;
    return;
  end;
  if coalesce(jsonb_typeof(v_arch), '') <> 'object'
     or not (v_arch ? 'items')
     or coalesce(jsonb_typeof(v_arch->'items'), '') <> 'array'
     or exists (
       select 1 from jsonb_array_elements(v_arch->'items') as el(v)
       where coalesce(jsonb_typeof(el.v), '') <> 'object'
     ) then
    p_ok := false;
    p_items := null;
    return;
  end if;
  p_ok := true;
  p_items := v_arch->'items';
end;
$fn$;

create or replace function public._vw_norm_vid(p_raw text)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select lower(regexp_replace(coalesce(p_raw, ''), '^\s+|\s+$', '', 'g'));
$fn$;

create or replace function public._vw_escape_re(p_txt text)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select regexp_replace(coalesce(p_txt, ''), '([.^$*+?()\[\]{}|\\])', '\\\1', 'g');
$fn$;

create or replace function public.visitor_ban_atomic(
  p_ip text,
  p_memo text,
  p_net6 text default '',
  p_vid text default '',
  p_vid_memo text default '',
  p_ip_archive jsonb default null,
  p_vid_archive jsonb default null,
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
  v_vid text := lower(btrim(coalesce(p_vid, '')));
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_ip_key text;
  v_vid_key text;
  v_cur_ip_label text;
  v_ip_exists boolean := false;
  v_cur_vid_label text;
  v_vid_banned boolean := false;
  v_vid_skip text := '';
  v_arch_ok boolean;
  v_items jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_elem jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' and public.my_role() <> 'owner' then
    raise exception 'owner_only';
  end if;
  if v_ip = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_ip');
  end if;
  if v_vid <> '' and v_vid !~ '^v_[a-z0-9_-]{3,32}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_vid');
  end if;
  if p_ip_archive is not null and jsonb_typeof(p_ip_archive) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_archive_entry');
  end if;
  if p_vid_archive is not null and jsonb_typeof(p_vid_archive) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_vid_archive_entry');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  if public._vw_ip_is_clinic(v_ip) then
    return jsonb_build_object('ok', false, 'reason', 'clinic_ignore');
  end if;

  v_ip_key := 'ip:' || v_ip;
  select l.label into v_cur_ip_label from public.visitor_ip_labels l where l.key = v_ip_key for update;
  v_ip_exists := found;
  if v_ip_exists and v_cur_ip_label = 'clinic_ignore' then
    return jsonb_build_object('ok', false, 'reason', 'clinic_ignore');
  end if;
  if p_expected_ip_label is not null then
    if p_expected_ip_label = '' and v_ip_exists then
      return jsonb_build_object('ok', false, 'reason', 'stale');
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
    set label = 'banned', memo = coalesce(nullif(btrim(coalesce(p_memo, '')), ''), '영구 차단'), updated_at = v_now
    where key = v_ip_key;
  else
    insert into public.visitor_ip_labels (key, label, memo, updated_at)
    values (v_ip_key, 'banned', coalesce(nullif(btrim(coalesce(p_memo, '')), ''), '영구 차단'), v_now);
  end if;

  -- 동반 브라우저(vid:): 트랜잭션 내 귀속·병원망 중복·기존 딱지 전수 재확인 후 신규만 등록
  if v_vid <> '' then
    v_vid_key := 'vid:' || v_vid;
    select l.label into v_cur_vid_label from public.visitor_ip_labels l where l.key = v_vid_key for update;
    if found then
      v_vid_skip := 'existing_label:' || v_cur_vid_label;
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
      values (
        v_vid_key, 'banned',
        coalesce(nullif(btrim(coalesce(p_vid_memo, '')), ''), '원장 수동차단 동반 브라우저 차단 (원본 ' || v_ip || ')'),
        v_now
      );
      v_vid_banned := true;
    end if;
  end if;

  if p_ip_archive is not null then
    v_new_items := v_new_items || jsonb_build_array(
      p_ip_archive || jsonb_build_object('key', v_ip_key, 'ip', v_ip, 'status', 'banned', 'banned_at', coalesce(nullif(p_ip_archive->>'banned_at', ''), v_now_iso))
    );
  end if;
  if v_vid_banned and p_vid_archive is not null then
    v_new_items := v_new_items || jsonb_build_array(
      p_vid_archive || jsonb_build_object('key', v_vid_key, 'vid', v_vid, 'ip', '', 'reentry_source_ip', v_ip, 'status', 'banned', 'banned_at', coalesce(nullif(p_vid_archive->>'banned_at', ''), v_now_iso))
    );
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    if coalesce(v_elem->>'key', '') = v_ip_key then continue; end if;
    if coalesce(v_elem->>'key', '') not like 'vid:%' and public._vw_norm_ip(v_elem->>'ip') = v_ip then continue; end if;
    if v_vid_banned and coalesce(v_elem->>'key', '') = v_vid_key then continue; end if;
    v_new_items := v_new_items || jsonb_build_array(v_elem);
  end loop;

  insert into public.app_settings (key, value, updated_at)
  values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  return jsonb_build_object('ok', true, 'ip_banned', true, 'vid_banned', v_vid_banned, 'vid_skip_reason', v_vid_skip, 'archive_updated', true);
end;
$fn$;

create or replace function public.visitor_auto_ban_atomic(
  p_key text,
  p_memo text,
  p_archive_entry jsonb,
  p_now_iso text default '',
  p_net6 text default '',
  p_source_ip text default '',
  p_vid text default '',
  p_observed_ip text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_raw_key text := btrim(coalesce(p_key, ''));
  v_key text;
  v_target_ip text := '';
  v_source_ip text := public._vw_norm_ip(p_source_ip);
  v_vid text := lower(btrim(coalesce(p_vid, '')));
  v_obs_ip text := public._vw_norm_ip(p_observed_ip);
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_cur_label text;
  v_arch_ok boolean;
  v_items jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_prev_entry jsonb := '{}'::jsonb;
  v_merged_entry jsonb;
  v_src_arch jsonb := null;
  v_src_label text;
  v_src_memo text := '';
begin
  if coalesce(auth.role(), '') <> 'service_role' and public.my_role() <> 'owner' then
    raise exception 'owner_only';
  end if;
  if p_archive_entry is null or jsonb_typeof(p_archive_entry) <> 'object' then
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_archive_entry');
  end if;

  if v_raw_key like 'ip:%' then
    v_target_ip := public._vw_norm_ip(substring(v_raw_key from 4));
    if v_target_ip = '' then
      return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_ip');
    end if;
    if v_vid <> '' and v_vid !~ '^v_[a-z0-9_-]{3,32}$' then
      return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_vid');
    end if;
    v_key := 'ip:' || v_target_ip;
  elsif v_raw_key like 'vid:%' then
    v_vid := lower(btrim(substring(v_raw_key from 5)));
    if v_vid !~ '^v_[a-z0-9_-]{3,32}$' then
      return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_vid');
    end if;
    v_key := 'vid:' || v_vid;
  else
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_key');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  -- 대상 IP/병원망/관측 IP 보호 확인 (네이티브 inet/cidr /64 비교)
  if v_target_ip <> '' and public._vw_ip_is_clinic(v_target_ip) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'clinic_ignore_ip');
  end if;
  -- 구형 풀어 쓴 IPv6 별칭 키의 clinic_ignore / auto_ban_exempt / banned 존재 여부도 함께 차단
  if v_target_ip <> '' and exists (
    select 1 from public.visitor_ip_labels l
    where l.key like 'ip:%'
      and public._vw_norm_ip(substring(l.key from 4)) = v_target_ip
      and l.label in ('clinic_ignore', 'auto_ban_exempt', 'banned')
  ) then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where l.key like 'ip:%'
      and public._vw_norm_ip(substring(l.key from 4)) = v_target_ip
      and l.label in ('clinic_ignore', 'auto_ban_exempt', 'banned')
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 else 2 end
    limit 1;
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_or_existing:' || v_cur_label);
  end if;
  if v_obs_ip <> '' and public._vw_ip_is_clinic(v_obs_ip) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'clinic_ignore_observed_ip');
  end if;
  -- 유선 2트랙 후보의 연결 VID 보호/복구면제 확인
  if v_vid <> '' and exists (
    select 1 from public.visitor_ip_labels l
    where l.key = 'vid:' || v_vid
      and l.label in ('clinic_ignore', 'auto_ban_exempt')
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_vid');
  end if;
  if v_vid <> '' and exists (
    select 1 from public.landing_events e
    where public._vw_norm_vid(e.detail->>'vid') = v_vid
      and public._vw_ip_is_clinic(e.ip)
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'vid_shared_with_clinic');
  end if;
  -- R3-5: 실제 동일 이벤트 귀속(대상 IP/관측 IP/원본 IP ↔ VID)을 DB에서 재검증
  if v_target_ip <> '' and v_vid <> '' and not exists (
    select 1 from public.landing_events e
    where public._vw_norm_ip(e.ip) = v_target_ip
      and public._vw_norm_vid(e.detail->>'vid') = v_vid
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'vid_not_on_target_ip');
  end if;
  if v_raw_key like 'vid:%' and v_obs_ip <> '' and not exists (
    select 1 from public.landing_events e
    where public._vw_norm_ip(e.ip) = v_obs_ip
      and public._vw_norm_vid(e.detail->>'vid') = v_vid
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'vid_not_on_observed_ip');
  end if;
  if v_source_ip <> '' and v_vid <> '' and not exists (
    select 1 from public.landing_events e
    where public._vw_norm_ip(e.ip) = v_source_ip
      and public._vw_norm_vid(e.detail->>'vid') = v_vid
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'vid_not_on_source_ip');
  end if;

  select r.p_ok, r.p_items into v_arch_ok, v_items from public._vw_read_archive_items() r;
  if not v_arch_ok then
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'corrupted_archive');
  end if;

  -- 2트랙 후보인 경우 원본 수동 차단 IP가 여전히 banned + 수동 출처인지 트랜잭션 내 재검증
  if v_source_ip <> '' then
    select l.label, coalesce(l.memo, '') into v_src_label, v_src_memo from public.visitor_ip_labels l
    where l.key like 'ip:%' and public._vw_norm_ip(substring(l.key from 4)) = v_source_ip and l.label = 'banned'
    limit 1;
    if not found then
      return jsonb_build_object('ok', true, 'applied', false, 'reason', 'source_no_longer_banned');
    end if;
    for v_elem in select value from jsonb_array_elements(v_items) loop
      if jsonb_typeof(v_elem) = 'object'
         and coalesce(v_elem->>'key', '') not like 'vid:%'
         and (
           (coalesce(v_elem->>'key', '') like 'ip:%' and public._vw_norm_ip(substring(v_elem->>'key' from 4)) = v_source_ip)
           or public._vw_norm_ip(v_elem->>'ip') = v_source_ip
         ) then
        v_src_arch := v_elem;
        exit;
      end if;
    end loop;
    if v_src_arch is null
       or coalesce(v_src_arch->>'status', 'banned') <> 'banned'
       or coalesce(v_src_arch->>'source', '') in ('auto_ban', 'auto_reentry_ban', 'auto_reentry_vid_ban')
       or v_src_memo like '%자동BAN%'
       or coalesce(v_src_arch->>'memo', '') like '%자동BAN%'
       or coalesce(v_src_arch->>'batch', '') in ('hub_keep', 'hub_return', 'hub_return_vid')
       or (coalesce(v_src_arch->>'batch', '') = '' and coalesce(v_src_arch->>'source', '') <> 'manual_owner') then
      return jsonb_build_object('ok', true, 'applied', false, 'reason', 'source_not_manual_owner');
    end if;
  end if;

  select l.label into v_cur_label from public.visitor_ip_labels l where l.key = v_key for update;
  if found then
    if v_cur_label in ('clinic_ignore', 'auto_ban_exempt', 'banned') then
      return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_or_existing:' || v_cur_label);
    end if;
    update public.visitor_ip_labels
    set label = 'banned', memo = btrim(coalesce(p_memo, '자동BAN')), updated_at = v_now
    where key = v_key and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
  else
    insert into public.visitor_ip_labels (key, label, memo, updated_at)
    values (v_key, 'banned', btrim(coalesce(p_memo, '자동BAN')), v_now);
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    if coalesce(v_elem->>'key', '') = v_key then
      v_prev_entry := v_elem;
      continue;
    end if;
    v_new_items := v_new_items || jsonb_build_array(v_elem);
  end loop;

  v_merged_entry := v_prev_entry || p_archive_entry || jsonb_build_object('key', v_key, 'status', 'banned', 'banned_at', v_now_iso);
  v_new_items := jsonb_build_array(v_merged_entry) || v_new_items;

  insert into public.app_settings (key, value, updated_at)
  values ('visitor_watch.ban_archive', jsonb_build_object('updated_at', v_now_iso, 'items', v_new_items)::text, v_now)
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  return jsonb_build_object('ok', true, 'applied', true, 'reason', '');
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
    perform 1 from public.visitor_ip_labels where key = v_vk and label = 'banned' for update;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'stale');
    end if;
    if p_action = 'return' then
      update public.visitor_ip_labels set label = 'auto_ban_exempt', memo = v_memo, updated_at = v_now where key = v_vk and label = 'banned';
    else
      delete from public.visitor_ip_labels where key = v_vk and label = 'banned';
    end if;
    v_released_vids := array[v_vk];
    for v_elem in select value from jsonb_array_elements(v_items) loop
      if jsonb_typeof(v_elem) <> 'object' then continue; end if;
      if coalesce(v_elem->>'key', '') = v_vk then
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

  -- IP 해제/복구: 구형 풀어 쓴 IPv6 별칭 키까지 모두 찾아 원자 처리
  v_ip := public._vw_norm_ip(v_raw);
  if v_ip = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_ip');
  end if;

  select coalesce(array_agg(l.key), array[]::text[]) into v_alias_keys
  from public.visitor_ip_labels l
  where l.label = 'banned'
    and l.key like 'ip:%'
    and public._vw_norm_ip(substring(l.key from 4)) = v_ip;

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

  -- 구조화 필드 reentry_source_ip 우선 + 구조화 필드가 없는 레거시 메모 경계 일치 vid: 포함(정규 IP + 구형 IPv6 표기)
  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    if coalesce(v_elem->>'key', '') like 'vid:%' and btrim(coalesce(v_elem->>'reentry_source_ip', '')) <> '' then
      v_structured_vids := array_append(v_structured_vids, v_elem->>'key');
      if public._vw_norm_ip(v_elem->>'reentry_source_ip') = v_ip then
        v_linked_vids := array_append(v_linked_vids, v_elem->>'key');
      end if;
    end if;
  end loop;

  select '(^|[^0-9a-fA-F:.])(' || string_agg(distinct public._vw_escape_re(tok), '|') || ')($|[^0-9a-fA-F:.])'
    into v_boundary_re
  from (
    select v_ip as tok
    union all
    select lower(btrim(substring(ak from 4))) from unnest(v_alias_keys) ak
    where ak like 'ip:%' and btrim(substring(ak from 4)) <> ''
  ) t;
  for v_vk in
    select l.key from public.visitor_ip_labels l
    where l.key like 'vid:%'
      and l.label = 'banned'
      and not (l.key = any(v_structured_vids))
      and coalesce(l.memo, '') ~* v_boundary_re
  loop
    if not (v_vk = any(v_linked_vids)) then
      v_linked_vids := array_append(v_linked_vids, v_vk);
    end if;
  end loop;

  foreach v_vk in array v_linked_vids loop
    if p_action = 'return' then
      update public.visitor_ip_labels set label = 'auto_ban_exempt', memo = v_memo, updated_at = v_now where key = v_vk and label = 'banned';
    else
      delete from public.visitor_ip_labels where key = v_vk and label = 'banned';
    end if;
    if found then
      v_released_vids := array_append(v_released_vids, v_vk);
    end if;
  end loop;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    if coalesce(v_elem->>'key', '') = any(v_alias_keys)
       or (coalesce(v_elem->>'key', '') not like 'vid:%' and public._vw_norm_ip(v_elem->>'ip') = v_ip) then
      v_found_arch := true;
      if p_action = 'return' then
        v_elem := v_elem || jsonb_build_object('status', 'returned', 'returned_at', v_now_iso, 'memo', v_memo, 'false_ban_alert', false, 'ad_sync', jsonb_build_object('naver', 'removed', 'google', 'removed'));
      else
        v_elem := v_elem || jsonb_build_object('status', 'released', 'released_at', v_now_iso, 'false_ban_alert', false, 'ad_sync', jsonb_build_object('naver', 'removed', 'google', 'removed'));
      end if;
    elsif (v_elem->>'key') = any(v_released_vids) then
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
       and coalesce(v_elem->>'key', '') not like 'vid:%'
       and coalesce(v_elem->>'status', '') = 'banned'
       and (p_updates ? v_ip)
       and jsonb_typeof(p_updates->v_ip) = 'object'
       and exists (
         select 1 from public.visitor_ip_labels l
         where l.label = 'banned' and l.key like 'ip:%'
           and public._vw_norm_ip(substring(l.key from 4)) = v_ip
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

revoke all on function public._vw_norm_ip(text) from public, anon;
revoke all on function public._vw_norm_net6(text) from public, anon;
revoke all on function public._vw_ip_is_clinic(text) from public, anon;
revoke all on function public._vw_read_archive_items() from public, anon;
revoke all on function public._vw_norm_vid(text) from public, anon;
revoke all on function public._vw_escape_re(text) from public, anon;
revoke all on function public.visitor_ban_atomic(text, text, text, text, text, jsonb, jsonb, text, text) from public, anon;
revoke all on function public.visitor_auto_ban_atomic(text, text, jsonb, text, text, text, text, text) from public, anon;
revoke all on function public.visitor_release_atomic(text, text, text, text) from public, anon;
revoke all on function public.visitor_patch_false_ban_atomic(jsonb, text) from public, anon;

grant execute on function public._vw_norm_ip(text) to authenticated, service_role;
grant execute on function public._vw_norm_net6(text) to authenticated, service_role;
grant execute on function public._vw_ip_is_clinic(text) to authenticated, service_role;
grant execute on function public._vw_read_archive_items() to authenticated, service_role;
grant execute on function public._vw_norm_vid(text) to authenticated, service_role;
grant execute on function public._vw_escape_re(text) to authenticated, service_role;
grant execute on function public.visitor_ban_atomic(text, text, text, text, text, jsonb, jsonb, text, text) to authenticated, service_role;
grant execute on function public.visitor_auto_ban_atomic(text, text, jsonb, text, text, text, text, text) to authenticated, service_role;
grant execute on function public.visitor_release_atomic(text, text, text, text) to authenticated, service_role;
grant execute on function public.visitor_patch_false_ban_atomic(jsonb, text) to authenticated, service_role;
