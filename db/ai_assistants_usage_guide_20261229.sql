-- 직원허브 AI 도우미: 직원용 사용 지침(usage_guide) 컬럼 추가 및 ai_assistants_for_me() 반환 확장
-- 선행: db/ai_assistants.sql, db/ai_assistants_v2.sql 적용 완료 후 실행한다.
-- 재실행 안전: add column if not exists · constraint drop/add · drop+create function.
-- 배포 순서: 운영 Supabase에 이 SQL을 먼저 적용한 뒤 프론트(ai-assistants.js)를 배포한다.
begin;

alter table public.ai_assistants
  add column if not exists usage_guide text not null default '';

alter table public.ai_assistants drop constraint if exists ai_assistants_usage_guide_check;
alter table public.ai_assistants add constraint ai_assistants_usage_guide_check
  check (char_length(usage_guide) <= 10000);

-- 직원 화면이 쓰는 도우미 카드 목록: usage_guide(직원에게 공개하는 사용 지침)만 추가 반환한다.
-- 지침서(instructions)·참고자료(knowledge)·모델 배정 id는 여전히 돌려주지 않는다.
drop function if exists public.ai_assistants_for_me();
create function public.ai_assistants_for_me()
returns table (id uuid, name text, icon text, description text, ready boolean, sort_order int,
  starters text[], web_search boolean, images_ok boolean, fallback_images_ok boolean, usage_guide text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.name, a.icon, a.description,
    (a.model_ref is not null and coalesce(m.enabled, false)) as ready,
    a.sort_order,
    a.starters,
    a.web_search,
    (coalesce(m.enabled, false) and coalesce(m.supports_images, false)) as images_ok,
    case when fm.id is null or not fm.enabled then null else fm.supports_images end as fallback_images_ok,
    a.usage_guide
  from public.ai_assistants a
  left join public.ai_models m on m.id = a.model_ref
  left join public.ai_models fm on fm.id = a.fallback_model_ref
  where public.employee_hub_access_allowed()
    and a.enabled
    and ((select public.my_role()) = 'owner' or (select public.my_role()) = any(a.visible_roles))
  order by a.sort_order, a.name;
$$;
revoke all on function public.ai_assistants_for_me() from public, anon;
grant execute on function public.ai_assistants_for_me() to authenticated;

commit;
