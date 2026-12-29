-- 정플비서 노션 지식노트 실장(chief)·매니저(manager) 읽기·편집 권한 확대 (2026-12-29)
-- 승인: 원장 승인(2026-12-29 20:07, "실장 매니저는 편집 및 읽기 가능하게해줘")
-- 선행: db/staff_ai_notion_note_20261229.sql (20261228160419)
--       db/staff_ai_notion_note_write_guard_20261229.sql (20261228161613)
-- 범위:
--   1. staff_ai_chunks_select: source_kind='notion_note'일 때 owner/chief/manager는
--      4종 공개범위(owner_only_private 포함) 및 published 무관 조회 허용.
--      staff·deputy 및 비-notion_note 4종 기존 조회 경계 보존.
--   2. staff_ai_chunks_insert / update / delete: source_kind='notion_note'일 때
--      owner/chief/manager는 모든 공개범위(누락 기본값 owner_only_private 포함) 편집 허용.
--      manager의 비-notion_note 쓰기 및 source_kind 교차 변경 차단 유지.
--   3. employee_hub_access_allowed() 조건 및 staff_ai_chunks_visibility_default 트리거 무변경 유지.
begin;

drop policy if exists staff_ai_chunks_select on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_select on public.staff_ai_manual_chunks
  for select to authenticated
  using (
    (select public.employee_hub_access_allowed())
    and coalesce((select public.my_role()), 'pending') <> 'deputy'
    and (
      source_kind <> 'workdoc'
      or public.staff_ai_workdoc_visible_to_me(is_manual_link, allowed_depts)
    )
    and (
      source_kind <> 'notion_note'
      or (select public.my_role()) in ('owner', 'chief', 'manager')
      or (
        published
        and (
          visibility_scope = 'public_all'
          or (
            visibility_scope = 'dept_only'
            and public.staff_ai_notion_dept_visible_to_me(allowed_depts)
          )
        )
      )
    )
    and (
      source_kind = 'notion_note'
      or (select public.my_role()) in ('owner', 'chief')
      or (
        published
        and (
          source_kind <> 'manual_deck'
          or public.staff_ai_manual_deck_is_published(source_id)
        )
      )
    )
  );

drop policy if exists staff_ai_chunks_insert on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_insert on public.staff_ai_manual_chunks
  for insert to authenticated
  with check (
    (select public.employee_hub_access_allowed())
    and (
      (select public.my_role()) in ('owner', 'chief')
      or (
        (select public.my_role()) = 'manager'
        and source_kind = 'notion_note'
      )
    )
  );

drop policy if exists staff_ai_chunks_update on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_update on public.staff_ai_manual_chunks
  for update to authenticated
  using (
    (select public.employee_hub_access_allowed())
    and (
      (select public.my_role()) in ('owner', 'chief')
      or (
        (select public.my_role()) = 'manager'
        and source_kind = 'notion_note'
      )
    )
  )
  with check (
    (select public.employee_hub_access_allowed())
    and (
      (select public.my_role()) in ('owner', 'chief')
      or (
        (select public.my_role()) = 'manager'
        and source_kind = 'notion_note'
      )
    )
  );

drop policy if exists staff_ai_chunks_delete on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_delete on public.staff_ai_manual_chunks
  for delete to authenticated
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

commit;
