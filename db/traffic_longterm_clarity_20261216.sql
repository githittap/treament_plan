-- 장기·주기 정찰 추적 확장판 get_longterm_scouts_v2(24칸: Clarity ID 목록 clarity_ids·ID별 실제 IP clarity_ip_map·공유기기 표시 shared_fp) + 서버 전체 검색 RPC(search_traffic_by_query)
-- 기존 get_longterm_scouts(integer)(21칸)는 건드리지 않는다 → DB를 먼저 바꿔도 구 허브·이미 열린 화면의 동작(기본 차단 대상 IP 등)이 그대로다.
-- IP는 집계 전에 표준 표기로 맞춘다(축약·풀어 쓰기·대소문자, IPv4 내장 IPv6 ::ffff:a.b.c.d 는 IPv4로) → 같은 주소가 두 표기로 섞여도 한 주소로 묶인다.
-- 딱지 우선순위는 홈페이지 서버 동기화(/api/ban-list)·브라우저 차단 조회(/api/ban-check)와 같다: 병원 보호(ip·net6 clinic_ignore)가 영구 차단보다 먼저, 그 다음 영구 차단.
-- 기존 규칙 유지: 원장·매니저만 호출(owner_only 예외) · security definer · #variable_conflict use_column
begin;

-- 도우미(순수 함수): 허브·API와 같은 표준 표기. 외부(API)에 노출하지 않는다.
create or replace function public.traffic_norm_ip(p_ip text)
 returns text
 language sql
 stable
 set search_path to 'public', 'pg_temp'
as $$
  select case
    when btrim(coalesce(p_ip, '')) = '' then ''
    when position('/' in btrim(p_ip)) = 0
         and (btrim(p_ip) ~ '^((25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])$' or position(':' in btrim(p_ip)) > 0)
         and pg_input_is_valid(btrim(p_ip), 'inet')
    then regexp_replace(host(btrim(p_ip)::inet), '^::ffff:', '')
    else '' end
$$;

create or replace function public.traffic_net6_of_ip(p_ip text)
 returns text
 language sql
 stable
 set search_path to 'public', 'pg_temp'
as $$
  select case when public.traffic_norm_ip(p_ip) like '%:%'
    then nullif(host(network(set_masklen(public.traffic_norm_ip(p_ip)::inet, 64))), '::') end
$$;

create or replace function public.traffic_norm_net6(p_key text)
 returns text
 language sql
 stable
 set search_path to 'public', 'pg_temp'
as $$
  select case
    when position('/' in btrim(coalesce(p_key, ''))) > 0 and btrim(p_key) !~ '^[^/]+/64$' then null
    when regexp_replace(btrim(coalesce(p_key, '')), '/64$', '') ~ '^[0-9a-fA-F]{1,4}(:[0-9a-fA-F]{1,4}){3}$'
      then public.traffic_net6_of_ip(regexp_replace(btrim(coalesce(p_key, '')), '/64$', '') || '::')
    else public.traffic_net6_of_ip(regexp_replace(btrim(coalesce(p_key, '')), '/64$', ''))
  end
$$;

-- Clarity 쿠키 값(_clck)은 현재 '^', 옛 형식은 '|' 구분 — 옛 추적기가 꼬리까지 저장한 기록을 읽을 때 앞부분(사용자 ID)만 쓴다.
create or replace function public.traffic_norm_clarity_id(p_cid text)
 returns text
 language sql
 immutable
 set search_path to 'public', 'pg_temp'
as $$
  select left(btrim(split_part(split_part(regexp_replace(regexp_replace(coalesce(p_cid, ''), '%5[eE]', '^', 'g'), '%7[cC]', '|', 'g'), '^', 1), '|', 1)), 64)
$$;

revoke all on function public.traffic_norm_ip(text) from public, anon, authenticated;
revoke all on function public.traffic_net6_of_ip(text) from public, anon, authenticated;
revoke all on function public.traffic_norm_net6(text) from public, anon, authenticated;
revoke all on function public.traffic_norm_clarity_id(text) from public, anon, authenticated;

drop function if exists public.search_traffic_by_query(text, integer);
drop function if exists public.get_longterm_scouts_v2(integer);

create function public.get_longterm_scouts_v2(p_days integer default 90)
 returns table(cluster_key text, primary_key text, device_fp text, ips text[], city text, country text, first_seen timestamp with time zone, last_seen timestamp with time zone, span_days numeric, distinct_days integer, distinct_weeks integer, session_count integer, avg_gap_hours numeric, gap_regularity numeric, lead_cnt integer, kakao_cnt integer, price_views integer, sites text[], top_paths text[], label text, memo text, clarity_ids text[], clarity_ip_map jsonb, shared_fp boolean)
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
#variable_conflict use_column
begin
  -- 원장·매니저 계정 검증(12-16)
  if not exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid()
      and p.active
      and p.approved
      and p.role in ('owner','manager')
  ) then
    raise exception 'owner_only';
  end if;

  return query
  with base as (
    select
      e.id,
      e.created_at,
      coalesce(nullif(public.traffic_norm_ip(e.ip), ''), nullif(btrim(e.ip), ''), 'unknown') as ip,
      coalesce(e.city, '') as city,
      coalesce(e.country, '') as country,
      coalesce(nullif(e.session_id, ''), 'row_' || e.id::text) as sid,
      nullif(nullif(coalesce(e.detail->>'device_fp', ''), 'fp_unknown'), '') as fp,
      nullif(public.traffic_norm_clarity_id(e.detail->>'clarity_id'), '') as clarity_id,
      nullif(btrim(coalesce(e.detail->>'vid', '')), '') as vid,
      coalesce(e.ad, '') as ad,
      coalesce(e.detail->>'site', '') as dsite,
      coalesce(e.detail->>'path', '') as path,
      e.event_type
    from public.landing_events e
    where e.created_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 90), 365)))
      and e.event_type <> 'cors_check'
  ),
  clustered as (
    select
      *,
      case when fp is not null then 'fp:' || fp else 'ip:' || ip end as ckey
    from base
  ),
  sess as (
    select
      ckey,
      sid,
      min(created_at) as sess_at,
      max(fp) as fp,
      max(ip) as ip,
      max(city) as city,
      max(country) as country,
      max(vid) as vid,
      bool_or(event_type = 'lead_submit') as has_lead,
      bool_or(event_type = 'kakao_click') as has_kakao,
      bool_or(lower(path) like '%price%') as has_price,
      max(case when lower(ad) = 'homepage' or lower(dsite) = 'homepage' then '공식 홈'
               when lower(ad) = 'ortho' then '교정 광고'
               else '임플란트 광고' end) as site_ko,
      max(nullif(path, '')) as main_path
    from clustered
    group by ckey, sid
  ),
  cid_pairs as (
    select ckey, clarity_id, array_agg(distinct ip order by ip) filter (where ip <> 'unknown') as c_ips
    from clustered
    where clarity_id is not null
    group by ckey, clarity_id
  ),
  cid_agg as (
    select ckey,
      array_agg(clarity_id order by clarity_id) as clarity_ids,
      jsonb_object_agg(clarity_id, to_jsonb(coalesce(c_ips, array[]::text[]))) as clarity_ip_map
    from cid_pairs
    group by ckey
  ),
  cluster_raw as (
    select ckey,
      array_agg(distinct ip order by ip) filter (where ip <> 'unknown') as ips,
      count(distinct vid) filter (where vid is not null)::int as distinct_vids,
      count(distinct clarity_id) filter (where clarity_id is not null)::int as distinct_cids
    from clustered
    group by ckey
  ),
  ip_labels as (
    select distinct on (z.k) z.k as ip_key_norm, z.label, z.memo
    from (
      select
        coalesce(nullif(public.traffic_norm_ip(substr(l.key, 4)), ''), lower(btrim(substr(l.key, 4)))) as k,
        l.label, l.memo, l.key
      from public.visitor_ip_labels l
      where l.key like 'ip:%'
    ) z
    order by z.k, (case when z.label = 'clinic_ignore' then 0 when z.label = 'banned' then 1 else 2 end), z.key
  ),
  net6_clinic as (
    select distinct on (z.n6) z.n6, z.memo
    from (
      select public.traffic_norm_net6(substr(l.key, 6)) as n6, l.memo, l.key
      from public.visitor_ip_labels l
      where l.key like 'net6:%' and l.label = 'clinic_ignore'
    ) z
    where z.n6 is not null
    order by z.n6, z.key
  ),
  cluster_ip_label as (
    -- IP 하나의 딱지: 병원(ip·net6 clinic_ignore) > 영구 차단 > 기타.
    -- 묶음의 딱지: 병원 보호가 아닌 영구 차단 IP가 하나라도 있으면 banned → 없으면 첫 비병원 딱지 → 묶음 안 모든 IP가 병원일 때만 병원제외(허브 화면 ltRowLbl과 같은 규칙)
    select c.ckey,
      (array_agg(c.label order by c.rk, c.pos))[1] as label,
      (array_agg(c.memo order by c.rk, c.pos))[1] as memo
    from (
      select e.ckey, e.label, e.memo, e.pos, e.n_ips,
        count(*) filter (where e.label = 'clinic_ignore') over (partition by e.ckey) as n_clinic,
        case when e.label = 'banned' then 0 when e.label <> 'clinic_ignore' then 1 else 2 end as rk
      from (
        select cr.ckey, array_position(cr.ips, u.ip) as pos, cardinality(cr.ips) as n_ips, x.label, x.memo
        from cluster_raw cr
        cross join lateral unnest(cr.ips) as u(ip)
        cross join lateral (
          select z.label, z.memo
          from (
            select 0 as pr, 'clinic_ignore'::text as label, nc.memo
            from net6_clinic nc
            where nc.n6 = public.traffic_net6_of_ip(u.ip)
            union all
            select (case when il.label = 'clinic_ignore' then 0 when il.label = 'banned' then 1 else 2 end), il.label, il.memo
            from ip_labels il
            where il.ip_key_norm = u.ip
          ) z
          order by z.pr
          limit 1
        ) x
      ) e
    ) c
    where c.rk < 2 or c.n_clinic = c.n_ips
    group by c.ckey
  ),
  fp_list as (
    select distinct fp from base where fp is not null
  ),
  fp_share_365 as (
    select
      nullif(nullif(coalesce(e2.detail->>'device_fp', ''), 'fp_unknown'), '') as fp,
      (count(distinct nullif(btrim(coalesce(e2.detail->>'vid', '')), '')) >= 2
       or count(distinct nullif(public.traffic_norm_clarity_id(e2.detail->>'clarity_id'), '')) >= 2) as shared
    from public.landing_events e2
    where e2.created_at >= now() - interval '365 days'
      and e2.event_type <> 'cors_check'
      and nullif(nullif(coalesce(e2.detail->>'device_fp', ''), 'fp_unknown'), '') in (select fp from fp_list)
    group by 1
  ),
  gaps as (
    select
      ckey,
      extract(epoch from (sess_at - lag(sess_at) over (partition by ckey order by sess_at))) / 3600.0 as gap_h
    from sess
  ),
  gap_stats as (
    select
      ckey,
      round(avg(gap_h)::numeric, 1) as avg_gap_hours,
      case
        when count(gap_h) >= 2 and avg(gap_h) > 0
        then round(greatest(0, 1 - (coalesce(stddev_pop(gap_h), 0) / avg(gap_h)))::numeric, 2)
        else null
      end as gap_regularity
    from gaps
    where gap_h is not null and gap_h >= 0.5
    group by ckey
  ),
  agg as (
    select
      s.ckey,
      max(s.fp) as device_fp,
      max(nullif(s.city, '')) as city,
      max(nullif(s.country, '')) as country,
      min(s.sess_at) as first_seen,
      max(s.sess_at) as last_seen,
      round((extract(epoch from (max(s.sess_at) - min(s.sess_at))) / 86400.0)::numeric, 1) as span_days,
      count(distinct (s.sess_at at time zone 'Asia/Seoul')::date)::int as distinct_days,
      count(distinct date_trunc('week', s.sess_at at time zone 'Asia/Seoul'))::int as distinct_weeks,
      count(*)::int as session_count,
      count(*) filter (where s.has_lead)::int as lead_cnt,
      count(*) filter (where s.has_kakao)::int as kakao_cnt,
      count(*) filter (where s.has_price)::int as price_views,
      array_agg(distinct s.site_ko) as sites,
      (array_agg(distinct s.main_path) filter (where s.main_path is not null))[1:5] as top_paths
    from sess s
    group by s.ckey
  )
  select
    a.ckey as cluster_key,
    case when array_length(cr.ips, 1) >= 1 then 'ip:' || cr.ips[1] else a.ckey end as primary_key,
    coalesce(a.device_fp, '') as device_fp,
    coalesce(cr.ips, array[]::text[]) as ips,
    coalesce(a.city, '') as city,
    coalesce(a.country, '') as country,
    a.first_seen,
    a.last_seen,
    a.span_days,
    a.distinct_days,
    a.distinct_weeks,
    a.session_count,
    g.avg_gap_hours,
    g.gap_regularity,
    a.lead_cnt,
    a.kakao_cnt,
    a.price_views,
    coalesce(a.sites, array[]::text[]) as sites,
    coalesce(a.top_paths, array[]::text[]) as top_paths,
    case when l_ip.label in ('clinic_ignore', 'banned') then l_ip.label
         else coalesce(l_ip.label, l_fp.label, '') end as label,
    case when l_ip.label in ('clinic_ignore', 'banned') then coalesce(l_ip.memo, '')
         else coalesce(nullif(l_ip.memo, ''), l_fp.memo, '') end as memo,
    coalesce(ca.clarity_ids, array[]::text[]) as clarity_ids,
    coalesce(ca.clarity_ip_map, '{}'::jsonb) as clarity_ip_map,
    (a.device_fp is not null and (coalesce(cr.distinct_vids, 0) >= 2 or coalesce(cr.distinct_cids, 0) >= 2 or coalesce(fs.shared, false))) as shared_fp
  from agg a
  left join gap_stats g on g.ckey = a.ckey
  left join cid_agg ca on ca.ckey = a.ckey
  left join cluster_raw cr on cr.ckey = a.ckey
  left join fp_share_365 fs on fs.fp = a.device_fp
  left join cluster_ip_label l_ip on l_ip.ckey = a.ckey
  left join public.visitor_ip_labels l_fp on a.device_fp is not null and l_fp.label <> 'banned' and not (coalesce(cr.distinct_vids, 0) >= 2 or coalesce(cr.distinct_cids, 0) >= 2 or coalesce(fs.shared, false)) and l_fp.key = 'fp:' || a.device_fp
  where a.session_count >= 2 or coalesce(l_ip.label, l_fp.label, '') <> ''
  order by
    (case when coalesce(l_ip.label, l_fp.label, '') in ('competitor','agency','watch') then 1 else 0 end) desc,
    a.distinct_weeks desc,
    a.distinct_days desc,
    a.span_days desc,
    a.session_count desc
  limit 100;
end;
$function$;

revoke all on function public.get_longterm_scouts_v2(integer) from public, anon;
grant execute on function public.get_longterm_scouts_v2(integer) to authenticated, service_role;

-- 서버 전체 검색: 허브가 받는 최근 2,000건·장기 100묶음 한계를 넘어 Clarity ID·IP·기기·방문자·지역으로 최대 1년을 직접 찾는다.
-- 결과는 「(세션, IP) 단위로 실제 관측된」 행이며 세션 안에서 IP가 바뀌어도 서로 합치지 않는다(IP 최댓값 선택 금지).
-- 정확히 일치하는 행을 먼저, 그 다음 최근순으로 50건. total_matches 는 자르기 전 전체 일치 수.
create function public.search_traffic_by_query(p_query text, p_days integer default 365)
 returns table(session_id text, ip text, city text, country text, device_fp text, vid text, clarity_ids text[], site_ko text, path text, visit_count integer, stay_sec integer, first_seen timestamp with time zone, last_seen timestamp with time zone, label text, memo text, shared_fp boolean, total_matches integer)
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
#variable_conflict use_column
declare
  v_q text;
  v_q_low text;
  v_pat text;
  v_days integer;
  v_exact_ip_norm text;
begin
  if not exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid()
      and p.active
      and p.approved
      and p.role in ('owner','manager')
  ) then
    raise exception 'owner_only';
  end if;

  v_q := btrim(coalesce(p_query, ''));
  if length(v_q) < 2 then
    return;
  end if;
  v_q_low := lower(v_q);
  v_exact_ip_norm := nullif(public.traffic_norm_ip(v_q_low), '');
  v_days := greatest(1, least(coalesce(p_days, 365), 365));
  v_pat := '%' || replace(replace(replace(v_q_low, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  with ev as (
    select
      e.id,
      e.created_at,
      coalesce(nullif(public.traffic_norm_ip(e.ip), ''), nullif(btrim(e.ip), ''), 'unknown') as ip,
      public.traffic_norm_ip(e.ip) as ip_norm,
      coalesce(e.city, '') as city,
      coalesce(e.country, '') as country,
      coalesce(nullif(e.session_id, ''), 'row_' || e.id::text) as sid,
      nullif(nullif(coalesce(e.detail->>'device_fp', ''), 'fp_unknown'), '') as fp,
      nullif(btrim(coalesce(e.detail->>'vid', '')), '') as vid,
      nullif(public.traffic_norm_clarity_id(e.detail->>'clarity_id'), '') as clarity_id,
      coalesce(e.ad, '') as ad,
      coalesce(e.detail->>'site', '') as dsite,
      coalesce(e.detail->>'path', '') as path,
      coalesce(e.visit_count, 1) as visit_count,
      coalesce(e.stay_sec, 0) as stay_sec
    from public.landing_events e
    where e.created_at >= now() - make_interval(days => v_days)
      and e.event_type <> 'cors_check'
  ),
  fp_share as (
    select ev.fp, (count(distinct ev.vid) >= 2 or count(distinct ev.clarity_id) >= 2) as shared
    from ev
    where ev.fp is not null
    group by ev.fp
  ),
  ip_labels as (
    select distinct on (z.k) z.k as ip_key_norm, z.label, z.memo
    from (
      select
        coalesce(nullif(public.traffic_norm_ip(substr(l.key, 4)), ''), lower(btrim(substr(l.key, 4)))) as k,
        l.label, l.memo, l.key
      from public.visitor_ip_labels l
      where l.key like 'ip:%'
    ) z
    order by z.k, (case when z.label = 'clinic_ignore' then 0 when z.label = 'banned' then 1 else 2 end), z.key
  ),
  net6_clinic as (
    select distinct on (z.n6) z.n6, z.memo
    from (
      select public.traffic_norm_net6(substr(l.key, 6)) as n6, l.memo, l.key
      from public.visitor_ip_labels l
      where l.key like 'net6:%' and l.label = 'clinic_ignore'
    ) z
    where z.n6 is not null
    order by z.n6, z.key
  ),
  sess_ip as (
    select
      ev.sid,
      ev.ip,
      coalesce(ev.fp, '') as fp_key,
      max(ev.ip_norm) as ip_norm,
      max(nullif(ev.city, '')) as city,
      max(nullif(ev.country, '')) as country,
      array_agg(distinct ev.vid order by ev.vid) filter (where ev.vid is not null) as vids,
      array_agg(distinct ev.clarity_id order by ev.clarity_id) filter (where ev.clarity_id is not null) as cids,
      max(case when lower(ev.ad) = 'homepage' or lower(ev.dsite) = 'homepage' then '공식 홈'
               when lower(ev.ad) = 'ortho' then '교정 광고'
               else '임플란트 광고' end) as site_ko,
      max(nullif(ev.path, '')) as path,
      max(ev.visit_count) as visit_count,
      max(ev.stay_sec) as stay_sec,
      min(ev.created_at) as first_seen,
      max(ev.created_at) as last_seen
    from ev
    group by ev.sid, ev.ip, coalesce(ev.fp, '')
  ),
  matched as (
    select
      s.*,
      case when lower(s.ip) = v_q_low
             or (v_exact_ip_norm is not null and s.ip_norm = v_exact_ip_norm)
             or exists (select 1 from unnest(coalesce(s.cids, array[]::text[])) u(x) where lower(u.x) = v_q_low)
             or lower(s.fp_key) = v_q_low
             or exists (select 1 from unnest(coalesce(s.vids, array[]::text[])) u(x) where lower(u.x) = v_q_low)
           then 0 else 1 end as exact_rank
    from sess_ip s
    where (v_exact_ip_norm is not null and s.ip_norm = v_exact_ip_norm)
       or (v_exact_ip_norm is null and (
              lower(s.ip) like v_pat escape '\'
           or lower(s.ip_norm) like v_pat escape '\'
           or exists (select 1 from unnest(coalesce(s.cids, array[]::text[])) u(x) where lower(u.x) like v_pat escape '\')
           or lower(s.fp_key) like v_pat escape '\'
           or exists (select 1 from unnest(coalesce(s.vids, array[]::text[])) u(x) where lower(u.x) like v_pat escape '\')
           or lower(coalesce(s.city, '')) like v_pat escape '\'
           or lower(coalesce(s.country, '')) like v_pat escape '\'))
  ),
  narrowed as (
    select m.*
    from matched m
    where m.exact_rank = 0
       or not exists (select 1 from matched m2 where m2.exact_rank = 0)
  ),
  ranked as (
    select
      m.*,
      count(*) over ()::int as total_matches,
      coalesce(fs.shared, false) as shared_fp
    from narrowed m
    left join fp_share fs on m.fp_key <> '' and fs.fp = m.fp_key
  )
  select
    r.sid as session_id,
    r.ip,
    coalesce(r.city, '') as city,
    coalesce(r.country, '') as country,
    r.fp_key as device_fp,
    coalesce(r.vids[1], '') as vid,
    coalesce(r.cids, array[]::text[]) as clarity_ids,
    r.site_ko,
    coalesce(r.path, '') as path,
    r.visit_count,
    r.stay_sec,
    r.first_seen,
    r.last_seen,
    case when l_ip.label in ('clinic_ignore', 'banned') then l_ip.label
         else coalesce(l_ip.label, l_fp.label, '') end as label,
    case when l_ip.label in ('clinic_ignore', 'banned') then coalesce(l_ip.memo, '')
         else coalesce(nullif(l_ip.memo, ''), l_fp.memo, '') end as memo,
    r.shared_fp,
    r.total_matches
  from ranked r
  left join lateral (
    select z.label, z.memo
    from (
      select 0 as pr, 'clinic_ignore'::text as label, nc.memo
      from net6_clinic nc
      where nc.n6 = public.traffic_net6_of_ip(r.ip)
      union all
      select (case when il.label = 'clinic_ignore' then 0 when il.label = 'banned' then 1 else 2 end), il.label, il.memo
      from ip_labels il
      where il.ip_key_norm = r.ip
    ) z
    order by z.pr
    limit 1
  ) l_ip on true
  left join public.visitor_ip_labels l_fp on r.fp_key <> '' and not r.shared_fp and l_fp.label <> 'banned' and l_fp.key = 'fp:' || r.fp_key
  order by r.exact_rank asc, r.last_seen desc
  limit 50;
end;
$function$;

revoke all on function public.search_traffic_by_query(text, integer) from public, anon;
grant execute on function public.search_traffic_by_query(text, integer) to authenticated, service_role;

commit;
