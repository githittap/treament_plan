-- 되돌리기: 공지는 다시 전 직원에게(읽기 정책·알림을 2026-12-01 이전 그대로). audience 칸·값은 남김(지우지 않음).
begin;
drop policy if exists notices_select_authenticated on public.notices;
create policy notices_select_authenticated on public.notices for select to authenticated using (true);

create or replace function public.queue_notice_push_event()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare recipient record;
begin
  for recipient in select user_id from public.p7_notify_recipients('notice',array(select user_id from public.profiles
    where user_id is distinct from new.author_id and active=true and approved=true and account_access_status='활성'),new.author_id) loop
    perform public.enqueue_push_event(format('notice:%s:%s',new.id,recipient.user_id),recipient.user_id,'notice_published','{}'::jsonb);
  end loop;
  return new;
end; $function$;

drop function if exists public.notice_audience_for_user(text[], uuid);
commit;
