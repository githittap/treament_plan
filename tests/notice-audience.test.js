/* 공지 「보는 사람」(2026-12-01 · 원장 노션 261130-1 B28 허브 변경 알림) — DB 시험 + 화면 표시 */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const pkg = process.env.PGLITE_PACKAGE_ROOT || 'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
const hr = fs.readFileSync(path.join(root, 'hr.html'), 'utf8');

test('DB: 보는 사람에 든 공지만 보이고 알림도 그 사람에게만 · 데스크는 직무·부서 둘 다 · 되돌리기', () => {
  const log = execFileSync(process.execPath, ['tests/sql/pglite-notice-audience.mjs'], { cwd: root, env: { ...process.env, PGLITE_PACKAGE_ROOT: pkg }, encoding: 'utf8', timeout: 120000 });
  assert.match(log, /PGLITE_NOTICE_AUDIENCE_PASS/);
});

test('화면: 보는 사람이 정해진 공지에만 「👥 실장·매니저」 표시', () => {
  const fn = hr.match(/function noticeAudienceLabel\(n\)\{[\s\S]*?\n\}/)[0];
  const c = {}; vm.createContext(c);
  vm.runInContext("const esc=s=>String(s);function hubT(k,d,v){return v?String(d).replace(/\\{([a-z_]+)\\}/g,(m,n)=>String(v[n])):String(d);}" + fn + ';this.f=noticeAudienceLabel;', c);
  assert.equal(c.f({}), '');
  assert.equal(c.f({ audience: null }), '');
  assert.equal(c.f({ audience: ['all'] }), '');
  assert.equal(c.f({ audience: ['chief', 'manager'] }), ' · 👥 실장·매니저');
  assert.equal(c.f({ audience: ['desk', 'x'] }), ' · 👥 데스크·x');
  assert.match(hr, /\$\{esc\(n\.author\|\|''\)\}\$\{noticeAudienceLabel\(n\)\}<\/span>/);
});
