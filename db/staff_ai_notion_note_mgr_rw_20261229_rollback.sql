-- 정플비서 노션 지식노트 실장·매니저 읽기·편집 권한 확대 롤백 SQL (2026-12-29)
-- 되돌림 대상: db/staff_ai_notion_note_mgr_rw_20261229.sql
-- 복원 상태: db/staff_ai_notion_note_20261229.sql + db/staff_ai_notion_note_write_guard_20261229.sql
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
      or (
        (
          visibility_scope = 'owner_only_private'
          and (select public.my_role()) = 'owner'
        )
        or (
          visibility_scope = 'manager_chief_only'
          and (
            (select public.my_role()) in ('owner', 'chief')
            or (
              (select public.my_role()) = 'manager'
              and published
            )
          )
        )
        or (
          visibility_scope = 'dept_only'
          and (
            (select public.my_role()) in ('owner', 'chief')
            or (
              published
              and public.staff_ai_notion_dept_visible_to_me(allowed_depts)
            )
          )
        )
        or (
          visibility_scope = 'public_all'
          and (
            (select public.my_role()) in ('owner', 'chief')
            or published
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
      (select public.my_role()) = 'owner'
      or (
        (select public.my_role()) = 'chief'
        and not (source_kind = 'notion_note' and visibility_scope = 'owner_only_private')
      )
    )
  );

drop policy if exists staff_ai_chunks_update on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_update on public.staff_ai_manual_chunks
  for update to authenticated
  using (
    (select public.employee_hub_access_allowed())
    and (
      (select public.my_role()) = 'owner'
      or (
        (select public.my_role()) = 'chief'
        and not (source_kind = 'notion_note' and visibility_scope = 'owner_only_private')
      )
    )
  )
  with check (
    (select public.employee_hub_access_allowed())
    and (
      (select public.my_role()) = 'owner'
      or (
        (select public.my_role()) = 'chief'
        and not (source_kind = 'notion_note' and visibility_scope = 'owner_only_private')
      )
    )
  );

drop policy if exists staff_ai_chunks_delete on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_delete on public.staff_ai_manual_chunks
  for delete to authenticated
  using (
    (select public.employee_hub_access_allowed())
    and (
      (select public.my_role()) = 'owner'
      or (
        (select public.my_role()) = 'chief'
        and not (source_kind = 'notion_note' and visibility_scope = 'owner_only_private')
      )
    )
  );

commit;
