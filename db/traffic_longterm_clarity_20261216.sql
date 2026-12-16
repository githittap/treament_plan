-- 장기·주기 정찰 추적에 Clarity ID 목록(clarity_ids) 칸 추가 (원장 12-16 「제안 2」)
-- 반환 칸이 늘어나므로 CREATE OR REPLACE 가 불가 → DROP 후 다시 만들고 권한을 복구한다.
-- 기존 규칙 유지: 원장·매니저만 호출(owner_only 예외) · security definer · #variable_conflict use_column
begin;

drop function if exists public.get_longterm_scouts(integer);

create function public.get_longterm_scouts(p_days integer default 90)
 returns table(cluster_key text, primary_key text, device_fp text, ips text[], city text, country text, first_seen timestamp with time zone, last_seen timestamp with time zone, span_days numeric, distinct_days integer, distinct_weeks integer, session_count integer, avg_gap_hours numeric, gap_regularity numeric, lead_cnt integer, kakao_cnt integer, price_views integer, sites text[], top_paths text[], label text, memo text, clarity_ids text[])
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
      coalesce(nullif(e.ip, ''), 'unknown') as ip,
      coalesce(e.city, '') as city,
      coalesce(e.country, '') as country,
      coalesce(nullif(e.session_id, ''), 'row_' || e.id::text) as sid,
      nullif(nullif(coalesce(e.detail->>'device_fp', ''), 'fp_unknown'), '') as fp,
      nullif(btrim(coalesce(e.detail->>'clarity_id', '')), '') as clarity_id,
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
      max(clarity_id) as clarity_id,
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
      array_agg(distinct s.ip) filter (where s.ip <> 'unknown') as ips,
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
      (array_agg(distinct s.main_path) filter (where s.main_path is not null))[1:5] as top_paths,
      (array_agg(distinct s.clarity_id) filter (where s.clarity_id is not null))[1:10] as clarity_ids
    from sess s
    group by s.ckey
  )
  select
    a.ckey as cluster_key,
    case when array_length(a.ips, 1) >= 1 then 'ip:' || a.ips[1] else a.ckey end as primary_key,
    coalesce(a.device_fp, '') as device_fp,
    coalesce(a.ips, array[]::text[]) as ips,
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
    coalesce(l_ip.label, l_fp.label, '') as label,
    coalesce(nullif(l_ip.memo, ''), l_fp.memo, '') as memo,
    coalesce(a.clarity_ids, array[]::text[]) as clarity_ids
  from agg a
  left join gap_stats g on g.ckey = a.ckey
  left join public.visitor_ip_labels l_ip on array_length(a.ips, 1) >= 1 and l_ip.key = 'ip:' || a.ips[1]
  left join public.visitor_ip_labels l_fp on a.device_fp is not null and l_fp.key = 'fp:' || a.device_fp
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

revoke all on function public.get_longterm_scouts(integer) from public, anon;
grant execute on function public.get_longterm_scouts(integer) to authenticated, service_role;

commit;
