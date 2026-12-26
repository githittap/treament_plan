-- 메모 RPC DB 가드: p_require_label boolean default false 추가 (2026-12-26)
-- 원칙:
--   1) 단일 트랜잭션 안에서 기존 3인자 시그니처(text, text, text)를 제거하고
--      4인자(text, text, text, boolean default false)로 교체하여 PostgREST 오버로드 충돌(PGRST203)을 차단하고
--      기존 3인자 호출(banArchiveSaveMemo·구버전 탭)과 무중단 호환을 유지한다.
--   2) p_require_label = true (실시간 차단 딱지 호출 3곳: editVisitorMemo·saveManualIpMemo·trafficMemoDbSaveInline)일 때는
--      ban_archive를 갱신하기 전에 visitor_ip_labels의 label='banned' 생존 행을 FOR UPDATE 잠금 확인 및 선갱신하여
--      생존 행이 없으면(0건) ban_archive를 건드리지 않고 {ok: false, reason: 'stale', patched: 0, label_updated: 0, archive_updated: 0}를 반환한다.
--   3) p_require_label = false(기본값, NULL 포함)는 기존 동작(banArchiveSaveMemo 및 하위 호환)을 그대로 유지한다.
--   4) security definer / set search_path = '' / owner_only 및 revoke/grant 권한을 기존과 동일하게 유지한다.

begin;

drop function if exists public.visitor_patch_ban_memo_atomic(text, text, text);

create or replace function public.visitor_patch_ban_memo_atomic(
  p_target_key text,
  p_memo text,
  p_now_iso text default '',
  p_require_label boolean default false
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
  v_require_label boolean := coalesce(p_require_label, false);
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

  if v_require_label then
    if v_is_derived then
      perform 1 from public.visitor_ip_labels
      where lower(btrim(key)) = v_low and label = 'banned'
      for update;
    else
      perform 1 from public.visitor_ip_labels
      where lower(btrim(key)) like 'ip:%'
        and public._vw_norm_ip(substring(btrim(key) from 4)) = v_ip
        and label = 'banned'
      for update;
    end if;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'stale', 'patched', 0, 'label_updated', 0, 'archive_updated', 0);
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
    if v_label_updated = 0 then
      return jsonb_build_object('ok', false, 'reason', 'stale', 'patched', 0, 'label_updated', 0, 'archive_updated', 0);
    end if;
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

  if not v_require_label then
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
  end if;

  if v_patched = 0 and v_label_updated = 0 then
    return jsonb_build_object('ok', false, 'reason', 'stale');
  end if;

  return jsonb_build_object('ok', true, 'patched', v_patched, 'label_updated', v_label_updated, 'memo', v_memo);
end;
$fn$;

revoke all on function public.visitor_patch_ban_memo_atomic(text, text, text, boolean) from public, anon;
grant execute on function public.visitor_patch_ban_memo_atomic(text, text, text, boolean) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
