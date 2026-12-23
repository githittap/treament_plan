-- 문의함 비문의 보수적 자동 기각 규칙:
-- 1) app_settings('inbox.auto_dismiss_rules')에 원장이 편집 가능한 규칙 목록(JSON)을 보관.
-- 2) consultation_inbox_should_auto_dismiss(): 연락처·전화번호·카카오 실채팅·당근 고객대기/보안·부재중·예약은
--    어떤 규칙이 들어 있어도 절대 자동 기각하지 않고 'new'로 남김(fail-open).
-- 3) consultation_inbox_ingest_service(): 신규 유입 시 매칭된 비문의 알림만 status='dismissed'로 저장.
-- 4) queue_consultation_push_event(): status='dismissed'인 경우 직원 폰 푸시 알림 생략.

insert into public.app_settings(key, value, label)
values (
  'inbox.auto_dismiss_rules',
  '[
    {"source":"daangn","pattern":"업로드 중","require_empty_sender":true,"enabled":true,"note":"당근 업로드 진행 알림"},
    {"source":"daangn","pattern":"업로드 완료","require_empty_sender":true,"enabled":true,"note":"당근 업로드 완료 알림"},
    {"source":"daangn","pattern":"스토리 업로드가 완료","require_empty_sender":true,"enabled":true,"note":"당근 스토리 업로드 알림"},
    {"source":"daangn","pattern":"작성 중인 구인글이 있어요","require_empty_sender":true,"enabled":true,"note":"당근 구인글 작성 유도"},
    {"source":"daangn","pattern":"인기 병원 업체 TOP 10","require_empty_sender":true,"enabled":true,"note":"당근 인기 업체 랭킹 알림"},
    {"source":"daangn","pattern":"사장님 라운지에 새 글이 올라왔어요","require_empty_sender":true,"enabled":true,"note":"당근 사장님 라운지 알림"},
    {"source":"daangn","pattern":"따져봤당 :","require_empty_sender":true,"enabled":true,"note":"당근 사장님 콘텐츠 알림"},
    {"source":"daangn","pattern":"(광고)","require_empty_sender":false,"enabled":true,"note":"당근 (광고) 표기 홍보 알림"},
    {"source":"kakao","pattern":"채팅 리포트 - 카나나 상담매니저가","require_empty_sender":true,"enabled":true,"note":"카카오 카나나 주간 리포트"}
  ]',
  '문의함 비문의 자동 기각 규칙(JSON)'
)
on conflict (key) do nothing;

create or replace function public.consultation_inbox_should_auto_dismiss(
  p_source text,
  p_sender_name text,
  p_contact text,
  p_subject text,
  p_message text
)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_raw text;
  v_rules jsonb;
  v_rule jsonb;
  v_pat text;
  v_req_empty boolean;
  v_msg text := coalesce(p_message, '');
  v_subj text := coalesce(p_subject, '');
begin
  -- 보수적 하드 방패: 하나라도 해당하면 규칙과 무관하게 절대 자동 기각하지 않음
  if coalesce(p_source, '') not in ('daangn', 'kakao') then
    return false;
  end if;
  if nullif(btrim(coalesce(p_contact, '')), '') is not null then
    return false;
  end if;
  if v_msg ~ '01[016789][- ]?[0-9]{3,4}[- ]?[0-9]{4}' then
    return false;
  end if;
  if v_subj ~* '부재중|예약' or v_msg ~* 'missed_call_callback|카카오톡 예약하기' then
    return false;
  end if;
  if p_source = 'kakao' and v_msg ~ '^아산정플란트치과의원\s*-\s*' then
    return false;
  end if;
  if p_source = 'daangn' and v_msg ~ '답변을 기다리고|사업자 정보 보안 안내' then
    return false;
  end if;

  select s.value into v_raw from public.app_settings s where s.key = 'inbox.auto_dismiss_rules';
  if nullif(btrim(coalesce(v_raw, '')), '') is null then
    return false;
  end if;

  v_rules := v_raw::jsonb;
  if jsonb_typeof(v_rules) is distinct from 'array' then
    return false;
  end if;

  for v_rule in select value from jsonb_array_elements(v_rules)
  loop
    if coalesce((v_rule->>'enabled')::boolean, true) is false then
      continue;
    end if;
    if coalesce(v_rule->>'source', '') is distinct from p_source then
      continue;
    end if;
    v_pat := btrim(coalesce(v_rule->>'pattern', ''));
    if char_length(v_pat) < 3 then
      continue;
    end if;
    v_req_empty := coalesce((v_rule->>'require_empty_sender')::boolean, true);
    if v_req_empty and nullif(btrim(coalesce(p_sender_name, '')), '') is not null then
      continue;
    end if;
    if strpos(v_msg, v_pat) > 0 then
      return true;
    end if;
  end loop;

  return false;
exception when others then
  return false;
end
$function$;
revoke all on function public.consultation_inbox_should_auto_dismiss(text,text,text,text,text) from public, anon, authenticated;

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
declare
  r public.consultation_inbox;
  v_hash text;
  v_status text;
begin
  if coalesce(nullif(current_setting('request.jwt.claim.role',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','')<>'service_role' then
    raise exception 'service role required';
  end if;
  if p_source not in('daangn','kakao','naver_email','homepage','phone','other','naver_talktalk')
     or p_event_id is null or char_length(p_event_id) not between 1 and 160
     or char_length(trim(coalesce(p_message,''))) not between 1 and 4000 then
    raise exception 'invalid inbox event';
  end if;
  v_hash := encode(extensions.digest(p_source||':'||p_event_id,'sha256'),'hex');
  v_status := case
    when public.consultation_inbox_should_auto_dismiss(p_source, p_sender_name, p_contact, p_subject, p_message)
      then 'dismissed'
    else 'new'
  end;
  insert into public.consultation_inbox(
    source, external_event_id, received_at, sender_name, contact, subject, message, status, dedupe_hash, created_via
  ) values (
    p_source, p_event_id, coalesce(p_received_at,now()),
    nullif(btrim(p_sender_name),''), nullif(btrim(p_contact),''), nullif(btrim(p_subject),''),
    btrim(p_message), v_status, v_hash, 'service_ingest'
  )
  on conflict(source,external_event_id) do update set updated_at=public.consultation_inbox.updated_at
  returning * into r;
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
  -- 외부에서 들어온 문의만 알린다. 직원이 직접 적은 문의나 자동 기각된 알림은 알리지 않는다.
  if new.created_via is distinct from 'service_ingest' then
    return new;
  end if;
  if new.status = 'dismissed' then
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
