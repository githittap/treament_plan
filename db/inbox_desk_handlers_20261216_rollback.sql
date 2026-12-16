-- inbox_desk_handlers_20261216.sql 되돌리기: 처리 권한을 매니저·실장·원장으로 되돌린다.
begin;

drop policy if exists consultation_inbox_update on public.consultation_inbox;
create policy consultation_inbox_update on public.consultation_inbox for update to authenticated
using (public.employee_hub_access_allowed() and public.my_role() in ('manager','chief','owner'))
with check (public.employee_hub_access_allowed() and public.my_role() in ('manager','chief','owner')
  and status in ('new','in_progress','recall_1','recall_2','recall_3','closed')
  and journal_id is null and (assigned_to is null or public.consultation_inbox_assignee_allowed(assigned_to)));

create or replace function public.consultation_inbox_assignee_allowed(p_user_id uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists(
    select 1 from public.profiles p
    where p.user_id = p_user_id and p.active and p.approved
      and p.account_access_status <> '차단'
      and p.role in ('manager','chief','owner')
  )
$$;

create or replace function public.consultation_inbox_record_reply(p_inbox_id uuid,p_reply text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.employee_hub_access_allowed()
    or public.my_role() not in ('manager','chief','owner') then raise exception 'inbox write access required'; end if;
  if char_length(btrim(coalesce(p_reply,''))) not between 1 and 4000 then raise exception 'invalid reply'; end if;
  if not exists(select 1 from public.consultation_inbox where id=p_inbox_id and status<>'converted') then raise exception 'inbox not writable'; end if;
  insert into public.consultation_inbox_replies(inbox_id,author_id,reply) values(p_inbox_id,auth.uid(),btrim(p_reply));
end$$;
revoke all on function public.consultation_inbox_record_reply(uuid,text) from public,anon,authenticated;
grant execute on function public.consultation_inbox_record_reply(uuid,text) to authenticated;

drop policy if exists consultation_inbox_replies_reader on public.consultation_inbox_replies;
create policy consultation_inbox_replies_reader on public.consultation_inbox_replies for select to authenticated
using (public.employee_hub_access_allowed() and public.my_role() in ('manager','chief','owner'));

drop function if exists public.inbox_handler_access();
drop function if exists public.inbox_handler_user_allowed(uuid);
delete from public.app_settings where key='inbox.handler_ids';

commit;
