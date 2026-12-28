-- 정플비서 노션 지식노트 확장 롤백 SQL (2026-12-29)
-- 안전 장치: source_kind = 'notion_note' 행이 남아 있으면 중단한다.
-- 강제 삭제 없이 롤백할 수 없으므로 먼저 해당 행을 백업·정리하거나,
-- 꼭 강제 진행할 때만 트랜잭션에서 set_config('app.force_staff_ai_notion_rollback', 'true', true) 후 실행한다.
begin;

do $$
declare
  v_cnt int := 0;
  v_force boolean := coalesce(current_setting('app.force_staff_ai_notion_rollback', true), '') = 'true';
begin
  lock table public.staff_ai_manual_chunks in access exclusive mode;
  select count(*)::int into v_cnt
  from public.staff_ai_manual_chunks
  where source_kind = 'notion_note';

  if v_cnt > 0 and not v_force then
    raise exception 'notion_note rows exist (count=%); rollback stopped without deleting data', v_cnt;
  end if;
end;
$$;

-- 1. 기존 staff_ai_chunks_select RLS 정책 복원 (origin/main:db/staff_ai_assistant_v2_20261224.sql)
drop policy if exists staff_ai_chunks_select on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_select on public.staff_ai_manual_chunks
  for select to authenticated
  using (
    public.employee_hub_access_allowed()
    and coalesce((select public.my_role()), 'pending') <> 'deputy'
    and (
      source_kind <> 'workdoc'
      or public.staff_ai_workdoc_visible_to_me(is_manual_link, allowed_depts)
    )
    and (
      (select public.my_role()) in ('owner', 'chief')
      or (
        published
        and (
          source_kind <> 'manual_deck'
          or public.staff_ai_manual_deck_is_published(source_id)
        )
      )
    )
  );

-- 2. dept_only 헬퍼 함수 제거
drop function if exists public.staff_ai_notion_dept_visible_to_me(text[]);

-- 3. 부분 유니크 인덱스 제거
drop index if exists public.staff_ai_chunks_notion_source_uniq;

-- 4. visibility_scope CHECK 제약 및 컬럼 제거
alter table public.staff_ai_manual_chunks
  drop constraint if exists staff_ai_chunks_visibility_scope_chk;
alter table public.staff_ai_manual_chunks
  drop column if exists visibility_scope;

-- 5. source_kind CHECK 제약 4종 원복 (강제 롤백 시에만 notion_note 정리)
delete from public.staff_ai_manual_chunks where source_kind = 'notion_note';

do $$
declare
  v_con record;
begin
  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'public.staff_ai_manual_chunks'::regclass
      and contype = 'c'
      and conname <> 'staff_ai_chunks_manual_deck_id_chk'
      and pg_get_constraintdef(oid) like '%source_kind%'
      and pg_get_constraintdef(oid) like '%seed_manual%'
  loop
    execute format('alter table public.staff_ai_manual_chunks drop constraint if exists %I', v_con.conname);
  end loop;

  alter table public.staff_ai_manual_chunks
    add constraint staff_ai_manual_chunks_source_kind_check
    check (source_kind in ('seed_manual', 'manual_deck', 'workdoc', 'slide_meta'));
end;
$$;

commit;
