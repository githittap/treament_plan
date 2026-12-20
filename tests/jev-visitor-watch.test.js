const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('hr.html', 'utf8');
const match = html.match(/\/\* jev-visitor-watch:test-start \*\/([\s\S]*?)\/\* jev-visitor-watch:test-end \*\//);
assert.ok(match, 'hr.html에 jev-visitor-watch 테스트 경계 주석이 있어야 함');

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

test('기본 설정은 진료권 7곳과 tangjin 별칭·기본 문턱값을 포함한다', () => {
  const ctx = makeSandbox();
  const cfg = ctx.jevWatchConfig({});
  assert.equal(cfg.target_regions.length, 7);
  assert.deepEqual(
    Array.from(cfg.target_regions.map(r => r.label_ko)),
    ['아산시', '천안시', '평택시', '예산군', '당진시', '홍성군', '공주시']
  );
  const dangjin = cfg.target_regions.find(r => r.id === 'dangjin');
  assert.ok(dangjin.aliases.includes('tangjin'));
  assert.equal(cfg.thresholds.fits_high, 0.70);
  assert.equal(cfg.thresholds.fits_low, 0.30);
  assert.equal(cfg.thresholds.intensity_high, 2.0);
});

test('visitor_watch.config 파싱 실패·빈 배열 시 안전하게 기본값으로 복구한다', () => {
  const ctx = makeSandbox();
  assert.equal(ctx.jevWatchConfig({ 'visitor_watch.config': '{bad json' }).target_regions.length, 7);
  assert.equal(ctx.jevWatchConfig({ 'visitor_watch.config': JSON.stringify({ target_regions: [] }) }).target_regions.length, 7);

  const custom = ctx.jevWatchConfig({
    'visitor_watch.config': JSON.stringify({
      target_regions: [
        { id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산', 'asan'] },
        { id: 'sejong', label_ko: '세종시', enabled: false, aliases: ['세종', 'sejong'] },
      ],
      thresholds: { fits_high: 0.75, fits_low: 0.35, intensity_high: 2.2 },
    }),
  });
  assert.equal(custom.target_regions.length, 2);
  assert.equal(custom.target_regions[1].enabled, false);
  assert.equal(custom.thresholds.fits_high, 0.75);
});

test('유효성 검사는 빈 진료권·잘못된 문턱값 범위를 거부한다', () => {
  const ctx = makeSandbox();
  const v0 = ctx.jevWatchValidateConfig({ target_regions: [] });
  assert.equal(v0.ok, false);

  const v1 = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    thresholds: { fits_high: 0.25, fits_low: 0.30, intensity_high: 2.0 },
  });
  assert.equal(v1.ok, false);

  const v2 = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    thresholds: { fits_high: 0.70, fits_low: 0.30, intensity_high: 3.5 },
  });
  assert.equal(v2.ok, false);

  const vOk = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산', '아산'] }],
    thresholds: { fits_high: 0.7, fits_low: 0.3, intensity_high: 2.0 },
  });
  assert.equal(vOk.ok, true);
  assert.deepEqual(Array.from(vOk.config.target_regions[0].aliases), ['아산']);
});

test('리포트 렌더링은 즉시·요약·해외봇 배지와 실시간 딱지·원장/매니저 권한을 구분한다', () => {
  const ctx = makeSandbox();
  const emptyHtml = ctx.jevWatchPanelHtml({ report: null, config: ctx.jevWatchConfig({}), isOwner: true });
  assert.match(emptyHtml, /🤖 Jev 의심 리포트/);
  assert.match(emptyHtml, /아직 저장된 Jev 판정 리포트가 없습니다/);

  const rep = ctx.jevWatchReport({
    'visitor_watch.latest_report': JSON.stringify({
      generated_at: '2026-12-17T22:49:36+09:00',
      mode: 'all',
      dry_run: true,
      summary: { total_clusters: 262, candidates: 82, immediate_count: 2, digest_count: 1, dropped_count: 19 },
      items: [
        {
          cluster_id: 'ip:220.70.161.175',
          action: 'immediate_alert',
          ip: '220.70.161.175',
          ips: ['220.70.161.175'],
          fp: 'fp_w',
          cities: ['Wŏnju'],
          country: 'KR',
          device_type: 'desktop',
          isp_type: 'kr_wired_broadband',
          traffic_source: 'organic',
          service_area_match: 'out',
          visits_30d: 1,
          section_count: 5,
          total_dwell_sec: 198,
          fits: 0.79,
          intensity: 2.03,
          suspect_type: 'organic_competitor_spy',
          clarity_id: 'u123456',
          clarity_session_id: 's987654',
          clarity_player_url: 'https://clarity.microsoft.com/player/ztdrdbe1m8/u123456/s987654',
          clarity_recordings_url: 'https://clarity.microsoft.com/projects/view/ztdrdbe1m8/impressions',
        },
        {
          cluster_id: 'ip:118.42.10.55',
          action: 'immediate_alert',
          ip: '118.42.10.55',
          ips: ['118.42.10.55'],
          fp: 'fp_ex',
          cities: ['Asan'],
          country: 'KR',
          device_type: 'desktop',
          isp_type: 'kr_wired_broadband',
          traffic_source: 'organic',
          service_area_match: 'in',
          visits_30d: 3,
          section_count: 4,
          total_dwell_sec: 210,
          fits: 0.88,
          intensity: 2.65,
          suspect_type: 'hostile_reporter_or_ex_staff',
          clarity_id: 'olduser99',
          clarity_recordings_url: 'https://clarity.microsoft.com/projects/view/ztdrdbe1m8/impressions',
        },
        {
          cluster_id: "ip:1.2.3.4'\"<img src=x>",
          action: 'daily_digest',
          ip: "1.2.3.4'\"<script>",
          ips: ["1.2.3.4'\"<script>"],
          fp: 'fp_xss',
          cities: ["Seoul'<tag>"],
          country: 'KR',
          device_type: 'mobile',
          isp_type: 'kr_mobile_carrier',
          traffic_source: 'paid_search',
          service_area_match: 'out',
          visits_30d: 2,
          section_count: 1,
          total_dwell_sec: 12,
          fits: 0.54,
          intensity: 1.05,
          suspect_type: 'ad_click_fraud',
        },
      ],
    }),
  });
  const labelMap = new Map([['ip:118.42.10.55', { key: 'ip:118.42.10.55', label: 'banned' }]]);

  const ownerHtml = ctx.jevWatchPanelHtml({ report: rep, config: ctx.jevWatchConfig({}), isOwner: true, labelMap });
  assert.match(ownerHtml, /<th>30일 방문·구역<\/th>/);
  assert.match(ownerHtml, /<b>30일 1회<\/b> \/ 5구역/);
  assert.match(ownerHtml, /🚨 즉시/);
  assert.match(ownerHtml, /🎯 신고·퇴사자/);
  assert.match(ownerHtml, /🎥 영상 바로 보기/);
  assert.match(ownerHtml, /https:\/\/clarity\.microsoft\.com\/player\/ztdrdbe1m8\/u123456\/s987654/);
  assert.match(ownerHtml, /📋 ID 복사/);
  assert.match(ownerHtml, /🎥 녹화 목록/);
  assert.match(ownerHtml, /🚫 영구차단/);
  assert.match(ownerHtml, /banVisitorPermanently\('220\.70\.161\.175'/);
  assert.match(ownerHtml, /id="jevWatchNewLabel"/);
  assert.match(ownerHtml, /saveJevWatchConfig\(\)/);
  assert.doesNotMatch(ownerHtml, /<script>/);
  assert.match(ownerHtml, /1\.2\.3\.4&#39;|1\.2\.3\.4\\'/);

  const mgrHtml = ctx.jevWatchPanelHtml({ report: rep, config: ctx.jevWatchConfig({}), isOwner: false, labelMap });
  assert.doesNotMatch(mgrHtml, /banVisitorPermanently/);
  assert.doesNotMatch(mgrHtml, /saveJevWatchConfig/);
  assert.doesNotMatch(mgrHtml, /jevWatchAddRegion/);
  assert.doesNotMatch(mgrHtml, /setVisitorLabel\('ip:118\.42\.10\.55',''\)/);
  assert.match(mgrHtml, /🕵️ 감시/);
  assert.match(mgrHtml, /원장 전용 편집 항목/);
});

test('saveJevWatchConfig는 매니저·잘못된 값을 차단하고 원장 저장 시 app_settings에 기록한다', async () => {
  const upserts = [];
  const statuses = [];
  let rendered = 0;

  function makeRoot(rowsInit, fh = '0.72', fl = '0.32', ih = '2.10') {
    const rows = rowsInit.map(r => ({
      getAttribute: k => (k === 'data-jw-id' ? r.id : null),
      querySelector: sel => {
        if (sel === '.jw-reg-ko') return { value: r.label_ko };
        if (sel === '.jw-reg-on') return { checked: r.enabled };
        if (sel === '.jw-reg-aliases') return { value: r.aliases.join(', ') };
        return null;
      },
    }));
    const msgEl = { textContent: '' };
    return {
      msgEl,
      querySelectorAll: sel => (sel === '#jevWatchRegionRows [data-jw-row]' ? rows : []),
      querySelector: sel => {
        if (sel === '#jevWatchFitsHigh') return { value: fh };
        if (sel === '#jevWatchFitsLow') return { value: fl };
        if (sel === '#jevWatchIntensityHigh') return { value: ih };
        if (sel === '#jevWatchMsgImmediate') return { value: '🚨 [테스트] 감지' };
        if (sel === '#jevWatchMsgDigest') return { value: '📋 [테스트] 요약' };
        if (sel === '#jevWatchSaveMsg') return msgEl;
        return null;
      },
    };
  }

  const mgrCtx = makeSandbox({
    ME: { role: 'manager' },
    sb: { from: () => ({ upsert: async p => { upserts.push(p); return { error: null }; } }) },
  });
  await mgrCtx.saveJevWatchConfig(makeRoot([{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }]));
  assert.equal(upserts.length, 0);

  const badCtx = makeSandbox({
    ME: { role: 'owner' },
    sb: { from: () => ({ upsert: async p => { upserts.push(p); return { error: null }; } }) },
  });
  const badRoot = makeRoot([{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }], '0.20', '0.30', '2.0');
  await badCtx.saveJevWatchConfig(badRoot);
  assert.equal(upserts.length, 0);
  assert.match(badRoot.msgEl.textContent, /즉시 보고 상한/);

  const ownerCtx = makeSandbox({
    ME: { role: 'owner' },
    setStatus: s => statuses.push(s),
    render: async () => { rendered += 1; },
    sb: {
      from: tbl => ({
        upsert: async (payload, opts) => {
          upserts.push({ tbl, payload, opts });
          return { error: null };
        },
      }),
    },
  });
  const okRoot = makeRoot([
    { id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산', 'asan'] },
    { id: 'sejong', label_ko: '세종시', enabled: true, aliases: ['세종', 'sejong'] },
  ]);
  await ownerCtx.saveJevWatchConfig(okRoot);
  assert.equal(upserts.length, 1);
  assert.equal(upserts[0].tbl, 'app_settings');
  assert.equal(upserts[0].payload.key, 'visitor_watch.config');
  const saved = JSON.parse(ownerCtx.SETTINGS['visitor_watch.config']);
  assert.equal(saved.target_regions.length, 2);
  assert.equal(saved.thresholds.fits_high, 0.72);
  assert.equal(saved.messages.immediate_title, '🚨 [테스트] 감지');
  assert.deepEqual(Array.from(statuses), ['saving', 'saved']);
  assert.equal(rendered, 1);
});

test('jevWatchAddRegion·jevWatchDelRegion은 최소 1곳을 보존하고 매니저 호출을 차단한다', () => {
  const inserted = [];
  const rowList = [];
  const mkRow = (id, label_ko) => {
    const r = {
      getAttribute: k => (k === 'data-jw-id' ? id : null),
      querySelector: sel => (sel === '.jw-reg-ko' ? { value: label_ko } : sel === '.jw-reg-on' ? { checked: true } : { value: label_ko }),
      remove: () => {
        const idx = rowList.indexOf(r);
        if (idx >= 0) rowList.splice(idx, 1);
      },
    };
    return r;
  };
  rowList.push(mkRow('asan', '아산시'));
  const lblEl = { value: '천안동남' };
  const alEl = { value: 'dongnam' };
  const msgEl = { textContent: '' };
  const host = {
    querySelectorAll: sel => (sel === '#jevWatchRegionRows [data-jw-row]' ? rowList : []),
    querySelector: sel => {
      if (sel === '#jevWatchNewLabel') return lblEl;
      if (sel === '#jevWatchNewAliases') return alEl;
      if (sel === '#jevWatchRegionRows') return {
        insertAdjacentHTML: (_pos, h) => {
          inserted.push(h);
          rowList.push(mkRow('r_new', '천안동남'));
        },
      };
      if (sel === '#jevWatchSaveMsg') return msgEl;
      return null;
    },
  };

  const mgrCtx = makeSandbox({ ME: { role: 'manager' } });
  mgrCtx.jevWatchAddRegion(host);
  assert.equal(inserted.length, 0);

  const ownerCtx = makeSandbox({ ME: { role: 'owner' } });
  ownerCtx.jevWatchAddRegion(host);
  assert.equal(inserted.length, 1);
  assert.equal(rowList.length, 2);
  assert.match(inserted[0], /천안동남/);
  assert.equal(lblEl.value, '');

  const fakeBtn = { closest: () => rowList[rowList.length - 1] };
  ownerCtx.jevWatchDelRegion(fakeBtn, host);
  assert.equal(rowList.length, 1);
  ownerCtx.jevWatchDelRegion(fakeBtn, host);
  assert.equal(rowList.length, 1);
  assert.match(msgEl.textContent, /최소 1곳/);
});

test('hr.html renderTraffic 연동과 전체 <script> 문법이 깨지지 않는다', () => {
  assert.match(html, /jevWatchPanelHtml\(\{report:jevWatchReport\(SETTINGS\),config:jevWatchConfig\(SETTINGS\),isOwner:ME\.role==='owner',labelMap\}\)/);
  const scripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 1, 'hr.html 인라인 스크립트가 있어야 함');
  for (const [, code] of scripts) {
    new vm.Script(code);
  }
});
