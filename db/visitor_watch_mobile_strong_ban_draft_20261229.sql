-- 미적용 초안 (원장 승인 전 운영 DB DDL 실행 금지)
-- 목적:
--   1) [B2] 통신사 모바일망 다중 기기 지문(vid: + 비공유 fp2: + 비공유 fp3:) 단일 트랜잭션 원자 차단 RPC
--      - 통신사 IP / IPv6 /64 차단 금지 (D-19)
--      - 병원 보호(clinic_ignore: ip/net6/vid/fp2/fp3)·복구 면제(auto_ban_exempt)·공유 지문(vid 3개↑ 또는 clarity_id 3개↑)
--        재확인과 기록부(visitor_watch.ban_archive) 갱신을 pg_advisory_xact_lock 아래 한 트랜잭션으로 처리 (D-13·D-20)
--   2) [N1] visitor_strong_ban_atomic 자동 호출 출처 보존 패치 초안 안내
--      - 운영 적용 전 별도 백업 및 Sol xhigh 독립 검증 필요

create or replace function public.visitor_mobile_strong_ban_atomic(
  p_observed_ip text,
  p_memo text,
  p_vid text,
  p_fp2 text default '',
  p_fp3 text default '',
  p_archive_entry jsonb default null,
  p_now_iso text default '',
  p_source text default 'andong_unconditional'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_obs_ip text := public._vw_norm_ip(p_observed_ip);
  v_vid text := lower(btrim(coalesce(p_vid, '')));
  v_fp2_raw text := lower(btrim(coalesce(p_fp2, '')));
  v_fp3_raw text := lower(btrim(coalesce(p_fp3, '')));
  v_fp2 text := '';
  v_fp3 text := '';
  v_source text := coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'andong_unconditional');
  v_memo text := coalesce(nullif(btrim(coalesce(p_memo, '')), ''), '자동BAN (안동 모바일 전체 지문 [통신사 IP 미차단])');
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_cur_label text;
  v_vid_banned boolean := false;
  v_vid_skip text := '';
  v_fp2_banned boolean := false;
  v_fp2_skip text := '';
  v_fp3_banned boolean := false;
  v_fp3_skip text := '';
  v_banned_keys text[] := array[]::text[];
  v_vid_count integer := 0;
  v_cid_count integer := 0;
  v_fp_on_clinic boolean := false;
  v_arch_ok boolean;
  v_items jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_ek text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and public.my_role() <> 'owner' then
    raise exception 'owner_only';
  end if;
  if v_obs_ip = '' or not public._vw_ip_is_public(v_obs_ip) then
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_observed_ip');
  end if;
  if v_obs_ip = '2001:2d8:71b1:98df:2084:c48a:7515:c1ea' then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'legacy_20261216_excluded');
  end if;
  if v_vid !~ '^v_[a-z0-9_-]{3,32}$' then
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_vid');
  end if;
  if v_fp2_raw <> '' then
    v_fp2 := public._vw_norm_fp2(v_fp2_raw);
    if v_fp2 = '' then
      return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_fp2');
    end if;
  end if;
  if v_fp3_raw <> '' then
    v_fp3 := public._vw_norm_fp3(v_fp3_raw);
    if v_fp3 = '' then
      return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_fp3');
    end if;
  end if;
  if p_archive_entry is not null and jsonb_typeof(p_archive_entry) <> 'object' then
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_archive_entry');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  if public._vw_ip_is_clinic(v_obs_ip) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'clinic_ignore_observed_ip');
  end if;
  if exists (
    select 1 from public.visitor_ip_labels l
    where lower(btrim(l.key)) like 'ip:%'
      and public._vw_norm_ip(substring(btrim(l.key) from 4)) = v_obs_ip
      and l.label = 'auto_ban_exempt'
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'auto_ban_exempt_observed_ip');
  end if;

  select r.p_ok, r.p_items into v_arch_ok, v_items from public._vw_read_archive_items() r;
  if not v_arch_ok then
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'corrupted_archive');
  end if;

  -- 1) vid: 보호·공유·기존 딱지 재확인 후 등록
  select l.label into v_cur_label from public.visitor_ip_labels l
  where lower(btrim(l.key)) = 'vid:' || v_vid
  order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
  limit 1 for update;
  if found and v_cur_label in ('clinic_ignore', 'auto_ban_exempt') then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_vid:' || v_cur_label);
  elsif found and v_cur_label = 'banned' then
    v_vid_skip := 'existing_label:banned';
  elsif not exists (
    select 1 from public.landing_events e
    where public._vw_norm_ip(e.ip) = v_obs_ip
      and public._vw_norm_vid(e.detail->>'vid') = v_vid
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'vid_not_on_observed_ip');
  elsif exists (
    select 1 from public.landing_events e
    where public._vw_norm_vid(e.detail->>'vid') = v_vid
      and public._vw_ip_is_clinic(e.ip)
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'vid_shared_with_clinic');
  else
    insert into public.visitor_ip_labels (key, label, memo, updated_at)
    values ('vid:' || v_vid, 'banned', v_memo, v_now);
    v_vid_banned := true;
    v_banned_keys := array_append(v_banned_keys, 'vid:' || v_vid);
  end if;

  -- 2) 비공유 fp2: (동일 트랜잭션 내 기존 딱지·병원 IP·공유 vid3/cid3 재검증)
  if v_fp2 <> '' then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(btrim(l.key)) = 'fp2:' || v_fp2
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1 for update;
    if found then
      v_fp2_skip := 'existing_label:' || v_cur_label;
    elsif not exists (
      select 1 from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_obs_ip
        and public._vw_norm_vid(e.detail->>'vid') = v_vid
        and public._vw_norm_fp2(e.detail->>'device_fp_v2') = v_fp2
    ) then
      v_fp2_skip := 'fp2_not_on_vid_ip';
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
        values ('fp2:' || v_fp2, 'banned', '자동BAN (안동 모바일 동반 정밀지문v2 · 원본 vid:' || v_vid || ')', v_now);
        v_fp2_banned := true;
        v_banned_keys := array_append(v_banned_keys, 'fp2:' || v_fp2);
      end if;
    end if;
  end if;

  -- 3) 비공유 fp3: (동일 트랜잭션 내 기존 딱지·병원 IP·공유 vid3/cid3 재검증)
  if v_fp3 <> '' then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(btrim(l.key)) = 'fp3:' || v_fp3
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1 for update;
    if found then
      v_fp3_skip := 'existing_label:' || v_cur_label;
    elsif not exists (
      select 1 from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_obs_ip
        and public._vw_norm_vid(e.detail->>'vid') = v_vid
        and public._vw_norm_fp3(e.detail->>'device_fp_v3') = v_fp3
    ) then
      v_fp3_skip := 'fp3_not_on_vid_ip';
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
        values ('fp3:' || v_fp3, 'banned', '자동BAN (안동 모바일 동반 정밀지문v3 · 원본 vid:' || v_vid || ')', v_now);
        v_fp3_banned := true;
        v_banned_keys := array_append(v_banned_keys, 'fp3:' || v_fp3);
      end if;
    end if;
  end if;

  if not v_vid_banned and not v_fp2_banned and not v_fp3_banned then
    return jsonb_build_object(
      'ok', true,
      'applied', false,
      'reason', 'nothing_inserted',
      'vid_skip_reason', v_vid_skip,
      'fp2_skip_reason', v_fp2_skip,
      'fp3_skip_reason', v_fp3_skip
    );
  end if;

  if v_vid_banned then
    v_new_items := v_new_items || jsonb_build_array(
      coalesce(p_archive_entry, '{}'::jsonb) || jsonb_build_object(
        'key', 'vid:' || v_vid, 'vid', v_vid, 'ip', '', 'observed_ip', v_obs_ip,
        'ip_version', 0, 'banned_at', v_now_iso, 'status', 'banned', 'memo', v_memo,
        'source', v_source, 'batch', 'auto_mobile_strong',
        'strong_ban_keys', to_jsonb(v_banned_keys),
        'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable')
      )
    );
  end if;
  if v_fp2_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'fp2:' || v_fp2, 'fp2', v_fp2, 'ip', '', 'observed_ip', v_obs_ip,
      'strong_ban_source_vid', v_vid, 'ip_version', 0, 'banned_at', v_now_iso, 'status', 'banned',
      'memo', '자동BAN (안동 모바일 동반 정밀지문v2 · 원본 vid:' || v_vid || ')',
      'source', v_source || '_fp2', 'batch', 'auto_mobile_strong_fp2',
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable')
    ));
  end if;
  if v_fp3_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'fp3:' || v_fp3, 'fp3', v_fp3, 'ip', '', 'observed_ip', v_obs_ip,
      'strong_ban_source_vid', v_vid, 'ip_version', 0, 'banned_at', v_now_iso, 'status', 'banned',
      'memo', '자동BAN (안동 모바일 동반 정밀지문v3 · 원본 vid:' || v_vid || ')',
      'source', v_source || '_fp3', 'batch', 'auto_mobile_strong_fp3',
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable')
    ));
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(btrim(coalesce(v_elem->>'key', '')));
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
    'applied', true,
    'vid_banned', v_vid_banned,
    'vid_skip_reason', v_vid_skip,
    'fp2_banned', v_fp2_banned,
    'fp2_skip_reason', v_fp2_skip,
    'fp3_banned', v_fp3_banned,
    'fp3_skip_reason', v_fp3_skip,
    'banned_keys', to_jsonb(v_banned_keys),
    'archive_updated', true
  );
end;
$fn$;

-- [N1 · 3차:B1 · 3차:B3] 기존 운영 RPC 보강 초안 참고 (운영 DB DDL 미적용):
--   1) visitor_strong_ban_atomic: p_ip_archive->>'source'가 'andong_unconditional'/'auto_ban'일 때 source/batch 보존
--   2) visitor_strong_ban_atomic: 비표준 IPv6 별칭 watch/competitor/agency 행이 있는 경우 v_alias_keys 기반 p_expected_ip_label 비교 및 정리
--   3) visitor_strong_ban_atomic: 자동 호출(v_eff_source <> 'manual_owner_strong') 시 IP 차단 전에 v_vid/v_fp2/v_fp3의 auto_ban_exempt 여부도 먼저 재검사
--   4) visitor_auto_ban_atomic: v_obs_ip(관측 IP)의 clinic_ignore뿐 아니라 auto_ban_exempt 여부도 트랜잭션 안에서 재검사
--   5) [4차:B1] visitor_strong_ban_atomic: vid:/fp2:/fp3:에 기존 watch/competitor/agency 라벨이 있는 경우 건너뛰지 않고 banned로 승격(보호 라벨 clinic_ignore/auto_ban_exempt는 유지)
-- 롤백(초안 삭제): drop function if exists public.visitor_mobile_strong_ban_atomic(text, text, text, text, text, jsonb, text, text);
