-- 정플비서 notion_note 변경 감사 로그 (2026-12-30)
-- 승인: 원장 승인(2026-12-30 00:54, "노션 감사로그 ㄱ")
-- 선행: db/staff_ai_notion_note_mgr_rw_20261229.sql (20261229112428)
-- 범위:
--   1. public.staff_ai_chunks_audit 감사 테이블 신설 (추가 전용 · REST API 쓰기 차단)
--   2. AFTER INSERT/UPDATE/DELETE 트리거(staff_ai_chunks_audit_after)로
--      notion_note 변경 전·후 공개범위/발행/제목/전체 JSON 스냅샷 및 actor_id 자동 기록
--   3. RLS SELECT: owner/chief 전체, manager는 notion_note 한정, staff/deputy/비활성 전면 차단
--   4. 트리거 함수 EXECUTE 권한은 public/anon/authenticated 전부 회수
begin;

create table if not exists public.staff_ai_chunks_audit (
  audit_id bigint generated always as identity primary key,
  chunk_id text not null,
  source_kind text not null,
  source_id text not null,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  actor_id uuid,
  old_visibility_scope text,
  new_visibility_scope text,
  old_published boolean,
  new_published boolean,
  old_title text,
  new_title text,
  old_row jsonb,
  new_row jsonb,
  changed_at timestamptz not null default now()
);

create index if not exists staff_ai_chunks_audit_chunk_idx
  on public.staff_ai_chunks_audit (chunk_id, changed_at desc);

create index if not exists staff_ai_chunks_audit_changed_idx
  on public.staff_ai_chunks_audit (changed_at desc);

alter table public.staff_ai_chunks_audit enable row level security;

revoke all on table public.staff_ai_chunks_audit from public, anon, authenticated;
grant select on table public.staff_ai_chunks_audit to authenticated;

drop policy if exists staff_ai_chunks_audit_select on public.staff_ai_chunks_audit;
create policy staff_ai_chunks_audit_select on public.staff_ai_chunks_audit
  for select to authenticated
  using (
    (select public.employee_hub_access_allowed())
    and (
      (select public.my_role()) in ('owner', 'chief')
      or (
        (select public.my_role()) = 'manager'
        and source_kind = 'notion_note'
      )
    )
  );

create or replace function public.staff_ai_chunks_audit_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.source_kind <> 'notion_note' then
      return new;
    end if;
    insert into public.staff_ai_chunks_audit (
      chunk_id, source_kind, source_id, action, actor_id,
      old_visibility_scope, new_visibility_scope,
      old_published, new_published,
      old_title, new_title,
      old_row, new_row
    ) values (
      new.id, new.source_kind, new.source_id, 'INSERT', auth.uid(),
      null, new.visibility_scope,
      null, new.published,
      null, new.title,
      null, to_jsonb(new)
    );
    return new;
  elsif tg_op = 'UPDATE' then
    if old.source_kind <> 'notion_note' and new.source_kind <> 'notion_note' then
      return new;
    end if;
    insert into public.staff_ai_chunks_audit (
      chunk_id, source_kind, source_id, action, actor_id,
      old_visibility_scope, new_visibility_scope,
      old_published, new_published,
      old_title, new_title,
      old_row, new_row
    ) values (
      new.id, new.source_kind, new.source_id, 'UPDATE', auth.uid(),
      old.visibility_scope, new.visibility_scope,
      old.published, new.published,
      old.title, new.title,
      to_jsonb(old), to_jsonb(new)
    );
    return new;
  elsif tg_op = 'DELETE' then
    if old.source_kind <> 'notion_note' then
      return old;
    end if;
    insert into public.staff_ai_chunks_audit (
      chunk_id, source_kind, source_id, action, actor_id,
      old_visibility_scope, new_visibility_scope,
      old_published, new_published,
      old_title, new_title,
      old_row, new_row
    ) values (
      old.id, old.source_kind, old.source_id, 'DELETE', auth.uid(),
      old.visibility_scope, null,
      old.published, null,
      old.title, null,
      to_jsonb(old), null
    );
    return old;
  end if;
  return null;
end;
$$;

revoke all on function public.staff_ai_chunks_audit_trg() from public, anon, authenticated;

drop trigger if exists staff_ai_chunks_audit_after on public.staff_ai_manual_chunks;
create trigger staff_ai_chunks_audit_after
  after insert or update or delete on public.staff_ai_manual_chunks
  for each row
  execute function public.staff_ai_chunks_audit_trg();

commit;
