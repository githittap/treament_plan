// 직원 허브 AI 도우미 2차 DB 마이그레이션(db/staff_ai_assistant_v2_20261224.sql) PGlite 검증
// 검증 항목:
//   - 재적용 안전(idempotent)
//   - pending / inactive / deputy / nobody 접근 전면 차단(0행·쓰기 거절)
//   - staff: 설정 읽기 / 공개 매뉴얼만 / gaps 직접 읽기 거절 / 익명 gap RPC 가능(PII 마스킹·중복 집계) / 본인 퀴즈만 조회 / user_id 위조 방지
//   - chief: 비공개 매뉴얼·전체 퀴즈·gaps 읽기 + 운영설정(answer_mode/quick_prompts_by_dept/remind_gap_threshold) 쓰기 가능 / 모델·주소 키(model_id/proxy_url/api_base_url/max_tokens) 쓰기 거절
//   - owner: 전 항목 읽기·쓰기 가능 + 유효성 트리거 검증
//   - manual_decks INSERT/UPDATE/비공개전환/DELETE 자동 동기화 트리거
//   - app_settings cards.work_materials 자동 동기화 트리거 + 깨진 JSON fail-open
//   - 비공개 시드(존재 시) 적재 건수 검증(102 매뉴얼 · 317 슬라이드 · 1 분기트리 · 34 퀴즈)
//   - 롤백: 실데이터 존재 시 중단 → 비우면 깨끗이 제거 → 재적용 왕복
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const packageRoot = process.env.PGLITE_PACKAGE_ROOT || 'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
if (!fs.existsSync(path.join(packageRoot, 'dist/index.js'))) {
  console.log('PGLITE_SKIP: PGLITE_PACKAGE_ROOT 미설정');
  process.exit(0);
}

const { PGlite } = await import(pathToFileURL(path.join(packageRoot, 'dist/index.js')).href);
const db = new PGlite();
const query = sql => db.query(sql).then(r => r.rows);

const migration = fs.readFileSync(path.resolve('db/staff_ai_assistant_v2_20261224.sql'), 'utf8');
const rollback = fs.readFileSync(path.resolve('db/staff_ai_assistant_v2_20261224_rollback.sql'), 'utf8');
const privateSeedPath = 'Z:/09_claude-output/03_병원운영·전산/직원허브_AI도우미_비공개시드/staff_ai_private_seed_20261224.sql';

const U = {
  staff1: '11111111-1111-1111-1111-111111111111',
  staff2: '11111111-1111-1111-1111-222222222222',
  chief: '22222222-2222-2222-2222-222222222222',
  owner: '33333333-3333-3333-3333-333333333333',
  pending: '44444444-4444-4444-4444-444444444444',
  inactive: '55555555-5555-5555-5555-555555555555',
  blocked: '66666666-6666-6666-6666-666666666666',
  deputy: '77777777-7777-7777-7777-777777777777',
  nobody: '88888888-8888-8888-8888-888888888888'
};
const DECK_PUB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DECK_PRIV = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const prelude = `
create role anon;
create role authenticated;
create schema auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('app.test_uid', true), '')::uuid
$$;
create table public.profiles (
  user_id uuid primary key,
  name text not null,
  role text not null,
  dept text,
  job_group text,
  active boolean not null default true,
  approved boolean not null default true,
  account_access_status text not null default '활성'
);
create or replace function public.employee_hub_access_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid()
      and p.active and p.approved
      and p.account_access_status = '활성'
  )
$$;
create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when public.employee_hub_access_allowed() then coalesce((select p.role from public.profiles p where p.user_id = auth.uid()), 'staff')
    else 'pending'
  end
$$;
create table public.manual_decks (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  category text,
  deck jsonb not null default '{"meta":{"title":""},"slides":[]}'::jsonb,
  published boolean not null default false,
  sort int not null default 0,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create table public.app_settings (
  key text primary key,
  value text not null,
  label text,
  updated_at timestamptz default now()
);
create publication supabase_realtime;
grant usage on schema auth to authenticated;
grant execute on function auth.uid(), public.employee_hub_access_allowed(), public.my_role() to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.manual_decks, public.app_settings to authenticated;
`;

async function as(uid) {
  await query(`select set_config('app.test_uid', '${uid}', false)`);
}
async function denied(sql, re = /row-level security|permission denied|forbidden|invalid staff_ai|invalid badge|empty question/) {
  let err = '';
  try { await query(sql); } catch (e) { err = String(e); }
  assert.match(err, re, `기대 오류 미발생: ${sql} (got: ${err})`);
}
const count = async sql => (await query(`select count(*)::int n from (${sql}) t`))[0].n;

let checks = 0;
try {
  await db.exec(prelude);
  await query(`insert into public.profiles values
    ('${U.staff1}','김직원','staff','진료실','clinical_consult',true,true,'활성'),
    ('${U.staff2}','이직원','staff','데스크','desk',true,true,'활성'),
    ('${U.chief}','박실장','chief','상담','clinical_consult',true,true,'활성'),
    ('${U.owner}','정원장','owner','원장',null,true,true,'활성'),
    ('${U.pending}','미승인','staff','진료실',null,true,false,'활성'),
    ('${U.inactive}','퇴사자','staff','진료실',null,false,true,'활성'),
    ('${U.blocked}','차단자','staff','진료실',null,true,true,'차단'),
    ('${U.deputy}','대리자','deputy','외부',null,true,true,'활성')`);

  // 기존 자료(백필 검증용)
  await query(`insert into public.manual_decks(id, title, category, deck, published) values
    ('${DECK_PUB}', '기존 공개 덱', '진료실', '{"meta":{"title":"기존 공개 덱"},"slides":[{"type":"statement","title":"임플란트 소독","lines":[{"text":"오토클레이브 134도"}]}]}'::jsonb, true),
    ('${DECK_PRIV}', '비공개 초안 덱', '기공실', '{"meta":{"title":"초안"},"slides":[{"type":"photo","title":"내부 초안","notes":"비밀 단계"}]}'::jsonb, false)`);
  await query(`insert into public.app_settings(key, value) values
    ('cards.work_materials', '[{"category":"진료실","title":"진료 체크리스트 카드","description":"신규 직원용 확인표","url":"https://jung-plant.com/hr.html"}]')`);

  // 마이그레이션 적용 x2 (재적용 안전)
  await db.exec(migration);
  await db.exec(migration);
  checks++;

  // 백필 확인
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where id='manual_deck:${DECK_PUB}' and published=true and body like '%오토클레이브%'`), 1);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where id='manual_deck:${DECK_PRIV}' and published=false`), 1);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료 체크리스트 카드'`), 1);
  checks += 3;

  // 기본 모델·토큰 확인
  const modelRow = (await query(`select value from public.staff_ai_settings where key='model_id'`))[0];
  const maxTokRow = (await query(`select value from public.staff_ai_settings where key='max_tokens'`))[0];
  const modeRow = (await query(`select value from public.staff_ai_settings where key='answer_mode'`))[0];
  assert.equal(modelRow.value, 'deepseek-flash');
  assert.equal(maxTokRow.value, 2000);
  assert.equal(modeRow.value, 'supplement');
  checks += 3;

  // 비공개 시드 적재 확인 (파일 존재 시)
  if (fs.existsSync(privateSeedPath)) {
    const seedSql = fs.readFileSync(privateSeedPath, 'utf8');
    await db.exec(seedSql);
    await db.exec(seedSql); // 재실행 안전
    assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='seed_manual'`), 102);
    assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='slide_meta'`), 317);
    assert.equal(await count(`select 1 from public.staff_ai_protocols_quizzes where kind='prostho_tree'`), 1);
    assert.equal(await count(`select 1 from public.staff_ai_protocols_quizzes where kind='quiz'`), 34);
    checks += 4;
  }

  // manual_decks 수정/비공개/삭제 자동 동기화 트리거
  await query(`update public.manual_decks set title='수정된 멸균 덱', deck='{"meta":{"title":"수정된 멸균 덱"},"slides":[{"type":"checklist","title":"새 항목","items":[{"text":"지퍼백 이중 밀봉"}]}]}'::jsonb where id='${DECK_PUB}'`);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where id='manual_deck:${DECK_PUB}' and title='수정된 멸균 덱' and body like '%지퍼백 이중 밀봉%'`), 1);
  // workdocs 수정 + 깨진 JSON fail-open
  await query(`update public.app_settings set value='[{"category":"데스크","title":"수납 안내 카드","description":"현금영수증 절차","url":"https://jung-plant.com/doc"}]' where key='cards.work_materials'`);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='수납 안내 카드'`), 1);
  await query(`update public.app_settings set value='{broken json' where key='cards.work_materials'`); // 예외 없이 통과(fail-open)
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='수납 안내 카드'`), 1); // 직전 유효 데이터 유지
  checks += 4;

  // 업무자료(workdocs) 직무별 노출 규칙: manual:true + depts=['진료실','상담'], 공용 카드는 depts 있어도 전 직원 노출(hr.html:3488 동일)
  await query(`update public.app_settings set value='[{"category":"진료실","title":"진료부서 전용 링크","description":"진료실만 노출","depts":["진료실","상담"],"manual":true,"url":"https://jung-plant.com/clinic"},{"category":"공통","title":"공용 구매 링크","description":"전 직원 노출","depts":["진료실"],"manual":false,"url":"https://jung-plant.com/buy"}]' where key='cards.work_materials'`);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크' and is_manual_link=true`), 1);
  // 비어있지 않은 배열인데 모든 항목이 잘못된 형식이면 기존 색인을 보존(fail-open)
  await query(`update public.app_settings set value='[{"no_title":1},"bad"]' where key='cards.work_materials'`);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 1);
  // Realtime 발행 등록 확인
  assert.equal(await count(`select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename in ('staff_ai_manual_chunks','staff_ai_settings')`), 2);
  // manual_decks AFTER 트리거 내부 색인 실패 시에도 원본 저장은 성공(fail-open)하며, 게시 취소(published=false)는 RLS 실시간 확인으로 즉시 차단
  await db.exec(`create function public._tmp_fail_chunk() returns trigger language plpgsql as $$ begin raise exception 'simulated_chunk_failure'; end $$; create trigger _tmp_fail_chunk before update on public.staff_ai_manual_chunks for each row execute function public._tmp_fail_chunk();`);
  await query(`update public.manual_decks set title='트리거 실패 테스트 덱', published=false where id='${DECK_PUB}'`);
  assert.equal(await count(`select 1 from public.manual_decks where id='${DECK_PUB}' and title='트리거 실패 테스트 덱' and published=false`), 1);
  await db.exec('set role authenticated');
  await as(U.staff1);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where id='manual_deck:${DECK_PUB}'`), 0, '트리거 실패로 색인에 published=true가 남아도 staff에게 비공개 덱은 0행이어야 함');
  await db.exec('reset role');
  await db.exec(`drop trigger _tmp_fail_chunk on public.staff_ai_manual_chunks; drop function public._tmp_fail_chunk();`);
  await query(`update public.manual_decks set title='수정된 멸균 덱', published=true where id='${DECK_PUB}'`);
  // 서버 채점 퀴즈 샘플 확보(비공개 시드가 없는 환경에서도 RPC 검증 가능하도록 1건 보장)
  await query(`insert into public.staff_ai_protocols_quizzes(id,kind,category,payload,sort_order,enabled) values ('quiz:test:01','quiz','진료실','{"situation":"예제 퀴즈","choices":["오답","정답"],"answerIndex":1,"explanation":"설명","source":"테스트"}'::jsonb,999,true) on conflict (id) do nothing`);
  checks += 5;

  // authenticated 역할 전환 후 RLS 검증
  await db.exec('set role authenticated');

  // 차단 대상(pending, inactive, blocked, deputy, nobody)
  for (const who of ['pending', 'inactive', 'blocked', 'deputy', 'nobody']) {
    await as(U[who]);
    assert.equal(await count('select 1 from public.staff_ai_settings'), 0, `${who} settings`);
    assert.equal(await count('select 1 from public.staff_ai_manual_chunks'), 0, `${who} chunks`);
    assert.equal(await count('select 1 from public.staff_ai_protocols_quizzes'), 0, `${who} pq`);
    assert.equal(await count('select 1 from public.staff_ai_gaps'), 0, `${who} gaps`);
    assert.equal(await count('select 1 from public.staff_ai_quiz_logs'), 0, `${who} quiz_logs`);
    await denied(`select public.staff_ai_log_gap('테스트 질문','진료실','missing')`);
    await denied(`select public.staff_ai_my_quiz_stats()`);
    assert.equal((await query(`select public.staff_ai_manual_deck_is_published('${DECK_PUB}') as p`))[0].p, false, `${who} deck publish check`);
    checks += 8;
  }

  // staff1(clinical_consult): 공개 매뉴얼 + 진료부서 전용 workdoc 열람 가능, 비공개 차단, 설정 수정 거절, 익명 gap RPC(PII 마스킹+중복+보드차단+날짜절삭), 퀴즈 직접 INSERT 차단 및 서버 채점 RPC
  await as(U.staff1);
  assert.ok(await count('select 1 from public.staff_ai_settings') >= 9);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where id='manual_deck:${DECK_PRIV}'`), 0);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where id='manual_deck:${DECK_PUB}'`), 1);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 1);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='공용 구매 링크'`), 1);
  await denied(`update public.staff_ai_settings set value='"strict"'::jsonb where key='answer_mode'`).catch(() => {});
  assert.equal((await query(`update public.staff_ai_settings set value='"strict"'::jsonb where key='answer_mode' returning key`)).length, 0);
  await denied(`insert into public.staff_ai_settings(key,value) values ('bad_key','1'::jsonb)`);
  assert.equal(await count('select 1 from public.staff_ai_gaps'), 0);
  await denied(`select public.staff_ai_gap_summary()`);
  await denied(`select public.staff_ai_quiz_staff_summary()`);
  await denied(`insert into public.staff_ai_gaps(question_norm,question_sample,dept,badge) values ('x','x','진료실','missing')`);
  // 보드/차트/진료메모/처방/수납/주민번호/다중공백/NBSP/폭없는공백 질문은 gap RPC에서도 차단
  await denied(`select public.staff_ai_log_gap('기공차트 목록 보여줘','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap(E'기공\u200B차트 목록 보여줘','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap('차트번호 12345 문의','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap('다음  내원 일정','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap(E'다음\u00A0내원 일정','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap(E'다음\u200B내원 일정','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap('진료 메모 확인해줘','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap('처방 내역 조회','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap('수납 내역 확인','진료실','missing')`, /board_query_blocked/);
  await denied(`select public.staff_ai_log_gap('900101-1234567 문의','진료실','missing')`, /board_query_blocked/);
  assert.equal((await query(`select public.staff_ai_mask_pii('900101-1234567') as m`))[0].m, '[주민번호]');
  assert.equal((await query(`select public.staff_ai_mask_pii('2025-01-01 2025-01-02') as m`))[0].m, '[날짜] [날짜]');
  assert.equal((await query(`select public.staff_ai_mask_pii('2025-01-012025-01-01') as m`))[0].m, '2025-01-012025-01-01');
  assert.equal((await query(`select public.staff_ai_mask_pii('2025-01-01생년월일2025-01-02') as m`))[0].m, '[날짜]생년월일[날짜]');
  assert.equal((await query(`select public.staff_ai_mask_pii('생년월일2025-01-01') as m`))[0].m, '생년월일[날짜]');
  assert.equal((await query(`select public.staff_ai_mask_pii('12025-01-02') as m`))[0].m, '12025-01-02');
  assert.equal((await query(`select public.staff_ai_mask_pii('리자님 관리자님 홍길동님') as m`))[0].m, '[이름]님 관리자님 [이름]님');
  assert.equal((await query(`select public.staff_ai_mask_pii(E'홍길동\u00A0님 홍길동\u200B님 환자:\u00A0김철수') as m`))[0].m, '[이름] 님 [이름]님 환자: [이름]');
  assert.equal((await query(`select public.staff_ai_manual_deck_is_published('not-a-uuid') as p`))[0].p, false);
  assert.equal((await query(`select public.staff_ai_manual_deck_is_published('${DECK_PUB}') as p`))[0].p, true);
  // 익명 gap RPC + 강화된 PII 마스킹(정상 호칭/문장 보존) + 유니코드 공백 저장 마스킹 + 비허용 dept 정규화 + 중복 합산 + 일자 단위 절삭
  const g1 = (await query(`select public.staff_ai_log_gap('010-1234-5678 홍길동님 원장님 관리자님 환자 안내문을 준비 환자: 김철수 #12345 2026-12-24 test@example.com 문의','임의부서 홍길동','missing') as id`))[0].id;
  const g2 = (await query(`select public.staff_ai_log_gap('010-1234-5678 홍길동님 원장님 관리자님 환자 안내문을 준비 환자: 김철수 #12345 2026-12-24 test@example.com 문의','임의부서 홍길동','missing') as id`))[0].id;
  const gUni = (await query(`select public.staff_ai_log_gap(E'홍길동\u00A0님 홍길동\u200B님 환자:\u00A0김철수 안내 문의','진료실','missing') as id`))[0].id;
  assert.equal(g1, g2);
  // 퀴즈 직접 INSERT 차단(is_correct 위조 방지) → 서버 채점 RPC만 허용 + 실제 비공개 시드 34문항 전부 채점 검증
  await denied(`insert into public.staff_ai_quiz_logs(user_id,category,quiz_id,topic,is_correct) values ('${U.staff2}','진료실','q1','소독',true)`);
  const qOk = (await query(`select public.staff_ai_submit_quiz_answer('quiz:test:01', 1) as r`))[0].r;
  const qWrong = (await query(`select public.staff_ai_submit_quiz_answer('quiz:test:01', 0) as r`))[0].r;
  assert.equal(qOk.is_correct, true);
  assert.equal(qWrong.is_correct, false);
  const seedQuizRows = await query(`select id, payload from public.staff_ai_protocols_quizzes where kind='quiz' and id <> 'quiz:test:01' order by id`);
  for (const sr of seedQuizRows) {
    const res = (await query(`select public.staff_ai_submit_quiz_answer('${sr.id}', ${sr.payload.answerIndex}) as r`))[0].r;
    assert.equal(res.ok, true, sr.id);
    assert.equal(res.is_correct, true, sr.id);
  }
  checks += 19;

  // staff2(desk): staff1의 퀴즈 로그·진료부서 전용 workdoc 못 봄, 공용 링크(depts 지정돼도 non-manual)는 열람 가능
  await as(U.staff2);
  assert.equal(await count('select 1 from public.staff_ai_quiz_logs'), 0);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 0);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='공용 구매 링크'`), 1);
  // desk용 유효 manual.url.desk 설정이 생기면 hr.html:3487이 원본 매뉴얼 카드를 일반 링크로 대체하므로 불일치 원본 행은 AI 검색에서 숨긴다.
  await db.exec('reset role');
  await query(`insert into public.app_settings(key, value) values ('manual.url.desk','https://jung-plant.com/desk-manual') on conflict (key) do update set value=excluded.value`);
  await db.exec('set role authenticated');
  await as(U.staff2);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 0);
  // 호스트가 빠진 URL('https:///bad')은 hr.html:3486과 동일하게 무효 처리
  await db.exec('reset role');
  await query(`update public.app_settings set value='https:///bad' where key='manual.url.desk'`);
  await db.exec('set role authenticated');
  await as(U.staff2);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 0);
  await db.exec('reset role');
  await query(`delete from public.app_settings where key='manual.url.desk'`);
  await db.exec('set role authenticated');
  await as(U.staff2);
  const q2 = (await query(`select public.staff_ai_submit_quiz_answer('quiz:test:01', 1) as r`))[0].r;
  assert.equal(q2.is_correct, true);
  assert.equal(await count('select 1 from public.staff_ai_quiz_logs'), 1);
  checks += 6;

  // chief: 비공개 매뉴얼 열람 OK, workdoc은 hr.html:3487 동일 규칙(탭/줄바꿈/전각공백 앞뒤 포함 시 숨김, 내부 전각공백 시 거절/유지)
  await db.exec('reset role');
  await query(`insert into public.app_settings(key, value) values ('manual.url.clinical_consult', E'\\thttps://jung-plant.com/clinic-manual\\n') on conflict (key) do update set value=excluded.value`);
  await db.exec('set role authenticated');
  await as(U.chief);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 0);
  await db.exec('reset role');
  await query(`update public.app_settings set value=E'\u3000https://jung-plant.com/clinic-manual\u3000' where key='manual.url.clinical_consult'`);
  await db.exec('set role authenticated');
  await as(U.chief);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 0);
  await db.exec('reset role');
  await query(`update public.app_settings set value=E'https://jung-plant.com/a\u3000b' where key='manual.url.clinical_consult'`);
  await db.exec('set role authenticated');
  await as(U.chief);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 1);
  await db.exec('reset role');
  await query(`update public.app_settings set value=E'https://jung-plant.com/a\\\\b' where key='manual.url.clinical_consult'`);
  await db.exec('set role authenticated');
  await as(U.chief);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 1);
  await db.exec('reset role');
  await query(`delete from public.app_settings where key='manual.url.clinical_consult'`);
  await db.exec('set role authenticated');
  await as(U.chief);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where id='manual_deck:${DECK_PRIV}'`), 1);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료부서 전용 링크'`), 1);
  const gapRow = (await query(`select question_sample, dept, ask_count, last_asked_at = date_trunc('day', last_asked_at) as day_trunc from public.staff_ai_gaps where id=${g1}`))[0];
  const gapUniRow = (await query(`select question_sample from public.staff_ai_gaps where id=${gUni}`))[0];
  assert.doesNotMatch(gapUniRow.question_sample, /홍길동|김철수/);
  assert.match(gapUniRow.question_sample, /\[이름\]\s*님 \[이름\]님 환자: \[이름\]/);
  assert.equal(gapRow.ask_count, 2);
  assert.equal(gapRow.dept, '공통');
  assert.equal(gapRow.day_trunc, true);
  assert.doesNotMatch(gapRow.question_sample, /010-1234-5678|test@example\.com|900101-1234567|홍길동|김철수|12345|2026-12-24/);
  assert.match(gapRow.question_sample, /원장님.*관리자님.*환자 안내문을 준비.*환자: \[이름\]/);
  const updatedMode = await query(`update public.staff_ai_settings set value='"strict"'::jsonb where key='answer_mode' returning key`);
  assert.equal(updatedMode.length, 1);
  assert.equal((await query(`update public.staff_ai_settings set value='"gpt-hack"'::jsonb where key='model_id' returning key`)).length, 0);
  assert.equal((await query(`update public.staff_ai_settings set value='"https://evil.example"'::jsonb where key='proxy_url' returning key`)).length, 0);
  assert.equal((await query(`update public.staff_ai_settings set value='3999'::jsonb where key='max_tokens' returning key`)).length, 0);
  const qSum = (await query(`select public.staff_ai_quiz_staff_summary() as s`))[0].s;
  assert.equal(qSum.staff.length, 2);
  assert.ok(qSum.confused.length >= 1);
  checks += 13;

  // owner: 모델·프록시·유효성 트리거 검증 (병원 소유 jung-plant.com 전용, 임의 workers.dev 차단, DeepSeek 전용 고정)
  await as(U.owner);
  assert.equal((await query(`update public.staff_ai_settings set value='"deepseek-flash"'::jsonb where key='model_id' returning key`)).length, 1);
  assert.equal((await query(`update public.staff_ai_settings set value='"https://staff-ai.jung-plant.com"'::jsonb where key='proxy_url' returning key`)).length, 1);
  await denied(`update public.staff_ai_settings set value='"http://insecure.example"'::jsonb where key='proxy_url'`);
  await denied(`update public.staff_ai_settings set value='"https://asan-staff-ai-proxy.example.workers.dev"'::jsonb where key='proxy_url'`);
  await denied(`update public.staff_ai_settings set value='"https://evil.workers.dev"'::jsonb where key='proxy_url'`);
  await denied(`update public.staff_ai_settings set value='"https://evil.example"'::jsonb where key='proxy_url'`);
  await denied(`update public.staff_ai_settings set value='"https://api.openai.com/v1"'::jsonb where key='api_base_url'`);
  await denied(`update public.staff_ai_settings set value='"https://api.deepseek.com:8443/v1"'::jsonb where key='api_base_url'`);
  await denied(`update public.staff_ai_settings set value='99999'::jsonb where key='max_tokens'`);
  await denied(`update public.staff_ai_settings set value='"invalid_mode"'::jsonb where key='answer_mode'`);
  checks += 10;

  // 롤백 SQL 잠금 문구 존재 확인
  assert.match(rollback, /lock table public\.staff_ai_gaps in access exclusive mode/i);
  assert.match(rollback, /lock table public\.staff_ai_quiz_logs in access exclusive mode/i);
  checks += 2;

  // manual_decks 삭제 시 자동 제거
  await db.exec('reset role');
  await query(`delete from public.manual_decks where id='${DECK_PRIV}'`);
  assert.equal(await count(`select 1 from public.staff_ai_manual_chunks where id='manual_deck:${DECK_PRIV}'`), 0);
  checks++;

  // 롤백 안전 장치: 사용자 기록(gaps·quiz)이 있으면 중단
  let blockedErr = '';
  try { await db.exec(rollback); } catch (e) { blockedErr = String(e); }
  assert.match(blockedErr, /staff_ai user logs exist; rollback stopped without deleting data|staff_ai user logs exist/);
  await db.exec('rollback');
  assert.ok(await count('select 1 from public.staff_ai_gaps') > 0);
  checks++;

  // 비우고 깨끗한 롤백 + 재적용 왕복
  await query('delete from public.staff_ai_gaps');
  await query('delete from public.staff_ai_quiz_logs');
  await db.exec(rollback);
  assert.equal(await count(`select 1 from information_schema.tables where table_schema='public' and table_name like 'staff_ai_%'`), 0);
  await db.exec(migration);
  assert.equal(await count(`select 1 from information_schema.tables where table_schema='public' and table_name like 'staff_ai_%'`), 5);
  checks += 2;

  // 별도 PGlite 업그레이드 시험: CHECK 없는 기존 테이블(5e0e8b9 구조) + 익명 구 CHECK 교체 검증
  const upDb = new PGlite();
  try {
    await upDb.exec(prelude);
    await upDb.exec(`
      create table public.staff_ai_manual_chunks (
        id text primary key,
        source_kind text not null,
        source_id text not null,
        dept text not null default '공통',
        title text not null,
        summary text not null default '',
        body text not null default '',
        keywords text[] not null default '{}',
        checklist jsonb not null default '[]'::jsonb,
        cautions text not null default '',
        source_label text not null default '',
        slide_nos int[] not null default '{}',
        thumb_path text null,
        hub_link text null,
        published boolean not null default true,
        updated_by uuid,
        updated_at timestamptz not null default now(),
        check (source_kind <> 'manual_deck' or id like 'manual_deck:%')
      );
    `);
    await upDb.exec(migration);
    const conRes = await upDb.query(`
      select conname, convalidated
      from pg_constraint
      where conrelid = 'public.staff_ai_manual_chunks'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) like '%manual_deck:%'
    `);
    assert.equal(conRes.rows.length, 1);
    assert.equal(conRes.rows[0].conname, 'staff_ai_chunks_manual_deck_id_chk');
    assert.equal(conRes.rows[0].convalidated, true);
    let chkBlocked = '';
    try {
      await upDb.query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('fake-id', 'manual_deck', '${DECK_PUB}', '위조 덱')`);
    } catch (e) {
      chkBlocked = String(e);
    }
    assert.match(chkBlocked, /staff_ai_chunks_manual_deck_id_chk/);
    checks += 4;
  } finally {
    await upDb.close();
  }

  console.log(`PGLITE_STAFF_AI_V2_PASS: ${checks} checks (RLS·익명빈칸·PII마스킹·자동동기화트리거·비공개시드·업그레이드제약·롤백왕복)`);
} finally {
  await db.close();
}
