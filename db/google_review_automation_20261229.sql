-- 구글 리뷰 자동 답글 로그·개인정보 스크럽 트리거·만료 정리·RLS·매니저 확인 RPC (T8 · 2026-12-29)
-- 원장 승인: 2026-12-29 01:11 KST /grill-me 확정 (장부 87caa4f1)
-- 되돌리기: db/google_review_automation_20261229_rollback.sql
-- 참고: 기존 public.ai_assistants 행 및 20261122 google_reviews 계열 테이블은 변경하지 않음.
begin;

create table if not exists public.google_review_automation_log (
  id uuid primary key default gen_random_uuid(),
  short_code text unique not null,
  review_id text unique not null,
  location_name text not null,
  star_rating int not null check (star_rating between 1 and 5),
  reviewer_display_name text,
  review_create_time timestamptz,
  review_update_time timestamptz not null,
  review_type text not null check (
    review_type in (
      'type1_short',
      'type2_kindness',
      'type3_access',
      'type4_implant',
      'type5_complaint',
      'edited'
    )
  ),
  is_complaint boolean not null default false,
  is_foreign boolean not null default false,
  detected_language text,
  status text not null check (
    status in (
      'auto_posted',
      'pending_owner',
      'owner_approved_posted',
      'dismissed'
    )
  ),
  reply_text text,
  draft_reply_text text,
  korean_translation text,
  temp_review_snippet text,
  temp_review_expires_at timestamptz,
  replied_at timestamptz,
  manager_ack_by uuid references auth.users(id) on delete set null,
  manager_ack_at timestamptz,
  manager_ack_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint google_review_log_snippet_status_chk check (
    status = 'pending_owner'
    or (temp_review_snippet is null and temp_review_expires_at is null)
  )
);

-- 대기 팝업·만료 정리·외래키 조회 성능용 인덱스
create index if not exists idx_google_review_log_pending_alerts
  on public.google_review_automation_log (created_at desc, id desc)
  where status = 'pending_owner' and manager_ack_at is null;

create index if not exists idx_google_review_log_expired_snippets
  on public.google_review_automation_log (temp_review_expires_at)
  where temp_review_snippet is not null and temp_review_expires_at is not null;

create index if not exists idx_google_review_log_manager_ack_by
  on public.google_review_automation_log (manager_ack_by)
  where manager_ack_by is not null;

-- 개인정보 스크럽 트리거:
-- 1) pending_owner 외 상태에서는 임시 리뷰 본문·만료 시각을 항상 NULL로 강제
-- 2) pending_owner이고 임시 본문이 있는데 만료 시각이 비어 있으면 now() + 30일 자동 부여
--    (만료 정리 함수가 본문·만료 시각을 모두 NULL로 비울 때 만료 시각이 다시 채워지지 않도록 본문 유무를 함께 확인)
-- 3) updated_at 갱신
create or replace function public.google_review_log_privacy_scrub()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status <> 'pending_owner' then
    new.temp_review_snippet := null;
    new.temp_review_expires_at := null;
  elsif new.temp_review_snippet is not null and new.temp_review_expires_at is null then
    new.temp_review_expires_at := now() + interval '30 days';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_google_review_log_privacy_scrub on public.google_review_automation_log;
create trigger trg_google_review_log_privacy_scrub
  before insert or update on public.google_review_automation_log
  for each row
  execute function public.google_review_log_privacy_scrub();

-- 만료된 임시 리뷰 본문 정리 함수 (n8n service_role 매일 14:30 호출)
create or replace function public.google_review_purge_expired_snippets()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  update public.google_review_automation_log
     set temp_review_snippet = null,
         temp_review_expires_at = null
   where temp_review_expires_at < now()
     and temp_review_snippet is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.google_review_purge_expired_snippets() from public, anon, authenticated;
grant execute on function public.google_review_purge_expired_snippets() to service_role;

-- 매니저·실장·원장 팝업 조회 RPC (답글 수정·게시 권한 없음)
create or replace function public.google_review_pending_alerts()
returns table (
  id uuid,
  short_code text,
  star_rating int,
  review_type text,
  is_complaint boolean,
  detected_language text,
  temp_review_snippet text,
  draft_reply_text text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (
    select 1
      from public.profiles p
     where p.user_id = auth.uid()
       and p.active = true
       and p.approved = true
       and p.account_access_status = '활성'
       and p.role in ('manager', 'chief', 'owner')
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return query
  select l.id,
         l.short_code,
         l.star_rating,
         l.review_type,
         l.is_complaint,
         l.detected_language,
         l.temp_review_snippet,
         l.draft_reply_text,
         l.created_at
    from public.google_review_automation_log l
   where l.status = 'pending_owner'
     and l.manager_ack_at is null
   order by l.created_at desc, l.id desc;
end;
$$;

revoke all on function public.google_review_pending_alerts() from public, anon;
grant execute on function public.google_review_pending_alerts() to authenticated;

-- 매니저·실장·원장 현장 확인 기록 RPC (manager_ack_* 3개 컬럼만 갱신 · 이미 확인된 행은 덮어쓰지 않음)
create or replace function public.google_review_manager_ack(
  p_id uuid,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_ack_at timestamptz;
  v_note text;
begin
  if auth.uid() is null or not exists (
    select 1
      from public.profiles p
     where p.user_id = auth.uid()
       and p.active = true
       and p.approved = true
       and p.account_access_status = '활성'
       and p.role in ('manager', 'chief', 'owner')
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_id is null then
    raise exception 'invalid_id' using errcode = '22023';
  end if;

  v_note := nullif(btrim(coalesce(p_note, '')), '');
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'note_too_long' using errcode = '22023';
  end if;

  update public.google_review_automation_log
     set manager_ack_by = auth.uid(),
         manager_ack_at = now(),
         manager_ack_note = v_note
   where id = p_id
     and status = 'pending_owner'
     and manager_ack_at is null
  returning id, manager_ack_at into v_id, v_ack_at;

  if v_id is not null then
    return jsonb_build_object(
      'ok', true,
      'id', v_id,
      'manager_ack_at', v_ack_at,
      'already_acked', false
    );
  end if;

  select l.id, l.manager_ack_at
    into v_id, v_ack_at
    from public.google_review_automation_log l
   where l.id = p_id
     and l.status = 'pending_owner'
     and l.manager_ack_at is not null;

  if v_id is not null then
    return jsonb_build_object(
      'ok', true,
      'id', v_id,
      'manager_ack_at', v_ack_at,
      'already_acked', true
    );
  end if;

  raise exception 'review_not_pending' using errcode = 'P0002';
end;
$$;

revoke all on function public.google_review_manager_ack(uuid, text) from public, anon;
grant execute on function public.google_review_manager_ack(uuid, text) to authenticated;

-- RLS 및 테이블 권한
alter table public.google_review_automation_log enable row level security;

revoke all on table public.google_review_automation_log from public, anon, authenticated;
grant select, update on table public.google_review_automation_log to authenticated;
grant all on table public.google_review_automation_log to service_role;

drop policy if exists google_review_log_select_owner on public.google_review_automation_log;
create policy google_review_log_select_owner
  on public.google_review_automation_log
  for select
  to authenticated
  using (
    (select public.employee_hub_access_allowed())
    and (select public.my_role()) = 'owner'
  );

drop policy if exists google_review_log_update_owner on public.google_review_automation_log;
create policy google_review_log_update_owner
  on public.google_review_automation_log
  for update
  to authenticated
  using (
    (select public.employee_hub_access_allowed())
    and (select public.my_role()) = 'owner'
  )
  with check (
    (select public.employee_hub_access_allowed())
    and (select public.my_role()) = 'owner'
  );

drop policy if exists google_review_log_select_lead_pending on public.google_review_automation_log;
create policy google_review_log_select_lead_pending
  on public.google_review_automation_log
  for select
  to authenticated
  using (
    (select public.employee_hub_access_allowed())
    and (select public.my_role()) in ('manager', 'chief')
    and status = 'pending_owner'
  );

commit;
