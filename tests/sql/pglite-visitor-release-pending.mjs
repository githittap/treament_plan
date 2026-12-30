import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function resolvePgliteEntry() {
  const envRoot = process.env.PGLITE_PACKAGE_ROOT;
  const candidates = [];
  if (envRoot) {
    candidates.push(envRoot);
    candidates.push(path.join(envRoot, 'dist', 'index.js'));
  }
  const defRoot = 'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
  candidates.push(path.join(defRoot, 'dist', 'index.js'));
  for (const c of candidates) {
    if (c.endsWith('.js') && fs.existsSync(c)) return c;
  }
  throw new Error(`PGlite package entry not found (checked: ${candidates.join(', ')})`);
}

const pgliteEntry = resolvePgliteEntry();
const { PGlite } = await import(pathToFileURL(pgliteEntry).href);

const db = new PGlite();
const q = (sql, params) => db.query(sql, params).then((r) => r.rows);

const OWNER = '11111111-1111-1111-1111-111111111111';
const STAFF = '22222222-2222-2222-2222-222222222222';
const MANAGER = '33333333-3333-3333-3333-333333333333';

const asUser = async (uid) => {
  await db.exec(`set role authenticated; select set_config('app.test_uid', '${uid}', false); select set_config('app.role', 'authenticated', false);`);
};
const asService = async () => {
  await db.exec(`set role service_role; select set_config('app.role', 'service_role', false); select set_config('app.test_uid', '', false);`);
};
const resetRole = async () => {
  await db.exec(`reset role; select set_config('app.role', '', false); select set_config('app.test_uid', '', false);`);
};

const readArchive = async () => {
  const rows = await q(`select value from public.app_settings where key = 'visitor_watch.ban_archive'`);
  assert.equal(rows.length, 1, 'ban_archive row must exist');
  return JSON.parse(rows[0].value);
};

const findArchItem = (arch, key) => arch.items.find((x) => String(x.key || '').toLowerCase() === key.toLowerCase());

try {
  // 1. Prerequisite schema + helpers (exact auth/role model matching Supabase)
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('app.test_uid', true), '')::uuid
    $$;
    create or replace function auth.role() returns text language sql stable as $$
      select coalesce(nullif(current_setting('app.role', true), ''), '')
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;

    create table public.profiles (
      user_id uuid primary key,
      role text not null,
      active boolean not null default true,
      approved boolean not null default true
    );
    create or replace function public.my_role() returns text language sql stable security definer set search_path = '' as $$
      select coalesce((select p.role from public.profiles p where p.user_id = auth.uid() and p.active and p.approved), 'staff')
    $$;
    revoke all on function public.my_role() from public, anon;
    grant execute on function public.my_role() to authenticated, service_role;

    create table public.app_settings (
      key text primary key,
      value text,
      updated_at timestamptz not null default now()
    );
    create table public.visitor_ip_labels (
      key text primary key,
      label text not null,
      memo text not null default '',
      updated_at timestamptz not null default now()
    );
    create table public.landing_events (
      id bigserial primary key,
      ip text,
      country text,
      city text,
      session_id text,
      ad text,
      visit_count integer,
      stay_sec integer,
      event_type text not null,
      detail jsonb,
      created_at timestamptz not null default now()
    );

    insert into public.profiles (user_id, role) values
      ('${OWNER}', 'owner'),
      ('${MANAGER}', 'manager'),
      ('${STAFF}', 'staff');
  `);

  // Load baseline RPC migrations (pre-M5 state)
  await db.exec(fs.readFileSync('db/visitor_watch_atomic_ban_20261226.sql', 'utf8'));
  await db.exec(fs.readFileSync('db/visitor_watch_stage2_strong_ban_20261226.sql', 'utf8'));

  // Apply M5 migration
  const m5Sql = fs.readFileSync('db/visitor_watch_release_pending_20261229.sql', 'utf8');
  const rbSql = fs.readFileSync('db/visitor_watch_release_pending_rollback_20261229.sql', 'utf8');
  await db.exec(m5Sql);

  // =========================================================================
  // (1) ACL / Security Definer / Auth / Whitelist / Derived Key Isolation
  // =========================================================================
  const relSig = 'public.visitor_release_atomic(text, text, text, text)';
  const patchSig = 'public.visitor_patch_ad_sync_atomic(jsonb, text)';
  for (const fnSig of [relSig, patchSig]) {
    const anonOk = (await q(`select has_function_privilege('anon', '${fnSig}', 'execute') ok`))[0].ok;
    const authOk = (await q(`select has_function_privilege('authenticated', '${fnSig}', 'execute') ok`))[0].ok;
    const svcOk = (await q(`select has_function_privilege('service_role', '${fnSig}', 'execute') ok`))[0].ok;
    assert.equal(anonOk, false, `anon must NOT execute ${fnSig}`);
    assert.equal(authOk, true, `authenticated must execute ${fnSig}`);
    assert.equal(svcOk, true, `service_role must execute ${fnSig}`);
  }

  const procMeta = await q(`
    select proname, prosecdef, proconfig
    from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('visitor_release_atomic', 'visitor_patch_ad_sync_atomic')
    order by proname
  `);
  assert.equal(procMeta.length, 2);
  for (const pm of procMeta) {
    assert.equal(pm.prosecdef, true, `${pm.proname} must be security definer`);
    assert.ok(Array.isArray(pm.proconfig) && pm.proconfig.some((c) => c.startsWith('search_path=')), `${pm.proname} must lock search_path`);
  }

  // Staff must be rejected with owner_only; Manager also rejected (owner_only)
  await asUser(STAFF);
  await assert.rejects(
    q(`select public.visitor_release_atomic('203.0.113.10', 'return', 'test', '2026-12-29T10:00:00+09:00')`),
    /owner_only/
  );
  await assert.rejects(
    q(`select public.visitor_patch_ad_sync_atomic('{"203.0.113.10":{"naver":"remove_pending"}}'::jsonb, '2026-12-29T10:00:00+09:00')`),
    /owner_only/
  );
  await asUser(MANAGER);
  await assert.rejects(
    q(`select public.visitor_release_atomic('203.0.113.10', 'return', 'test', '2026-12-29T10:00:00+09:00')`),
    /owner_only/
  );

  // =========================================================================
  // (2) Data Integrity: IPv4/IPv6 return & unban -> remove_pending / ipv4_only + requested_at
  // =========================================================================
  await resetRole();
  const seedArchive = {
    updated_at: '2026-12-29T09:00:00+09:00',
    items: [
      {
        key: 'ip:203.0.113.10',
        ip: '203.0.113.10',
        status: 'banned',
        memo: '차단1',
        ad_sync: { naver: 'synced', google: 'synced' },
      },
      {
        key: 'ip:203.0.113.11',
        ip: '203.0.113.11',
        status: 'banned',
        memo: '차단2',
        ad_sync: { naver: 'synced', google: 'synced' },
      },
      {
        key: 'ip:2001:db8:1::10',
        ip: '2001:db8:1::10',
        status: 'banned',
        memo: 'v6차단1',
        ad_sync: { naver: 'ipv4_only', google: 'synced' },
      },
      {
        key: 'ip:2001:db8:1::20',
        ip: '2001:db8:1::20',
        status: 'banned',
        memo: 'v6차단2',
        ad_sync: { naver: 'ipv4_only', google: 'synced' },
      },
      {
        key: 'vid:v_only_derived',
        ip: '',
        vid: 'v_only_derived',
        status: 'banned',
        memo: '파생vid',
        ad_sync: { naver: 'not_applicable', google: 'not_applicable' },
      },
    ],
  };
  await db.exec(`
    insert into public.app_settings (key, value) values
      ('visitor_watch.ban_archive', '${JSON.stringify(seedArchive).replace(/'/g, "''")}');
    insert into public.visitor_ip_labels (key, label, memo) values
      ('ip:203.0.113.10', 'banned', '차단1'),
      ('ip:203.0.113.11', 'banned', '차단2'),
      ('ip:203.0.113.12', 'banned', '기록부누락IP'),
      ('ip:2001:db8:1::10', 'banned', 'v6차단1'),
      ('ip:2001:db8:1::20', 'banned', 'v6차단2'),
      ('vid:v_only_derived', 'banned', '파생vid');
  `);

  await asUser(OWNER);
  // 2a. IPv4 return (existing archive item)
  let res = (await q(`select public.visitor_release_atomic('203.0.113.10', 'return', '실제환자복구', '2026-12-29T11:00:00+09:00') r`))[0].r;
  assert.equal(res.ok, true);

  // 2b. IPv4 unban (existing archive item)
  res = (await q(`select public.visitor_release_atomic('203.0.113.11', 'unban', '', '2026-12-29T11:05:00+09:00') r`))[0].r;
  assert.equal(res.ok, true);

  // 2c. IPv4 return (missing from ban_archive -> not v_found_arch branch)
  res = (await q(`select public.visitor_release_atomic('203.0.113.12', 'return', '누락IP복구', '2026-12-29T11:10:00+09:00') r`))[0].r;
  assert.equal(res.ok, true);

  // 2d. IPv6 return & unban
  res = (await q(`select public.visitor_release_atomic('2001:db8:1::10', 'return', 'v6복구', '2026-12-29T11:15:00+09:00') r`))[0].r;
  assert.equal(res.ok, true);
  res = (await q(`select public.visitor_release_atomic('2001:db8:1::20', 'unban', '', '2026-12-29T11:20:00+09:00') r`))[0].r;
  assert.equal(res.ok, true);

  // 2e. Derived vid: return must remain 'not_applicable'
  res = (await q(`select public.visitor_release_atomic('vid:v_only_derived', 'return', '파생복구', '2026-12-29T11:25:00+09:00') r`))[0].r;
  assert.equal(res.ok, true);

  await resetRole();
  let arch = await readArchive();
  assert.equal(arch.items.length, 6, 'missing archive IPv4 return should add exactly 1 item');

  const item10 = findArchItem(arch, 'ip:203.0.113.10');
  assert.equal(item10.status, 'returned');
  assert.deepEqual(item10.ad_sync, { naver: 'remove_pending', google: 'remove_pending', requested_at: '2026-12-29T11:00:00+09:00' });

  const item11 = findArchItem(arch, 'ip:203.0.113.11');
  assert.equal(item11.status, 'released');
  assert.deepEqual(item11.ad_sync, { naver: 'remove_pending', google: 'remove_pending', requested_at: '2026-12-29T11:05:00+09:00' });

  const item12 = findArchItem(arch, 'ip:203.0.113.12');
  assert.equal(item12.status, 'returned');
  assert.equal(item12.batch, 'hub_return');
  assert.deepEqual(item12.ad_sync, { naver: 'remove_pending', google: 'remove_pending', requested_at: '2026-12-29T11:10:00+09:00' });

  const itemV6_10 = findArchItem(arch, 'ip:2001:db8:1::10');
  assert.equal(itemV6_10.status, 'returned');
  assert.deepEqual(itemV6_10.ad_sync, { naver: 'ipv4_only', google: 'remove_pending', requested_at: '2026-12-29T11:15:00+09:00' });

  const itemV6_20 = findArchItem(arch, 'ip:2001:db8:1::20');
  assert.equal(itemV6_20.status, 'released');
  assert.deepEqual(itemV6_20.ad_sync, { naver: 'ipv4_only', google: 'remove_pending', requested_at: '2026-12-29T11:20:00+09:00' });

  const itemVid = findArchItem(arch, 'vid:v_only_derived');
  assert.equal(itemVid.status, 'returned');
  assert.deepEqual(itemVid.ad_sync, { naver: 'not_applicable', google: 'not_applicable' });

  // 2f. visitor_patch_ad_sync_atomic as service_role:
  //     - accepts 'remove_pending' explicitly
  //     - rejects unknown/invalid status (keeps existing value)
  //     - transitions remove_pending -> removed while preserving requested_at & item memo
  await asService();
  res = (await q(`
    select public.visitor_patch_ad_sync_atomic(
      '{
        "203.0.113.10": {"naver": "removed", "google": "removed"},
        "203.0.113.11": {"naver": "invalid_state", "google": "remove_pending"},
        "203.0.113.12": {"naver": "remove_pending", "google": "bogus_status"}
      }'::jsonb,
      '2026-12-29T11:30:00+09:00'
    ) r
  `))[0].r;
  assert.equal(res.ok, true);
  assert.equal(res.patched, 1, 'only 203.0.113.10 actually changed state');

  // Re-patching 203.0.113.10 with identical values should patch 0
  res = (await q(`
    select public.visitor_patch_ad_sync_atomic(
      '{"203.0.113.10": {"naver": "removed", "google": "removed"}}'::jsonb,
      '2026-12-29T11:31:00+09:00'
    ) r
  `))[0].r;
  assert.equal(res.ok, true);
  assert.equal(res.patched, 0);

  // Also test setting 'remove_pending' via visitor_patch_ad_sync_atomic on an already 'removed' item (e.g., naver+google)
  res = (await q(`
    select public.visitor_patch_ad_sync_atomic(
      '{"203.0.113.10": {"naver": "remove_pending", "google": "remove_pending"}}'::jsonb,
      '2026-12-29T11:32:00+09:00'
    ) r
  `))[0].r;
  assert.equal(res.ok, true);
  assert.equal(res.patched, 1, 'both naver and google whitelist must accept remove_pending');

  await resetRole();
  arch = await readArchive();
  assert.equal(arch.items.length, 6, 'patch must never duplicate or drop archive items');
  const patched10 = findArchItem(arch, 'ip:203.0.113.10');
  assert.equal(patched10.memo, '실제환자복구');
  assert.equal(patched10.ad_sync.naver, 'remove_pending');
  assert.equal(patched10.ad_sync.google, 'remove_pending');
  assert.equal(patched10.ad_sync.requested_at, '2026-12-29T11:00:00+09:00');
  assert.equal(patched10.ad_sync.synced_at, '2026-12-29T11:32:00+09:00');

  // =========================================================================
  // (3) Rollback Verification
  // =========================================================================
  await db.exec(rbSql);

  // Verify ACLs, security definer, search_path remain intact post-rollback
  for (const fnSig of [relSig, patchSig]) {
    assert.equal((await q(`select has_function_privilege('anon', '${fnSig}', 'execute') ok`))[0].ok, false);
    assert.equal((await q(`select has_function_privilege('authenticated', '${fnSig}', 'execute') ok`))[0].ok, true);
    assert.equal((await q(`select has_function_privilege('service_role', '${fnSig}', 'execute') ok`))[0].ok, true);
  }
  const rbMeta = await q(`
    select proname, prosecdef, proconfig
    from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('visitor_release_atomic', 'visitor_patch_ad_sync_atomic')
  `);
  assert.equal(rbMeta.length, 2);
  for (const pm of rbMeta) {
    assert.equal(pm.prosecdef, true);
    assert.ok(Array.isArray(pm.proconfig) && pm.proconfig.some((c) => c.startsWith('search_path=')));
  }

  // Re-seed one banned IP and confirm rollback behavior:
  // 1) visitor_release_atomic reverts to writing 'removed' (no requested_at)
  // 2) visitor_patch_ad_sync_atomic rejects 'remove_pending' (pre-M5 whitelist)
  await db.exec(`
    insert into public.visitor_ip_labels (key, label, memo) values
      ('ip:203.0.113.50', 'banned', '롤백시험');
  `);
  await asUser(OWNER);
  res = (await q(`select public.visitor_release_atomic('203.0.113.50', 'return', '롤백복구', '2026-12-29T12:00:00+09:00') r`))[0].r;
  assert.equal(res.ok, true);

  await asService();
  res = (await q(`
    select public.visitor_patch_ad_sync_atomic(
      '{"203.0.113.50": {"naver": "remove_pending", "google": "remove_pending"}}'::jsonb,
      '2026-12-29T12:05:00+09:00'
    ) r
  `))[0].r;
  assert.equal(res.ok, true);
  assert.equal(res.patched, 0, 'pre-M5 whitelist must reject remove_pending');

  await resetRole();
  const rbArch = await readArchive();
  const item50 = findArchItem(rbArch, 'ip:203.0.113.50');
  assert.deepEqual(item50.ad_sync, { naver: 'removed', google: 'removed' });

  // B1 regression: re-apply M5 and verify 'unban' on a label-only IP (not in ban_archive)
  // creates a 'released' archive item with remove_pending + requested_at
  await db.exec(m5Sql);
  await db.exec(`
    insert into public.visitor_ip_labels (key, label, memo) values
      ('ip:203.0.113.77', 'banned', '아카이브없는기존IP');
  `);
  await asUser(OWNER);
  res = (await q(`select public.visitor_release_atomic('203.0.113.77', 'unban', '', '2026-12-30T12:10:00+09:00') r`))[0].r;
  assert.equal(res.ok, true);
  await resetRole();
  const b1Arch = await readArchive();
  const item77 = findArchItem(b1Arch, 'ip:203.0.113.77');
  assert.ok(item77, 'B1: unban on label-only IP must create archive entry');
  assert.equal(item77.status, 'released');
  assert.equal(item77.ad_sync.naver, 'remove_pending');
  assert.equal(item77.ad_sync.google, 'remove_pending');
  assert.equal(item77.ad_sync.requested_at, '2026-12-30T12:10:00+09:00');

  console.log('PASS: pglite-visitor-release-pending (auth/whitelist, IPv4/IPv6 remove_pending, B1 label-only unban, patch transition, rollback)');
} finally {
  await db.close();
}
