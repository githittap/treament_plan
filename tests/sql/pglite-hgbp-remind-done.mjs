import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root = process.env.PGLITE_PACKAGE_ROOT || 'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
const {PGlite} = await import(pathToFileURL(path.join(root, 'dist/index.js')).href);
const read = f => fs.readFileSync(f, 'utf8');
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

const OWNER = 1, MANAGER = 2, STAFF_CLINIC = 3, CHIEF = 4, STAFF_DESK = 5, STAFF_DESK_DEPT = 6, DEPUTY = 7, BLOCKED = 8, UNAPPROVED = 9;
const migration = read('db/hgbp_remind_done_shared_20261228.sql');
const rollback = read('db/hgbp_remind_done_shared_20261228_rollback.sql');
const editorsSql = read('db/holiday_editors_20261125.sql');
const canEditFn = editorsSql.slice(
  editorsSql.indexOf('create or replace function public.can_edit_clinic_hours()'),
  editorsSql.indexOf('drop policy if exists holidays_insert_approvers')
);

const db = new PGlite();
const q = s => db.query(s).then(r => r.rows);
const as = async who => {
  await db.exec('reset role;');
  if (who === 'anon') {
    await db.exec("select set_config('app.test_uid','',false); set role anon;");
    return;
  }
  await db.exec(`select set_config('app.test_uid','${id(who)}',false); set role authenticated;`);
};
const expectErr = async (fn, code, label) => {
  let got = null;
  try { await fn(); } catch (e) { got = e; }
  assert.ok(got, `${label}: 오류 예상했으나 성공함`);
  assert.equal(got.code, code, `${label}: errcode=${got.code} msg=${got.message}`);
};

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.test_uid',true),'')::uuid$$;
    grant usage on schema auth to authenticated, anon;
    create table public.profiles(
      user_id uuid primary key,
      name text,
      role text,
      job_group text,
      dept text,
      active boolean default true,
      approved boolean default true
    );
    create table public.app_settings(
      key text primary key,
      value text not null,
      label text,
      updated_at timestamptz default now()
    );
    alter table public.app_settings enable row level security;
    create function public.my_role() returns text language sql stable security definer set search_path = '' as $$select role from public.profiles where user_id=auth.uid()$$;
    create function public.employee_hub_access_allowed() returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce((select active and approved and role <> 'deputy' from public.profiles where user_id=auth.uid()), false)
    $$;
    create policy app_settings_select_all on public.app_settings for select to authenticated using (true);
    create policy app_settings_traffic_owner_only on public.app_settings as restrictive for select to authenticated using ((key not like 'visitor_watch.%' and key not like 'mkstat.%') or public.my_role() = 'owner');
    create policy app_settings_insert_owner on public.app_settings for insert to authenticated with check (public.my_role() = 'owner');
    create policy app_settings_update_owner on public.app_settings for update to authenticated using (public.my_role() = 'owner') with check (public.my_role() = 'owner');
    create policy employee_hub_access_gate on public.app_settings as restrictive for all to authenticated using (public.employee_hub_access_allowed()) with check (public.employee_hub_access_allowed());
    grant select, insert, update on public.app_settings to authenticated;
    insert into public.profiles(user_id,name,role,job_group,dept,active,approved) values
      ('${id(OWNER)}','원장','owner',null,null,true,true),
      ('${id(MANAGER)}','매니저','manager',null,null,true,true),
      ('${id(STAFF_CLINIC)}','진료직원','staff','clinical_consult','진료실',true,true),
      ('${id(CHIEF)}','실장','chief',null,null,true,true),
      ('${id(STAFF_DESK)}','데스크직원','staff','desk','진료지원',true,true),
      ('${id(STAFF_DESK_DEPT)}','데스크부서','staff',null,'데스크',true,true),
      ('${id(DEPUTY)}','대리','deputy','desk','데스크',true,true),
      ('${id(BLOCKED)}','퇴사자','owner',null,null,false,true),
      ('${id(UNAPPROVED)}','미승인','manager',null,null,true,false);
    ${canEditFn}
  `);

  await db.exec(migration);
  // 재실행 멱등 확인
  await db.exec(migration);

  // 1) anon 차단
  await as('anon');
  await expectErr(() => q("select public.hgbp_remind_mark_done('2027-01')"), '42501', 'anon mark_done');
  await expectErr(() => q('select public.hgbp_remind_clear_done()'), '42501', 'anon clear_done');

  // 2) 비권한 역할 차단(일반 직원 · 대리 · 차단 · 미승인)
  for (const [who, label] of [
    [STAFF_CLINIC, '일반 진료직원'],
    [DEPUTY, '대리'],
    [BLOCKED, '비활성 원장'],
    [UNAPPROVED, '미승인 매니저'],
  ]) {
    await as(who);
    await expectErr(() => q("select public.hgbp_remind_mark_done('2027-01')"), '42501', `${label} mark_done`);
    await expectErr(() => q('select public.hgbp_remind_clear_done()'), '42501', `${label} clear_done`);
  }

  // 3) 허용 역할(원장 · 실장 · 매니저 · 데스크 job_group · 데스크 dept)
  for (const [who, ym, label] of [
    [OWNER, '2027-01', '원장'],
    [CHIEF, '2027-02', '실장'],
    [MANAGER, '2027-03', '매니저'],
    [STAFF_DESK, '2027-04', '데스크(job_group)'],
    [STAFF_DESK_DEPT, '2027-05', '데스크(dept)'],
  ]) {
    await as(who);
    const res = await q(`select public.hgbp_remind_mark_done('${ym}') as ym`);
    assert.equal(res[0].ym, ym, `${label} 반환 월 일치`);
    const row = await q("select value, label from public.app_settings where key='hgbp.remind_done_ym'");
    assert.equal(row[0].value, ym, `${label} 저장값 확인`);
    assert.equal(row[0].label, '월말 휴진·단축 없음 공용 확인 월');
  }

  // 4) 일반 승인 직원도 공용 완료 값은 SELECT로 읽을 수 있음(숨김 판정용)
  await as(STAFF_CLINIC);
  const readByStaff = await q("select value from public.app_settings where key='hgbp.remind_done_ym'");
  assert.equal(readByStaff[0].value, '2027-05', '일반 직원 SELECT 조회');

  // 5) 잘못된 형식 검증(22023)
  await as(OWNER);
  for (const bad of ['', '2027-00', '2027-13', '2027-1', '27-01', '2027-01-01', ' 2027-01', '2027-01 ', 'abcd-ef']) {
    await expectErr(() => q(`select public.hgbp_remind_mark_done('${bad}')`), '22023', `형식 오류 '${bad}'`);
  }
  await expectErr(() => q('select public.hgbp_remind_mark_done(null)'), '22023', 'NULL 형식 오류');
  // 이전 정상 값이 훼손되지 않음
  assert.equal((await q("select value from public.app_settings where key='hgbp.remind_done_ym'"))[0].value, '2027-05');

  // 6) clear_done 동작(매니저 호출)
  await as(MANAGER);
  await q('select public.hgbp_remind_clear_done()');
  assert.equal((await q("select value from public.app_settings where key='hgbp.remind_done_ym'")).length, 0, 'clear_done 후 행 삭제');

  // 7) 롤백 검증
  await as(OWNER);
  await q("select public.hgbp_remind_mark_done('2027-01')");
  await db.exec('reset role;');
  await db.exec(rollback);
  const fns = await q("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in ('hgbp_remind_mark_done','hgbp_remind_clear_done')");
  assert.equal(fns.length, 0, '롤백 후 함수 0개');
  assert.equal((await q("select key from public.app_settings where key='hgbp.remind_done_ym'")).length, 0, '롤백 후 app_settings 행 0개');

  console.log('PGLITE_HGBP_REMIND_DONE_PASS');
} finally {
  await db.close();
}
