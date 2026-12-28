-- 정플비서 노션 지식노트 확장 마이그레이션 (2026-12-29)
-- 근거: Z:\12_외부AI\Antigravity\노션→정플비서_Jev공개판정_설계안_2026-12-29.html 4장
--       origin/main:db/staff_ai_assistant_v2_20261224.sql
-- 범위:
--   1. source_kind CHECK 제약에 'notion_note' 추가 (기존 4종 보존)
--   2. visibility_scope 컬럼 추가 (기본값 'public_all', 4종 CHECK 제약)
--   3. (source_kind, source_id) 부분 유니크 인덱스 (where source_kind = 'notion_note')
--   4. dept_only 부서 판정 헬퍼 staff_ai_notion_dept_visible_to_me(text[])
--   5. staff_ai_chunks_select RLS 보강: notion_note의 owner_only_private는 chief도 차단
--      (기존 seed_manual / manual_deck / workdoc / slide_meta 동작 100% 보존)
begin;

-- 1. source_kind CHECK 확장 (자동 생성 제약 이름 포함 안전 교체)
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
    check (source_kind in ('seed_manual', 'manual_deck', 'workdoc', 'slide_meta', 'notion_note'));
end;
$$;

-- 2. visibility_scope 컬럼 및 이름 있는 CHECK 제약 추가
alter table public.staff_ai_manual_chunks
  add column if not exists visibility_scope text not null default 'public_all';

do $$
declare
  v_con record;
begin
  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'public.staff_ai_manual_chunks'::regclass
      and contype = 'c'
      and conname <> 'staff_ai_chunks_visibility_scope_chk'
      and pg_get_constraintdef(oid) like '%visibility_scope%'
  loop
    execute format('alter table public.staff_ai_manual_chunks drop constraint if exists %I', v_con.conname);
  end loop;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.staff_ai_manual_chunks'::regclass
      and conname = 'staff_ai_chunks_visibility_scope_chk'
  ) then
    alter table public.staff_ai_manual_chunks
      add constraint staff_ai_chunks_visibility_scope_chk
      check (visibility_scope in ('public_all', 'dept_only', 'manager_chief_only', 'owner_only_private'));
  end if;
end;
$$;

-- 3. 노션 지식노트 upsert 안전성 보장용 부분 유니크 인덱스
create unique index if not exists staff_ai_chunks_notion_source_uniq
  on public.staff_ai_manual_chunks (source_kind, source_id)
  where source_kind = 'notion_note';

-- 4. dept_only 부서 매칭 헬퍼 (빈 배열·알 수 없는 부서 fail-closed, dept + job_group 정규화)
create or replace function public.staff_ai_notion_dept_visible_to_me(p_allowed_depts text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.user_id = auth.uid()
      and p.active
      and p.approved
      and p.account_access_status = '활성'
      and coalesce(p.role, 'pending') <> 'deputy'
      and exists (
        select 1
        from unnest(coalesce(p_allowed_depts, '{}'::text[])) as raw_allowed(d)
        cross join lateral (
          select public.staff_ai_map_dept(btrim(coalesce(raw_allowed.d, ''))) as norm_allowed
        ) a
        where a.norm_allowed <> '공통'
          and (
            (
              public.staff_ai_map_dept(btrim(coalesce(p.dept, ''))) <> '공통'
              and public.staff_ai_map_dept(btrim(coalesce(p.dept, ''))) = a.norm_allowed
            )
            or (
              case btrim(coalesce(p.job_group, ''))
                when 'lab' then '기공실'
                when 'desk' then '데스크'
                when 'sterilization_admin' then '상담·운영'
                when 'clinical_consult' then '진료실'
                else ''
              end = a.norm_allowed
            )
          )
      )
  );
$$;
revoke all on function public.staff_ai_notion_dept_visible_to_me(text[]) from public, anon;
grant execute on function public.staff_ai_notion_dept_visible_to_me(text[]) to authenticated;

-- 5. staff_ai_chunks_select RLS 보강: notion_note 분기를 별도 상위 AND 조건으로 분리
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

commit;
