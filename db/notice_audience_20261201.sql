-- 공지 「보는 사람」 칸 — 허브 변경 알림을 영향받는 사람에게만 (T8 · 2026-12-01)
-- 원장 노션 261130-1 B28: 「내가 어떤 기능을 만드거나 수정시, 그런것의 작동, 공유 범위 같은것을 매번 알려주기 번거로운데, 제브가 자동으로 판단해 라우팅 가능한가?」
--   → T0 노션1130 「처음 2주는 초안, 90% 맞으면 자동 게시」 · 자동 게시 도구 Z:\09_claude-output\03_병원운영·전산\T8_인프라\허브변경알림\hub_change_notice.py
-- 하는 일:
--   1) notices.audience text[] — 비어 있으면(null·빈 배열·'all') 지금처럼 전 직원. 값: chief(실장)·manager(매니저)·desk(데스크 직원)·staff(일반 직원 전부)·owner
--   2) notice_audience_for_user(audience, user_id): 그 사람이 볼 공지인지(원장·작성자는 늘 봄)
--   3) 공지 읽기 정책: 보는 사람에 든 공지만 보임(목록·안 읽음 수가 저절로 맞음)
--   4) 공지 알림(푸시): 보는 사람에게만
-- 되돌리기: db/notice_audience_20261201_rollback.sql (칸은 남기고 정책·알림만 원래대로)
begin;

alter table public.notices add column if not exists audience text[];
comment on column public.notices.audience is '보는 사람(null·빈 배열·all=전 직원) — chief·manager·desk·staff·owner (2026-12-01 허브 변경 알림)';

create or replace function public.notice_audience_for_user(p_audience text[], p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_audience is null or cardinality(p_audience) = 0 or 'all' = any(p_audience)
      or exists(select 1 from public.profiles p where p.user_id = p_user and (
           p.role = 'owner'
           or p.role = any(p_audience)
           or (p.role = 'staff' and 'staff' = any(p_audience))
           or (p.role = 'staff' and 'desk' = any(p_audience) and (p.job_group = 'desk' or p.dept = '데스크'))))
$$;
revoke all on function public.notice_audience_for_user(text[], uuid) from public, anon;
grant execute on function public.notice_audience_for_user(text[], uuid) to authenticated, service_role;

drop policy if exists notices_select_authenticated on public.notices;
create policy notices_select_authenticated on public.notices for select to authenticated
  using (author_id = auth.uid() or public.notice_audience_for_user(audience, auth.uid()));

create or replace function public.queue_notice_push_event()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare recipient record;
begin
  for recipient in select user_id from public.p7_notify_recipients('notice',array(select user_id from public.profiles
    where user_id is distinct from new.author_id and active=true and approved=true and account_access_status='활성'
      and public.notice_audience_for_user(new.audience, user_id)),new.author_id) loop
    perform public.enqueue_push_event(format('notice:%s:%s',new.id,recipient.user_id),recipient.user_id,'notice_published','{}'::jsonb);
  end loop;
  return new;
end; $function$;

commit;
