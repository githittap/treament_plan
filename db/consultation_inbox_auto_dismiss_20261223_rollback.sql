-- 롤백: 자동 기각 판정/푸시 생략을 제거하고 기존 consultation_inbox_ingest_service / queue_consultation_push_event 복원.
create or replace function public.consultation_inbox_ingest_service(
  p_source text,
  p_event_id text,
  p_received_at timestamp with time zone,
  p_sender_name text,
  p_contact text,
  p_subject text,
  p_message text
)
returns public.consultation_inbox
language plpgsql
security definer
set search_path to ''
as $function$
declare r public.consultation_inbox;v_hash text;
begin
  if coalesce(nullif(current_setting('request.jwt.claim.role',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','')<>'service_role' then
    raise exception 'service role required';
  end if;
  if p_source not in('daangn','kakao','naver_email','homepage','phone','other','naver_talktalk')
     or p_event_id is null or char_length(p_event_id) not between 1 and 160
     or char_length(trim(coalesce(p_message,''))) not between 1 and 4000 then
    raise exception 'invalid inbox event';
  end if;
  v_hash=encode(extensions.digest(p_source||':'||p_event_id,'sha256'),'hex');
  insert into public.consultation_inbox(source,external_event_id,received_at,sender_name,contact,subject,message,status,dedupe_hash,created_via)
  values(p_source,p_event_id,coalesce(p_received_at,now()),nullif(btrim(p_sender_name),''),nullif(btrim(p_contact),''),nullif(btrim(p_subject),''),btrim(p_message),'new',v_hash,'service_ingest')
  on conflict(source,external_event_id) do update set updated_at=public.consultation_inbox.updated_at returning * into r;
  return r;
end
$function$;
revoke all on function public.consultation_inbox_ingest_service(text,text,timestamptz,text,text,text,text) from public, anon, authenticated;
grant execute on function public.consultation_inbox_ingest_service(text,text,timestamptz,text,text,text,text) to service_role;

create or replace function public.queue_consultation_push_event()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare recipient record;
begin
  -- 외부에서 들어온 문의만 알린다. 직원이 직접 적은 문의는 알리지 않는다.
  if new.created_via is distinct from 'service_ingest' then
    return new;
  end if;
  begin
    -- 받는 사람: 실장·매니저·데스크 + 통역 Bakirova. dept 변경으로 다른 권한이 붙지 않게 직접 지정한다.
    for recipient in select user_id from public.p7_notify_recipients('inquiry',array(select user_id from public.profiles
      where active=true and approved=true
        and (role in ('chief','manager') or dept='데스크' or user_id='212cef7e-8aab-4f72-b78d-4dfca59581e0'::uuid)),null) loop
      perform public.enqueue_push_event(format('consultation:%s:%s',new.id,recipient.user_id),recipient.user_id,'consultation_received','{}'::jsonb);
    end loop;
  exception when others then
    -- 알림 적재가 실패해도 문의 저장은 막지 않는다.
    raise warning 'consultation push enqueue failed: %', sqlerrm;
  end;
  return new;
end;
$function$;
revoke all on function public.queue_consultation_push_event() from public, anon, authenticated;

drop function if exists public.consultation_inbox_should_auto_dismiss(text,text,text,text,text);
delete from public.app_settings where key = 'inbox.auto_dismiss_rules';
