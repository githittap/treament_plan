-- 휴진·단축 일정이 바뀌면 「구글 특별 영업시간 반영」 제안을 만들고, 원장·실장·매니저가 승인하면 그때 한 번 반영 (2026-12-05)
-- 원장 노션 1204-01(12-05): 「구글은 휴진 입력되면 켜는 거고(자동으로 하기엔 리소스가 많이 소모됨) … 허브에 들어오면 그걸 제안하는 팝업이 뜨고
--   → 거기서 승인하면 돌게 하는 게 좋겠다」 · 「(구글 자동 스위치) 끄는 게 좋겠다, 직원허브에서 이벤트가 등록되면 자동으로 트리거되게」.
-- T2 쪽(12-05): 월초 자동 예약 작업은 사용 안 함(지우지 않음) · gbp.sync_live 는 'true' 그대로(승인한 반영이 실제로 구글에 써지려면 켜져 있어야 함).
-- 하는 일:
--   1) 제안 표 gbp_sync_proposals — 대기(pending) → 승인(approved) → 반영 중(running) → 끝남(done)/실패(failed) · 반영 안 함(dismissed).
--      대기 제안은 늘 1개 — 일정이 또 바뀌면 그 대기 제안에 날짜만 더함.
--   2) holidays 가 바뀌어 「구글에 보낼 값」(휴진·단축 시각·보내기 끔)이 달라진 오늘 이후 날짜가 있으면 대기 제안을 만들거나 날짜를 더함(같은 트랜잭션).
--   3) gbp_sync_decide(id, 'approve'|'dismiss') — 화면에서 승인·반영 안 함(설정 gbp.approvers 의 역할만 · 기본 원장·실장·매니저).
--   4) gbp_sync_next() / gbp_sync_finish(id, ok, msg) — T2 PC 숨김 작업(10분마다)만 부름(service_role 전용).
--      next: 가장 먼저 승인된 제안 1건을 「반영 중」으로 바꿔 돌려줌(두 번 돌지 않음) · days = 마지막 날짜까지 일수(gbp_special_hours_due(days)에 넘김).
--   5) 설정 gbp.propose_on(기본 켬 — 끄면 제안을 만들지 않음) · gbp.approvers(기본 owner,chief,manager).
-- 배포 순서: 이 SQL → hr.html. 되돌리기: db/gbp_sync_proposals_20261205_rollback.sql (hr.html 은 표가 없어도 팝업·안내만 안 뜨고 깨지지 않음).
begin;

-- 1) 제안 표 ---------------------------------------------------------------------
create table if not exists public.gbp_sync_proposals (
  id bigint generated always as identity primary key,
  status text not null default 'pending'
    check (status in ('pending','approved','running','done','failed','dismissed')),
  dates date[] not null default '{}'::date[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  result_note text check (result_note is null or length(result_note)<=500)
);
-- 대기 제안은 하나만(동시에 두 사람이 저장해도 한 제안에 모임)
create unique index if not exists gbp_sync_proposals_one_pending on public.gbp_sync_proposals(status) where status='pending';
create index if not exists idx_gbp_sync_proposals_approved on public.gbp_sync_proposals(decided_at, id) where status='approved';

alter table public.gbp_sync_proposals enable row level security;
revoke all on table public.gbp_sync_proposals from public, anon, authenticated, service_role; -- 쓰기는 아래 함수로만
grant select on table public.gbp_sync_proposals to authenticated, service_role;

-- 승인할 수 있는 사람: 접근 허용 계정 + 설정 gbp.approvers 의 역할(쉼표 목록 · 기본 원장·실장·매니저)
create or replace function public.gbp_sync_can_decide()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.employee_hub_access_allowed(), false)
     and coalesce(public.my_role(), '') = any (
       string_to_array(replace(coalesce(
         (select s.value from public.app_settings s where s.key='gbp.approvers'),
         'owner,chief,manager'), ' ', ''), ',')
     )
$$;
revoke all on function public.gbp_sync_can_decide() from public, anon;
grant execute on function public.gbp_sync_can_decide() to authenticated;

drop policy if exists gbp_sync_proposals_select_deciders on public.gbp_sync_proposals;
create policy gbp_sync_proposals_select_deciders on public.gbp_sync_proposals
  for select to authenticated
  using (public.gbp_sync_can_decide());
drop policy if exists employee_hub_access_gate on public.gbp_sync_proposals;
create policy employee_hub_access_gate on public.gbp_sync_proposals
  as restrictive for all to authenticated
  using (public.employee_hub_access_allowed())
  with check (public.employee_hub_access_allowed());

-- 2) 휴진·단축이 바뀌면 대기 제안에 날짜를 모음 ----------------------------------------
-- 「구글에 보낼 값」: 보내기 끔이면 없음(null) · 시각 둘 다 있으면 단축 · 아니면 휴무. gbp_special_hours_due 와 같은 기준.
-- to_jsonb 로 읽어서 holidays 칸이 없어진 뒤(옛 롤백)에도 holidays 저장이 깨지지 않음.
create or replace function public.gbp_sync_value(r jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case
    when r is null or coalesce((r->>'sync_gbp')::boolean, false) is not true then null
    when nullif(r->>'open_time','') is not null and nullif(r->>'close_time','') is not null
      then jsonb_build_object('open_time', left(r->>'open_time',5), 'close_time', left(r->>'close_time',5))
    else jsonb_build_object('closed', true)
  end
$$;
revoke all on function public.gbp_sync_value(jsonb) from public, anon, authenticated;

create or replace function public.holidays_gbp_propose()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  od date := (o->>'date')::date;
  nd date := (n->>'date')::date;
  today_kst date := (now() at time zone 'Asia/Seoul')::date;
  changed date[] := '{}'::date[];
begin
  if coalesce((select s.value from public.app_settings s where s.key='gbp.propose_on'), 'true') = 'false' then
    return null;
  end if;
  if od is not null and od = nd then
    if public.gbp_sync_value(o) is distinct from public.gbp_sync_value(n) then changed := array[od]; end if;
  else
    -- 날짜가 옮겨지면 옛 날짜는 「없음」, 새 날짜는 새 값으로 봄
    if od is not null and public.gbp_sync_value(o) is not null then changed := changed || od; end if;
    if nd is not null and public.gbp_sync_value(n) is not null then changed := changed || nd; end if;
  end if;
  changed := array(select d from unnest(changed) d where d >= today_kst);
  if cardinality(changed) = 0 then return null; end if;
  insert into public.gbp_sync_proposals(status, dates) values ('pending', changed)
  on conflict (status) where status='pending' do update
    set dates = array(select distinct d from unnest(public.gbp_sync_proposals.dates || excluded.dates) d order by d),
        updated_at = now();
  return null;
end $$;
revoke all on function public.holidays_gbp_propose() from public, anon, authenticated;
drop trigger if exists holidays_gbp_propose on public.holidays;
create trigger holidays_gbp_propose after insert or update or delete on public.holidays
  for each row execute function public.holidays_gbp_propose();

-- 3) 화면: 승인·반영 안 함 ---------------------------------------------------------
create or replace function public.gbp_sync_decide(p_id bigint, p_decision text)
returns text language plpgsql security definer set search_path = '' as $$
declare st text;
begin
  if not public.gbp_sync_can_decide() then
    raise exception 'gbp_proposal_forbidden' using errcode='42501';
  end if;
  if p_decision not in ('approve','dismiss') then
    raise exception 'gbp_proposal_bad_decision' using errcode='22023';
  end if;
  update public.gbp_sync_proposals p
     set status = case when p_decision='approve' then 'approved' else 'dismissed' end,
         decided_by = auth.uid(), decided_at = now(), updated_at = now()
   where p.id = p_id and p.status = 'pending'
  returning p.status into st;
  if st is null then
    raise exception 'gbp_proposal_gone' using errcode='P0001', hint='already decided by someone else';
  end if;
  return st;
end $$;
revoke all on function public.gbp_sync_decide(bigint, text) from public, anon;
grant execute on function public.gbp_sync_decide(bigint, text) to authenticated;

-- 4) T2 숨김 작업: 다음 승인 제안 받기 · 끝 알리기 ---------------------------------------
create or replace function public.gbp_sync_next()
returns table(id bigint, dates date[], days int)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare today_kst date := (now() at time zone 'Asia/Seoul')::date;
begin
  return query
    with pick as (
      select p.id from public.gbp_sync_proposals p
       where p.status = 'approved'
       order by p.decided_at, p.id
       limit 1
       for update skip locked
    )
    update public.gbp_sync_proposals p
       set status = 'running', started_at = now(), updated_at = now()
      from pick
     where p.id = pick.id
    returning p.id, p.dates,
      greatest(1, least(366, coalesce((select max(d) from unnest(p.dates) d), today_kst) - today_kst + 1));
end $$;
revoke all on function public.gbp_sync_next() from public, anon, authenticated;
grant execute on function public.gbp_sync_next() to service_role;

create or replace function public.gbp_sync_finish(p_id bigint, p_ok boolean, p_msg text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare st text;
begin
  update public.gbp_sync_proposals p
     set status = case when p_ok then 'done' else 'failed' end,
         finished_at = now(), updated_at = now(), result_note = left(p_msg, 500)
   where p.id = p_id and p.status = 'running'
  returning p.status into st;
  if st is null then
    raise exception 'gbp_proposal_not_running' using errcode='P0001';
  end if;
  return st;
end $$;
revoke all on function public.gbp_sync_finish(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.gbp_sync_finish(bigint, boolean, text) to service_role;

-- 5) 설정 기본값 -----------------------------------------------------------------
do $s$
begin
  if to_regclass('public.app_settings') is not null then
    insert into public.app_settings(key,value) values ('gbp.propose_on','true'), ('gbp.approvers','owner,chief,manager')
      on conflict (key) do nothing;
  end if;
end $s$;

commit;
