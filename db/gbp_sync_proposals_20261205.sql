-- 휴진·단축 일정이 바뀌면 「구글 특별 영업시간 반영」 제안을 만들고, 원장·실장·매니저가 승인하면 그때 한 번 반영 (2026-12-05)
-- 원장 노션 1204-01(12-05): 「구글은 휴진 입력되면 켜는 거고(자동으로 하기엔 리소스가 많이 소모됨) … 허브에 들어오면 그걸 제안하는 팝업이 뜨고
--   → 거기서 승인하면 돌게 하는 게 좋겠다」 · 「(구글 자동 스위치) 끄는 게 좋겠다, 직원허브에서 이벤트가 등록되면 자동으로 트리거되게」.
-- T2 쪽(12-05): 월초 자동 예약 작업은 사용 안 함(지우지 않음) · gbp.sync_live 는 'true' 그대로(승인한 반영이 실제로 구글에 써지려면 켜져 있어야 함).
-- 하는 일:
--   1) 제안 표 gbp_sync_proposals — 대기(pending) → 승인(approved) → 반영 중(running) → 끝남(done)/실패(failed) · 반영 안 함(dismissed).
--      대기 제안은 늘 1개 — 일정이 또 바뀌면 그 대기 제안에 날짜를 더함.
--   2) holidays 가 바뀌어 「구글에 보낼 값」(휴진·단축 시각·보내기 끔)이 달라진 오늘 이후 날짜가 있으면 대기 제안을 만들거나 날짜를 더함(같은 트랜잭션).
--   3) 화면은 gbp_sync_preview() 로 「지금 승인하면 구글에 보낼 날짜별 값(items)」과 그 지문(sig = md5(items))을 받아 그대로 보여 주고,
--      gbp_sync_decide(uid, sig, 'approve'|'dismiss') 는 지금 다시 계산한 items 의 지문이 화면이 본 지문과 같을 때만 처리(Sol 1차 B1·B5 —
--      승인·반영 안 함이 화면에 보인 내용에 묶임 · uid 는 롤백·재적용으로 id 가 다시 1부터 시작해도 옛 화면이 새 제안을 처리하지 못하게).
--      승인하는 순간 items 를 고정함 — 승인 뒤에 바뀐 일정은 새 대기 제안으로 감(승인본에 섞이지 않음).
--      설정 gbp.sync_live 가 꺼져 있으면 승인을 거절함(꺼진 동안 승인된 제안이 「끝남」으로 사라져 켠 뒤에도 반영되지 않는 일을 막음 · Sol 1차 N2).
--      앞선 승인 제안이 아직 반영 대기·반영 중(approved·running)이면 승인·반영 안 함을 거절함(gbp_sync_busy) — 한 번에 하나만 돌고,
--      다음 제안은 앞선 반영 기록이 끝난 뒤 다시 계산한 내용으로만 정함(Sol 2차 B7·B8: 승인 뒤 날짜 이동·삭제 유실 · 같은 날짜 작업 순서 뒤바뀜).
--      지울 날짜(clear)는 구글 반영 기록에 마지막으로 성공한 동작이 「등록(set)」인 날짜만(허브가 넣은 적 없는 구글 값은 건드리지 않음 · Sol 1차 N1).
--      고정한 결과 바꿀 것이 없으면 바로 「끝남」(T2가 돌 일이 없음).
--   4) gbp_sync_next() / gbp_sync_finish(uid, ok, msg) — T2 PC 숨김 작업(10분마다)만 부름(service_role 전용).
--      next: 가장 먼저 승인된 제안 1건을 「반영 중」으로 바꿔 돌려줌(두 번 돌지 않음) · items 그대로만 반영(조회 기간 없음 · Sol 1차 B2).
--      finish 는 next 가 준 uid 로만(롤백·재적용으로 id 가 다시 1부터 시작해도 옛 작업의 늦은 완료가 새 작업을 끝내지 못함 · Sol 2차 B12).
--      실패(false)로 끝내면 그 제안의 오늘 이후 날짜를 대기 제안으로 되돌림 — 승인자가 다시 정함(반영된 날은 기록대로 다시 계산 · 실패한 변경이 조용히 사라지지 않게).
--      gbp_sync_alive(uid): T2가 날짜마다 구글에 쓰기 직전에 부름 — 그 작업이 아직 「반영 중」일 때만 true(시간 초과·롤백으로 닫힌 작업이 늦게 쓰지 않게 · Sol 3차 B14).
--      지움(clear) 근거는 성공한 기록만이 아니라 「허브가 넣었거나 넣으려 한 값」 — set 기록(ok·failed) + T2가 받아 간 제안의 set 항목(구글에 쓴 뒤 기록 전에 끊겨도 놓치지 않음 · Sol 3차 B13).
--      expect 는 그 값들을 허브 꼴로 맞춘 목록 — T2는 지금 구글 값이 그중 하나일 때만 지움(gbp_sync_norm · Sol 3차 N7).
--   5) 설정 gbp.propose_on(기본 켬 — 끄면 새 제안을 만들지 않음) · gbp.approvers(기본 owner,chief,manager).
--   6) 기존 복원 SQL(holiday_gbp_sync_restore.sql)은 hub.gbp_propose_skip=on 을 걸어 제안을 만들지 않음 · 기존 롤백(holiday_gbp_sync_rollback.sql)은
--      이 표가 남아 있으면 「이 기능의 롤백부터」라고 거절(Sol 1차 B6).
-- 배포 순서: 이 SQL → hr.html. 되돌리기: db/gbp_sync_proposals_20261205_rollback.sql (hr.html 은 표가 없어도 창·안내만 안 뜨고 깨지지 않음).
begin;

-- 1) 제안 표 ---------------------------------------------------------------------
create table if not exists public.gbp_sync_proposals (
  id bigint generated always as identity primary key,
  uid uuid not null default gen_random_uuid() unique,   -- 화면이 승인할 때 쓰는 번호(롤백·재적용으로 id 가 다시 1부터 시작해도 옛 화면이 새 제안을 승인하지 못함)
  status text not null default 'pending'
    check (status in ('pending','approved','running','done','failed','dismissed')),
  dates date[] not null default '{}'::date[],
  items jsonb,                                           -- 승인 때 고정한 날짜별 반영 값(아래 3장)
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
-- 「구글에 보낼 값」: 보내기 끔이면 없음(null) · 시각 둘 다 있으면 단축 · 아니면 휴무. gbp_special_hours_due 와 같은 기준
-- (시각이 하나만 있거나 여는 시각이 늦은 행은 due 가 빼므로 여기서도 없음). 비교는 초까지(Sol 1차 N1) · 보내는 값은 시:분.
-- to_jsonb 로 읽어서 holidays 칸이 없어진 뒤(옛 롤백)에도 holidays 저장이 깨지지 않음.
create or replace function public.gbp_sync_value(r jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case
    when r is null or coalesce((r->>'sync_gbp')::boolean, false) is not true then null
    when coalesce(r->>'kind','공휴일')='단축' and (nullif(r->>'open_time','') is null or nullif(r->>'close_time','') is null) then null
    when (nullif(r->>'open_time','') is null) <> (nullif(r->>'close_time','') is null) then null
    when nullif(r->>'open_time','') is not null and left(r->>'open_time',5) >= left(r->>'close_time',5) then null -- 구글은 분 단위(초만 다른 길이 0 시각도 없음 · Sol 2차 N3)
    when nullif(r->>'open_time','') is not null
      then jsonb_build_object('open_time', left(r->>'open_time',5), 'close_time', left(r->>'close_time',5))
    else jsonb_build_object('closed', true)
  end
$$;
revoke all on function public.gbp_sync_value(jsonb) from public, anon, authenticated;
-- 비교값 맞추기: 허브 꼴({"closed":true} | {"open_time":"HH:MM","close_time":"HH:MM"}) 또는 구글 API 꼴(closed · openTime/closeTime{hours,minutes})을
-- 허브 꼴로 — 그 밖(빈 값·한쪽 시각만·거꾸로·이상한 숫자)은 null = 비교 못 함 → 지움 근거로 안 씀(Sol 3차 N7)
create or replace function public.gbp_sync_norm(v jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare o text; c text; oh text; om text; ch text; cm text;
begin
  if v is null or jsonb_typeof(v) is distinct from 'object' then return null; end if;
  if v ? 'open_time' or v ? 'close_time' then
    o := left(v->>'open_time', 5); c := left(v->>'close_time', 5);
  elsif v ? 'openTime' or v ? 'closeTime' then
    if jsonb_typeof(v->'openTime') is distinct from 'object' or jsonb_typeof(v->'closeTime') is distinct from 'object' then return null; end if;
    oh := coalesce(v->'openTime'->>'hours', '0'); om := coalesce(v->'openTime'->>'minutes', '0');
    ch := coalesce(v->'closeTime'->>'hours', '0'); cm := coalesce(v->'closeTime'->>'minutes', '0');
    if oh !~ '^[0-9]{1,2}$' or om !~ '^[0-9]{1,2}$' or ch !~ '^[0-9]{1,2}$' or cm !~ '^[0-9]{1,2}$' then return null; end if;
    o := lpad(oh, 2, '0') || ':' || lpad(om, 2, '0'); c := lpad(ch, 2, '0') || ':' || lpad(cm, 2, '0');
  elsif v->'closed' = 'true'::jsonb then
    return '{"closed":true}'::jsonb;
  else
    return null;
  end if;
  if o is null or c is null or o !~ '^([01][0-9]|2[0-4]):[0-5][0-9]$' or c !~ '^([01][0-9]|2[0-4]):[0-5][0-9]$' or o >= c then return null; end if;
  return jsonb_build_object('open_time', o, 'close_time', c);
end $$;
revoke all on function public.gbp_sync_norm(jsonb) from public, anon, authenticated;
-- 비교용 열쇠: 보낼 값 + 초까지의 시각
create or replace function public.gbp_sync_key(r jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case when public.gbp_sync_value(r) is null then null
    else public.gbp_sync_value(r) || jsonb_build_object('o', r->>'open_time', 'c', r->>'close_time') end
$$;
revoke all on function public.gbp_sync_key(jsonb) from public, anon, authenticated;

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
  if coalesce(current_setting('hub.gbp_propose_skip', true), '') = 'on' then return null; end if; -- 복원 SQL
  if coalesce((select s.value from public.app_settings s where s.key='gbp.propose_on'), 'true') = 'false' then
    return null;
  end if;
  if od is not null and od = nd then
    if public.gbp_sync_key(o) is distinct from public.gbp_sync_key(n) then changed := array[od]; end if;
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
-- 승인 때 고정하는 items: [{"date":"YYYY-MM-DD","action":"set","value":{"closed":true}|{"open_time":"10:00","close_time":"14:00"},"name":…,"kind":…}
--                         | {"date":…,"action":"clear","expect":[<허브가 넣었거나 넣으려 한 값>, …]}] — 날짜 오름차순 · 오늘(서울) 이전 날짜는 뺌.
-- clear 는 보낼 값이 없어진 날짜 중, 마지막 성공 지움(clear·ok) 뒤에 ① set 기록(ok·failed) ② T2가 받아 간(started_at) 제안의 set 항목이 있는 날짜에만.
-- expect: 그 값들을 gbp_sync_norm 으로 맞춘 목록(중복 없음·정렬) — T2는 지우기 직전 지금 구글 값이 그중 하나일 때만 지움
-- (다르면 사람이 구글에서 고친 값 — 건너뛰고 clear/skipped 기록 · Sol 2차 B9). 맞출 수 없는 값만 있으면 clear 를 안 냄.
create or replace function public.gbp_sync_items(p_dates date[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today_kst date := (now() at time zone 'Asia/Seoul')::date;
  d date; h jsonb; v jsonb; lc_at timestamptz; lc_id bigint; ex jsonb; out jsonb := '[]'::jsonb;
begin
  for d in select distinct x from unnest(coalesce(p_dates,'{}'::date[])) x where x >= today_kst order by 1 loop
    select to_jsonb(t) into h from public.holidays t where t.date = d;
    v := public.gbp_sync_value(h);
    if v is not null then
      out := out || jsonb_build_array(jsonb_build_object('date', d, 'action', 'set', 'value', v, 'name', h->>'name', 'kind', h->>'kind'));
    else
      lc_at := null; lc_id := null; ex := '[]'::jsonb;
      if to_regclass('public.gbp_special_hours_sync_log') is not null then
        execute 'select l.created_at, l.id from public.gbp_special_hours_sync_log l
                  where l.holiday_date = $1 and l.result = ''ok'' and l.action = ''clear''
                  order by l.created_at desc, l.id desc limit 1' into lc_at, lc_id using d;
        execute 'select coalesce(jsonb_agg(x.v), ''[]''::jsonb) from (
                   select public.gbp_sync_norm(l.sent_value) v from public.gbp_special_hours_sync_log l
                    where l.holiday_date = $1 and l.action = ''set'' and l.result in (''ok'',''failed'')
                      and ($2::timestamptz is null or (l.created_at, l.id) > ($2::timestamptz, $3::bigint))) x
                  where x.v is not null' into ex using d, lc_at, lc_id;
      end if;
      -- T2가 받아 간 제안의 set 항목도 근거(구글에 쓴 뒤 기록 전에 끊긴 경우 · Sol 3차 B13)
      select coalesce(jsonb_agg(distinct y.v order by y.v), '[]'::jsonb) into ex from (
        select e.v from jsonb_array_elements(ex) e(v)
        union all
        select public.gbp_sync_norm(it->'value') from public.gbp_sync_proposals p
          cross join lateral jsonb_array_elements(case when jsonb_typeof(p.items) = 'array' then p.items else '[]'::jsonb end) it
         where p.started_at is not null and it->>'date' = d::text and it->>'action' = 'set'
           and (lc_at is null or p.started_at > lc_at)
      ) y where y.v is not null;
      if jsonb_array_length(ex) > 0 then
        out := out || jsonb_build_array(jsonb_build_object('date', d, 'action', 'clear', 'expect', ex));
      end if;
    end if;
  end loop;
  return out;
end $$;
revoke all on function public.gbp_sync_items(date[]) from public, anon, authenticated;

-- 앞선 승인 제안이 아직 반영 대기·반영 중인가(그동안은 다음 제안을 정하지 않음 · Sol 2차 B7·B8)
create or replace function public.gbp_sync_busy()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.gbp_sync_proposals p where p.status in ('approved','running'))
$$;
revoke all on function public.gbp_sync_busy() from public, anon, authenticated;

-- 화면: 지금 대기 중인 제안과, 지금 승인하면 고정될 items·지문 · 앞선 반영이 아직 안 끝났는지(busy) — 승인할 수 있는 사람만 · 없으면 0행
drop function if exists public.gbp_sync_preview(); -- 돌려주는 칸이 바뀐 판을 다시 올릴 때
create or replace function public.gbp_sync_preview()
returns table(uid uuid, items jsonb, sig text, busy boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare its jsonb; r public.gbp_sync_proposals;
begin
  if not public.gbp_sync_can_decide() then
    raise exception 'gbp_proposal_forbidden' using errcode='42501';
  end if;
  select * into r from public.gbp_sync_proposals p where p.status = 'pending' limit 1;
  if not found then return; end if;
  its := public.gbp_sync_items(r.dates);
  uid := r.uid; items := its; sig := md5(its::text); busy := public.gbp_sync_busy(); created_at := r.created_at;
  return next;
end $$;
revoke all on function public.gbp_sync_preview() from public, anon;
grant execute on function public.gbp_sync_preview() to authenticated;

create or replace function public.gbp_sync_decide(p_uid uuid, p_sig text, p_decision text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.gbp_sync_proposals; its jsonb; st text;
begin
  if not public.gbp_sync_can_decide() then
    raise exception 'gbp_proposal_forbidden' using errcode='42501';
  end if;
  if p_decision is null or p_decision not in ('approve','dismiss') or p_uid is null or p_sig is null then
    raise exception 'gbp_proposal_bad_decision' using errcode='22023';
  end if;
  select * into r from public.gbp_sync_proposals p where p.uid = p_uid for update;
  if not found or r.status <> 'pending' then
    raise exception 'gbp_proposal_gone' using errcode='P0001', hint='already decided by someone else';
  end if;
  if public.gbp_sync_busy() then
    raise exception 'gbp_sync_busy' using errcode='P0001', hint='wait until the approved proposal finishes, then reload';
  end if;
  its := public.gbp_sync_items(r.dates);
  if md5(its::text) <> p_sig then
    raise exception 'gbp_proposal_changed' using errcode='P0001', hint='reload and show the new dates';
  end if;
  if p_decision = 'dismiss' then
    update public.gbp_sync_proposals p set status='dismissed', items=its, decided_by=auth.uid(), decided_at=now(), updated_at=now()
     where p.id = r.id returning p.status into st;
    return st;
  end if;
  if jsonb_array_length(its) > 0
     and coalesce((select s.value from public.app_settings s where s.key='gbp.sync_live'), 'false') <> 'true' then
    raise exception 'gbp_sync_off' using errcode='P0001', hint='turn on gbp.sync_live first';
  end if;
  update public.gbp_sync_proposals p
     set status = case when jsonb_array_length(its) = 0 then 'done' else 'approved' end,
         items = its, decided_by = auth.uid(), decided_at = now(), updated_at = now(),
         finished_at = case when jsonb_array_length(its) = 0 then now() end,
         result_note = case when jsonb_array_length(its) = 0 then 'nothing to change' end
   where p.id = r.id
  returning p.status into st;
  return st;
end $$;
revoke all on function public.gbp_sync_decide(uuid, text, text) from public, anon;
grant execute on function public.gbp_sync_decide(uuid, text, text) to authenticated;

-- 4) T2 숨김 작업: 다음 승인 제안 받기 · 끝 알리기 ---------------------------------------
drop function if exists public.gbp_sync_next(); -- 돌려주는 칸이 바뀐 판을 다시 올릴 때
create or replace function public.gbp_sync_next()
returns table(id bigint, uid uuid, items jsonb, dates date[])
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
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
    returning p.id, p.uid, p.items, p.dates;
end $$;
revoke all on function public.gbp_sync_next() from public, anon, authenticated;
grant execute on function public.gbp_sync_next() to service_role;

drop function if exists public.gbp_sync_finish(bigint, boolean, text); -- 옛 판(숫자 번호로 끝냄)
create or replace function public.gbp_sync_finish(p_uid uuid, p_ok boolean, p_msg text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare st text; ds date[];
begin
  if p_ok is null or p_uid is null then raise exception 'gbp_proposal_bad_result' using errcode='22023'; end if;
  update public.gbp_sync_proposals p
     set status = case when p_ok then 'done' else 'failed' end,
         finished_at = now(), updated_at = now(), result_note = left(p_msg, 500)
   where p.uid = p_uid and p.status = 'running'
  returning p.status, p.dates into st, ds;
  if st is null then
    raise exception 'gbp_proposal_not_running' using errcode='P0001';
  end if;
  if not p_ok then -- 실패한 날짜는 대기 제안으로 되돌림(다음 입장 때 창이 다시 뜸 · items 는 그때 기록대로 다시 계산)
    ds := array(select d from unnest(ds) d where d >= (now() at time zone 'Asia/Seoul')::date order by d);
    if cardinality(ds) > 0 then
      insert into public.gbp_sync_proposals(status, dates) values ('pending', ds)
      on conflict (status) where status='pending' do update
        set dates = array(select distinct d from unnest(public.gbp_sync_proposals.dates || excluded.dates) d order by d),
            updated_at = now();
    end if;
  end if;
  return st;
end $$;
revoke all on function public.gbp_sync_finish(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.gbp_sync_finish(uuid, boolean, text) to service_role;

-- T2: 날짜마다 구글에 쓰기 직전에 부름 — 그 작업이 아직 「반영 중」이고 gbp.sync_live 가 켜져 있을 때만 true
-- (false면 그 자리에서 멈춤 · Sol 3차 B14 · 실행 중에 스위치를 꺼도 다음 날짜부터 멈춤 · Sol 4차 B21)
create or replace function public.gbp_sync_alive(p_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.gbp_sync_proposals p where p.uid = p_uid and p.status = 'running')
     and coalesce((select s.value from public.app_settings s where s.key='gbp.sync_live'), 'false') = 'true'
$$;
revoke all on function public.gbp_sync_alive(uuid) from public, anon, authenticated;
grant execute on function public.gbp_sync_alive(uuid) to service_role;

-- 5) 설정 기본값 -----------------------------------------------------------------
do $s$
begin
  if to_regclass('public.app_settings') is not null then
    insert into public.app_settings(key,value) values ('gbp.propose_on','true'), ('gbp.approvers','owner,chief,manager')
      on conflict (key) do nothing;
  end if;
end $s$;

commit;
