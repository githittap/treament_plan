// 정플비서 노션 지식노트 DB 마이그레이션(db/staff_ai_notion_note_20261229.sql) PGlite 검증
// 검증 항목:
//   - 재적용 안전(idempotent) 및 익명 source_kind CHECK 교체(manual_deck 제약 보존)
//   - 6역할(owner, chief, manager, 일치 부서 staff, 타 부서 staff, deputy) x 4종 visibility_scope 매트릭스 SELECT 검증
//   - 특히 chief가 owner_only_private(published=true/false 모두) 못 읽음, staff가 manager_chief_only 못 읽음,
//     타 부서 staff/미배정 staff가 dept_only 못 읽음, 빈 allowed_depts/알 수 없는 부서 fail-closed 확인
//   - job_group/dept 정규화 매칭(기공팀↔기공실, 기타+desk↔데스크, 기타+sterilization_admin↔상담·운영) 확인
//   - published=false 차단 (owner/chief 예외 보존, 단 chief도 owner_only_private는 차단)
//   - 미승인·퇴사·차단·비로그인 전면 차단
//   - 기존 4종 source_kind(seed_manual, manual_deck, workdoc, slide_meta) 회귀 확인
//   - (source_kind, source_id) 부분 유니크 인덱스 중복 차단 + upsert 동작 + 타 source_kind 비영향 확인
//   - 롤백 안전 장치(notion_note 행 존재 시 중단) + 정리 후 깨끗한 원복 + 재적용 왕복 검증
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

const baseMigration = fs.readFileSync(path.resolve('db/staff_ai_assistant_v2_20261224.sql'), 'utf8');
const migration = fs.readFileSync(path.resolve('db/staff_ai_notion_note_20261229.sql'), 'utf8');
const rollback = fs.readFileSync(path.resolve('db/staff_ai_notion_note_20261229_rollback.sql'), 'utf8');
const writeGuardMigration = fs.readFileSync(path.resolve('db/staff_ai_notion_note_write_guard_20261229.sql'), 'utf8');
const writeGuardRollback = fs.readFileSync(path.resolve('db/staff_ai_notion_note_write_guard_20261229_rollback.sql'), 'utf8');
const mgrRwMigration = fs.readFileSync(path.resolve('db/staff_ai_notion_note_mgr_rw_20261229.sql'), 'utf8');
const mgrRwRollback = fs.readFileSync(path.resolve('db/staff_ai_notion_note_mgr_rw_20261229_rollback.sql'), 'utf8');
const auditMigration = fs.readFileSync(path.resolve('db/staff_ai_notion_note_audit_20261230.sql'), 'utf8');
const auditRollback = fs.readFileSync(path.resolve('db/staff_ai_notion_note_audit_20261230_rollback.sql'), 'utf8');

const U = {
  owner: '10000000-0000-4000-8000-000000000001',
  chief: '10000000-0000-4000-8000-000000000002',
  manager: '10000000-0000-4000-8000-000000000003',
  managerDesk: '10000000-0000-4000-8000-000000000004',
  staffClinic: '10000000-0000-4000-8000-000000000005',
  staffDesk: '10000000-0000-4000-8000-000000000006',
  staffLab: '10000000-0000-4000-8000-000000000007',
  staffOtherDesk: '10000000-0000-4000-8000-000000000008',
  staffAdmin: '10000000-0000-4000-8000-000000000009',
  staffNoDept: '10000000-0000-4000-8000-000000000010',
  deputy: '10000000-0000-4000-8000-000000000011',
  pending: '10000000-0000-4000-8000-000000000012',
  inactive: '10000000-0000-4000-8000-000000000013',
  blocked: '10000000-0000-4000-8000-000000000014',
  mgrInactive: '10000000-0000-4000-8000-000000000015',
  mgrBlocked: '10000000-0000-4000-8000-000000000016',
  mgrPending: '10000000-0000-4000-8000-000000000017',
  nobody: '10000000-0000-4000-8000-000000000099'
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
async function visibleIds(sourceFilter) {
  const rows = await query(`select id from public.staff_ai_manual_chunks where ${sourceFilter} order by id`);
  return rows.map(r => r.id);
}

let checks = 0;
try {
  await db.exec(prelude);
  await query(`insert into public.profiles values
    ('${U.owner}','정원장','owner',null,null,true,true,'활성'),
    ('${U.chief}','박실장','chief','진료실','clinical_consult',true,true,'활성'),
    ('${U.manager}','김매니저','manager','기타','sterilization_admin',true,true,'활성'),
    ('${U.managerDesk}','최매니저','manager','데스크','desk',true,true,'활성'),
    ('${U.staffClinic}','진료직원','staff','진료실','clinical_consult',true,true,'활성'),
    ('${U.staffDesk}','데스크직원','staff','데스크','desk',true,true,'활성'),
    ('${U.staffLab}','기공직원','staff','기공팀','lab',true,true,'활성'),
    ('${U.staffOtherDesk}','기타데스크','staff','기타','desk',true,true,'활성'),
    ('${U.staffAdmin}','기타행정','staff','기타','sterilization_admin',true,true,'활성'),
    ('${U.staffNoDept}','미배정직원','staff',null,null,true,true,'활성'),
    ('${U.deputy}','대리자','deputy','외부',null,true,true,'활성'),
    ('${U.pending}','미승인','staff','진료실','clinical_consult',true,false,'활성'),
    ('${U.inactive}','퇴사자','staff','진료실','clinical_consult',false,true,'활성'),
    ('${U.blocked}','차단자','staff','진료실','clinical_consult',true,true,'차단'),
    ('${U.mgrInactive}','퇴사매니저','manager','상담','sterilization_admin',false,true,'활성'),
    ('${U.mgrBlocked}','차단매니저','manager','상담','sterilization_admin',true,true,'차단'),
    ('${U.mgrPending}','미승인매니저','manager','상담','sterilization_admin',true,false,'활성')`);

  await query(`insert into public.manual_decks(id, title, category, deck, published) values
    ('${DECK_PUB}', '공개 매뉴얼 덱', '진료실', '{"meta":{"title":"공개"},"slides":[{"type":"statement","title":"안내","lines":[{"text":"본문"}]}]}'::jsonb, true),
    ('${DECK_PRIV}', '비공개 매뉴얼 덱', '기공실', '{"meta":{"title":"비공개"},"slides":[{"type":"statement","title":"초안","lines":[{"text":"비밀"}]}]}'::jsonb, false)`);
  await query(`insert into public.app_settings(key, value) values
    ('cards.work_materials', '[{"category":"진료실","title":"진료 전용 업무링크","description":"진료실 전용","depts":["진료실"],"manual":true,"url":"https://jung-plant.com/clinic"},{"category":"공통","title":"공용 업무링크","description":"전 직원","depts":[],"manual":false,"url":"https://jung-plant.com/common"}]')`);

  // 기반 v2 마이그레이션 적용 + 기존 4종 행 삽입
  await db.exec(baseMigration);
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, body, published) values
    ('seed:1', 'seed_manual', 's1', '기존 공개 시드', '본문', true),
    ('seed:2', 'seed_manual', 's1', '기존 비공개 시드(동일 source_id 허용)', '비밀', false),
    ('slide:1', 'slide_meta', 'sl1', '기존 슬라이드 메타', '본문', true)`);

  // 신규 마이그레이션 + 쓰기 보강 마이그레이션 x2 (재적용 안전 검증)
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(writeGuardMigration);
  await db.exec(writeGuardMigration);
  checks++;

  // 기본값 안전장치 트리거 검증 (컬럼 default 없음 + 누락 시 notion_note=owner_only_private, 그 외=public_all)
  const visCol = (await query(`select column_default, is_nullable from information_schema.columns where table_schema='public' and table_name='staff_ai_manual_chunks' and column_name='visibility_scope'`))[0];
  assert.equal(visCol.column_default, null);
  assert.equal(visCol.is_nullable, 'NO');
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('notion_note:def_priv', 'notion_note', 'p-def-priv', '누락 기본값 노트')`);
  assert.equal((await query(`select visibility_scope from public.staff_ai_manual_chunks where id='notion_note:def_priv'`))[0].visibility_scope, 'owner_only_private');
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope) values ('notion_note:def_pub', 'notion_note', 'p-def-pub', '명시 공개 노트', 'public_all')`);
  assert.equal((await query(`select visibility_scope from public.staff_ai_manual_chunks where id='notion_note:def_pub'`))[0].visibility_scope, 'public_all');
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('seed:def_pub', 'seed_manual', 's-def', '누락 기본값 시드')`);
  assert.equal((await query(`select visibility_scope from public.staff_ai_manual_chunks where id='seed:def_pub'`))[0].visibility_scope, 'public_all');
  // 기존 동기화 트리거(manual_decks / app_settings workdocs) 정상 동작 + public_all 확인
  const DECK_TRIG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  await query(`insert into public.manual_decks(id, title, category, deck, published) values ('${DECK_TRIG}', '동기화 시험 덱', '진료실', '{"meta":{"title":"동기화"},"slides":[]}'::jsonb, true)`);
  assert.equal((await query(`select visibility_scope from public.staff_ai_manual_chunks where id='manual_deck:${DECK_TRIG}'`))[0].visibility_scope, 'public_all');
  await query(`update public.app_settings set value = value where key = 'cards.work_materials'`);
  const workdocScopes = await query(`select distinct visibility_scope from public.staff_ai_manual_chunks where source_kind='workdoc'`);
  assert.deepEqual(workdocScopes.map(r => r.visibility_scope), ['public_all']);
  // UPDATE로 NULL 넣기 차단
  let nullErr = '';
  try { await query(`update public.staff_ai_manual_chunks set visibility_scope = null where id='seed:def_pub'`); } catch (e) { nullErr = String(e); }
  assert.match(nullErr, /null value in column "visibility_scope"|violates not-null constraint/i);
  await query(`delete from public.staff_ai_manual_chunks where id in ('notion_note:def_priv', 'notion_note:def_pub', 'seed:def_pub')`);
  await query(`delete from public.manual_decks where id = '${DECK_TRIG}'`);
  checks += 7;

  // 기존 행 visibility_scope 기본값 확인 + 제약 검증
  const baseRows = await query(`select id, source_kind, visibility_scope from public.staff_ai_manual_chunks where source_kind <> 'notion_note' order by id`);
  assert.ok(baseRows.length >= 6);
  assert.ok(baseRows.every(r => r.visibility_scope === 'public_all'));
  const conNames = (await query(`select conname from pg_constraint where conrelid='public.staff_ai_manual_chunks'::regclass and contype='c' order by conname`)).map(r => r.conname);
  assert.ok(conNames.includes('staff_ai_chunks_manual_deck_id_chk'), 'manual_deck 제약 보존 필수');
  assert.ok(conNames.includes('staff_ai_manual_chunks_source_kind_check'));
  assert.ok(conNames.includes('staff_ai_chunks_visibility_scope_chk'));
  checks += 4;

  // 잘못된 source_kind / visibility_scope 차단
  let badKindErr = '';
  try { await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('bad:1', 'unknown_kind', 'x', 'bad')`); } catch (e) { badKindErr = String(e); }
  assert.match(badKindErr, /staff_ai_manual_chunks_source_kind_check/);
  let badScopeErr = '';
  try { await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope) values ('nn:bad', 'notion_note', 'bad', 'bad', 'everyone')`); } catch (e) { badScopeErr = String(e); }
  assert.match(badScopeErr, /staff_ai_chunks_visibility_scope_chk/);
  checks += 2;

  // notion_note 테스트 행 삽입 (4종 scope + published true/false + 복수/개별/빈/미지 부서)
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, dept, title, body, allowed_depts, visibility_scope, published) values
    ('notion_note:pub',         'notion_note', 'p-pub',         '공통',      '전직원 공개 노트',      '공개 본문', '{}',                          'public_all',         true),
    ('notion_note:pub_unpub',   'notion_note', 'p-pub-unpub',   '공통',      '전직원 미게시 노트',    '초안',      '{}',                          'public_all',         false),
    ('notion_note:dept_cli',    'notion_note', 'p-dept-cli',    '진료실',    '진료실 전용 노트',      '체어',      ARRAY['진료실'],               'dept_only',          true),
    ('notion_note:dept_desk',   'notion_note', 'p-dept-desk',   '데스크',    '데스크 전용 노트',      '수납',      ARRAY['데스크'],               'dept_only',          true),
    ('notion_note:dept_multi',  'notion_note', 'p-dept-multi',  '진료실',    '진료실+기공실 노트',    '협업',      ARRAY['진료실','기공실'],      'dept_only',          true),
    ('notion_note:dept_ops',    'notion_note', 'p-dept-ops',    '상담·운영', '상담·운영 전용 노트',   '행정',      ARRAY['상담·운영'],            'dept_only',          true),
    ('notion_note:dept_hr',     'notion_note', 'p-dept-hr',     '인사·규정', '인사·규정 전용 노트',   '규정',      ARRAY['인사·규정'],            'dept_only',          true),
    ('notion_note:dept_empty',  'notion_note', 'p-dept-empty',  '공통',      '빈 부서 fail-closed',   '차단',      '{}',                          'dept_only',          true),
    ('notion_note:dept_unk',    'notion_note', 'p-dept-unk',    '공통',      '미지 부서 fail-closed', '차단',      ARRAY['알수없는부서'],         'dept_only',          true),
    ('notion_note:dept_unpub',  'notion_note', 'p-dept-unpub',  '진료실',    '진료실 미게시 노트',    '초안',      ARRAY['진료실'],               'dept_only',          false),
    ('notion_note:mgr',         'notion_note', 'p-mgr',         '인사·규정', '원장·실장 노트',        '경영',      '{}',                          'manager_chief_only', true),
    ('notion_note:mgr_unpub',   'notion_note', 'p-mgr-unpub',   '인사·규정', '원장·실장 미게시 노트', '초안',      '{}',                          'manager_chief_only', false),
    ('notion_note:owner_pub',   'notion_note', 'p-owner-pub',   '공통',      '원장 전용(pub=true)',   '비밀1',     '{}',                          'owner_only_private', true),
    ('notion_note:owner_unpub', 'notion_note', 'p-owner-unpub', '공통',      '원장 전용(pub=false)',  '비밀2',     '{}',                          'owner_only_private', false)`);
  checks++;

  // 부분 유니크 인덱스 검증: notion_note 중복 source_id 차단 + upsert 성공
  let dupErr = '';
  try {
    await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope) values ('notion_note:pub-dup', 'notion_note', 'p-pub', '중복 테스트', 'owner_only_private')`);
  } catch (e) { dupErr = String(e); }
  assert.match(dupErr, /staff_ai_chunks_notion_source_uniq/);
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope, published)
    values ('notion_note:pub', 'notion_note', 'p-pub', '전직원 공개 노트(갱신)', 'public_all', true)
    on conflict (source_kind, source_id) where source_kind = 'notion_note'
    do update set title = excluded.title`);
  assert.equal((await query(`select title from public.staff_ai_manual_chunks where source_kind='notion_note' and source_id='p-pub'`))[0].title, '전직원 공개 노트(갱신)');
  checks += 2;

  // authenticated 전환 후 6역할+세부 케이스 × 4종 visibility_scope 매트릭스 검증
  await db.exec('set role authenticated');

  const matrix = [
    // 1. owner: 14건 전체
    ['owner', [
      'notion_note:dept_cli', 'notion_note:dept_desk', 'notion_note:dept_empty', 'notion_note:dept_hr',
      'notion_note:dept_multi', 'notion_note:dept_ops', 'notion_note:dept_unk', 'notion_note:dept_unpub',
      'notion_note:mgr', 'notion_note:mgr_unpub', 'notion_note:owner_pub', 'notion_note:owner_unpub',
      'notion_note:pub', 'notion_note:pub_unpub'
    ]],
    // 2. chief: owner_only_private 2건(pub=true/false) 반드시 차단! 나머지 12건 허용
    ['chief', [
      'notion_note:dept_cli', 'notion_note:dept_desk', 'notion_note:dept_empty', 'notion_note:dept_hr',
      'notion_note:dept_multi', 'notion_note:dept_ops', 'notion_note:dept_unk', 'notion_note:dept_unpub',
      'notion_note:mgr', 'notion_note:mgr_unpub',
      'notion_note:pub', 'notion_note:pub_unpub'
    ]],
    // 3. manager(기타+sterilization_admin): public_all(pub) + manager_chief_only(pub) + 상담·운영(pub)
    ['manager', ['notion_note:dept_ops', 'notion_note:mgr', 'notion_note:pub']],
    // 4. manager(데스크+desk): public_all(pub) + manager_chief_only(pub) + 데스크(pub)
    ['managerDesk', ['notion_note:dept_desk', 'notion_note:mgr', 'notion_note:pub']],
    // 5. staff(진료실+clinical_consult): public_all(pub) + 진료실 + 진료실+기공실
    ['staffClinic', ['notion_note:dept_cli', 'notion_note:dept_multi', 'notion_note:pub']],
    // 6. staff(데스크+desk): public_all(pub) + 데스크
    ['staffDesk', ['notion_note:dept_desk', 'notion_note:pub']],
    // 7. staff(기공팀+lab): 기공실 매핑 -> 진료실+기공실
    ['staffLab', ['notion_note:dept_multi', 'notion_note:pub']],
    // 8. staff(기타+desk): job_group 매핑 -> 데스크
    ['staffOtherDesk', ['notion_note:dept_desk', 'notion_note:pub']],
    // 9. staff(기타+sterilization_admin): job_group 매핑 -> 상담·운영
    ['staffAdmin', ['notion_note:dept_ops', 'notion_note:pub']],
    // 10. staff(미배정): public_all(pub)만
    ['staffNoDept', ['notion_note:pub']],
    // 11. deputy / pending / inactive / blocked / nobody: 전면 0건
    ['deputy', []],
    ['pending', []],
    ['inactive', []],
    ['blocked', []],
    ['nobody', []]
  ];

  for (const [who, expected] of matrix) {
    await as(U[who]);
    const actual = await visibleIds(`source_kind = 'notion_note'`);
    assert.deepEqual(actual, expected, `${who} notion_note RLS mismatch`);
    checks++;
  }

  // 기존 4종 source_kind 회귀 검증
  await as(U.staffClinic);
  const clinicLegacy = await visibleIds(`source_kind <> 'notion_note'`);
  assert.ok(clinicLegacy.includes(`manual_deck:${DECK_PUB}`));
  assert.ok(!clinicLegacy.includes(`manual_deck:${DECK_PRIV}`));
  assert.ok(clinicLegacy.includes('seed:1'));
  assert.ok(!clinicLegacy.includes('seed:2'));
  assert.ok(clinicLegacy.includes('slide:1'));
  assert.ok((await query(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료 전용 업무링크'`)).length === 1);
  assert.ok((await query(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='공용 업무링크'`)).length === 1);
  await as(U.staffDesk);
  assert.ok((await query(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='진료 전용 업무링크'`)).length === 0);
  assert.ok((await query(`select 1 from public.staff_ai_manual_chunks where source_kind='workdoc' and title='공용 업무링크'`)).length === 1);
  await as(U.chief);
  const chiefLegacy = await visibleIds(`source_kind <> 'notion_note'`);
  assert.ok(chiefLegacy.includes(`manual_deck:${DECK_PRIV}`));
  assert.ok(chiefLegacy.includes('seed:2'));
  await as(U.deputy);
  assert.equal((await visibleIds(`true`)).length, 0);
  checks += 4;

  // 쓰기 RLS 검증 (insert / update / delete)
  // 1) chief: owner_only_private 삽입(명시/생략)·수정(진입/이탈)·삭제 모두 차단, 일반 행은 허용
  await as(U.chief);
  let chiefInsErr = '';
  try {
    await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope) values ('notion_note:chief_priv', 'notion_note', 'p-chief-priv', '위조 비밀', 'owner_only_private')`);
  } catch (e) { chiefInsErr = String(e); }
  assert.match(chiefInsErr, /row-level security/i);
  let chiefOmitErr = '';
  try {
    await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('notion_note:chief_omit', 'notion_note', 'p-chief-omit', '생략 위조')`);
  } catch (e) { chiefOmitErr = String(e); }
  assert.match(chiefOmitErr, /row-level security/i);
  assert.equal((await query(`update public.staff_ai_manual_chunks set title='변조시도' where id='notion_note:owner_pub' returning id`)).length, 0);
  let chiefEscErr = '';
  try {
    await query(`update public.staff_ai_manual_chunks set visibility_scope='owner_only_private' where id='notion_note:pub'`);
  } catch (e) { chiefEscErr = String(e); }
  assert.match(chiefEscErr, /row-level security/i);
  // chief가 무조건 DELETE해도 owner_only_private는 잔존해야 함
  await query(`delete from public.staff_ai_manual_chunks where source_kind = 'notion_note' and id in ('notion_note:owner_pub', 'notion_note:owner_unpub')`);
  await db.exec('reset role');
  assert.equal((await query(`select count(*)::int n from public.staff_ai_manual_chunks where id in ('notion_note:owner_pub', 'notion_note:owner_unpub')`))[0].n, 2);
  // chief 일반 쓰기(seed_manual 및 public_all notion_note) 허용
  await db.exec('set role authenticated');
  await as(U.chief);
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('seed:chief_ok', 'seed_manual', 's-chief', '실장 시드')`);
  await query(`update public.staff_ai_manual_chunks set title='실장 시드 수정' where id='seed:chief_ok'`);
  await query(`delete from public.staff_ai_manual_chunks where id='seed:chief_ok'`);
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope) values ('notion_note:chief_pub_ok', 'notion_note', 'p-chief-pub-ok', '실장 공개노트', 'public_all')`);
  await query(`update public.staff_ai_manual_chunks set title='실장 공개노트 수정' where id='notion_note:chief_pub_ok'`);
  await query(`delete from public.staff_ai_manual_chunks where id='notion_note:chief_pub_ok'`);
  checks += 7;

  // 2) owner: owner_only_private notion_note(생략 포함) 삽입·수정·삭제 모두 허용
  await as(U.owner);
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('notion_note:owner_crud', 'notion_note', 'p-owner-crud', '원장CRUD')`);
  assert.equal((await query(`select visibility_scope from public.staff_ai_manual_chunks where id='notion_note:owner_crud'`))[0].visibility_scope, 'owner_only_private');
  await query(`update public.staff_ai_manual_chunks set title='원장CRUD수정' where id='notion_note:owner_crud'`);
  await query(`delete from public.staff_ai_manual_chunks where id='notion_note:owner_crud'`);
  checks += 2;

  // 3) manager, staffClinic, deputy: 쓰기 전면 차단
  for (const who of ['manager', 'staffClinic', 'deputy']) {
    await as(U[who]);
    let wErr = '';
    try {
      await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope) values ('notion_note:deny_${who}', 'notion_note', 'p-deny-${who}', '차단', 'public_all')`);
    } catch (e) { wErr = String(e); }
    assert.match(wErr, /row-level security/i, `${who} INSERT 차단 실패`);
    assert.equal((await query(`update public.staff_ai_manual_chunks set title='해킹' where id='notion_note:pub' returning id`)).length, 0);
    assert.equal((await query(`delete from public.staff_ai_manual_chunks where id='notion_note:pub' returning id`)).length, 0);
  }
  checks += 3;

  // ── 2단계(mgr_rw): 실장·매니저 notion_note 읽기·편집 확대 적용 전 정책 스냅샷 저장 ──
  await db.exec('reset role');
  const preMgrPolicies = await query(`select policyname, cmd, permissive, roles::text, qual, with_check from pg_policies where schemaname='public' and tablename='staff_ai_manual_chunks' order by cmd, policyname`);
  await db.exec(mgrRwMigration);
  await db.exec(mgrRwMigration); // idempotent 재적용 검증
  checks++;

  // 트리거 및 컬럼 default 무변경 유지 확인
  const visColMgr = (await query(`select column_default, is_nullable from information_schema.columns where table_schema='public' and table_name='staff_ai_manual_chunks' and column_name='visibility_scope'`))[0];
  assert.equal(visColMgr.column_default, null);
  assert.equal(visColMgr.is_nullable, 'NO');
  const trigNamesMgr = (await query(`select tgname from pg_trigger where tgrelid='public.staff_ai_manual_chunks'::regclass and not tgisinternal order by tgname`)).map(r => r.tgname);
  assert.ok(trigNamesMgr.includes('staff_ai_chunks_visibility_default'));
  checks += 2;

  const ALL_NOTION_IDS = [
    'notion_note:dept_cli', 'notion_note:dept_desk', 'notion_note:dept_empty', 'notion_note:dept_hr',
    'notion_note:dept_multi', 'notion_note:dept_ops', 'notion_note:dept_unk', 'notion_note:dept_unpub',
    'notion_note:mgr', 'notion_note:mgr_unpub', 'notion_note:owner_pub', 'notion_note:owner_unpub',
    'notion_note:pub', 'notion_note:pub_unpub'
  ];

  await db.exec('set role authenticated');
  const mgrMatrix = [
    // owner, chief, manager 2명 모두 4종 scope + published true/false 14건 전체 조회 허용
    ['owner', ALL_NOTION_IDS],
    ['chief', ALL_NOTION_IDS],
    ['manager', ALL_NOTION_IDS],
    ['managerDesk', ALL_NOTION_IDS],
    // staff 기존 경계 100% 보존
    ['staffClinic', ['notion_note:dept_cli', 'notion_note:dept_multi', 'notion_note:pub']],
    ['staffDesk', ['notion_note:dept_desk', 'notion_note:pub']],
    ['staffLab', ['notion_note:dept_multi', 'notion_note:pub']],
    ['staffOtherDesk', ['notion_note:dept_desk', 'notion_note:pub']],
    ['staffAdmin', ['notion_note:dept_ops', 'notion_note:pub']],
    ['staffNoDept', ['notion_note:pub']],
    // deputy·미승인·퇴사·차단(일반 및 매니저 모두) 전면 차단
    ['deputy', []],
    ['pending', []],
    ['inactive', []],
    ['blocked', []],
    ['mgrInactive', []],
    ['mgrBlocked', []],
    ['mgrPending', []],
    ['nobody', []]
  ];
  for (const [who, expected] of mgrMatrix) {
    await as(U[who]);
    assert.deepEqual(await visibleIds(`source_kind = 'notion_note'`), expected, `mgr_rw ${who} notion_note SELECT mismatch`);
    checks++;
  }

  // 비-notion_note SELECT 기존 경계 보존 (manager는 여전히 미발행 seed_manual/manual_deck 차단)
  await as(U.manager);
  const mgrLegacy = await visibleIds(`source_kind <> 'notion_note'`);
  assert.ok(mgrLegacy.includes('seed:1'));
  assert.ok(!mgrLegacy.includes('seed:2'), 'manager 비공개 seed_manual 차단 유지');
  assert.ok(mgrLegacy.includes(`manual_deck:${DECK_PUB}`));
  assert.ok(!mgrLegacy.includes(`manual_deck:${DECK_PRIV}`), 'manager 비공개 manual_deck 차단 유지');
  checks += 2;

  // owner / chief / manager: notion_note 4종 공개범위 INSERT(누락 기본값 포함)·UPDATE(진입/이탈)·DELETE 허용
  for (const who of ['owner', 'chief', 'manager']) {
    await as(U[who]);
    const idOmit = `notion_note:${who}_omit`;
    await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('${idOmit}', 'notion_note', 'p-${who}-omit', '${who} 생략 삽입')`);
    assert.equal((await query(`select visibility_scope from public.staff_ai_manual_chunks where id='${idOmit}'`))[0].visibility_scope, 'owner_only_private');
    await query(`update public.staff_ai_manual_chunks set title='${who} 수정', visibility_scope='public_all', published=true where id='${idOmit}'`);
    assert.equal((await query(`select visibility_scope from public.staff_ai_manual_chunks where id='${idOmit}'`))[0].visibility_scope, 'public_all');
    await query(`update public.staff_ai_manual_chunks set visibility_scope='owner_only_private', published=false where id='${idOmit}'`);
    assert.equal((await query(`select visibility_scope from public.staff_ai_manual_chunks where id='${idOmit}'`))[0].visibility_scope, 'owner_only_private');
    await query(`delete from public.staff_ai_manual_chunks where id='${idOmit}'`);
    assert.equal((await query(`select count(*)::int n from public.staff_ai_manual_chunks where id='${idOmit}'`))[0].n, 0);
    // 기존 원장 전용 행 편집 가능 여부 (내용 복원)
    const edited = await query(`update public.staff_ai_manual_chunks set title='${who}-편집확인' where id='notion_note:owner_pub' returning id`);
    assert.equal(edited.length, 1, `${who} owner_only_private UPDATE 허용`);
    await query(`update public.staff_ai_manual_chunks set title='원장 전용(pub=true)' where id='notion_note:owner_pub'`);
    checks += 5;
  }

  // manager: 비-notion_note INSERT/UPDATE/DELETE 및 source_kind 교차 변경 차단 유지!
  await as(U.manager);
  for (const [badId, badKind] of [['seed:mgr_bad', 'seed_manual'], ['slide:mgr_bad', 'slide_meta'], ['workdoc:mgr_bad', 'workdoc']]) {
    let e = '';
    try {
      await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('${badId}', '${badKind}', 'x-${badKind}', '차단')`);
    } catch (err) { e = String(err); }
    assert.match(e, /row-level security/i, `manager ${badKind} INSERT 차단 실패`);
  }
  assert.equal((await query(`update public.staff_ai_manual_chunks set title='변조' where id='seed:1' returning id`)).length, 0, 'manager seed_manual UPDATE 차단 실패');
  assert.equal((await query(`delete from public.staff_ai_manual_chunks where id='seed:1' returning id`)).length, 0, 'manager seed_manual DELETE 차단 실패');
  let crossKindErr = '';
  try {
    await query(`update public.staff_ai_manual_chunks set source_kind='seed_manual' where id='notion_note:pub'`);
  } catch (err) { crossKindErr = String(err); }
  assert.match(crossKindErr, /row-level security/i, 'manager source_kind 교차 변경 차단 실패');
  checks += 6;

  // chief: 비-notion_note 기존 쓰기 권한 보존
  await as(U.chief);
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('seed:chief_mgrrw', 'seed_manual', 's-chief-rw', '실장 시드')`);
  await query(`update public.staff_ai_manual_chunks set title='실장 시드2' where id='seed:chief_mgrrw'`);
  await query(`delete from public.staff_ai_manual_chunks where id='seed:chief_mgrrw'`);
  checks += 1;

  // staff / deputy / 비활성·미승인·차단 매니저: notion_note 쓰기 전면 차단
  for (const who of ['staffClinic', 'deputy', 'mgrInactive', 'mgrBlocked', 'mgrPending']) {
    await as(U[who]);
    let wErr = '';
    try {
      await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope) values ('notion_note:deny2_${who}', 'notion_note', 'p-deny2-${who}', '차단', 'public_all')`);
    } catch (e) { wErr = String(e); }
    assert.match(wErr, /row-level security/i, `mgr_rw ${who} INSERT 차단 실패`);
    assert.equal((await query(`update public.staff_ai_manual_chunks set title='해킹' where id='notion_note:pub' returning id`)).length, 0);
    assert.equal((await query(`delete from public.staff_ai_manual_chunks where id='notion_note:pub' returning id`)).length, 0);
    checks++;
  }

  // ── 3단계(audit): notion_note 변경 감사 로그 검증 ──
  await db.exec('reset role');
  await db.exec(auditMigration);
  await db.exec(auditMigration); // idempotent 재적용
  checks++;

  // anon 실행·조회 차단 검증
  await db.exec('set role anon');
  let anonAuditErr = '';
  try { await query(`select count(*) from public.staff_ai_chunks_audit`); } catch (e) { anonAuditErr = String(e); }
  assert.match(anonAuditErr, /permission denied/i, 'anon audit SELECT 차단');
  let anonFnErr = '';
  try { await query(`select public.staff_ai_chunks_audit_trg()`); } catch (e) { anonFnErr = String(e); }
  assert.match(anonFnErr, /permission denied/i, 'anon audit trigger fn 실행 차단');
  checks += 2;

  // authenticated: owner/chief/manager 변경 시 INSERT/UPDATE/DELETE 기록 + 비-notion_note 미기록 + 직접 쓰기 차단
  await db.exec('set role authenticated');
  await as(U.manager);
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope, published) values ('notion_note:aud_1', 'notion_note', 'p-aud-1', '감사 시험 초안', 'owner_only_private', false)`);
  await query(`update public.staff_ai_manual_chunks set title='감사 시험 공개', visibility_scope='public_all', published=true where id='notion_note:aud_1'`);
  await query(`delete from public.staff_ai_manual_chunks where id='notion_note:aud_1'`);
  // 직접 INSERT/UPDATE/DELETE 차단 (추가 전용 불변성)
  for (const who of ['owner', 'manager']) {
    await as(U[who]);
    let wAudErr = '';
    try { await query(`insert into public.staff_ai_chunks_audit(chunk_id, source_kind, source_id, action) values ('x', 'notion_note', 'x', 'INSERT')`); } catch (e) { wAudErr = String(e); }
    assert.match(wAudErr, /permission denied/i, `${who} audit 직접 INSERT 차단`);
    let uAudErr = '';
    try { await query(`update public.staff_ai_chunks_audit set action='DELETE'`); } catch (e) { uAudErr = String(e); }
    assert.match(uAudErr, /permission denied/i, `${who} audit 직접 UPDATE 차단`);
    let dAudErr = '';
    try { await query(`delete from public.staff_ai_chunks_audit`); } catch (e) { dAudErr = String(e); }
    assert.match(dAudErr, /permission denied/i, `${who} audit 직접 DELETE 차단`);
  }
  checks += 2;

  // 비-notion_note(seed_manual) 변경은 감사 로그에 기록되지 않아야 함
  await as(U.chief);
  await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('seed:aud_skip', 'seed_manual', 's-aud-skip', '감사 제외')`);
  await query(`delete from public.staff_ai_manual_chunks where id='seed:aud_skip'`);
  const mgrAudRows = await query(`select action, actor_id, old_visibility_scope, new_visibility_scope, old_published, new_published, old_title, new_title, (old_row is not null) has_old, (new_row is not null) has_new from public.staff_ai_chunks_audit where chunk_id='notion_note:aud_1' order by audit_id asc`);
  assert.equal(mgrAudRows.length, 3);
  assert.deepEqual(mgrAudRows.map(r => r.action), ['INSERT', 'UPDATE', 'DELETE']);
  assert.equal(mgrAudRows[0].actor_id, U.manager);
  assert.equal(mgrAudRows[0].old_visibility_scope, null);
  assert.equal(mgrAudRows[0].new_visibility_scope, 'owner_only_private');
  assert.equal(mgrAudRows[1].old_visibility_scope, 'owner_only_private');
  assert.equal(mgrAudRows[1].new_visibility_scope, 'public_all');
  assert.equal(mgrAudRows[1].old_published, false);
  assert.equal(mgrAudRows[1].new_published, true);
  assert.equal(mgrAudRows[2].old_title, '감사 시험 공개');
  assert.equal(mgrAudRows[2].new_title, null);
  assert.equal(mgrAudRows[2].has_old, true);
  assert.equal(mgrAudRows[2].has_new, false);
  assert.equal((await query(`select count(*)::int n from public.staff_ai_chunks_audit where chunk_id='seed:aud_skip'`))[0].n, 0);
  // owner/manager 조회 허용, staff/deputy/비활성·차단·미승인 조회 차단
  await as(U.owner);
  assert.equal((await query(`select count(*)::int n from public.staff_ai_chunks_audit where chunk_id='notion_note:aud_1'`))[0].n, 3);
  await as(U.manager);
  assert.equal((await query(`select count(*)::int n from public.staff_ai_chunks_audit where chunk_id='notion_note:aud_1'`))[0].n, 3);
  for (const who of ['staffClinic', 'deputy', 'mgrInactive', 'mgrBlocked', 'mgrPending', 'nobody']) {
    await as(U[who]);
    assert.equal((await query(`select count(*)::int n from public.staff_ai_chunks_audit`))[0].n, 0, `${who} audit SELECT 차단`);
  }
  checks += 6;

  // 감사 롤백 안전 장치: 기록 존재 시 중단 → force 플래그로 원복 → 재적용 왕복
  await db.exec('reset role');
  let auditRbBlockErr = '';
  try { await db.exec(auditRollback); } catch (e) { auditRbBlockErr = String(e); }
  assert.match(auditRbBlockErr, /staff_ai_chunks_audit rows exist/);
  await db.exec('rollback');
  assert.equal((await query(`select count(*)::int n from public.staff_ai_chunks_audit`))[0].n, 3);
  await query(`begin`);
  await query(`select set_config('app.force_staff_ai_notion_audit_rollback', 'true', true)`);
  await db.exec(auditRollback.replace(/^\s*begin;\s*/i, '').replace(/\s*commit;\s*$/i, ''));
  await query(`commit`);
  assert.equal((await query(`select to_regclass('public.staff_ai_chunks_audit') as r`))[0].r, null);
  assert.equal((await query(`select count(*)::int n from pg_trigger where tgrelid='public.staff_ai_manual_chunks'::regclass and tgname='staff_ai_chunks_audit_after'`))[0].n, 0);
  await db.exec(auditMigration);
  assert.ok((await query(`select to_regclass('public.staff_ai_chunks_audit') as r`))[0].r !== null);
  // 이후 기존 mgr_rw 롤백 검증 진행 전 audit 객체 깨끗이 정리
  await db.exec(auditRollback);
  checks += 4;

  // mgr_rw 롤백 검증: 정확히 이전 정책 스냅샷(staff_ai_notion_note + write_guard)과 일치해야 함
  await db.exec('reset role');
  await db.exec(mgrRwRollback);
  const postMgrRollbackPolicies = await query(`select policyname, cmd, permissive, roles::text, qual, with_check from pg_policies where schemaname='public' and tablename='staff_ai_manual_chunks' order by cmd, policyname`);
  assert.deepEqual(postMgrRollbackPolicies, preMgrPolicies, 'mgrRwRollback 정책 정확 복원 실패');
  await db.exec('set role authenticated');
  await as(U.chief);
  assert.equal((await visibleIds(`source_kind='notion_note' and visibility_scope='owner_only_private'`)).length, 0, '롤백 후 chief owner_only_private 재차단');
  await as(U.manager);
  let postRbMgrErr = '';
  try {
    await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title, visibility_scope) values ('notion_note:rb_deny', 'notion_note', 'p-rb-deny', '차단', 'public_all')`);
  } catch (e) { postRbMgrErr = String(e); }
  assert.match(postRbMgrErr, /row-level security/i, '롤백 후 manager INSERT 재차단');
  checks += 3;

  // 롤백 안전 장치: notion_note 행 존재 시 중단
  await db.exec('reset role');
  let blockedErr = '';
  try { await db.exec(rollback); } catch (e) { blockedErr = String(e); }
  assert.match(blockedErr, /notion_note rows exist/);
  await db.exec('rollback');
  assert.equal((await query(`select count(*)::int n from public.staff_ai_manual_chunks where source_kind='notion_note'`))[0].n, 14);
  checks += 2;

  // notion_note 비운 후 writeGuardRollback + 기존 rollback 원복 검증 + 재적용 왕복
  await query(`delete from public.staff_ai_manual_chunks where source_kind = 'notion_note'`);
  await db.exec(writeGuardRollback);
  const wgTrigCnt = (await query(`select count(*)::int n from pg_trigger where tgrelid='public.staff_ai_manual_chunks'::regclass and tgname='staff_ai_chunks_visibility_default'`))[0].n;
  assert.equal(wgTrigCnt, 0);
  const wgFnCnt = (await query(`select count(*)::int n from pg_proc where proname='staff_ai_chunks_visibility_default'`))[0].n;
  assert.equal(wgFnCnt, 0);
  const wgDef = (await query(`select column_default from information_schema.columns where table_schema='public' and table_name='staff_ai_manual_chunks' and column_name='visibility_scope'`))[0].column_default;
  assert.match(String(wgDef), /public_all/);

  await db.exec(rollback);
  const afterRollbackCols = (await query(`select column_name from information_schema.columns where table_schema='public' and table_name='staff_ai_manual_chunks' and column_name='visibility_scope'`)).length;
  assert.equal(afterRollbackCols, 0);
  const afterRollbackIdx = (await query(`select indexname from pg_indexes where schemaname='public' and tablename='staff_ai_manual_chunks' and indexname='staff_ai_chunks_notion_source_uniq'`)).length;
  assert.equal(afterRollbackIdx, 0);
  const afterRollbackFn = (await query(`select proname from pg_proc where proname='staff_ai_notion_dept_visible_to_me'`)).length;
  assert.equal(afterRollbackFn, 0);
  const afterRollbackExisting = (await query(`select count(*)::int n from public.staff_ai_manual_chunks`)).map(r => r.n)[0];
  assert.ok(afterRollbackExisting >= 6, '롤백 후 기존 4종 행 무손상');
  let postRollbackKindErr = '';
  try { await query(`insert into public.staff_ai_manual_chunks(id, source_kind, source_id, title) values ('notion_note:x', 'notion_note', 'x', '차단')`); } catch (e) { postRollbackKindErr = String(e); }
  assert.match(postRollbackKindErr, /staff_ai_manual_chunks_source_kind_check/);

  // 재적용 왕복
  await db.exec(migration);
  await db.exec(writeGuardMigration);
  await db.exec(mgrRwMigration);
  await db.exec(auditMigration);
  const reappliedCols = (await query(`select column_name from information_schema.columns where table_schema='public' and table_name='staff_ai_manual_chunks' and column_name='visibility_scope'`)).length;
  assert.equal(reappliedCols, 1);
  const reappliedTrig = (await query(`select count(*)::int n from pg_trigger where tgrelid='public.staff_ai_manual_chunks'::regclass and tgname='staff_ai_chunks_visibility_default'`))[0].n;
  assert.equal(reappliedTrig, 1);
  checks += 10;

  console.log(`PGLITE_STAFF_AI_NOTION_NOTE_PASS: ${checks} checks (6역할+세부부서x4스코프 RLS·mgr_rw 실장/매니저 CRUD·감사로그 불변성/RLS·비-notion_note 차단·기본값트리거·부분유니크·기존4종회귀·정확정책롤백왕복)`);
} finally {
  await db.close();
}
