-- 통합 문의함 「✅ 처리」 버튼을 데스크 직원도 쓰게 한다 — 원장 지시.
-- 처리 가능 = 매니저·실장·원장 + 직원(staff) 중 부서가 '데스크'인 사람 + app_settings 'inbox.handler_ids'(쉼표로 구분한 profiles.user_id)에 적힌 사람.
-- 상담일지 전환·수기 접수·열람 기록은 그대로(매니저 이상 / 원장 전용).
-- 원장이 사람을 더하거나 빼려면 허브 설정(app_settings) 'inbox.handler_ids' 값만 고치면 된다.
-- 되돌리기: db/inbox_desk_handlers_20261216_rollback.sql
begin;

insert into public.app_settings(key,value,label) values
 ('inbox.handler_ids','','통합 문의함 처리 버튼을 쓸 직원 user_id(쉼표 구분, 데스크 부서는 자동 포함)')
on conflict(key) do nothing;

-- 처음 한 번만: 유혜민·전채연·임은숙·매림(Bakirova) 계정을 이름으로 찾아 채운다. 같은 이름이 둘이면 그 이름은 건너뛴다.
do $$
declare v_ids text;
begin
  select string_agg(distinct x.uid::text, ',') into v_ids from (
    select p.user_id as uid from public.profiles p
    where p.name in ('유혜민','전채연','임은숙','매림')
      and (select count(*) from public.profiles q where q.name=p.name)=1
    union
    select '212cef7e-8aab-4f72-b78d-4dfca59581e0'::uuid
    where exists(select 1 from public.profiles z where z.user_id='212cef7e-8aab-4f72-b78d-4dfca59581e0'::uuid)
  ) x;
  update public.app_settings set value=coalesce(v_ids,'')
   where key='inbox.handler_ids' and coalesce(value,'')='';
end $$;

create or replace function public.inbox_handler_user_allowed(p_user_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.profiles p
    where p.user_id=p_user_id and p.active is true and p.approved is true
      and p.account_access_status is distinct from '차단'
      and (
        p.role in ('manager','chief','owner')
        or (p.role='staff' and (
          p.dept='데스크'
          or p_user_id::text = any(string_to_array(regexp_replace(coalesce((select s.value from public.app_settings s where s.key='inbox.handler_ids'),''),'\s','','g'),','))
        ))
      )
  )
$$;
revoke all on function public.inbox_handler_user_allowed(uuid) from public,anon,authenticated;

create or replace function public.inbox_handler_access()
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and public.employee_hub_access_allowed()
     and public.inbox_handler_user_allowed(auth.uid())
$$;
revoke all on function public.inbox_handler_access() from public,anon;
grant execute on function public.inbox_handler_access() to authenticated;

-- 문의함 상태 바꾸기(처리됨 저장)
drop policy if exists consultation_inbox_update on public.consultation_inbox;
create policy consultation_inbox_update on public.consultation_inbox for update to authenticated
using (public.inbox_handler_access())
with check (public.inbox_handler_access()
  and status in ('new','in_progress','recall_1','recall_2','recall_3','closed')
  and journal_id is null
  and (assigned_to is null or public.consultation_inbox_assignee_allowed(assigned_to)));

-- 담당자로 지정될 수 있는 사람(처리한 데스크 직원이 담당으로 채워지게)
create or replace function public.consultation_inbox_assignee_allowed(p_user_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select public.inbox_handler_user_allowed(p_user_id)
$$;

-- 처리 메모(답변 기록) 쓰기·읽기
create or replace function public.consultation_inbox_record_reply(p_inbox_id uuid,p_reply text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.inbox_handler_access() then raise exception 'inbox write access required'; end if;
  if char_length(btrim(coalesce(p_reply,''))) not between 1 and 4000 then raise exception 'invalid reply'; end if;
  if not exists(select 1 from public.consultation_inbox where id=p_inbox_id and status<>'converted') then raise exception 'inbox not writable'; end if;
  insert into public.consultation_inbox_replies(inbox_id,author_id,reply) values(p_inbox_id,auth.uid(),btrim(p_reply));
end$$;
revoke all on function public.consultation_inbox_record_reply(uuid,text) from public,anon,authenticated;
grant execute on function public.consultation_inbox_record_reply(uuid,text) to authenticated;

drop policy if exists consultation_inbox_replies_reader on public.consultation_inbox_replies;
create policy consultation_inbox_replies_reader on public.consultation_inbox_replies for select to authenticated
using (public.inbox_handler_access());

commit;
