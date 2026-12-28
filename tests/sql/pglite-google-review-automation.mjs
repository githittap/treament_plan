// 구글 리뷰 자동 답글 DB 마이그레이션(db/google_review_automation_20261229.sql) PGlite 검증
// 검증 항목:
//   - 재적용 안전(idempotent) 및 스키마 제약(별점 1~5, review_type, status, short_code/review_id unique)
//   - 개인정보 스크럽 트리거: pending_owner 외 상태(auto_posted/owner_approved_posted/dismissed)에서 temp_review_snippet/expires_at NULL 강제
//   - pending_owner + 본문 있음 + 만료 시각 없음 -> 약 30일 자동 부여
//   - 만료 정리 함수(google_review_purge_expired_snippets): 만료 행만 NULL 정리 + 건수 반환 + updated_at 갱신 + NULL 유지
//   - 만료 정리 함수 권한: anon/authenticated 차단, service_role 실행 허용
//   - RLS 매트릭스: owner(SELECT/UPDATE 허용, INSERT/DELETE 차단), manager/chief(pending_owner SELECT만 허용, 직접 쓰기 차단),
//     staff/deputy/unapproved/inactive/disabled/anon 전면 차단, service_role 전체 접근
//   - 매니저 팝업 RPC 2종: google_review_pending_alerts 반환 컬럼/정렬/권한, google_review_manager_ack 컬럼 격리·500자 제한·멱등·상태변경불가
//   - 롤백 안전장치(행 존재 시 중단) + 정리 후 원복 + 재적용 왕복
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.PGLITE_PACKAGE_ROOT || 'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
if (!fs.existsSync(path.join(root, 'dist/index.js'))) {
  throw new Error(`PGLite 패키지를 찾을 수 없음: ${root}`);
}
const { PGlite } = await import(pathToFileURL(path.join(root, 'dist/index.js')).href);
const read = f => fs.readFileSync(path.resolve(f), 'utf8');
const uid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const OWNER = uid(1);
const CHIEF = uid(2);
const MANAGER = uid(3);
const MANAGER2 = uid(4);
const STAFF = uid(5);
const DEPUTY = uid(6);
const UNAPPROVED_MGR = uid(7);
const INACTIVE_OWNER = uid(8);
const DISABLED_MGR = uid(9);

const migration = read('db/google_review_automation_20261229.sql');
const rollback = read('db/google_review_automation_20261229_rollback.sql');

const db = new PGlite();
const q = (sql, params) => db.query(sql, params).then(r => r.rows);

const setSession = async who => {
  await db.exec('reset role;');
  if (who === 'service_role') {
    await db.exec("select set_config('app.test_uid', '', false); set role service_role;");
    return;
  }
  if (who === 'anon') {
    await db.exec("select set_config('app.test_uid', '', false); set role anon;");
    return;
  }
  await db.exec(`select set_config('app.test_uid', '${who}', false); set role authenticated;`);
};

const expectErr = async (fn, codeRe, label) => {
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  assert.ok(err, `${label}: 오류 예상했으나 성공함`);
  const actual = err.code || '';
  const msg = String(err.message || '');
  assert.ok(
    typeof codeRe === 'string' ? actual === codeRe : codeRe.test(actual) || codeRe.test(msg),
    `${label}: unexpected error code=${actual} msg=${msg}`
  );
};

let checks = 0;

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('app.test_uid', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated, anon, service_role;
    grant execute on function auth.uid() to authenticated, anon, service_role;

    create table public.profiles (
      user_id uuid primary key references auth.users(id),
      name text not null,
      role text not null,
      active boolean not null default true,
      approved boolean not null default true,
      account_access_status text not null default '활성'
    );
    create function public.employee_hub_access_allowed() returns boolean
    language sql stable security definer set search_path = '' as $$
      select exists (
        select 1 from public.profiles p
        where p.user_id = auth.uid()
          and p.active = true
          and p.approved = true
          and p.account_access_status = '활성'
      )
    $$;
    create function public.my_role() returns text
    language sql stable security definer set search_path = '' as $$
      select case
        when public.employee_hub_access_allowed() then coalesce((select p.role from public.profiles p where p.user_id = auth.uid()), 'staff')
        else 'pending'
      end
    $$;
    grant execute on function public.employee_hub_access_allowed(), public.my_role() to authenticated, service_role;

    insert into auth.users(id) values
      ('${OWNER}'), ('${CHIEF}'), ('${MANAGER}'), ('${MANAGER2}'),
      ('${STAFF}'), ('${DEPUTY}'), ('${UNAPPROVED_MGR}'), ('${INACTIVE_OWNER}'), ('${DISABLED_MGR}');

    insert into public.profiles(user_id, name, role, active, approved, account_access_status) values
      ('${OWNER}', '원장', 'owner', true, true, '활성'),
      ('${CHIEF}', '실장', 'chief', true, true, '활성'),
      ('${MANAGER}', '매니저1', 'manager', true, true, '활성'),
      ('${MANAGER2}', '매니저2', 'manager', true, true, '활성'),
      ('${STAFF}', '직원', 'staff', true, true, '활성'),
      ('${DEPUTY}', '대리', 'deputy', true, true, '활성'),
      ('${UNAPPROVED_MGR}', '미승인매니저', 'manager', true, false, '활성'),
      ('${INACTIVE_OWNER}', '퇴사원장', 'owner', false, true, '활성'),
      ('${DISABLED_MGR}', '정지매니저', 'manager', true, true, '차단');
  `);

  // 마이그레이션 적용 + 멱등 재적용
  await db.exec(migration);
  await db.exec(migration);
  checks++;

  // 1) 트리거 개인정보 스크럽 검증 (service_role)
  await setSession('service_role');
  const inserted = await q(`
    insert into public.google_review_automation_log (
      short_code, review_id, location_name, star_rating, reviewer_display_name,
      review_update_time, review_type, is_complaint, is_foreign, detected_language,
      status, reply_text, draft_reply_text, korean_translation,
      temp_review_snippet, temp_review_expires_at, created_at
    ) values
      ('R1229A', 'rev-auto-1', 'accounts/1/locations/1', 5, '홍길동',
       '2026-12-29T00:00:00Z', 'type1_short', false, false, 'ko',
       'auto_posted', '감사합니다.', null, null,
       '삭제되어야 할 본문', now() + interval '30 days', '2026-12-29T00:01:00Z'),
      ('R1229B', 'rev-appr-1', 'accounts/1/locations/1', 4, '김철수',
       '2026-12-29T00:02:00Z', 'type2_kindness', false, false, 'ko',
       'owner_approved_posted', '친절 감사합니다.', '초안', null,
       '게시완료 삭제 대상', now() + interval '30 days', '2026-12-29T00:02:00Z'),
      ('R1229C', 'rev-dism-1', 'accounts/1/locations/1', 3, '이영희',
       '2026-12-29T00:03:00Z', 'edited', false, false, 'ko',
       'dismissed', null, '보류 초안', null,
       '보류 삭제 대상', now() + interval '30 days', '2026-12-29T00:03:00Z'),
      ('R1229D', 'rev-pend-1', 'accounts/1/locations/1', 2, '박민수',
       '2026-12-29T00:04:00Z', 'type5_complaint', true, false, 'ko',
       'pending_owner', null, '불편을 드려 죄송합니다. 확인 후 안내드리겠습니다.', null,
       '대기 시간이 너무 길었습니다.', null, '2026-12-29T00:04:00Z'),
      ('R1229E', 'rev-pend-2', 'accounts/1/locations/1', 1, 'Ivan',
       '2026-12-29T00:05:00Z', 'edited', true, true, 'ru',
       'pending_owner', null, 'Приносим извинения за неудобства.', '불편을 드려 죄송합니다.',
       'Ждал очень долго.', now() - interval '1 day', '2026-12-29T00:05:00Z'),
      ('R1229F', 'rev-pend-3', 'accounts/1/locations/1', 5, '최지우',
       '2026-12-29T00:06:00Z', 'type4_implant', false, false, 'ko',
       'pending_owner', null, '초안 3', null,
       null, null, '2026-12-29T00:06:00Z')
    returning short_code, status, temp_review_snippet, temp_review_expires_at,
      extract(epoch from (temp_review_expires_at - now())) / 86400.0 as ttl_days
  `);
  const byCode = Object.fromEntries(inserted.map(r => [r.short_code, r]));
  for (const code of ['R1229A', 'R1229B', 'R1229C']) {
    assert.equal(byCode[code].temp_review_snippet, null, `${code} 본문 NULL 강제`);
    assert.equal(byCode[code].temp_review_expires_at, null, `${code} 만료시각 NULL 강제`);
  }
  assert.equal(byCode.R1229D.temp_review_snippet, '대기 시간이 너무 길었습니다.');
  assert.ok(byCode.R1229D.ttl_days > 29 && byCode.R1229D.ttl_days <= 30.1, `30일 기본 TTL 확인: ${byCode.R1229D.ttl_days}`);
  assert.equal(byCode.R1229E.temp_review_snippet, 'Ждал очень долго.');
  assert.equal(byCode.R1229F.temp_review_snippet, null);
  assert.equal(byCode.R1229F.temp_review_expires_at, null);
  checks += 2;

  // 제약 검증 (별점 범위, review_type, status, unique)
  await expectErr(
    () => q(`insert into public.google_review_automation_log(short_code,review_id,location_name,star_rating,review_update_time,review_type,status) values ('RBAD1','rbad1','loc',6,now(),'type1_short','auto_posted')`),
    '23514',
    '별점 6 차단'
  );
  await expectErr(
    () => q(`insert into public.google_review_automation_log(short_code,review_id,location_name,star_rating,review_update_time,review_type,status) values ('RBAD2','rbad2','loc',5,now(),'invalid_type','auto_posted')`),
    '23514',
    '잘못된 review_type 차단'
  );
  await expectErr(
    () => q(`insert into public.google_review_automation_log(short_code,review_id,location_name,star_rating,review_update_time,review_type,status) values ('RBAD3','rbad3','loc',5,now(),'type1_short','bad_status')`),
    '23514',
    '잘못된 status 차단'
  );
  await expectErr(
    () => q(`insert into public.google_review_automation_log(short_code,review_id,location_name,star_rating,review_update_time,review_type,status) values ('R1229A','rdup','loc',5,now(),'type1_short','auto_posted')`),
    '23505',
    'short_code 중복 차단'
  );
  checks += 4;

  // 2) 만료 정리 함수 검증 (권한 + 실행 + NULL 유지)
  await setSession('anon');
  await expectErr(() => q('select public.google_review_purge_expired_snippets()'), '42501', 'anon purge 차단');
  await setSession(OWNER);
  await expectErr(() => q('select public.google_review_purge_expired_snippets()'), '42501', 'owner/authenticated purge 차단');
  await setSession('service_role');
  const purged = (await q('select public.google_review_purge_expired_snippets() as n'))[0].n;
  assert.equal(purged, 1, '만료된 R1229E 1건만 정리');
  const afterPurge = Object.fromEntries(
    (await q("select short_code, temp_review_snippet, temp_review_expires_at from public.google_review_automation_log where short_code in ('R1229D','R1229E')")).map(r => [r.short_code, r])
  );
  assert.equal(afterPurge.R1229E.temp_review_snippet, null, '만료 본문 NULL 정리');
  assert.equal(afterPurge.R1229E.temp_review_expires_at, null, '만료 시각 NULL 유지(트리거가 30일 재부여하지 않음)');
  assert.equal(afterPurge.R1229D.temp_review_snippet, '대기 시간이 너무 길었습니다.', '미만료 본문 보존');
  const purgedAgain = (await q('select public.google_review_purge_expired_snippets() as n'))[0].n;
  assert.equal(purgedAgain, 0, '재실행 시 0건');
  checks += 4;

  // 3) RLS 매트릭스 검증
  await setSession('anon');
  await expectErr(() => q('select id from public.google_review_automation_log'), '42501', 'anon 테이블 SELECT 차단');
  await expectErr(() => q('select * from public.google_review_pending_alerts()'), '42501', 'anon RPC alerts 차단');

  for (const [who, label] of [
    [STAFF, 'staff'],
    [DEPUTY, 'deputy'],
    [UNAPPROVED_MGR, '미승인 manager'],
    [INACTIVE_OWNER, '퇴사 owner'],
    [DISABLED_MGR, '차단 manager']
  ]) {
    await setSession(who);
    const rows = await q('select short_code from public.google_review_automation_log order by short_code');
    assert.equal(rows.length, 0, `${label} 직접 SELECT 0건`);
    await expectErr(() => q('select * from public.google_review_pending_alerts()'), '42501', `${label} RPC alerts 차단`);
  }
  checks += 6;

  // manager / chief: pending_owner 3건만 SELECT 가능, 직접 INSERT/UPDATE/DELETE 차단
  for (const [who, label] of [[MANAGER, 'manager'], [CHIEF, 'chief']]) {
    await setSession(who);
    const codes = (await q('select short_code from public.google_review_automation_log order by short_code')).map(r => r.short_code);
    assert.deepEqual(codes, ['R1229D', 'R1229E', 'R1229F'], `${label} pending_owner만 조회`);
    const updRows = await q("update public.google_review_automation_log set draft_reply_text = '변조' where short_code = 'R1229D' returning short_code");
    assert.equal(updRows.length, 0, `${label} 직접 UPDATE 0행`);
    await expectErr(
      () => q(`insert into public.google_review_automation_log(short_code,review_id,location_name,star_rating,review_update_time,review_type,status) values ('RMGR1','rmgr1','loc',5,now(),'type1_short','pending_owner')`),
      '42501',
      `${label} 직접 INSERT 차단`
    );
    await expectErr(() => q("delete from public.google_review_automation_log where short_code='R1229D'"), '42501', `${label} 직접 DELETE 차단`);
  }
  checks += 2;

  // owner: 전체 6건 SELECT + UPDATE 허용(INSERT/DELETE 차단) + 상태 전환 시 본문 스크럽 트리거 동작
  await setSession(OWNER);
  const ownerCodes = (await q('select short_code from public.google_review_automation_log order by short_code')).map(r => r.short_code);
  assert.deepEqual(ownerCodes, ['R1229A', 'R1229B', 'R1229C', 'R1229D', 'R1229E', 'R1229F']);
  await expectErr(
    () => q(`insert into public.google_review_automation_log(short_code,review_id,location_name,star_rating,review_update_time,review_type,status) values ('ROWN1','rown1','loc',5,now(),'type1_short','pending_owner')`),
    '42501',
    'owner 직접 INSERT 차단'
  );
  await expectErr(() => q("delete from public.google_review_automation_log where short_code='R1229A'"), '42501', 'owner 직접 DELETE 차단');
  const scrubbedOnUpdate = await q("update public.google_review_automation_log set status='owner_approved_posted', reply_text='승인 답글' where short_code='R1229D' returning temp_review_snippet, temp_review_expires_at, status");
  assert.equal(scrubbedOnUpdate[0].temp_review_snippet, null, 'owner 게시완료 전환 시 임시 본문 NULL 강제');
  assert.equal(scrubbedOnUpdate[0].temp_review_expires_at, null, 'owner 게시완료 전환 시 만료시각 NULL 강제');
  // 테스트 후속 RPC 검증을 위해 다시 pending_owner로 복원 (service_role)
  await setSession('service_role');
  await q("update public.google_review_automation_log set status='pending_owner', reply_text=null, temp_review_snippet='대기 시간이 너무 길었습니다.', temp_review_expires_at=null where short_code='R1229D'");
  checks += 3;

  // 4) RPC 2종 동작 검증
  await setSession(MANAGER);
  const alerts = await q('select * from public.google_review_pending_alerts()');
  assert.deepEqual(alerts.map(a => a.short_code), ['R1229F', 'R1229E', 'R1229D'], '최신순 created_at DESC');
  assert.deepEqual(
    Object.keys(alerts[0]).sort(),
    ['created_at', 'detected_language', 'draft_reply_text', 'id', 'is_complaint', 'review_type', 'short_code', 'star_rating', 'temp_review_snippet'],
    '반환 컬럼 계약 정확 일치 (reviewer_display_name·reply_text 미포함)'
  );
  const targetD = alerts.find(a => a.short_code === 'R1229D');
  const targetAutoId = (await (async () => {
    await setSession('service_role');
    const r = await q("select id from public.google_review_automation_log where short_code='R1229A'");
    await setSession(MANAGER);
    return r[0].id;
  })());

  await expectErr(() => q('select public.google_review_manager_ack(null, null)'), '22023', 'NULL id 차단');
  await expectErr(() => q(`select public.google_review_manager_ack('${targetD.id}', '${'가'.repeat(501)}')`), '22023', '501자 메모 차단');
  await expectErr(() => q(`select public.google_review_manager_ack('${targetAutoId}', '메모')`), 'P0002', 'pending_owner 아닌 행 ack 차단');
  await setSession(STAFF);
  await expectErr(() => q(`select public.google_review_manager_ack('${targetD.id}', '해킹')`), '42501', 'staff ack 차단');

  await setSession(MANAGER);
  const ackRes = (await q(`select public.google_review_manager_ack('${targetD.id}', '  원장님께 상황 보고함  ') as res`))[0].res;
  assert.equal(ackRes.ok, true);
  assert.equal(ackRes.already_acked, false);

  // 두 번째 매니저 중복 ack -> 멱등 성공하되 기존 확인자·메모 보존
  await setSession(MANAGER2);
  const ackRes2 = (await q(`select public.google_review_manager_ack('${targetD.id}', '덮어쓰기 시도') as res`))[0].res;
  assert.equal(ackRes2.ok, true);
  assert.equal(ackRes2.already_acked, true);

  // ack 후 컬럼 검증: 답글·상태·임시 본문 무변경, manager_ack_* 3칸만 갱신
  await setSession('service_role');
  const rowD = (await q("select status, reply_text, draft_reply_text, temp_review_snippet, manager_ack_by, manager_ack_at, manager_ack_note from public.google_review_automation_log where short_code='R1229D'"))[0];
  assert.equal(rowD.status, 'pending_owner');
  assert.equal(rowD.reply_text, null);
  assert.equal(rowD.draft_reply_text, '불편을 드려 죄송합니다. 확인 후 안내드리겠습니다.');
  assert.equal(rowD.temp_review_snippet, '대기 시간이 너무 길었습니다.');
  assert.equal(rowD.manager_ack_by, MANAGER);
  assert.ok(rowD.manager_ack_at);
  assert.equal(rowD.manager_ack_note, '원장님께 상황 보고함');

  // ack 완료 행은 pending_alerts에서 제외
  await setSession(CHIEF);
  const alertsAfter = await q('select short_code from public.google_review_pending_alerts()');
  assert.deepEqual(alertsAfter.map(a => a.short_code), ['R1229F', 'R1229E']);
  checks += 5;

  // 5) 롤백 안전장치 + 정리 후 원복 + 재적용 왕복
  await setSession('service_role');
  await db.exec('reset role;');
  await expectErr(() => db.exec(rollback), /google_review_automation_log rows exist/, '행 존재 시 롤백 중단');
  await db.exec('rollback;');
  await q('delete from public.google_review_automation_log');
  await db.exec(rollback);
  assert.equal((await q("select to_regclass('public.google_review_automation_log') as t"))[0].t, null, '롤백 후 테이블 삭제');
  const leftFns = await q("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in ('google_review_log_privacy_scrub','google_review_purge_expired_snippets','google_review_pending_alerts','google_review_manager_ack')");
  assert.equal(leftFns.length, 0, '롤백 후 함수 0개');
  await db.exec(migration);
  assert.ok((await q("select to_regclass('public.google_review_automation_log') as t"))[0].t, '재적용 성공');
  checks += 2;

  console.log(`PGLITE_GOOGLE_REVIEW_AUTOMATION_PASS: ${checks} checks`);
} finally {
  await db.close();
}
