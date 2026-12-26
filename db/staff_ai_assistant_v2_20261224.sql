-- 직원 허브 AI 도우미 2차 스키마 (단일 운영 Supabase 프로젝트 texevhsxttfoqkrucfzl 기준)
-- 운영 DB 적용은 원장 최종 승인 후에만 실행한다.
-- 재실행 안전(idempotent). 되돌리기: db/staff_ai_assistant_v2_20261224_rollback.sql
-- 로컬 PGlite 검증: tests/sql/pglite-staff-ai-v2.mjs
-- 보안 원칙:
--   1) 모든 표 RLS 활성화 + public/anon 권한 전면 회수 + employee_hub_access_allowed() + deputy 차단.
--   2) 공개 GitHub 저장소 보호를 위해 병원 내부 매뉴얼 원문·퀴즈 시드는 이 파일에 넣지 않는다(비공개 시드로 RLS 보호 표에 적재).
--   3) 일반 질문 빈칸 장부(staff_ai_gaps)에는 user_id를 두지 않아 익명 집계만 저장하고 전화번호·주민번호·이메일을 마스킹한다.
--   4) API 키는 DB에 절대 저장하지 않는다(Cloudflare Workers Secret 전용).
begin;

-- =====================================================================================
-- 0. 공용 개인정보 마스킹·매뉴얼 텍스트 추출 도우미
-- =====================================================================================
create or replace function public.staff_ai_mask_pii(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_txt text := coalesce(p_text, '');
  v_out text := '';
  v_rest text;
  v_hit text[];
  v_tok text;
  v_idx int;
  v_date_tok text;
  v_date_pos int;
  v_prev_ch text;
  v_prev_tail text := '';
  v_next_ch text;
  v_excludes text[] := array['원장','실장','팀장','선생','직원','환자','고객','보호자','관리자','매니저','대표','과장','부장','간호사','위생사'];
begin
  -- 폭 없는 문자 제거 후 유니코드 공백을 단일 ASCII 공백으로 정규화한다.
  v_txt := regexp_replace(v_txt, E'[\u200B\u200C\u200D\u2060\uFEFF\u00AD]+', '', 'g');
  v_txt := regexp_replace(v_txt, E'[[:space:]\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+', ' ', 'g');
  v_txt := regexp_replace(v_txt, '\d{6}\s*-?\s*[1-4]\d{6}', '[주민번호]', 'g');
  v_txt := regexp_replace(v_txt, '01[016789][-\s]?\d{3,4}[-\s]?\d{4}', '[연락처]', 'g');
  v_txt := regexp_replace(v_txt, '0\d{1,2}[-\s]\d{3,4}[-\s]\d{4}', '[전화번호]', 'g');
  v_txt := regexp_replace(v_txt, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[이메일]', 'g');
  v_txt := regexp_replace(v_txt, '(차트\s*(?:번호)?\s*[:#]?\s*|#)\d{3,}', '\1[번호]', 'g');
  -- 한글 밀착 날짜(생년월일2025-01-01)와 연속 날짜(2025-01-01 2025-01-02)를 모두 가리고 ASCII 숫자 앞뒤만 경계로 본다.
  -- 직전 소비한 날짜 토큰의 마지막 문자를 v_prev_tail로 유지해 구분자 없는 연속 날짜(2025-01-012025-01-01)를 일관 판정한다.
  v_out := '';
  v_rest := v_txt;
  loop
    v_hit := regexp_match(v_rest, '((?:19|20)[0-9]{2}[./-][0-9]{1,2}[./-][0-9]{1,2})');
    exit when v_hit is null;
    v_date_tok := v_hit[1];
    v_date_pos := strpos(v_rest, v_date_tok);
    v_prev_ch := case when v_date_pos > 1 then substr(v_rest, v_date_pos - 1, 1) else v_prev_tail end;
    v_next_ch := substr(v_rest, v_date_pos + char_length(v_date_tok), 1);
    v_out := v_out || substr(v_rest, 1, v_date_pos - 1);
    if v_prev_ch ~ '[0-9]' or v_next_ch ~ '[0-9]' then
      v_out := v_out || v_date_tok;
    else
      v_out := v_out || '[날짜]';
    end if;
    v_prev_tail := right(v_date_tok, 1);
    v_rest := substr(v_rest, v_date_pos + char_length(v_date_tok));
  end loop;
  v_txt := v_out || v_rest;
  v_txt := regexp_replace(v_txt, '(환자|성함|이름)\s*[:：=]\s*[가-힣]{2,4}', '\1: [이름]', 'g');
  -- 전역 replace() 대신 매치 위치를 순차 전진하며 치환해 보호 호칭(관리자님 등)이 부분 문자열로 오치환되지 않게 한다.
  v_out := '';
  v_rest := v_txt;
  loop
    v_hit := regexp_match(v_rest, '([가-힣]{2,4})(\s*님)');
    exit when v_hit is null;
    v_tok := v_hit[1] || v_hit[2];
    v_idx := strpos(v_rest, v_tok);
    v_out := v_out || substr(v_rest, 1, v_idx - 1);
    if v_hit[1] = any(v_excludes) then
      v_out := v_out || v_tok;
    else
      v_out := v_out || '[이름]' || v_hit[2];
    end if;
    v_rest := substr(v_rest, v_idx + char_length(v_tok));
  end loop;
  return btrim(v_out || v_rest);
end;
$$;
revoke all on function public.staff_ai_mask_pii(text) from public, anon, authenticated;
grant execute on function public.staff_ai_mask_pii(text) to authenticated;

create or replace function public.staff_ai_map_dept(p_cat text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case btrim(coalesce(p_cat, ''))
    when '진료실' then '진료실'
    when '데스크' then '데스크'
    when '기공실' then '기공실'
    when '기공팀' then '기공실'
    when '기공' then '기공실'
    when '상담' then '상담·운영'
    when '행정' then '상담·운영'
    when '소독' then '상담·운영'
    when '소독·행정' then '상담·운영'
    when '통역' then '상담·운영'
    when '상담·운영' then '상담·운영'
    when '인사·규정' then '인사·규정'
    else '공통'
  end;
$$;
revoke all on function public.staff_ai_map_dept(text) from public, anon, authenticated;
grant execute on function public.staff_ai_map_dept(text) to authenticated;

create or replace function public.staff_ai_collect_json_strings(p_val jsonb, p_depth int default 0)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_type text;
  v_out text := '';
  v_key text;
  v_elem jsonb;
  v_part text;
begin
  if p_val is null or p_depth > 6 then
    return '';
  end if;
  v_type := jsonb_typeof(p_val);
  if v_type = 'string' then
    v_part := btrim(p_val #>> '{}');
    if v_part = ''
       or v_part ~* '^(https?://|data:|manual-media/|[0-9a-f]{8}-[0-9a-f]{4}-)'
       or v_part ~* '^#[0-9a-f]{3,8}$' then
      return '';
    end if;
    return v_part;
  elsif v_type = 'array' then
    for v_elem in select value from jsonb_array_elements(p_val) loop
      v_part := public.staff_ai_collect_json_strings(v_elem, p_depth + 1);
      if v_part <> '' then
        v_out := case when v_out = '' then v_part else v_out || ' ' || v_part end;
      end if;
      exit when char_length(v_out) > 12000;
    end loop;
    return left(v_out, 12000);
  elsif v_type = 'object' then
    for v_key, v_elem in select key, value from jsonb_each(p_val) loop
      if v_key in ('title','subtitle','heading','body','text','caption','note','notes','kicker','sub','tag','head','rows','cells','left','right','nodes','marks','desc','description','summary','label','callout','bullets','items','steps','slides','meta','lines','tip','caution','warning','hint','prompt') then
        v_part := public.staff_ai_collect_json_strings(v_elem, p_depth + 1);
        if v_part <> '' then
          v_out := case when v_out = '' then v_part else v_out || E'\n' || v_part end;
        end if;
      end if;
      exit when char_length(v_out) > 12000;
    end loop;
    return left(v_out, 12000);
  end if;
  return '';
end;
$$;
revoke all on function public.staff_ai_collect_json_strings(jsonb, int) from public, anon, authenticated;

-- =====================================================================================
-- 1. public.staff_ai_settings — 모델·답변모드·부서별 질문·리마인드·UI 문구(하드코딩 금지)
-- =====================================================================================
create table if not exists public.staff_ai_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,60}$'),
  value jsonb not null,
  label text not null default '',
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create or replace function public.staff_ai_settings_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.key = 'answer_mode' then
    if jsonb_typeof(new.value) <> 'string' or (new.value #>> '{}') not in ('supplement', 'strict') then
      raise exception 'invalid staff_ai answer_mode';
    end if;
  elsif new.key = 'model_id' then
    if jsonb_typeof(new.value) <> 'string' or not ((new.value #>> '{}') ~ '^[A-Za-z0-9._:/-]{1,100}$') then
      raise exception 'invalid staff_ai model_id';
    end if;
  elsif new.key = 'api_base_url' then
    if jsonb_typeof(new.value) <> 'string' or not ((new.value #>> '{}') ~ '^https://api\.deepseek\.com(/v1)?$') then
      raise exception 'invalid staff_ai api_base_url';
    end if;
  elsif new.key = 'proxy_url' then
    if jsonb_typeof(new.value) <> 'string' or ((new.value #>> '{}') <> '' and not ((new.value #>> '{}') ~ '^https://(ai|staff-ai)\.jung-plant\.com/?$')) then
      raise exception 'invalid staff_ai proxy_url';
    end if;
  elsif new.key = 'max_tokens' then
    if jsonb_typeof(new.value) <> 'number' or trunc((new.value::text)::numeric) <> (new.value::text)::numeric or (new.value::text)::numeric < 256 or (new.value::text)::numeric > 4000 then
      raise exception 'invalid staff_ai max_tokens';
    end if;
  elsif new.key = 'remind_gap_threshold' then
    if jsonb_typeof(new.value) <> 'number' or trunc((new.value::text)::numeric) <> (new.value::text)::numeric or (new.value::text)::numeric < 1 or (new.value::text)::numeric > 100 then
      raise exception 'invalid staff_ai remind_gap_threshold';
    end if;
  elsif new.key = 'quick_prompts_by_dept' then
    if jsonb_typeof(new.value) <> 'object' then
      raise exception 'invalid staff_ai quick_prompts_by_dept';
    end if;
  elsif new.key = 'ui_texts' then
    if jsonb_typeof(new.value) <> 'object' then
      raise exception 'invalid staff_ai ui_texts';
    end if;
  elsif new.key = 'reminder_message_template' then
    if jsonb_typeof(new.value) <> 'object' then
      raise exception 'invalid staff_ai reminder_message_template';
    end if;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.staff_ai_settings_guard() from public, anon, authenticated;
drop trigger if exists staff_ai_settings_guard on public.staff_ai_settings;
create trigger staff_ai_settings_guard
  before insert or update on public.staff_ai_settings
  for each row execute function public.staff_ai_settings_guard();

alter table public.staff_ai_settings enable row level security;
revoke all on table public.staff_ai_settings from public, anon, authenticated;
grant select, insert, update, delete on table public.staff_ai_settings to authenticated;

drop policy if exists staff_ai_settings_select on public.staff_ai_settings;
create policy staff_ai_settings_select on public.staff_ai_settings
  for select to authenticated
  using (public.employee_hub_access_allowed() and coalesce((select public.my_role()), 'pending') <> 'deputy');

drop policy if exists staff_ai_settings_owner_all on public.staff_ai_settings;
create policy staff_ai_settings_owner_all on public.staff_ai_settings
  for all to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) = 'owner')
  with check (public.employee_hub_access_allowed() and (select public.my_role()) = 'owner');

-- 실장(chief)은 운영/문구/추천질문만 수정 가능. 모델·외부 주소(model_id/api_base_url/proxy_url/max_tokens)는 원장(owner) 전용.
drop policy if exists staff_ai_settings_chief_insert on public.staff_ai_settings;
create policy staff_ai_settings_chief_insert on public.staff_ai_settings
  for insert to authenticated
  with check (
    public.employee_hub_access_allowed()
    and (select public.my_role()) = 'chief'
    and key in ('answer_mode', 'remind_gap_threshold', 'quick_prompts_by_dept', 'reminder_message_template', 'ui_texts')
  );

drop policy if exists staff_ai_settings_chief_update on public.staff_ai_settings;
create policy staff_ai_settings_chief_update on public.staff_ai_settings
  for update to authenticated
  using (
    public.employee_hub_access_allowed()
    and (select public.my_role()) = 'chief'
    and key in ('answer_mode', 'remind_gap_threshold', 'quick_prompts_by_dept', 'reminder_message_template', 'ui_texts')
  )
  with check (
    public.employee_hub_access_allowed()
    and (select public.my_role()) = 'chief'
    and key in ('answer_mode', 'remind_gap_threshold', 'quick_prompts_by_dept', 'reminder_message_template', 'ui_texts')
  );

insert into public.staff_ai_settings (key, value, label) values
  ('model_id', '"deepseek-flash"'::jsonb, '기본 AI 모델 ID (DeepSeek V4.1 Flash 1214)'),
  ('api_base_url', '"https://api.deepseek.com/v1"'::jsonb, 'DeepSeek OpenAI 호환 기본 주소'),
  ('max_tokens', '2000'::jsonb, 'AI 최대 출력 토큰(기본 2000)'),
  ('answer_mode', '"supplement"'::jsonb, '답변 모드: supplement(매뉴얼 우선+보충) | strict(매뉴얼 전용)'),
  ('proxy_url', '""'::jsonb, 'Cloudflare Workers 중계 주소 (배포 후 원장 입력)'),
  ('remind_gap_threshold', '3'::jsonb, '매뉴얼 전용 모드 전환 리마인드 미해결 빈칸 기준치'),
  ('quick_prompts_by_dept', '{
    "진료실": [
      "크라운이 안 맞아요. 단계별로 확인하고 싶어요",
      "임플란트 준비물 체크리스트 알려줘",
      "기공차트 장착 대기 목록 보여줘",
      "교정보드 진행 현황 조회해줘",
      "멸균·감염 관리 기본 절차 알려줘"
    ],
    "데스크": [
      "신환 접수 절차 체크리스트 알려줘",
      "예약 변경·취소 응대 방법 알려줘",
      "기공차트 현황 바로 보여줘",
      "교정보드 다음 내원 일정 확인해줘",
      "제증명 서류 발급 안내 알려줘"
    ],
    "기공실": [
      "크라운이 안 맞아요. 기공실 점검 순서 알려줘",
      "기공차트 리메이크·대기 현황 보여줘",
      "모델 스캔·제작 전 확인 체크리스트 알려줘",
      "기공물 입고 기록 방법 알려줘",
      "교정보드 배송 현황 보여줘"
    ],
    "상담·운영": [
      "치료계획 상담 순서 체크리스트 알려줘",
      "연차·근태 규정 요약해줘",
      "교정보드 전체 현황 보여줘",
      "기공차트 현황 보여줘",
      "불만·재내원 환자 응대 기준 알려줘"
    ],
    "원장·실장": [
      "기공차트 전체 현황 보여줘",
      "교정보드 전체 현황 보여줘",
      "크라운 안 맞을 때 프로토콜 진단기 열어줘",
      "업무매뉴얼 최근 수정 내용 알려줘",
      "취업규칙·휴가 규정 확인해줘"
    ]
  }'::jsonb, '부서별 빠른 질문 버튼(각 최대 5개)'),
  ('reminder_message_template', '{
    "strict": "현재 매뉴얼 전용 모드로 운영 중입니다. 누락 항목이 생기면 빈칸 장부에 계속 모입니다.",
    "low_gap": "전용 모드 전환 리마인드: 미해결 빈칸이 {count}건으로 기준({threshold}건) 이하입니다. 매뉴얼 전용 모드 전환을 검토해 보세요.",
    "high_gap": "전용 모드 전환 리마인드: 미해결 빈칸 {count}건이 있습니다. 상위 {top}건을 매뉴얼에 보강한 뒤 전환하면 일관성이 높아집니다."
  }'::jsonb, '전용 모드 전환 리마인드 문구 틀'),
  ('ui_texts', '{
    "drawer_title": "AI 도우미",
    "privacy_note": "환자 데이터는 외부 AI 서버로 전송하지 않고 로그인 직원 권한으로 직접 조회합니다.",
    "badge_manual": "🟢 우리 병원 매뉴얼",
    "badge_supplement": "🟡 일반 치과 보충 · 원장 확인",
    "badge_missing": "🟠 매뉴얼 미기재 · 원장·실장 확인"
  }'::jsonb, 'AI 도우미 화면 문구(원장·실장 수정 가능)')
on conflict (key) do nothing;

-- =====================================================================================
-- 2. public.staff_ai_manual_chunks — 매뉴얼·업무자료·슬라이드 검색 색인 + 자동 동기화 트리거
-- =====================================================================================
create table if not exists public.staff_ai_manual_chunks (
  id text primary key check (char_length(id) between 1 and 120),
  source_kind text not null check (source_kind in ('seed_manual', 'manual_deck', 'workdoc', 'slide_meta')),
  source_id text not null check (char_length(source_id) between 1 and 120),
  dept text not null default '공통',
  title text not null check (char_length(title) <= 240),
  summary text not null default '',
  body text not null default '',
  keywords text[] not null default '{}',
  checklist jsonb not null default '[]'::jsonb check (jsonb_typeof(checklist) = 'array'),
  cautions text not null default '',
  source_label text not null default '',
  slide_nos int[] not null default '{}',
  thumb_path text null,
  hub_link text null,
  allowed_depts text[] not null default '{}',
  is_manual_link boolean not null default false,
  published boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint staff_ai_chunks_manual_deck_id_chk check (
    source_kind <> 'manual_deck'
    or (
      id = 'manual_deck:' || source_id
      and source_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    )
  )
);

alter table public.staff_ai_manual_chunks add column if not exists allowed_depts text[] not null default '{}';
alter table public.staff_ai_manual_chunks add column if not exists is_manual_link boolean not null default false;

do $$
declare
  v_con record;
begin
  -- 과거 익명 manual_deck 결합 CHECK 제약이 있으면 이름 있는 정본 제약으로 교체한다.
  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'public.staff_ai_manual_chunks'::regclass
      and contype = 'c'
      and conname <> 'staff_ai_chunks_manual_deck_id_chk'
      and pg_get_constraintdef(oid) like '%manual_deck:%'
  loop
    execute format('alter table public.staff_ai_manual_chunks drop constraint if exists %I', v_con.conname);
  end loop;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.staff_ai_manual_chunks'::regclass
      and conname = 'staff_ai_chunks_manual_deck_id_chk'
  ) then
    alter table public.staff_ai_manual_chunks
      add constraint staff_ai_chunks_manual_deck_id_chk check (
        source_kind <> 'manual_deck'
        or (
          id = 'manual_deck:' || source_id
          and source_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        )
      ) not valid;
  end if;

  alter table public.staff_ai_manual_chunks
    validate constraint staff_ai_chunks_manual_deck_id_chk;
end;
$$;

create index if not exists staff_ai_chunks_source_idx on public.staff_ai_manual_chunks (source_kind, source_id);
create index if not exists staff_ai_chunks_pub_dept_idx on public.staff_ai_manual_chunks (published, dept, updated_at desc);
create index if not exists staff_ai_chunks_keywords_gin on public.staff_ai_manual_chunks using gin (keywords);

create or replace function public.staff_ai_chunks_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.staff_ai_chunks_stamp() from public, anon, authenticated;
drop trigger if exists staff_ai_chunks_stamp on public.staff_ai_manual_chunks;
create trigger staff_ai_chunks_stamp
  before insert or update on public.staff_ai_manual_chunks
  for each row execute function public.staff_ai_chunks_stamp();

alter table public.staff_ai_manual_chunks enable row level security;
revoke all on table public.staff_ai_manual_chunks from public, anon, authenticated;
grant select, insert, update, delete on table public.staff_ai_manual_chunks to authenticated;

-- 원본 manual_decks의 실시간 게시 여부를 확인해 색인 트리거 실패 시에도 비공개·삭제 덱 노출을 막는다.
-- 승인 직원 전용 권한 검사 + UUID 기본키 직접 비교(인덱스 스캔).
create or replace function public.staff_ai_manual_deck_is_published(p_source_id text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.employee_hub_access_allowed() or coalesce((select public.my_role()), 'pending') = 'deputy' then
    return false;
  end if;
  begin
    v_id := p_source_id::uuid;
  exception when invalid_text_representation then
    return false;
  end;
  return exists (
    select 1 from public.manual_decks md
    where md.id = v_id
      and md.published = true
  );
end;
$$;
revoke all on function public.staff_ai_manual_deck_is_published(text) from public, anon;
grant execute on function public.staff_ai_manual_deck_is_published(text) to authenticated;

-- 기존 hr.html:3482-3489 업무자료 화면과 동일하게 직무별 manual.url.<code> 설정 및 depts 규칙을 판정한다.
-- 유효한 직무별 manual.url.<code>가 설정되면 hr.html:3487이 원본 매뉴얼 카드들을 일반 '업무 매뉴얼' 링크로 대체하므로
-- 오래되거나 불일치한 원본 매뉴얼 카드 행(URL·설명)은 AI 검색에서 숨긴다.
create or replace function public.staff_ai_workdoc_visible_to_me(p_is_manual_link boolean, p_allowed_depts text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not coalesce(p_is_manual_link, false) then true
    else exists (
      select 1
      from public.profiles p
      cross join lateral (
        select
          coalesce(nullif(btrim(p.job_group, E' \t\r\n\f\v\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF'), ''),
            case btrim(coalesce(p.dept, ''), E' \t\r\n\f\v\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF')
              when '진료실' then 'clinical_consult'
              when '상담' then 'clinical_consult'
              when '데스크' then 'desk'
              when '기공팀' then 'lab'
              when '기공' then 'lab'
              when '소독·행정' then 'sterilization_admin'
              when '행정' then 'sterilization_admin'
              when '소독' then 'sterilization_admin'
              else ''
            end
          ) as group_code,
          nullif(btrim(p.job_group, E' \t\r\n\f\v\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF'), '') as raw_group,
          btrim(coalesce(p.dept, ''), E' \t\r\n\f\v\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF') as raw_dept
      ) g
      where p.user_id = auth.uid()
        and not exists (
          select 1 from public.app_settings s
          where g.group_code <> ''
            and s.key = 'manual.url.' || g.group_code
            and btrim(coalesce(s.value, ''), E' \t\r\n\f\v\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF') ~* E'^https?://[^ \t\r\n\f\v\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF/\\?#<>"''\\\\`@:]+(:[0-9]{1,5})?([/\\?#][^ \t\r\n\f\v\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF<>"''\\\\`]*)?$'
        )
        and case
          when g.raw_group is not null then g.raw_group = 'clinical_consult'
          else g.raw_dept = any(coalesce(p_allowed_depts, '{}'::text[]))
        end
    )
  end;
$$;
revoke all on function public.staff_ai_workdoc_visible_to_me(boolean, text[]) from public, anon;
grant execute on function public.staff_ai_workdoc_visible_to_me(boolean, text[]) to authenticated;

drop policy if exists staff_ai_chunks_select on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_select on public.staff_ai_manual_chunks
  for select to authenticated
  using (
    public.employee_hub_access_allowed()
    and coalesce((select public.my_role()), 'pending') <> 'deputy'
    and (
      source_kind <> 'workdoc'
      or public.staff_ai_workdoc_visible_to_me(is_manual_link, allowed_depts)
    )
    and (
      (select public.my_role()) in ('owner', 'chief')
      or (
        published
        and (
          source_kind <> 'manual_deck'
          or public.staff_ai_manual_deck_is_published(source_id)
        )
      )
    )
  );

drop policy if exists staff_ai_chunks_write on public.staff_ai_manual_chunks;
drop policy if exists staff_ai_chunks_insert on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_insert on public.staff_ai_manual_chunks
  for insert to authenticated
  with check (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

drop policy if exists staff_ai_chunks_update on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_update on public.staff_ai_manual_chunks
  for update to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'))
  with check (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

drop policy if exists staff_ai_chunks_delete on public.staff_ai_manual_chunks;
create policy staff_ai_chunks_delete on public.staff_ai_manual_chunks
  for delete to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

-- 2-1. 업무매뉴얼(manual_decks) 저장·공개변경·삭제 시 자동 동기화 트리거
create or replace function public.staff_ai_sync_one_manual_deck(
  p_id uuid,
  p_title text,
  p_category text,
  p_deck jsonb,
  p_published boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dept text;
  v_text text;
  v_title text;
  v_summary text;
  v_keywords text[];
begin
  v_title := coalesce(nullif(btrim(p_title), ''), nullif(btrim(p_deck #>> '{meta,title}'), ''), '업무매뉴얼');
  v_dept := public.staff_ai_map_dept(p_category);
  v_text := public.staff_ai_collect_json_strings(p_deck, 0);
  v_summary := left(regexp_replace(coalesce(nullif(v_text, ''), v_title), '\s+', ' ', 'g'), 320);
  v_keywords := array_remove(array[
    v_title,
    v_dept,
    nullif(btrim(coalesce(p_category, '')), ''),
    '업무매뉴얼'
  ], null);

  insert into public.staff_ai_manual_chunks (
    id, source_kind, source_id, dept, title, summary, body, keywords,
    checklist, cautions, source_label, published
  ) values (
    'manual_deck:' || p_id::text,
    'manual_deck',
    p_id::text,
    v_dept,
    left(v_title, 240),
    v_summary,
    v_text,
    v_keywords,
    '[]'::jsonb,
    '',
    '업무매뉴얼 · ' || left(v_title, 120),
    coalesce(p_published, false)
  )
  on conflict (id) do update set
    dept = excluded.dept,
    title = excluded.title,
    summary = excluded.summary,
    body = excluded.body,
    keywords = excluded.keywords,
    source_label = excluded.source_label,
    published = excluded.published,
    updated_by = auth.uid(),
    updated_at = now();
end;
$$;
revoke all on function public.staff_ai_sync_one_manual_deck(uuid, text, text, jsonb, boolean) from public, anon, authenticated;

create or replace function public.sync_manual_deck_to_staff_ai()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'DELETE' then
      delete from public.staff_ai_manual_chunks
        where source_kind = 'manual_deck' and source_id = old.id::text;
      return old;
    end if;
    perform public.staff_ai_sync_one_manual_deck(new.id, new.title, new.category, new.deck, new.published);
  exception when others then
    raise warning 'staff_ai manual_deck sync skipped: %', sqlerrm;
  end;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.sync_manual_deck_to_staff_ai() from public, anon, authenticated;

-- 2-2. 업무자료(app_settings.cards.work_materials) 저장·삭제 시 자동 동기화 트리거
create or replace function public.staff_ai_sync_workdocs_json(p_raw text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_arr jsonb;
  v_item jsonb;
  v_valid jsonb := '[]'::jsonb;
  v_idx int := 0;
  v_title text;
  v_desc text;
  v_cat text;
  v_url text;
  v_dept text;
  v_depts text[];
  v_is_manual boolean;
begin
  begin
    v_arr := nullif(btrim(coalesce(p_raw, '')), '')::jsonb;
  exception when others then
    return; -- app_settings 저장을 절대 막지 않음(fail-open)
  end;
  if v_arr is null or jsonb_typeof(v_arr) <> 'array' then
    return;
  end if;

  for v_item in select value from jsonb_array_elements(v_arr) loop
    v_idx := v_idx + 1;
    exit when v_idx > 100;
    if jsonb_typeof(v_item) <> 'object' then
      continue;
    end if;
    v_title := left(btrim(coalesce(v_item->>'title', '')), 240);
    if v_title = '' then
      continue;
    end if;
    v_valid := v_valid || jsonb_build_array(v_item);
  end loop;

  -- 비어있지 않은 배열인데 유효한 항목이 0건이면 기존 색인을 지우지 않고 보존한다(fail-open).
  if jsonb_array_length(v_arr) > 0 and jsonb_array_length(v_valid) = 0 then
    return;
  end if;

  delete from public.staff_ai_manual_chunks where source_kind = 'workdoc';
  v_idx := 0;
  for v_item in select value from jsonb_array_elements(v_valid) loop
    v_idx := v_idx + 1;
    v_title := left(btrim(coalesce(v_item->>'title', '')), 240);
    v_desc := left(btrim(coalesce(v_item->>'description', '')), 2000);
    v_cat := left(btrim(coalesce(v_item->>'category', '업무자료')), 60);
    v_url := btrim(coalesce(v_item->>'url', ''));
    if v_url !~* '^https?://[^[:space:]]+$' then
      v_url := null;
    end if;
    v_dept := public.staff_ai_map_dept(v_cat);
    v_depts := '{}'::text[];
    if jsonb_typeof(v_item->'depts') = 'array' then
      select coalesce(array_agg(btrim(val)), '{}'::text[]) into v_depts
        from jsonb_array_elements_text(v_item->'depts') as val
        where btrim(val) <> '';
    end if;
    v_is_manual := case when jsonb_typeof(v_item->'manual') = 'boolean' then (v_item->>'manual')::boolean else false end;

    insert into public.staff_ai_manual_chunks (
      id, source_kind, source_id, dept, title, summary, body, keywords,
      checklist, cautions, source_label, hub_link, allowed_depts, is_manual_link, published
    ) values (
      'workdoc:' || v_idx::text,
      'workdoc',
      v_idx::text,
      v_dept,
      v_title,
      left(v_desc, 320),
      trim(v_title || ' ' || v_cat || ' ' || v_desc),
      array_remove(array[v_title, v_cat, v_dept, '업무자료'], null),
      '[]'::jsonb,
      '',
      '업무자료 · ' || v_cat,
      v_url,
      v_depts,
      v_is_manual,
      true
    );
  end loop;
end;
$$;
revoke all on function public.staff_ai_sync_workdocs_json(text) from public, anon, authenticated;

create or replace function public.sync_workdocs_to_staff_ai()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'DELETE' then
      if old.key = 'cards.work_materials' then
        delete from public.staff_ai_manual_chunks where source_kind = 'workdoc';
      end if;
      return old;
    end if;
    if new.key = 'cards.work_materials' then
      perform public.staff_ai_sync_workdocs_json(new.value);
    end if;
  exception when others then
    raise warning 'staff_ai workdocs sync skipped: %', sqlerrm;
  end;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.sync_workdocs_to_staff_ai() from public, anon, authenticated;

do $$
declare
  v_rec record;
  v_raw text;
begin
  if to_regclass('public.manual_decks') is not null then
    drop trigger if exists manual_decks_sync_staff_ai on public.manual_decks;
    create trigger manual_decks_sync_staff_ai
      after insert or update or delete on public.manual_decks
      for each row execute function public.sync_manual_deck_to_staff_ai();

    for v_rec in select id, title, category, deck, published from public.manual_decks loop
      perform public.staff_ai_sync_one_manual_deck(v_rec.id, v_rec.title, v_rec.category, v_rec.deck, v_rec.published);
    end loop;
  end if;

  if to_regclass('public.app_settings') is not null then
    drop trigger if exists app_settings_sync_staff_ai_workdocs on public.app_settings;
    create trigger app_settings_sync_staff_ai_workdocs
      after insert or update or delete on public.app_settings
      for each row execute function public.sync_workdocs_to_staff_ai();

    select value into v_raw from public.app_settings where key = 'cards.work_materials';
    if v_raw is not null then
      perform public.staff_ai_sync_workdocs_json(v_raw);
    end if;
  end if;
end;
$$;

-- =====================================================================================
-- 3. public.staff_ai_protocols_quizzes — 보철 프로토콜 분기 & 신입 퀴즈 은행(RLS 보호)
-- =====================================================================================
create table if not exists public.staff_ai_protocols_quizzes (
  id text primary key check (char_length(id) between 1 and 120),
  kind text not null check (kind in ('prostho_tree', 'quiz')),
  category text not null default '공통' check (char_length(category) between 1 and 40),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  sort_order int not null default 0,
  enabled boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create index if not exists staff_ai_pq_kind_cat_idx on public.staff_ai_protocols_quizzes (kind, enabled, category, sort_order);

drop trigger if exists staff_ai_pq_stamp on public.staff_ai_protocols_quizzes;
create trigger staff_ai_pq_stamp
  before insert or update on public.staff_ai_protocols_quizzes
  for each row execute function public.staff_ai_chunks_stamp();

alter table public.staff_ai_protocols_quizzes enable row level security;
revoke all on table public.staff_ai_protocols_quizzes from public, anon, authenticated;
grant select, insert, update, delete on table public.staff_ai_protocols_quizzes to authenticated;

drop policy if exists staff_ai_pq_select on public.staff_ai_protocols_quizzes;
create policy staff_ai_pq_select on public.staff_ai_protocols_quizzes
  for select to authenticated
  using (
    public.employee_hub_access_allowed()
    and coalesce((select public.my_role()), 'pending') <> 'deputy'
    and (enabled or (select public.my_role()) in ('owner', 'chief'))
  );

drop policy if exists staff_ai_pq_write on public.staff_ai_protocols_quizzes;
create policy staff_ai_pq_write on public.staff_ai_protocols_quizzes
  for all to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'))
  with check (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

-- =====================================================================================
-- 4. public.staff_ai_gaps — 익명 매뉴얼 빈칸·보충 질문 누적 장부 (user_id 없음)
-- =====================================================================================
create table if not exists public.staff_ai_gaps (
  id bigint generated always as identity primary key,
  question_norm text not null check (char_length(question_norm) between 1 and 240),
  question_sample text not null check (char_length(question_sample) between 1 and 240),
  dept text not null default '공통' check (char_length(dept) between 1 and 40),
  badge text not null check (badge in ('supplement', 'missing')),
  ask_count int not null default 1 check (ask_count >= 1),
  resolved boolean not null default false,
  resolved_note text not null default '' check (char_length(resolved_note) <= 500),
  first_asked_at timestamptz not null default now(),
  last_asked_at timestamptz not null default now()
);

create unique index if not exists staff_ai_gaps_open_uq
  on public.staff_ai_gaps (question_norm, dept, badge)
  where resolved = false;
create index if not exists staff_ai_gaps_rank_idx
  on public.staff_ai_gaps (resolved, ask_count desc, last_asked_at desc);

alter table public.staff_ai_gaps enable row level security;
revoke all on table public.staff_ai_gaps from public, anon, authenticated;
grant select, update, delete on table public.staff_ai_gaps to authenticated;

drop policy if exists staff_ai_gaps_lead_select on public.staff_ai_gaps;
create policy staff_ai_gaps_lead_select on public.staff_ai_gaps
  for select to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

drop policy if exists staff_ai_gaps_lead_update on public.staff_ai_gaps;
create policy staff_ai_gaps_lead_update on public.staff_ai_gaps
  for update to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'))
  with check (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

drop policy if exists staff_ai_gaps_lead_delete on public.staff_ai_gaps;
create policy staff_ai_gaps_lead_delete on public.staff_ai_gaps
  for delete to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) in ('owner', 'chief'));

-- 익명 기록 RPC (승인 직원 누구나 호출 가능하나 개인 식별자 미저장 + PII 마스킹)
create or replace function public.staff_ai_log_gap(
  p_question text,
  p_dept text default '공통',
  p_badge text default 'missing'
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_check_space text;
  v_check_strip text;
  v_sample text;
  v_norm text;
  v_dept text;
  v_id bigint;
begin
  if not public.employee_hub_access_allowed() or coalesce((select public.my_role()), 'pending') = 'deputy' then
    raise exception 'forbidden';
  end if;
  if p_badge not in ('supplement', 'missing') then
    raise exception 'invalid badge';
  end if;
  -- 폭 없는 문자를 공백 치환('다음\u200B내원')과 제거('기공\u200B차트') 양쪽 모두 검사한다.
  v_check_space := lower(regexp_replace(coalesce(p_question, ''), E'[[:space:]\u00A0\u1680\u2000-\u200B\u200C\u200D\u2028\u2029\u202F\u205F\u2060\u3000\uFEFF\u00AD]+', ' ', 'g'));
  v_check_strip := lower(regexp_replace(regexp_replace(coalesce(p_question, ''), E'[\u200B\u200C\u200D\u2060\uFEFF\u00AD]+', '', 'g'), E'[[:space:]\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+', ' ', 'g'));
  if v_check_space ~ '(기공차트|기공물|리메이크 장부|장착 대기|기공실 현황|기공 현황|보철 배송|지르코니아 대기|기공 납기|보철 왔|기공 보드|교정보드|교정 보드|교정 케이스|교정케이스|슈어스마일|인비절라인|투명교정|교정 배송|교정 환자|다음 내원|차트 ?번호|주민 ?번호|환자 ?연락처|진료 ?메모|히든 ?메모|처방 ?내역|수납 ?내역|\d{6} ?-? ?[1-4]\d{6}|차트 ?[:#]? ?\d{3,})'
     or v_check_strip ~ '(기공차트|기공물|리메이크 장부|장착 대기|기공실 현황|기공 현황|보철 배송|지르코니아 대기|기공 납기|보철 왔|기공 보드|교정보드|교정 보드|교정 케이스|교정케이스|슈어스마일|인비절라인|투명교정|교정 배송|교정 환자|다음 내원|차트 ?번호|주민 ?번호|환자 ?연락처|진료 ?메모|히든 ?메모|처방 ?내역|수납 ?내역|\d{6} ?-? ?[1-4]\d{6}|차트 ?[:#]? ?\d{3,})' then
    raise exception 'board_query_blocked';
  end if;
  v_sample := left(public.staff_ai_mask_pii(p_question), 240);
  if v_sample = '' then
    raise exception 'empty question';
  end if;
  v_norm := left(lower(regexp_replace(v_sample, '\s+', ' ', 'g')), 240);
  v_dept := case when btrim(coalesce(p_dept, '')) in ('진료실','데스크','기공실','상담·운영','인사·규정','원장·실장','공통')
                 then btrim(p_dept)
                 else '공통'
            end;

  insert into public.staff_ai_gaps (question_norm, question_sample, dept, badge, ask_count, resolved, first_asked_at, last_asked_at)
  values (v_norm, v_sample, v_dept, p_badge, 1, false, date_trunc('day', now()), date_trunc('day', now()))
  on conflict (question_norm, dept, badge) where resolved = false
  do update set
    ask_count = public.staff_ai_gaps.ask_count + 1,
    question_sample = excluded.question_sample,
    last_asked_at = date_trunc('day', now())
  returning id into v_id;

  return v_id;
end;
$$;
revoke all on function public.staff_ai_log_gap(text, text, text) from public, anon;
grant execute on function public.staff_ai_log_gap(text, text, text) to authenticated;

create or replace function public.staff_ai_gap_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_manual_count int := 0;
  v_open_count int := 0;
  v_total_asks int := 0;
  v_coverage int := 100;
  v_top jsonb := '[]'::jsonb;
begin
  if not public.employee_hub_access_allowed() or (select public.my_role()) not in ('owner', 'chief') then
    raise exception 'forbidden';
  end if;
  select count(*)::int into v_manual_count
    from public.staff_ai_manual_chunks
    where published = true and source_kind <> 'slide_meta';
  select count(*)::int, coalesce(sum(ask_count), 0)::int
    into v_open_count, v_total_asks
    from public.staff_ai_gaps
    where resolved = false;
  v_coverage := greatest(0, least(100, round((greatest(v_manual_count, 1)::numeric / (greatest(v_manual_count, 1) + v_open_count * 4)::numeric) * 100)::int));
  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_top
    from (
      select id, question_sample, dept, badge, ask_count, resolved, resolved_note, last_asked_at
      from public.staff_ai_gaps
      where resolved = false
      order by ask_count desc, last_asked_at desc
      limit 20
    ) t;
  return jsonb_build_object(
    'manual_count', v_manual_count,
    'open_gap_count', v_open_count,
    'total_gap_asks', v_total_asks,
    'coverage_pct', v_coverage,
    'top_gaps', v_top
  );
end;
$$;
revoke all on function public.staff_ai_gap_summary() from public, anon;
grant execute on function public.staff_ai_gap_summary() to authenticated;

-- =====================================================================================
-- 5. public.staff_ai_quiz_logs — 퀴즈 점수·이수 현황(본인 + 원장·실장 전체 열람)
-- =====================================================================================
create table if not exists public.staff_ai_quiz_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid(),
  category text not null check (char_length(category) between 1 and 40),
  quiz_id text not null check (char_length(quiz_id) between 1 and 80),
  topic text not null default '' check (char_length(topic) <= 120),
  is_correct boolean not null,
  answered_at timestamptz not null default now()
);

create index if not exists staff_ai_quiz_user_idx on public.staff_ai_quiz_logs (user_id, answered_at desc);
create index if not exists staff_ai_quiz_cat_idx on public.staff_ai_quiz_logs (category, is_correct);

create or replace function public.staff_ai_quiz_logs_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.user_id := auth.uid();
  new.answered_at := now();
  new.topic := left(public.staff_ai_mask_pii(new.topic), 120);
  return new;
end;
$$;
revoke all on function public.staff_ai_quiz_logs_stamp() from public, anon, authenticated;
drop trigger if exists staff_ai_quiz_logs_stamp on public.staff_ai_quiz_logs;
create trigger staff_ai_quiz_logs_stamp
  before insert on public.staff_ai_quiz_logs
  for each row execute function public.staff_ai_quiz_logs_stamp();

alter table public.staff_ai_quiz_logs enable row level security;
revoke all on table public.staff_ai_quiz_logs from public, anon, authenticated;
grant select, delete on table public.staff_ai_quiz_logs to authenticated;

drop policy if exists staff_ai_quiz_select on public.staff_ai_quiz_logs;
create policy staff_ai_quiz_select on public.staff_ai_quiz_logs
  for select to authenticated
  using (
    public.employee_hub_access_allowed()
    and coalesce((select public.my_role()), 'pending') <> 'deputy'
    and (user_id = auth.uid() or (select public.my_role()) in ('owner', 'chief'))
  );

drop policy if exists staff_ai_quiz_insert on public.staff_ai_quiz_logs;

drop policy if exists staff_ai_quiz_owner_delete on public.staff_ai_quiz_logs;
create policy staff_ai_quiz_owner_delete on public.staff_ai_quiz_logs
  for delete to authenticated
  using (public.employee_hub_access_allowed() and (select public.my_role()) = 'owner');

-- 서버 채점 퀴즈 제출 RPC (클라이언트 is_correct 위조 방지)
create or replace function public.staff_ai_submit_quiz_answer(
  p_quiz_id text,
  p_choice_index int
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_ans int;
  v_correct boolean;
  v_topic text;
  v_choices_len int := 0;
begin
  if not public.employee_hub_access_allowed() or coalesce((select public.my_role()), 'pending') = 'deputy' then
    raise exception 'forbidden';
  end if;
  select id, category, payload into v_row
    from public.staff_ai_protocols_quizzes
    where id = p_quiz_id and kind = 'quiz' and enabled = true;
  if not found then
    raise exception 'quiz_not_found';
  end if;
  if jsonb_typeof(v_row.payload->'choices') = 'array' then
    v_choices_len := jsonb_array_length(v_row.payload->'choices');
  end if;
  if p_choice_index is null or p_choice_index < 0 or (v_choices_len > 0 and p_choice_index >= v_choices_len) then
    raise exception 'invalid_choice_index';
  end if;
  if jsonb_typeof(v_row.payload->'answerIndex') <> 'number' then
    raise exception 'quiz_answer_missing';
  end if;
  v_ans := (v_row.payload->>'answerIndex')::int;
  v_correct := (p_choice_index = v_ans);
  v_topic := left(public.staff_ai_mask_pii(coalesce(v_row.payload->>'situation', '')), 120);

  insert into public.staff_ai_quiz_logs (user_id, category, quiz_id, topic, is_correct, answered_at)
  values (auth.uid(), v_row.category, v_row.id, v_topic, v_correct, now());

  return jsonb_build_object(
    'ok', true,
    'is_correct', v_correct,
    'answer_index', v_ans,
    'explanation', coalesce(v_row.payload->>'explanation', ''),
    'source', coalesce(v_row.payload->>'source', '')
  );
end;
$$;
revoke all on function public.staff_ai_submit_quiz_answer(text, int) from public, anon;
grant execute on function public.staff_ai_submit_quiz_answer(text, int) to authenticated;

-- 본인 누적 퀴즈 점수 조회
create or replace function public.staff_ai_my_quiz_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_res jsonb;
begin
  if not public.employee_hub_access_allowed() or coalesce((select public.my_role()), 'pending') = 'deputy' then
    raise exception 'forbidden';
  end if;
  select coalesce(jsonb_object_agg(category, jsonb_build_object('correct', correct_cnt, 'total', total_cnt)), '{}'::jsonb)
    into v_res
    from (
      select category,
             count(*) filter (where is_correct)::int as correct_cnt,
             count(*)::int as total_cnt
      from public.staff_ai_quiz_logs
      where user_id = auth.uid()
      group by category
    ) s;
  return v_res;
end;
$$;
revoke all on function public.staff_ai_my_quiz_stats() from public, anon;
grant execute on function public.staff_ai_my_quiz_stats() to authenticated;

-- 원장·실장 전용 직원별 퀴즈 이수 현황 + 자주 틀린 주제 집계
create or replace function public.staff_ai_quiz_staff_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff jsonb := '[]'::jsonb;
  v_confused jsonb := '[]'::jsonb;
begin
  if not public.employee_hub_access_allowed() or (select public.my_role()) not in ('owner', 'chief') then
    raise exception 'forbidden';
  end if;
  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_staff
    from (
      select
        l.user_id,
        coalesce(p.name, '알 수 없음') as name,
        coalesce(p.role, 'staff') as role,
        coalesce(p.dept, p.job_group, '미지정') as dept,
        count(*)::int as total_answered,
        count(*) filter (where l.is_correct)::int as correct_count,
        round((count(*) filter (where l.is_correct)::numeric / greatest(count(*), 1)::numeric) * 100)::int as accuracy_pct,
        max(l.answered_at) as last_answered_at
      from public.staff_ai_quiz_logs l
      left join public.profiles p on p.user_id = l.user_id
      group by l.user_id, p.name, p.role, p.dept, p.job_group
      order by max(l.answered_at) desc
    ) t;

  select coalesce(jsonb_agg(row_to_json(c)), '[]'::jsonb) into v_confused
    from (
      select
        category || case when topic <> '' then ' · ' || topic else '' end as topic,
        count(*)::int as wrong_count
      from public.staff_ai_quiz_logs
      where is_correct = false
      group by category, topic
      order by count(*) desc
      limit 10
    ) c;

  return jsonb_build_object('staff', v_staff, 'confused', v_confused);
end;
$$;
revoke all on function public.staff_ai_quiz_staff_summary() from public, anon;
grant execute on function public.staff_ai_quiz_staff_summary() to authenticated;

-- =====================================================================================
-- 6. Supabase Realtime 발행 등록 (열린 서랍 즉시 반영용, 멱등)
-- =====================================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'staff_ai_manual_chunks'
    ) then
      alter publication supabase_realtime add table public.staff_ai_manual_chunks;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'staff_ai_settings'
    ) then
      alter publication supabase_realtime add table public.staff_ai_settings;
    end if;
  end if;
end;
$$;

commit;
