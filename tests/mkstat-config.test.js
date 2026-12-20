const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('hr.html', 'utf8');
const match = html.match(/\/\* mkstat-config:test-start \*\/([\s\S]*?)\/\* mkstat-config:test-end \*\//);
assert.ok(match, 'hr.html에 mkstat-config 테스트 경계 주석이 있어야 함');

function makeSandbox(overrides = {}) {
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const ctx = {
    esc,
    ME: { role: 'owner' },
    SETTINGS: {},
    setStatus: () => {},
    render: async () => {},
    sb: {
      from: () => ({
        upsert: async () => ({ error: null }),
      }),
    },
    ...overrides,
  };
  vm.createContext(ctx);
  vm.runInContext(match[1], ctx);
  return ctx;
}

test('기본 설정값은 보관 90일·조회 상한 90일·표시 4종 활성·알림 동의 활성이다', () => {
  const ctx = makeSandbox();
  const cfg = ctx.mkstatConfig({});
  assert.equal(cfg.retention_days, 90);
  assert.equal(cfg.feed_max_days, 90);
  assert.equal(cfg.show_device_group, true);
  assert.equal(cfg.show_legacy_match, true);
  assert.equal(cfg.show_clarity_badge, true);
  assert.equal(cfg.show_fp, true);
  assert.equal(cfg.show_geo, true);
  assert.equal(cfg.show_channel, true);
  assert.equal(cfg.consent_enabled, true);
  assert.equal(cfg.consent_label, '알림 동의');
});

test('파싱 실패·범위 이탈 입력을 안전하게 복구·클램프한다', () => {
  const ctx = makeSandbox();
  assert.equal(ctx.mkstatConfig({ 'mkstat.config': '{bad' }).retention_days, 90);
  const clamped = ctx.mkstatConfig({
    'mkstat.config': JSON.stringify({
      retention_days: 999,
      feed_max_days: 2,
      show_fp: false,
      show_geo: 0,
      show_channel: 'false',
      consent_enabled: 0,
      consent_label: '   ',
    }),
  });
  assert.equal(clamped.retention_days, 180);
  assert.equal(clamped.feed_max_days, 7);
  assert.equal(clamped.show_fp, false);
  assert.equal(clamped.show_geo, false);
  assert.equal(clamped.show_channel, false);
  assert.equal(clamped.consent_enabled, false);
  assert.equal(clamped.consent_label, '알림 동의');
});

test('유효성 검사는 보관 기간(30~180)·조회 상한(7~180) 범위 밖 값을 거부한다', () => {
  const ctx = makeSandbox();
  assert.equal(ctx.mkstatValidateConfig({ retention_days: 29, feed_max_days: 90 }).ok, false);
  assert.equal(ctx.mkstatValidateConfig({ retention_days: 181, feed_max_days: 90 }).ok, false);
  assert.equal(ctx.mkstatValidateConfig({ retention_days: 90, feed_max_days: 6 }).ok, false);
  assert.equal(ctx.mkstatValidateConfig({ retention_days: 90, feed_max_days: 181 }).ok, false);
  const ok = ctx.mkstatValidateConfig({
    retention_days: 120,
    feed_max_days: 60,
    show_device_group: true,
    show_legacy_match: false,
    show_clarity_badge: false,
    show_fp: true,
    show_geo: false,
    show_channel: true,
    consent_enabled: true,
    consent_label: '알림 구독',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.config.show_geo, false);
  assert.equal(ok.config.show_channel, true);
  assert.equal(ok.config.retention_days, 120);
  assert.equal(ok.config.feed_max_days, 60);
  assert.equal(ok.config.consent_label, '알림 구독');
});

test('방문 통계 설정 카드는 원장에게만 편집 UI와 저장 버튼을 노출하고 매니저는 요약만 본다', () => {
  const ctx = makeSandbox();
  const cfg = ctx.mkstatConfig({});
  const ownerHtml = ctx.mkstatSettingsCardHtml({ config: cfg, isOwner: true });
  assert.match(ownerHtml, /mkstatRetentionDays/);
  assert.match(ownerHtml, /mkstatFeedMaxDays/);
  assert.match(ownerHtml, /mkstatShowDeviceGroup/);
  assert.match(ownerHtml, /mkstatShowLegacyMatch/);
  assert.match(ownerHtml, /mkstatShowClarityBadge/);
  assert.match(ownerHtml, /mkstatShowFp/);
  assert.match(ownerHtml, /mkstatShowGeo/);
  assert.match(ownerHtml, /mkstatShowChannel/);
  assert.match(ownerHtml, /mkstatConsentEnabled/);
  assert.match(ownerHtml, /mkstatConsentLabel/);
  assert.match(ownerHtml, /saveMkstatConfig\(\)/);

  const mgrHtml = ctx.mkstatSettingsCardHtml({ config: cfg, isOwner: false });
  assert.doesNotMatch(mgrHtml, /saveMkstatConfig/);
  assert.doesNotMatch(mgrHtml, /<input/);
  assert.match(mgrHtml, /원장 전용 편집 항목/);
  assert.match(mgrHtml, /지역·기기/);
  assert.match(mgrHtml, /유입 경로/);
});

test('saveMkstatConfig는 매니저를 차단하고 원장 저장 시 app_settings + config.php 동기화 + 위젯 갱신을 호출한다', async () => {
  let upsertCalls = 0;
  let fetchCalls = [];
  let refreshedCfg = null;
  const mockEls = {
    '#mkstatRetentionDays': { value: '120' },
    '#mkstatFeedMaxDays': { value: '60' },
    '#mkstatShowDeviceGroup': { checked: true },
    '#mkstatShowLegacyMatch': { checked: true },
    '#mkstatShowClarityBadge': { checked: false },
    '#mkstatShowFp': { checked: true },
    '#mkstatShowGeo': { checked: false },
    '#mkstatShowChannel': { checked: true },
    '#mkstatConsentEnabled': { checked: true },
    '#mkstatConsentLabel': { value: '알림 수신' },
    '#mkstatSaveMsg': { textContent: '' },
  };
  const root = { querySelector: sel => mockEls[sel] || null };

  // 매니저 차단
  const mgrCtx = makeSandbox({
    ME: { role: 'manager' },
    sb: { from: () => ({ upsert: async () => { upsertCalls++; return { error: null }; } }) },
  });
  await mgrCtx.saveMkstatConfig(root);
  assert.equal(upsertCalls, 0);

  // JWT 없음: config.php 호출 차단 및 오류 안내
  let noJwtFetch = 0;
  const noJwtCtx = makeSandbox({
    ME: { role: 'owner' },
    fetch: async () => { noJwtFetch++; return { ok: true, status: 200, json: async () => ({ ok: true }) }; },
    sb: {
      auth: { getSession: async () => ({ data: { session: null } }) },
      from: () => ({ upsert: async () => ({ error: null }) }),
    },
  });
  await noJwtCtx.saveMkstatConfig(root);
  assert.equal(noJwtFetch, 0);
  assert.match(mockEls['#mkstatSaveMsg'].textContent, /원장 로그인 세션 없음/);

  // 원장 저장
  let savedRow = null;
  const ownerCtx = makeSandbox({
    ME: { role: 'owner' },
    window: {
      __mkFeedRefreshConfig: c => { refreshedCfg = c; },
    },
    fetch: async (url, opts) => {
      fetchCalls.push({ url, opts });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
    sb: {
      auth: { getSession: async () => ({ data: { session: { access_token: 'TEST_OWNER_JWT_123' } } }) },
      from: table => ({
        upsert: async row => { upsertCalls++; savedRow = { table, row }; return { error: null }; },
      }),
    },
  });
  await ownerCtx.saveMkstatConfig(root);
  assert.equal(upsertCalls, 1);
  assert.equal(savedRow.table, 'app_settings');
  assert.equal(savedRow.row.key, 'mkstat.config');
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, 'https://jungplantdental.co.kr/plugin/track/config.php');
  assert.equal(fetchCalls[0].opts.headers['X-Mkstat-Jwt'], 'TEST_OWNER_JWT_123');
  assert.equal(fetchCalls[0].opts.headers['X-Mkstat-Token'], undefined);
  assert.equal(refreshedCfg.retention_days, 120);
  assert.equal(refreshedCfg.show_clarity_badge, false);
  assert.equal(refreshedCfg.show_geo, false);
  assert.equal(refreshedCfg.show_channel, true);
  assert.match(mockEls['#mkstatSaveMsg'].textContent, /저장됨/);
});

test('hr.html 맨 아래 방문 통계 위젯 두 줄이 토큰 없이 유지되어 있다', () => {
  const tail = html.slice(-300);
  assert.match(tail, /<!-- 방문 통계 위젯\(마케팅 분석\) -->\r?\n<script src="https:\/\/jungplantdental\.co\.kr\/plugin\/track\/panel\.js\?v=[^"]+" defer><\/script>/);
  assert.doesNotMatch(tail, /[?&]k=/);
  assert.doesNotMatch(html, new RegExp('86399d0f' + '88b0895e' + '2a340f0a' + '1006d6bf'));
});
