-- 정플비서 노션 지식노트 쓰기 정책·기본값 보강 마이그레이션 (2026-12-29)
-- 승인: 원장 승인 완료(「쓰기정책+기본값 보강 ㄱ」)
-- 선행: db/staff_ai_notion_note_20261229.sql
-- 범위:
--   1. visibility_scope 컬럼 DEFAULT 제거 + BEFORE INSERT 트리거로 누락 시
--      notion_note -> 'owner_only_private', 그 외 4종 -> 'public_all' 자동 설정
--      (컬럼 DEFAULT가 남아 있으면 트리거 실행 전에 이미 값이 채워져 누락을 구분할 수 없음)
--   2. staff_ai_chunks_insert / update / delete RLS 정책 보강:
--      chief가 source_kind='notion_note' AND visibility_scope='owner_only_private' 행을
--      삽입(누락 기본값 포함)·수정(진입/이탈)·삭제하지 못하도록 차단 (owner만 허용)
begin;

-- 1. 기본값 안전장치 (SECURITY INVOKER, search_path 고정)
alter table public.staff_ai_manual_chunks
  alter column visibility_scope drop default;

create or replace function public.staff_ai_chunks_visibility_default()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.visibility_scope is null then
    new.visibility_scope := case
      when new.source_kind = 'notion_note' then 'owner_only_private'
      else 'public_all'
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.staff_ai_chunks_visibility_default() from public, anon, authenticated;

drop trigger if exists staff_ai_chunks_visibility_default on public.staff_ai_manual_chunks;
create trigger staff_ai_chunks_visibility_default
  before insert on public.staff_ai_manual_chunks
  for each row
  execute function public.staff_ai_chunks_visibility_default();

-- 2. 쓰기 RLS 정책 3종 보강: chief의 owner_only_private notion_note 삽입·수정·삭제 차단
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
