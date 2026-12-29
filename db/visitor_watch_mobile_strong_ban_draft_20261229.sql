-- ============================================================================
-- 안동 무면제 초강력차단 운영 DB 마이그레이션 (미적용 · Sol xhigh 독립 검증 PASS 후 적용)
-- 대상 프로젝트: texevhsxttfoqkrucfzl (기공차트 / ap-northeast-2)
-- 기준 백업본: Z:\12_외부AI\Antigravity\방문자_의심감시관_Jev\backup_andong_sql_20261229\pre_apply_rpc_backup.sql
-- ============================================================================
-- 포함 변경 (단일 트랜잭션 · 멱등 CREATE OR REPLACE + 정확 ACL + PostgREST reload):
--   1) public.visitor_mobile_strong_ban_atomic(...) 신규:
--      - 통신사 모바일망 다중 기기 지문(vid: + 비공유 fp2: + 비공유 fp3:) 단일 트랜잭션 원자 차단 (통신사 IP/net6 차단 금지, D-19)
--      - pg_advisory_xact_lock 아래 observed_ip/vid/fp2/fp3의 clinic_ignore + auto_ban_exempt, 병원 IP 공유, 공유 지문(vid>=3 또는 cid>=3) 재검증
--      - vid:/fp2:/fp3: 기존 라벨이 보호·이미차단('clinic_ignore','auto_ban_exempt','banned') 밖(watch/memo/competitor/agency 등)이면 UPDATE로 'banned' 승격 + 비표준 별칭 정리
--   2) public.visitor_strong_ban_atomic(...) 보강 (기존 9인자 시그니처·수동 동작 100% 보존):
--      - [Sol R1 B2] 2026-12-16 레거시 보호 IP(2001:2d8:71b1:98df:2084:c48a:7515:c1ea) 거부(legacy_20261216_excluded)
--      - [4차:N1] p_ip_archive->>'source'가 'andong_unconditional'/'auto_ban'일 때 source/batch 보존 (및 service_role 자동BAN 호출 보존; 수동 원장 호출은 기존 'manual_owner_strong'/'hub_strong' 유지)
--      - [4차:B1 · Sol R2 B6] 자동 호출(v_eff_source <> 'manual_owner_strong')에서만 파생 vid:/fp2:/fp3: 기존 라벨이 ('clinic_ignore','auto_ban_exempt','banned') 밖(watch/memo/competitor/agency 등)이면 모든 안전검증 통과 후 UPDATE로 'banned' 승격 + 비표준 별칭 정리 (수동 원장 호출은 기존처럼 existing_label:<라벨>로 건너뜀)
--      - [3차:B3] 자동 호출(v_eff_source <> 'manual_owner_strong') 시 IP 차단 전에 v_vid/v_fp2/v_fp3의 clinic_ignore·auto_ban_exempt(및 vid 병원망 공유) 선재검증
--      - [3차:B1] 비표준 IPv6 별칭(v_alias_keys)에 watch/memo/competitor/agency가 있을 때 p_expected_ip_label 안전 대조 및 표준 키 승격 후 비표준 비보호 별칭 행 정리
--   3) public.visitor_auto_ban_atomic(...) 보강 (기존 8인자 시그니처·동작 100% 보존):
--      - [Sol R1 B2] v_target_ip / v_obs_ip 의 2026-12-16 레거시 보호 IP 거부(legacy_20261216_excluded)
--      - [3차:B3] 트랜잭션 내 v_obs_ip(관측 IP)의 auto_ban_exempt 여부도 clinic_ignore와 함께 재검증 (대소문자/공백 별칭 키 포함)
--      - [4차:N1 연계] source_not_manual_owner 판정에 'andong_unconditional' 및 파생 자동 출처 포함
--   4) public.visitor_ban_atomic(...) 보강 (기존 9인자 시그니처·동작 100% 보존):
--      - [Sol R1 B2] v_ip 의 2026-12-16 레거시 보호 IP 거부(legacy_20261216_excluded)
--      - [Sol R2 B6] v_alias_keys 및 v_ip_key 의 clinic_ignore·auto_ban_exempt 모두 거부(auto_ban_exempt 덮어쓰기 차단)
--      - [Sol R3 B3] 동반 브라우저(vid:) 기존 라벨 조회를 lower(btrim(l.key)) = v_vid_key + 보호 우선순위 정렬로 보강(대소문자·공백 비표준 키 누락 차단)
--   5) [Sol R1 B4] public.visitor_ip_labels 문장 단위 BEFORE 트리거(trg_vw_visitor_ip_labels_advisory_lock):
--      - 허브의 직접 쓰기(excludeCurrentClinicIp/setVisitorLabel 등)도 차단 RPC와 동일한 pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'))으로 직렬화
--      - 잠금 순서: RPC·직접 DML 모두 행 잠금 획득 전에 advisory_xact_lock을 먼저 획득 → 데드락 0 · MVCC 레이스 0
--      - [Sol R4 B1] 자동 호출(v_eff_source <> 'manual_owner_strong') 시 단일 p_vid/p_fp2/p_fp3뿐 아니라 v_ip에서 관측된 모든 landing_events vid/fp2/fp3 및 p_ip_archive.check_vids/check_fp2s/check_fp3s 전체의 clinic_ignore·auto_ban_exempt 선재검증
--      - [Sol R4 B2] 4개 차단 RPC 및 _vw_ip_is_clinic 전체의 라벨 키 공백 제거를 regexp_replace(coalesce(..., ''), '^\s+|\s+$', '', 'g')로 통일(탭·개행 포함 비표준 공백 키 보호 누락 차단)
-- ============================================================================
-- 롤백 절차:
--   문제 발생 시 아래 백업 파일 전체를 단일 트랜잭션으로 실행하면
--   visitor_mobile_strong_ban_atomic·트리거가 제거되고 _vw_ip_is_clinic·visitor_strong_ban_atomic·
--   visitor_auto_ban_atomic·visitor_ban_atomic이 적용 직전 운영 정의·권한으로 100% 원복됩니다:
--     Z:\12_외부AI\Antigravity\방문자_의심감시관_Jev\backup_andong_sql_20261229\pre_apply_rpc_backup.sql
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0) public._vw_ip_is_clinic (Sol R4 B2: 탭·개행 포함 공백 키 정규화 보강)
-- ----------------------------------------------------------------------------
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
        (lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%'
         and public._vw_norm_ip(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_nip)
        or (v_n6 <> ''
            and lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'net6:%'
            and public._vw_norm_net6(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 6)) = v_n6)
      )
  );
end;
$fn$;

-- ----------------------------------------------------------------------------
-- 1) public.visitor_mobile_strong_ban_atomic (신규)
-- ----------------------------------------------------------------------------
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
  v_vid text := public._vw_norm_vid(p_vid);
  v_fp2_raw text := lower(btrim(coalesce(p_fp2, '')));
  v_fp3_raw text := lower(btrim(coalesce(p_fp3, '')));
  v_fp2 text := '';
  v_fp3 text := '';
  v_source text := coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'andong_unconditional');
  v_batch text := 'auto_mobile_strong';
  v_memo text := coalesce(nullif(btrim(coalesce(p_memo, '')), ''), '자동BAN (안동 모바일 전체 지문 [통신사 IP 미차단])');
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_cur_label text;
  v_canon_exists boolean := false;
  v_chk_vids text[] := array[]::text[];
  v_chk_fp2s text[] := array[]::text[];
  v_chk_fp3s text[] := array[]::text[];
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

  if p_archive_entry is not null then
    v_batch := coalesce(nullif(btrim(coalesce(p_archive_entry->>'batch', '')), ''), 'auto_mobile_strong');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  -- 0) 쓰기 전 보호 선재검증: observed_ip / vid / fp2 / fp3 의 clinic_ignore·auto_ban_exempt + vid 귀속·병원공유
  if public._vw_ip_is_clinic(v_obs_ip) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'clinic_ignore_observed_ip');
  end if;
  if exists (
    select 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%'
      and public._vw_norm_ip(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_obs_ip
      and l.label = 'auto_ban_exempt'
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'auto_ban_exempt_observed_ip');
  end if;

  -- [Sol R4 B1] 단일 v_vid/v_fp2/v_fp3 + v_vid의 landing_events 관측 fp2/fp3 + p_archive_entry.check_* 전체 보호 선재검증
  select coalesce(array_agg(distinct s.k), array[]::text[]) into v_chk_vids
  from (
    select v_vid as k
    union
    select public._vw_norm_vid(x.val) as k
    from jsonb_array_elements_text(
      case when p_archive_entry is not null and jsonb_typeof(p_archive_entry->'check_vids') = 'array'
           then p_archive_entry->'check_vids' else '[]'::jsonb end
    ) as x(val)
    where public._vw_norm_vid(x.val) ~ '^v_[a-z0-9_-]{3,32}$'
  ) s
  where s.k <> '';

  perform 1 from public.visitor_ip_labels l
  where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
    select 'vid:' || u from unnest(v_chk_vids) as u
  )
  for update;
  select l.label into v_cur_label from public.visitor_ip_labels l
  where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
    select 'vid:' || u from unnest(v_chk_vids) as u
  )
    and l.label in ('clinic_ignore', 'auto_ban_exempt')
  order by case l.label when 'clinic_ignore' then 0 else 1 end
  limit 1;
  if found then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_vid:' || v_cur_label);
  end if;

  select coalesce(array_agg(distinct s.k), array[]::text[]) into v_chk_fp2s
  from (
    select v_fp2 as k where v_fp2 <> ''
    union
    select public._vw_norm_fp2(e.detail->>'device_fp_v2') as k
    from public.landing_events e
    where public._vw_norm_vid(e.detail->>'vid') = any(v_chk_vids)
      and public._vw_norm_fp2(e.detail->>'device_fp_v2') <> ''
    union
    select public._vw_norm_fp2(x.val) as k
    from jsonb_array_elements_text(
      case when p_archive_entry is not null and jsonb_typeof(p_archive_entry->'check_fp2s') = 'array'
           then p_archive_entry->'check_fp2s' else '[]'::jsonb end
    ) as x(val)
    where public._vw_norm_fp2(x.val) <> ''
  ) s
  where s.k <> '';

  if array_length(v_chk_fp2s, 1) is not null then
    perform 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
      select 'fp2:' || u from unnest(v_chk_fp2s) as u
    )
    for update;
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
      select 'fp2:' || u from unnest(v_chk_fp2s) as u
    )
      and l.label in ('clinic_ignore', 'auto_ban_exempt')
    order by case l.label when 'clinic_ignore' then 0 else 1 end
    limit 1;
    if found then
      return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_fp2:' || v_cur_label);
    end if;
  end if;

  select coalesce(array_agg(distinct s.k), array[]::text[]) into v_chk_fp3s
  from (
    select v_fp3 as k where v_fp3 <> ''
    union
    select public._vw_norm_fp3(e.detail->>'device_fp_v3') as k
    from public.landing_events e
    where public._vw_norm_vid(e.detail->>'vid') = any(v_chk_vids)
      and public._vw_norm_fp3(e.detail->>'device_fp_v3') <> ''
    union
    select public._vw_norm_fp3(x.val) as k
    from jsonb_array_elements_text(
      case when p_archive_entry is not null and jsonb_typeof(p_archive_entry->'check_fp3s') = 'array'
           then p_archive_entry->'check_fp3s' else '[]'::jsonb end
    ) as x(val)
    where public._vw_norm_fp3(x.val) <> ''
  ) s
  where s.k <> '';

  if array_length(v_chk_fp3s, 1) is not null then
    perform 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
      select 'fp3:' || u from unnest(v_chk_fp3s) as u
    )
    for update;
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
      select 'fp3:' || u from unnest(v_chk_fp3s) as u
    )
      and l.label in ('clinic_ignore', 'auto_ban_exempt')
    order by case l.label when 'clinic_ignore' then 0 else 1 end
    limit 1;
    if found then
      return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_fp3:' || v_cur_label);
    end if;
  end if;

  if not exists (
    select 1 from public.landing_events e
    where public._vw_norm_ip(e.ip) = v_obs_ip
      and public._vw_norm_vid(e.detail->>'vid') = v_vid
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'vid_not_on_observed_ip');
  end if;
  if exists (
    select 1 from public.landing_events e
    where public._vw_norm_vid(e.detail->>'vid') = any(v_chk_vids)
      and public._vw_ip_is_clinic(e.ip)
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'vid_shared_with_clinic');
  end if;

  select r.p_ok, r.p_items into v_arch_ok, v_items from public._vw_read_archive_items() r;
  if not v_arch_ok then
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'corrupted_archive');
  end if;

  -- 1) vid: 이미 banned이면 건너뛰고, 비보호 기존 라벨(watch/memo/competitor/agency 등)이면 banned로 승격(UPDATE)
  select l.label into v_cur_label from public.visitor_ip_labels l
  where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'vid:' || v_vid
  order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
  limit 1;
  if found and v_cur_label = 'banned' then
    v_vid_skip := 'existing_label:banned';
  else
    select exists (
      select 1 from public.visitor_ip_labels l where l.key = 'vid:' || v_vid
    ) into v_canon_exists;
    if v_canon_exists then
      update public.visitor_ip_labels
      set label = 'banned', memo = v_memo, updated_at = v_now
      where key = 'vid:' || v_vid
        and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
    else
      insert into public.visitor_ip_labels (key, label, memo, updated_at)
      values ('vid:' || v_vid, 'banned', v_memo, v_now);
    end if;
    delete from public.visitor_ip_labels
    where lower(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g')) = 'vid:' || v_vid
      and key <> ('vid:' || v_vid)
      and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
    v_vid_banned := true;
    v_banned_keys := array_append(v_banned_keys, 'vid:' || v_vid);
  end if;

  -- 2) 비공유 fp2: (동일 트랜잭션 내 보호·이미차단·귀속·병원공유·공유 vid3/cid3 검증 후 신규 또는 비보호 라벨 UPDATE 승격)
  if v_fp2 <> '' then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'fp2:' || v_fp2
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1;
    if found and v_cur_label in ('clinic_ignore', 'auto_ban_exempt', 'banned') then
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
        select exists (
          select 1 from public.visitor_ip_labels l where l.key = 'fp2:' || v_fp2
        ) into v_canon_exists;
        if v_canon_exists then
          update public.visitor_ip_labels
          set label = 'banned',
              memo = '자동BAN (안동 모바일 동반 정밀지문v2 · 원본 vid:' || v_vid || ')',
              updated_at = v_now
          where key = 'fp2:' || v_fp2
            and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
        else
          insert into public.visitor_ip_labels (key, label, memo, updated_at)
          values ('fp2:' || v_fp2, 'banned', '자동BAN (안동 모바일 동반 정밀지문v2 · 원본 vid:' || v_vid || ')', v_now);
        end if;
        delete from public.visitor_ip_labels
        where lower(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g')) = 'fp2:' || v_fp2
          and key <> ('fp2:' || v_fp2)
          and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
        v_fp2_banned := true;
        v_banned_keys := array_append(v_banned_keys, 'fp2:' || v_fp2);
      end if;
    end if;
  end if;

  -- 3) 비공유 fp3: (동일 트랜잭션 내 보호·이미차단·귀속·병원공유·공유 vid3/cid3 검증 후 신규 또는 비보호 라벨 UPDATE 승격)
  if v_fp3 <> '' then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'fp3:' || v_fp3
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1;
    if found and v_cur_label in ('clinic_ignore', 'auto_ban_exempt', 'banned') then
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
        select exists (
          select 1 from public.visitor_ip_labels l where l.key = 'fp3:' || v_fp3
        ) into v_canon_exists;
        if v_canon_exists then
          update public.visitor_ip_labels
          set label = 'banned',
              memo = '자동BAN (안동 모바일 동반 정밀지문v3 · 원본 vid:' || v_vid || ')',
              updated_at = v_now
          where key = 'fp3:' || v_fp3
            and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
        else
          insert into public.visitor_ip_labels (key, label, memo, updated_at)
          values ('fp3:' || v_fp3, 'banned', '자동BAN (안동 모바일 동반 정밀지문v3 · 원본 vid:' || v_vid || ')', v_now);
        end if;
        delete from public.visitor_ip_labels
        where lower(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g')) = 'fp3:' || v_fp3
          and key <> ('fp3:' || v_fp3)
          and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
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
        'strong_ban', true,
        'source', v_source, 'batch', v_batch,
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
      'source', v_source || '_fp2', 'batch', v_batch || '_fp2',
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable')
    ));
  end if;
  if v_fp3_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'fp3:' || v_fp3, 'fp3', v_fp3, 'ip', '', 'observed_ip', v_obs_ip,
      'strong_ban_source_vid', v_vid, 'ip_version', 0, 'banned_at', v_now_iso, 'status', 'banned',
      'memo', '자동BAN (안동 모바일 동반 정밀지문v3 · 원본 vid:' || v_vid || ')',
      'source', v_source || '_fp3', 'batch', v_batch || '_fp3',
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable')
    ));
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g'));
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
    'reason', '',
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

-- ----------------------------------------------------------------------------
-- 2) public.visitor_strong_ban_atomic (기존 9인자 시그니처 보존 + 4차:N1 / 4차:B1 / 3차:B3 / 3차:B1)
-- ----------------------------------------------------------------------------
create or replace function public.visitor_strong_ban_atomic(
  p_ip text,
  p_memo text,
  p_net6 text default ''::text,
  p_vid text default ''::text,
  p_fp2 text default ''::text,
  p_fp3 text default ''::text,
  p_ip_archive jsonb default null::jsonb,
  p_now_iso text default ''::text,
  p_expected_ip_label text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ip text := public._vw_norm_ip(p_ip);
  v_vid_raw text := public._vw_norm_vid(p_vid);
  v_fp2_raw text := lower(btrim(coalesce(p_fp2, '')));
  v_fp3_raw text := lower(btrim(coalesce(p_fp3, '')));
  v_vid text := '';
  v_fp2 text := '';
  v_fp3 text := '';
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_ip_key text;
  v_memo text := coalesce(nullif(btrim(coalesce(p_memo, '')), ''), '🔥 강력차단');
  v_req_source text := '';
  v_req_batch text := '';
  v_eff_source text := 'manual_owner_strong';
  v_eff_batch text := 'hub_strong';
  v_vid_memo text;
  v_fp2_memo text;
  v_fp3_memo text;
  v_cur_ip_label text;
  v_ip_exists boolean := false;
  v_alias_keys text[] := array[]::text[];
  v_has_banned_alias boolean := false;
  v_alias_matches_expected boolean := false;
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
  v_canon_exists boolean := false;
  v_chk_vids text[] := array[]::text[];
  v_chk_fp2s text[] := array[]::text[];
  v_chk_fp3s text[] := array[]::text[];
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
  if v_ip = '2001:2d8:71b1:98df:2084:c48a:7515:c1ea' then
    return jsonb_build_object('ok', false, 'reason', 'legacy_20261216_excluded');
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

  -- [4차:N1] 자동 호출 출처/배치 보존 (수동 원장 호출은 기존 'manual_owner_strong'/'hub_strong' 그대로 유지)
  if p_ip_archive is not null then
    v_req_source := lower(btrim(coalesce(p_ip_archive->>'source', '')));
    v_req_batch := btrim(coalesce(p_ip_archive->>'batch', ''));
  end if;
  if v_req_source in ('andong_unconditional', 'auto_ban') then
    v_eff_source := v_req_source;
    v_eff_batch := coalesce(
      nullif(v_req_batch, ''),
      case when v_req_source = 'andong_unconditional' then 'auto_andong_strong' else 'auto_strong' end
    );
  elsif coalesce(auth.role(), '') = 'service_role' and v_memo like '%자동BAN%' and v_memo like '%안동%' then
    v_eff_source := 'andong_unconditional';
    v_eff_batch := 'auto_andong_strong';
  elsif coalesce(auth.role(), '') = 'service_role' and v_memo like '%자동BAN%' then
    v_eff_source := 'auto_ban';
    v_eff_batch := 'auto_strong';
  else
    v_eff_source := 'manual_owner_strong';
    v_eff_batch := 'hub_strong';
  end if;

  if v_eff_source = 'manual_owner_strong' then
    v_vid_memo := '🔥 강력차단 동반 브라우저 (원본 ' || v_ip || ')';
    v_fp2_memo := '🔥 강력차단 동반 정밀지문v2 (원본 ' || v_ip || ')';
    v_fp3_memo := '🔥 강력차단 동반 정밀지문v3 (원본 ' || v_ip || ')';
  else
    v_vid_memo := '자동BAN (강력차단 동반 브라우저 · 원본 ' || v_ip || ')';
    v_fp2_memo := '자동BAN (강력차단 동반 정밀지문v2 · 원본 ' || v_ip || ')';
    v_fp3_memo := '자동BAN (강력차단 동반 정밀지문v3 · 원본 ' || v_ip || ')';
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  if public._vw_ip_is_clinic(v_ip) then
    return jsonb_build_object('ok', false, 'reason', 'clinic_ignore');
  end if;

  select coalesce(array_agg(l.key), array[]::text[]) into v_alias_keys
  from public.visitor_ip_labels l
  where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%'
    and public._vw_norm_ip(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_ip;

  if array_length(v_alias_keys, 1) is not null then
    perform 1 from public.visitor_ip_labels l where l.key = any(v_alias_keys) for update;
  end if;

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

  -- [3차:B3 · Sol R4 B1] 자동 호출 시 IP를 쓰기 전에 단일 인자 + v_ip 관측 landing_events + p_ip_archive.check_* 전체 기기 보호 선재검증
  if v_eff_source <> 'manual_owner_strong' then
    select coalesce(array_agg(distinct s.k), array[]::text[]) into v_chk_vids
    from (
      select v_vid as k where v_vid <> ''
      union
      select public._vw_norm_vid(e.detail->>'vid') as k
      from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_vid(e.detail->>'vid') ~ '^v_[a-z0-9_-]{3,32}$'
      union
      select public._vw_norm_vid(x.val) as k
      from jsonb_array_elements_text(
        case when p_ip_archive is not null and jsonb_typeof(p_ip_archive->'check_vids') = 'array'
             then p_ip_archive->'check_vids' else '[]'::jsonb end
      ) as x(val)
      where public._vw_norm_vid(x.val) ~ '^v_[a-z0-9_-]{3,32}$'
    ) s
    where s.k <> '';

    if array_length(v_chk_vids, 1) is not null then
      select l.label into v_cur_label from public.visitor_ip_labels l
      where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
        select 'vid:' || u from unnest(v_chk_vids) as u
      )
        and l.label in ('clinic_ignore', 'auto_ban_exempt')
      order by case l.label when 'clinic_ignore' then 0 else 1 end
      limit 1 for update;
      if found then
        return jsonb_build_object('ok', false, 'reason', 'protected_vid:' || v_cur_label);
      end if;
      if exists (
        select 1 from public.landing_events e
        where public._vw_norm_vid(e.detail->>'vid') = any(v_chk_vids)
          and public._vw_ip_is_clinic(e.ip)
      ) then
        return jsonb_build_object('ok', false, 'reason', 'vid_shared_with_clinic');
      end if;
    end if;

    select coalesce(array_agg(distinct s.k), array[]::text[]) into v_chk_fp2s
    from (
      select v_fp2 as k where v_fp2 <> ''
      union
      select public._vw_norm_fp2(e.detail->>'device_fp_v2') as k
      from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_fp2(e.detail->>'device_fp_v2') <> ''
      union
      select public._vw_norm_fp2(x.val) as k
      from jsonb_array_elements_text(
        case when p_ip_archive is not null and jsonb_typeof(p_ip_archive->'check_fp2s') = 'array'
             then p_ip_archive->'check_fp2s' else '[]'::jsonb end
      ) as x(val)
      where public._vw_norm_fp2(x.val) <> ''
    ) s
    where s.k <> '';

    if array_length(v_chk_fp2s, 1) is not null then
      select l.label into v_cur_label from public.visitor_ip_labels l
      where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
        select 'fp2:' || u from unnest(v_chk_fp2s) as u
      )
        and l.label in ('clinic_ignore', 'auto_ban_exempt')
      order by case l.label when 'clinic_ignore' then 0 else 1 end
      limit 1 for update;
      if found then
        return jsonb_build_object('ok', false, 'reason', 'protected_fp2:' || v_cur_label);
      end if;
    end if;

    select coalesce(array_agg(distinct s.k), array[]::text[]) into v_chk_fp3s
    from (
      select v_fp3 as k where v_fp3 <> ''
      union
      select public._vw_norm_fp3(e.detail->>'device_fp_v3') as k
      from public.landing_events e
      where public._vw_norm_ip(e.ip) = v_ip
        and public._vw_norm_fp3(e.detail->>'device_fp_v3') <> ''
      union
      select public._vw_norm_fp3(x.val) as k
      from jsonb_array_elements_text(
        case when p_ip_archive is not null and jsonb_typeof(p_ip_archive->'check_fp3s') = 'array'
             then p_ip_archive->'check_fp3s' else '[]'::jsonb end
      ) as x(val)
      where public._vw_norm_fp3(x.val) <> ''
    ) s
    where s.k <> '';

    if array_length(v_chk_fp3s, 1) is not null then
      select l.label into v_cur_label from public.visitor_ip_labels l
      where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) in (
        select 'fp3:' || u from unnest(v_chk_fp3s) as u
      )
        and l.label in ('clinic_ignore', 'auto_ban_exempt')
      order by case l.label when 'clinic_ignore' then 0 else 1 end
      limit 1 for update;
      if found then
        return jsonb_build_object('ok', false, 'reason', 'protected_fp3:' || v_cur_label);
      end if;
    end if;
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

  -- [3차:B1] 비표준 IPv6/대소문자 별칭(v_alias_keys)에 watch/memo/competitor/agency가 있는 경우도 p_expected_ip_label 안전 대조
  if p_expected_ip_label is not null then
    if p_expected_ip_label = '' and (v_ip_exists or v_has_banned_alias) then
      return jsonb_build_object('ok', false, 'reason', 'stale');
    elsif p_expected_ip_label = 'banned' then
      if (v_ip_exists and v_cur_ip_label <> 'banned') or (not v_ip_exists and not v_has_banned_alias) then
        return jsonb_build_object('ok', false, 'reason', 'stale');
      end if;
    elsif p_expected_ip_label <> '' then
      if v_ip_exists then
        if v_cur_ip_label <> p_expected_ip_label or v_has_banned_alias then
          return jsonb_build_object('ok', false, 'reason', 'stale');
        end if;
      else
        select exists (
          select 1 from public.visitor_ip_labels l
          where l.key = any(v_alias_keys)
            and l.label = p_expected_ip_label
        ) into v_alias_matches_expected;
        if v_has_banned_alias or not v_alias_matches_expected then
          return jsonb_build_object('ok', false, 'reason', 'stale');
        end if;
      end if;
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

  -- [3차:B1] 표준 ip:<v_ip> 승격 후 남아 있는 비표준 비보호 별칭(watch/memo/competitor/agency 등) 정리
  if array_length(v_alias_keys, 1) is not null then
    delete from public.visitor_ip_labels
    where key = any(v_alias_keys)
      and key <> v_ip_key
      and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
  end if;

  -- 1) 파생 브라우저 표식(vid:) — [4차:B1 · Sol R2 B6] 자동 호출에서만 비보호 기존 라벨을 안전검증 통과 시 UPDATE로 banned 승격 (수동 호출은 기존처럼 건너뜀)
  if v_vid <> '' then
    perform 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'vid:' || v_vid
    for update;
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'vid:' || v_vid
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1;
    if found and (v_eff_source = 'manual_owner_strong' or v_cur_label in ('clinic_ignore', 'auto_ban_exempt', 'banned')) then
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
      select exists (
        select 1 from public.visitor_ip_labels l where l.key = 'vid:' || v_vid
      ) into v_canon_exists;
      if v_canon_exists then
        update public.visitor_ip_labels
        set label = 'banned', memo = v_vid_memo, updated_at = v_now
        where key = 'vid:' || v_vid
          and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
      else
        insert into public.visitor_ip_labels (key, label, memo, updated_at)
        values ('vid:' || v_vid, 'banned', v_vid_memo, v_now);
      end if;
      delete from public.visitor_ip_labels
      where lower(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g')) = 'vid:' || v_vid
        and key <> ('vid:' || v_vid)
        and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
      v_vid_banned := true;
      v_derived_keys := array_append(v_derived_keys, 'vid:' || v_vid);
    end if;
  end if;

  -- 2) 파생 비공유 정밀 지문 v2(fp2:) — [4차:B1 · Sol R2 B6] 자동 호출에서만 비보호 기존 라벨을 안전검증 통과 시 UPDATE로 banned 승격 (수동 호출은 기존처럼 건너뜀)
  if v_fp2 <> '' then
    perform 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'fp2:' || v_fp2
    for update;
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'fp2:' || v_fp2
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1;
    if found and (v_eff_source = 'manual_owner_strong' or v_cur_label in ('clinic_ignore', 'auto_ban_exempt', 'banned')) then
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
          select exists (
            select 1 from public.visitor_ip_labels l where l.key = 'fp2:' || v_fp2
          ) into v_canon_exists;
          if v_canon_exists then
            update public.visitor_ip_labels
            set label = 'banned', memo = v_fp2_memo, updated_at = v_now
            where key = 'fp2:' || v_fp2
              and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
          else
            insert into public.visitor_ip_labels (key, label, memo, updated_at)
            values ('fp2:' || v_fp2, 'banned', v_fp2_memo, v_now);
          end if;
          delete from public.visitor_ip_labels
          where lower(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g')) = 'fp2:' || v_fp2
            and key <> ('fp2:' || v_fp2)
            and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
          v_fp2_banned := true;
          v_derived_keys := array_append(v_derived_keys, 'fp2:' || v_fp2);
        end if;
      end if;
    end if;
  end if;

  -- 3) 파생 비공유 정밀 지문 v3(fp3:) — [4차:B1 · Sol R2 B6] 자동 호출에서만 비보호 기존 라벨을 안전검증 통과 시 UPDATE로 banned 승격 (수동 호출은 기존처럼 건너뜀)
  if v_fp3 <> '' then
    perform 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'fp3:' || v_fp3
    for update;
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'fp3:' || v_fp3
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1;
    if found and (v_eff_source = 'manual_owner_strong' or v_cur_label in ('clinic_ignore', 'auto_ban_exempt', 'banned')) then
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
          select exists (
            select 1 from public.visitor_ip_labels l where l.key = 'fp3:' || v_fp3
          ) into v_canon_exists;
          if v_canon_exists then
            update public.visitor_ip_labels
            set label = 'banned', memo = v_fp3_memo, updated_at = v_now
            where key = 'fp3:' || v_fp3
              and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
          else
            insert into public.visitor_ip_labels (key, label, memo, updated_at)
            values ('fp3:' || v_fp3, 'banned', v_fp3_memo, v_now);
          end if;
          delete from public.visitor_ip_labels
          where lower(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g')) = 'fp3:' || v_fp3
            and key <> ('fp3:' || v_fp3)
            and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
          v_fp3_banned := true;
          v_derived_keys := array_append(v_derived_keys, 'fp3:' || v_fp3);
        end if;
      end if;
    end if;
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g'));
    if v_ek ~ '^(vid|fp2|fp3|fp):' then continue; end if;
    if v_ek = v_ip_key
       or public._vw_norm_ip(coalesce(nullif(btrim(coalesce(v_elem->>'ip', '')), ''), case when v_ek like 'ip:%' then substring(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g') from 4) else '' end)) = v_ip then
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
      'source', v_eff_source,
      'batch', v_eff_batch,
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
      'source', v_eff_source,
      'batch', v_eff_batch,
      'ad_sync', jsonb_build_object('naver', case when position(':' in v_ip) > 0 then 'ipv4_only' else 'pending' end, 'google', 'pending')
    );
  end if;
  v_new_items := v_new_items || jsonb_build_array(v_ip_arch_base);

  if v_vid_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'vid:' || v_vid, 'vid', v_vid, 'ip', '', 'observed_ip', v_ip,
      'reentry_source_ip', v_ip, 'strong_ban_source_ip', v_ip, 'ip_version', 0,
      'banned_at', v_now_iso, 'status', 'banned',
      'memo', v_vid_memo,
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'),
      'source', v_eff_source || '_vid', 'batch', v_eff_batch || '_vid'
    ));
  end if;
  if v_fp2_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'fp2:' || v_fp2, 'fp2', v_fp2, 'ip', '', 'observed_ip', v_ip,
      'reentry_source_ip', v_ip, 'strong_ban_source_ip', v_ip, 'ip_version', 0,
      'banned_at', v_now_iso, 'status', 'banned',
      'memo', v_fp2_memo,
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'),
      'source', v_eff_source || '_fp2', 'batch', v_eff_batch || '_fp2'
    ));
  end if;
  if v_fp3_banned then
    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'key', 'fp3:' || v_fp3, 'fp3', v_fp3, 'ip', '', 'observed_ip', v_ip,
      'reentry_source_ip', v_ip, 'strong_ban_source_ip', v_ip, 'ip_version', 0,
      'banned_at', v_now_iso, 'status', 'banned',
      'memo', v_fp3_memo,
      'ad_sync', jsonb_build_object('naver', 'not_applicable', 'google', 'not_applicable'),
      'source', v_eff_source || '_fp3', 'batch', v_eff_batch || '_fp3'
    ));
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    v_ek := lower(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g'));
    if v_ek = v_ip_key then continue; end if;
    if v_ek !~ '^(vid|fp2|fp3|fp):' and public._vw_norm_ip(coalesce(nullif(btrim(coalesce(v_elem->>'ip', '')), ''), case when v_ek like 'ip:%' then substring(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g') from 4) else '' end)) = v_ip then continue; end if;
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

-- ----------------------------------------------------------------------------
-- 3) public.visitor_auto_ban_atomic (기존 8인자 시그니처 보존 + 3차:B3 observed_ip 복구면제 검사)
-- ----------------------------------------------------------------------------
create or replace function public.visitor_auto_ban_atomic(
  p_key text,
  p_memo text,
  p_archive_entry jsonb,
  p_now_iso text default ''::text,
  p_net6 text default ''::text,
  p_source_ip text default ''::text,
  p_vid text default ''::text,
  p_observed_ip text default ''::text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_raw_key text := regexp_replace(coalesce(p_key, ''), '^\s+|\s+$', '', 'g');
  v_key text;
  v_target_ip text := '';
  v_source_ip text := public._vw_norm_ip(p_source_ip);
  v_vid text := public._vw_norm_vid(p_vid);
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
    v_vid := public._vw_norm_vid(substring(v_raw_key from 5));
    if v_vid !~ '^v_[a-z0-9_-]{3,32}$' then
      return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_vid');
    end if;
    v_key := 'vid:' || v_vid;
  else
    return jsonb_build_object('ok', false, 'applied', false, 'reason', 'invalid_key');
  end if;

  if v_target_ip = '2001:2d8:71b1:98df:2084:c48a:7515:c1ea'
     or v_obs_ip = '2001:2d8:71b1:98df:2084:c48a:7515:c1ea' then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'legacy_20261216_excluded');
  end if;

  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));

  if v_target_ip <> '' and public._vw_ip_is_clinic(v_target_ip) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'clinic_ignore_ip');
  end if;
  if v_target_ip <> '' and exists (
    select 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%'
      and public._vw_norm_ip(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_target_ip
      and l.label in ('clinic_ignore', 'auto_ban_exempt', 'banned')
  ) then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%'
      and public._vw_norm_ip(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_target_ip
      and l.label in ('clinic_ignore', 'auto_ban_exempt', 'banned')
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 else 2 end
    limit 1;
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_or_existing:' || v_cur_label);
  end if;
  if v_obs_ip <> '' and public._vw_ip_is_clinic(v_obs_ip) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'clinic_ignore_observed_ip');
  end if;
  -- [3차:B3] 관측 IP(v_obs_ip)의 auto_ban_exempt 여부도 트랜잭션 내 재검증
  if v_obs_ip <> '' and exists (
    select 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%'
      and public._vw_norm_ip(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_obs_ip
      and l.label = 'auto_ban_exempt'
  ) then
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'auto_ban_exempt_observed_ip');
  end if;
  if v_vid <> '' and exists (
    select 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = 'vid:' || v_vid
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

  if v_source_ip <> '' then
    select l.label, coalesce(l.memo, '') into v_src_label, v_src_memo from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%' and public._vw_norm_ip(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_source_ip and l.label = 'banned'
    limit 1;
    if not found then
      return jsonb_build_object('ok', true, 'applied', false, 'reason', 'source_no_longer_banned');
    end if;
    for v_elem in select value from jsonb_array_elements(v_items) loop
      if jsonb_typeof(v_elem) = 'object'
         and lower(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g')) not like 'vid:%'
         and (
           (lower(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g')) like 'ip:%' and public._vw_norm_ip(substring(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g') from 4)) = v_source_ip)
           or public._vw_norm_ip(v_elem->>'ip') = v_source_ip
         ) then
        v_src_arch := v_elem;
        exit;
      end if;
    end loop;
    if v_src_arch is null
       or coalesce(v_src_arch->>'status', 'banned') <> 'banned'
       or coalesce(v_src_arch->>'source', '') in (
         'auto_ban', 'auto_reentry_ban', 'auto_reentry_vid_ban',
         'andong_unconditional', 'andong_unconditional_vid', 'andong_unconditional_fp2', 'andong_unconditional_fp3',
         'auto_ban_vid', 'auto_ban_fp2', 'auto_ban_fp3'
       )
       or v_src_memo like '%자동BAN%'
       or coalesce(v_src_arch->>'memo', '') like '%자동BAN%'
       or coalesce(v_src_arch->>'batch', '') in ('hub_keep', 'hub_return', 'hub_return_vid')
       or (coalesce(v_src_arch->>'batch', '') = '' and coalesce(v_src_arch->>'source', '') <> 'manual_owner') then
      return jsonb_build_object('ok', true, 'applied', false, 'reason', 'source_not_manual_owner');
    end if;
  end if;

  if v_raw_key like 'vid:%' and exists (
    select 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = v_key
      and l.label in ('clinic_ignore', 'auto_ban_exempt', 'banned')
  ) then
    select l.label into v_cur_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = v_key
      and l.label in ('clinic_ignore', 'auto_ban_exempt', 'banned')
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 else 2 end
    limit 1;
    return jsonb_build_object('ok', true, 'applied', false, 'reason', 'protected_or_existing:' || v_cur_label);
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

  if v_target_ip <> '' then
    delete from public.visitor_ip_labels
    where lower(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%'
      and public._vw_norm_ip(substring(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_target_ip
      and key <> v_key
      and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
  else
    delete from public.visitor_ip_labels
    where lower(regexp_replace(coalesce(key, ''), '^\s+|\s+$', '', 'g')) = v_key
      and key <> v_key
      and label not in ('clinic_ignore', 'auto_ban_exempt', 'banned');
  end if;

  for v_elem in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_elem) <> 'object' then continue; end if;
    if lower(regexp_replace(coalesce(v_elem->>'key', ''), '^\s+|\s+$', '', 'g')) = v_key then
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

-- ----------------------------------------------------------------------------
-- 4) public.visitor_ban_atomic (기존 9인자 시그니처 보존 + Sol R1 B2 레거시 IP 보호)
-- ----------------------------------------------------------------------------
create or replace function public.visitor_ban_atomic(
  p_ip text,
  p_memo text,
  p_net6 text default ''::text,
  p_vid text default ''::text,
  p_vid_memo text default ''::text,
  p_ip_archive jsonb default null::jsonb,
  p_vid_archive jsonb default null::jsonb,
  p_now_iso text default ''::text,
  p_expected_ip_label text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ip text := public._vw_norm_ip(p_ip);
  v_vid text := public._vw_norm_vid(p_vid);
  v_now timestamptz := now();
  v_now_iso text := coalesce(nullif(btrim(coalesce(p_now_iso, '')), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'));
  v_ip_key text;
  v_vid_key text;
  v_cur_ip_label text;
  v_ip_exists boolean := false;
  v_alias_keys text[] := array[]::text[];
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
  if v_ip = '2001:2d8:71b1:98df:2084:c48a:7515:c1ea' then
    return jsonb_build_object('ok', false, 'reason', 'legacy_20261216_excluded');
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

  select coalesce(array_agg(l.key), array[]::text[]) into v_alias_keys
  from public.visitor_ip_labels l
  where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) like 'ip:%'
    and public._vw_norm_ip(substring(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g') from 4)) = v_ip;

  if array_length(v_alias_keys, 1) is not null then
    perform 1 from public.visitor_ip_labels l where l.key = any(v_alias_keys) for update;
  end if;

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

  if v_vid <> '' then
    v_vid_key := 'vid:' || v_vid;
    perform 1 from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = v_vid_key
    for update;
    select l.label into v_cur_vid_label from public.visitor_ip_labels l
    where lower(regexp_replace(coalesce(l.key, ''), '^\s+|\s+$', '', 'g')) = v_vid_key
    order by case l.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end
    limit 1;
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

-- ----------------------------------------------------------------------------
-- 5) [Sol R1 B4] visitor_ip_labels 직접 쓰기 직렬화 문장 트리거
--    - 허브 excludeCurrentClinicIp / setVisitorLabel 등 직접 INSERT/UPDATE/DELETE와
--      모든 차단 RPC가 동일한 advisory_xact_lock('visitor_watch_ban_lock') 아래 직렬화됨.
--    - 잠금 순서: 항상 행 잠금 획득 이전에 BEFORE STATEMENT 트리거/RPC 선두에서 획득 → 데드락 0.
-- ----------------------------------------------------------------------------
create or replace function public._vw_labels_advisory_lock_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  perform pg_advisory_xact_lock(hashtext('visitor_watch_ban_lock'));
  return null;
end;
$fn$;

drop trigger if exists trg_vw_visitor_ip_labels_advisory_lock on public.visitor_ip_labels;
create trigger trg_vw_visitor_ip_labels_advisory_lock
  before insert or update or delete on public.visitor_ip_labels
  for each statement
  execute function public._vw_labels_advisory_lock_trg();

-- ----------------------------------------------------------------------------
-- 6) 실행 권한 (운영 proacl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}와 동일)
-- ----------------------------------------------------------------------------
revoke all on function public._vw_ip_is_clinic(text) from public, anon;
grant execute on function public._vw_ip_is_clinic(text) to authenticated, service_role;
revoke all on function public.visitor_mobile_strong_ban_atomic(text, text, text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.visitor_mobile_strong_ban_atomic(text, text, text, text, text, jsonb, text, text) to authenticated, service_role;

revoke all on function public.visitor_strong_ban_atomic(text, text, text, text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.visitor_strong_ban_atomic(text, text, text, text, text, text, jsonb, text, text) to authenticated, service_role;

revoke all on function public.visitor_auto_ban_atomic(text, text, jsonb, text, text, text, text, text) from public, anon;
grant execute on function public.visitor_auto_ban_atomic(text, text, jsonb, text, text, text, text, text) to authenticated, service_role;

revoke all on function public.visitor_ban_atomic(text, text, text, text, text, jsonb, jsonb, text, text) from public, anon;
grant execute on function public.visitor_ban_atomic(text, text, text, text, text, jsonb, jsonb, text, text) to authenticated, service_role;

revoke all on function public._vw_labels_advisory_lock_trg() from public, anon;
grant execute on function public._vw_labels_advisory_lock_trg() to authenticated, service_role;

notify pgrst, 'reload schema';

commit;

-- ============================================================================
-- 롤백 안내:
--   Z:\12_외부AI\Antigravity\방문자_의심감시관_Jev\backup_andong_sql_20261229\pre_apply_rpc_backup.sql
--   파일을 단일 트랜잭션으로 실행하여 visitor_mobile_strong_ban_atomic 삭제 및
--   visitor_strong_ban_atomic / visitor_auto_ban_atomic 원복.
-- ============================================================================
