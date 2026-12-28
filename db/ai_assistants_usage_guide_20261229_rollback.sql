-- 직원허브 AI 도우미: usage_guide 확장 롤백 (ai_assistants_v2 상태로 복원)
-- 주의: 실행하면 저장된 usage_guide 텍스트는 삭제된다.
begin;

drop function if exists public.ai_assistants_for_me();
create function public.ai_assistants_for_me()
returns table (id uuid, name text, icon text, description text, ready boolean, sort_order int,
  starters text[], web_search boolean, images_ok boolean, fallback_images_ok boolean)
language sql stable security definer set search_path = '' as $$
  select a.id, a.name, a.icon, a.description,
    (a.model_ref is not null and coalesce(m.enabled, false)) as ready,
    a.sort_order,
    a.starters,
    a.web_search,
    (coalesce(m.enabled, false) and coalesce(m.supports_images, false)) as images_ok,
    case when fm.id is null or not fm.enabled then null else fm.supports_images end as fallback_images_ok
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

alter table public.ai_assistants drop constraint if exists ai_assistants_usage_guide_check;
alter table public.ai_assistants drop column if exists usage_guide;

commit;
