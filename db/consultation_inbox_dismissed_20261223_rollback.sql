-- 롤백: 기각됨(dismissed) 행이 하나라도 있으면 중단(데이터 보존).
do $$
begin
  if exists (select 1 from public.consultation_inbox where status = 'dismissed') then
    raise exception 'rollback refused: dismissed rows exist';
  end if;
end $$;

alter table public.consultation_inbox
  drop constraint if exists consultation_inbox_status_check;
alter table public.consultation_inbox
  add constraint consultation_inbox_status_check
  check (status = any (array['new'::text, 'in_progress'::text, 'recall_1'::text, 'recall_2'::text, 'recall_3'::text, 'closed'::text, 'converted'::text]));

drop policy if exists consultation_inbox_update on public.consultation_inbox;
create policy consultation_inbox_update on public.consultation_inbox
  for update to authenticated
  using (public.inbox_handler_access())
  with check (
    public.inbox_handler_access()
    and status = any (array['new'::text, 'in_progress'::text, 'recall_1'::text, 'recall_2'::text, 'recall_3'::text, 'closed'::text])
    and journal_id is null
    and (assigned_to is null or public.consultation_inbox_assignee_allowed(assigned_to))
  );

create or replace function public.consultation_inbox_set_handled()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  was_open boolean := old.status not in ('closed','converted');
  now_open boolean := new.status not in ('closed','converted');
begin
  if was_open and not now_open then
    -- 열림 → 처리됨/전환: 지금 호출한 사람과 시각을 서버가 기록
    new.handled_at := now();
    new.handled_by := auth.uid();
  elsif not was_open and now_open then
    -- 다시 열림: 처리 기록을 비움
    new.handled_at := null;
    new.handled_by := null;
  else
    -- 그 밖(담당만 바꿈, 이미 처리됨끼리 바꿈 등)은 옛 값 그대로 — 호출자가 직접 쓴 값은 버림
    new.handled_at := old.handled_at;
    new.handled_by := old.handled_by;
  end if;
  return new;
end
$function$;
revoke all on function public.consultation_inbox_set_handled() from public, anon, authenticated;

create or replace function public.recall_set_due()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
 if coalesce((select value from public.app_settings where key='recall.enabled'),'true')<>'true' then return new; end if;
 if new.status in ('recall_1','recall_2','recall_3') then
   if tg_op='INSERT' then
     if new.next_contact_on is null then
       new.next_contact_on:=(now() at time zone 'Asia/Seoul')::date+public.recall_interval(new.status);
     end if;
   elsif new.status is distinct from old.status and new.next_contact_on is null then
     new.next_contact_on:=(now() at time zone 'Asia/Seoul')::date+public.recall_interval(new.status);
   end if;
 elsif new.status in ('closed','converted') then new.next_contact_on:=null;
 end if;
 return new;
end $function$;
revoke all on function public.recall_set_due() from public, anon, authenticated;
