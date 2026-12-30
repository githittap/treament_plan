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
  assert.match(ownerHtml, /<th>방문\(7·10·30일\) · 구역<\/th>/);
  assert.match(ownerHtml, /<b>7일 0회 · 10일 0회 · 30일 1회<\/b> \/ 5구역/);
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

test('Split View 구조와 첫 행 자동 선택(jw-active)을 렌더링한다', () => {
  const ctx = makeSandbox();
  const rep = {
    generated_at: '2026-12-20T23:00:00+09:00',
    summary: { total_clusters: 2, candidates: 2, immediate_count: 1, digest_count: 1, dropped_count: 0 },
    items: [
      { cluster_id: 'ip:49.167.69.87', action: 'daily_digest', ip: '49.167.69.87', ips: ['49.167.69.87'], cities: ['Suwon'], country: 'KR', device_type: 'desktop', isp_type: 'kr_wired_broadband', traffic_source: 'organic', visits_30d: 1, section_count: 2, total_dwell_sec: 674, fits: 0.87, intensity: 1.51, suspect_type: 'organic_competitor_spy', last_seen: '2026-12-20T22:20:00+09:00' },
      { cluster_id: 'ip:114.29.50.104', action: 'daily_digest', ip: '114.29.50.104', ips: ['114.29.50.104'], cities: ['Tangjin'], country: 'KR', device_type: 'mobile', isp_type: 'kr_mobile_carrier', traffic_source: 'paid_search', visits_30d: 3, section_count: 1, total_dwell_sec: 45, fits: 0.60, intensity: 0.64, last_seen: '2026-12-20T22:38:00+09:00' },
    ],
  };
  const out = ctx.jevWatchPanelHtml({ report: rep, config: ctx.jevWatchConfig({}), isOwner: true });
  assert.match(out, /id="jevWatchReportCard"/);
  assert.match(out, /class="jw-split"/);
  assert.match(out, /id="jevWatchSplitDetail"/);
  assert.match(out, /class="jw-row jw-active" data-jw-rowkey="ip:114\.29\.50\.104"/);
});

test('mkFeed 세션·이벤트 연동과 클릭·핵심만 필터가 정상 작동한다', () => {
  const ctx = makeSandbox();
  const rep = {
    generated_at: '2026-12-20T23:00:00+09:00',
    summary: { total_clusters: 1, candidates: 1, immediate_count: 0, digest_count: 1, dropped_count: 0 },
    items: [
      { cluster_id: 'ip:49.167.69.87', action: 'daily_digest', ip: '49.167.69.87', ips: ['49.167.69.87'], cities: ['Suwon'], country: 'KR', device_type: 'desktop', isp_type: 'kr_wired_broadband', traffic_source: 'organic', visits_30d: 1, section_count: 2, total_dwell_sec: 674, fits: 0.87, intensity: 1.51, suspect_type: 'organic_competitor_spy', last_seen: '2026-12-20T22:20:00+09:00' },
    ],
  };
  const mkFeed = {
    days: 7,
    fetchedAt: { 7: Date.now() },
    loadingDays: {},
    errDays: {},
    sessionsByDays: {
      7: [{
        mk_id: 'e5a8a9e5-1111-2222-3333-444455556666',
        legacy_vid: 'vid_abc123',
        fp: '650b16d5abcdef',
        ip: '49.167.69.87',
        last_dt: '2026-12-20 22:20:00',
        consented: 1,
        events: 70,
        channel: 'referral',
        doc_ref: 'https://pcmap.place.naver.com/hospital/156/home',
        entry_path: '/',
      }],
    },
    evById: {
      'e5a8a9e5-1111-2222-3333-444455556666': [
        { ev_dt: '2026-12-20 22:15:38', ev_type: '스크롤흐름', ev_val: '최고 1% · 방향전환 1', path: '/' },
        { ev_dt: '2026-12-20 22:15:47', ev_type: '마우스 이동', ev_val: '53회 · 2133px', path: '/' },
        { ev_dt: '2026-12-20 22:15:51', ev_type: 'click', ev_val: '비급여 비용 안내', x: 1078, y: 125, path: '/' },
        { ev_dt: '2026-12-20 22:15:51', ev_type: '탭이탈', ev_val: '17초', path: '/' },
        { ev_dt: '2026-12-20 22:15:57', ev_type: 'scroll', ev_val: '25', path: '/price.php' },
      ],
    },
    evBusy: {},
    selectedRowKey: 'ip:49.167.69.87',
    selectedMkIdByRow: {},
    evFilter: 'all',
  };

  const fullHtml = ctx.jevWatchPanelHtml({ report: rep, config: ctx.jevWatchConfig({}), isOwner: true, mkFeed });
  assert.match(fullHtml, /pcmap\.place\.naver\.com\/hospital\/156\/home/);
  assert.match(fullHtml, /🔗 기존ID/);
  assert.match(fullHtml, /70건/);
  assert.match(fullHtml, /클릭<\/b> 비급여 비용 안내/);
  assert.match(fullHtml, /탭이탈<\/b> 17초/);
  assert.match(fullHtml, /\/price\.php/);
  assert.match(fullHtml, /스크롤흐름/);
  assert.match(fullHtml, /마우스 이동/);

  mkFeed.evFilter = 'key';
  const keyHtml = ctx.jevWatchDetailHtml({ item: rep.items[0], mkFeed, isOwner: true, rowKey: 'ip:49.167.69.87' });
  assert.doesNotMatch(keyHtml, /스크롤흐름/);
  assert.doesNotMatch(keyHtml, /마우스 이동/);
  assert.match(keyHtml, /비급여 비용 안내/);
  assert.match(keyHtml, /탭이탈/);
});

test('feed.php 응답의 XSS 페이로드는 완전히 이스케이프된다', () => {
  const ctx = makeSandbox();
  const item = { cluster_id: 'ip:1.2.3.4', ip: '1.2.3.4', ips: ['1.2.3.4'], cities: ['Seoul'], country: 'KR' };
  const mkFeed = {
    days: 7,
    fetchedAt: { 7: Date.now() },
    loadingDays: {},
    errDays: {},
    sessionsByDays: {
      7: [{
        mk_id: 'sess-xss-1',
        ip: '1.2.3.4',
        last_dt: '2026-12-20 22:00:00',
        events: 1,
        channel: 'referral',
        doc_ref: 'https://evil.example/<script>alert(1)</script>',
        entry_path: '/<img src=x onerror=alert(2)>',
      }],
    },
    evById: {
      'sess-xss-1': [
        { ev_dt: '2026-12-20 22:00:01', ev_type: 'click', ev_val: '<script>xss()</script>', path: '/<img src=x onerror=alert(3)>' },
      ],
    },
    evBusy: {},
    selectedRowKey: 'ip:1.2.3.4',
    selectedMkIdByRow: {},
    evFilter: 'all',
  };
  const out = ctx.jevWatchDetailHtml({ item, mkFeed, isOwner: true, rowKey: 'ip:1.2.3.4' });
  assert.doesNotMatch(out, /<script>/);
  assert.doesNotMatch(out, /<img src=x/);
  assert.match(out, /&lt;script&gt;xss\(\)&lt;\/script&gt;/);
});

test('feed.php 매칭 세션이 없으면 30일·90일 확장 조회 버튼과 안내를 표시한다', () => {
  const ctx = makeSandbox();
  const item = { cluster_id: 'ip:9.8.7.6', ip: '9.8.7.6', ips: ['9.8.7.6'], cities: ['Asan'], country: 'KR', sections_viewed: ['implant', 'price'] };
  const mkFeed = {
    days: 7,
    fetchedAt: { 7: Date.now() },
    loadingDays: {},
    errDays: {},
    sessionsByDays: { 7: [] },
    evById: {},
    evBusy: {},
    selectedRowKey: 'ip:9.8.7.6',
    selectedMkIdByRow: {},
    evFilter: 'all',
  };
  const out = ctx.jevWatchDetailHtml({ item, mkFeed, isOwner: true, rowKey: 'ip:9.8.7.6' });
  assert.match(out, /최근 7일 공식 홈페이지 상세 기록에서 일치하는 세션이 없습니다/);
  assert.match(out, /🔍 30일 기록에서 더 찾기/);
  assert.match(out, /🔍 90일 전체 조회/);
  assert.match(out, /jw-sec-chip/);
  assert.match(out, /implant/);
  assert.match(out, /비급여 수가/);
});

test('jevWatchLoadMkFeed·jevWatchLoadSessionEvents는 원장에게만 X-Mkstat-Jwt 헤더로 호출하고 URL 토큰과 매니저 호출을 차단한다', async () => {
  const calls = [];
  const mkFetch = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: true,
      status: 200,
      json: async () => url.includes('&id=') ? { ok: true, events: [{ ev_type: 'pv' }] } : { ok: true, sessions: [{ mk_id: 's1' }] },
    };
  };

  // 매니저 차단
  const mgrCtx = makeSandbox({
    ME: { role: 'manager' },
    mkstatOwnerJwt: async () => 'SHOULD_NOT_BE_CALLED',
    fetch: mkFetch,
  });
  await mgrCtx.jevWatchLoadMkFeed(7, true);
  await mgrCtx.jevWatchLoadSessionEvents('s1', true);
  assert.equal(calls.length, 0);

  // 원장 정상 호출 (쿼리 token 없음 + X-Mkstat-Jwt 헤더)
  const ownerCtx = makeSandbox({
    ME: { role: 'owner' },
    mkstatOwnerJwt: async () => 'OWNER_JWT_FOR_FEED',
    fetch: mkFetch,
  });
  await ownerCtx.jevWatchLoadMkFeed(7, true);
  await ownerCtx.jevWatchLoadSessionEvents('s1', true);
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.doesNotMatch(c.url, /[?&]token=/);
    assert.equal(c.opts.headers['X-Mkstat-Jwt'], 'OWNER_JWT_FOR_FEED');
  }
});

test('신규: 구역 한글·체류시간·스크롤 시각화 & 낮은 의심 한글화 & 타임라인 3탭 분리', () => {
  const ctx = makeSandbox();
  assert.equal(ctx.jevWatchSuspectLabel('(not_used_below_0.70)'), '낮은 의심(0.70 미만)');
  const item = {
    cluster_id: 'ip:1.2.3.4',
    ip: '1.2.3.4',
    ips: ['1.2.3.4'],
    cities: ['Seoul'],
    country: 'KR',
    sections_viewed: ['home', 'pricing_non_covered', 'doctors_staff'],
    dwell_per_section: { home: 25, pricing_non_covered: 132, doctors_staff: 45 },
    scroll_levels: { home: 50, pricing_non_covered: 95, doctors_staff: 75 },
  };
  const secHtml = ctx.jevWatchRenderSectionsHtml(item);
  assert.match(secHtml, /비급여 수가/);
  assert.match(secHtml, /2분 12초/);
  assert.match(secHtml, /스크롤 95%/);
  assert.match(secHtml, /jw-sec-chip sens/);

  const mkFeed = {
    days: 7,
    fetchedAt: { 7: Date.now() },
    loadingDays: {},
    errDays: {},
    sessionsByDays: { 7: [{ mk_id: 'm1', ip: '1.2.3.4', events: 5, last_dt: '2026-12-23 12:00:00' }] },
    evById: {
      m1: [
        { ev_dt: '2026-12-23 12:00:00', path: '/price.php', ev_type: 'price_item', ev_val: '오스템 임플란트' },
        { ev_dt: '2026-12-23 12:00:38', path: '/price.php', ev_type: 'video_play', ev_val: '병원소개 (0:10)' },
        { ev_dt: '2026-12-23 12:00:40', path: '/price.php', ev_type: 'click', ev_val: '' },
        { ev_dt: '2026-12-23 12:00:45', path: '/price.php', ev_type: 'mouse', ev_val: '4,100,2' },
        { ev_dt: '2026-12-23 12:00:50', path: '/price.php', ev_type: 'tabhide', ev_val: '10' },
      ],
    },
    evBusy: {},
    selectedRowKey: 'ip:1.2.3.4',
    selectedMkIdByRow: { 'ip:1.2.3.4': 'm1' },
    evFilter: 'key',
  };
  const keyOut = ctx.jevWatchDetailHtml({ item, mkFeed, isOwner: true, rowKey: 'ip:1.2.3.4' });
  assert.match(keyOut, /🎯 실질 행동 2/);
  assert.match(keyOut, /🛡️ 보안 신호 1/);
  assert.match(keyOut, /📋 전체 5/);
  assert.match(keyOut, /오스템 임플란트/);
  assert.match(keyOut, /병원소개 \(0:10\)/);
  assert.match(keyOut, /약 38초 체류/);
  assert.doesNotMatch(keyOut, /4,100,2/);
  assert.doesNotMatch(keyOut, /이름 없는 버튼/);

  mkFeed.evFilter = 'sec';
  const secOut = ctx.jevWatchDetailHtml({ item, mkFeed, isOwner: true, rowKey: 'ip:1.2.3.4' });
  assert.match(secOut, /다른 탭으로 이동 \(10초 화면 유지\)/);
});

test('신규: 월간 캘린더 기간필터(visit_dates 매칭) & BAN 기록부 렌더·CSV/TSV 생성', () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: (x) => String(x || '').trim() });
  ctx.window._trafficCalState = {
    month: '2026-12',
    start: '2026-12-18',
    end: '2026-12-20',
    mode: 'suspect',
    dayCounts: { '2026-12-18': 12, '2026-12-19': 20 },
    loadedMonths: { '2026-12': true },
    loadingMonths: {},
    allRows: [],
  };
  const rep = {
    generated_at: '2026-12-23T12:00:00+09:00',
    items: [
      { ip: '1.1.1.1', visit_dates: ['2026-12-18', '2026-12-22'], last_seen: '2026-12-22T10:00:00+09:00', fits: 0.9 },
      { ip: '2.2.2.2', visit_dates: ['2026-12-23'], last_seen: '2026-12-23T10:00:00+09:00', fits: 0.8 },
    ],
  };
  const sorted = ctx.jevWatchGetSortedItems(rep);
  assert.equal(sorted.effectiveFilter, 'cal');
  assert.equal(sorted.items.length, 1);
  assert.equal(sorted.items[0].ip, '1.1.1.1');

  const calHtml = ctx.trafficCalCardHtml({ report: rep, isOwner: true, labelMap: new Map() });
  assert.match(calHtml, /📅 날짜별 방문자 캘린더/);
  assert.match(calHtml, /2026-12-18 ~ 2026-12-20/);
  assert.match(calHtml, /12\/18~20/);

  const settings = {
    'visitor_watch.ban_archive': JSON.stringify({
      updated_at: '2026-12-23T12:00:00+09:00',
      items: [{
        ip: '112.169.13.38',
        ip_version: 4,
        banned_at: '2026-12-23T12:40:00+09:00',
        cities: ['Seoul'],
        country: 'KR',
        device_type: 'desktop',
        visits_30d: 1,
        total_dwell_sec: 571,
        sections_viewed: ['pricing_non_covered'],
        triggers: ['high_action_density'],
        fits: 0.95,
        intensity: 2.54,
        suspect_type: 'organic_competitor_spy',
        clarity_id: 'abc12345',
        ad_sync: { naver: 'synced', google: 'synced' },
        memo: '서울 정탐',
      }],
    }),
  };
  const banHtml = ctx.banArchivePanelHtml({ settings, isOwner: true, labelMap: new Map([['ip:112.169.13.38', { label: 'banned' }]]) });
  assert.match(banHtml, /🚫 BAN 기록부/);
  assert.match(banHtml, /112\.169\.13\.38/);
  assert.match(banHtml, /비급여 수가/);
  assert.match(banHtml, /📥 CSV 다운로드/);
  assert.match(banHtml, /📋 구글시트 복사/);
  // 매니저에게는 숨김
  assert.equal(ctx.banArchivePanelHtml({ settings, isOwner: false }), '');
  assert.equal(ctx.trafficCalCardHtml({ report: rep, isOwner: false }), '');
});

test('신규: 한글 번역 헬퍼(유입·기기·통신망·진료권·도시) 및 XSS 이스케이프', () => {
  const ctx = makeSandbox();
  assert.equal(ctx.jevKoChannel('paid_search'), '유료광고');
  assert.equal(ctx.jevKoChannel('organic'), '자연검색');
  assert.equal(ctx.jevKoChannel('direct'), '직접방문');
  assert.equal(ctx.jevKoChannel('referral'), '외부경유');
  assert.equal(ctx.jevKoDevice('mobile'), '모바일');
  assert.equal(ctx.jevKoDevice('desktop'), 'PC');
  assert.equal(ctx.jevKoIsp('kr_mobile_carrier'), '국내 모바일망');
  assert.equal(ctx.jevKoIsp('kr_wired_broadband'), '국내 유선망');
  assert.equal(ctx.jevKoArea('in'), '진료권 안');
  assert.equal(ctx.jevKoArea('out'), '진료권 밖');
  assert.equal(ctx.jevKoLoc(['Cheonan', 'Goyang-si', 'Seongnam-si'], 'KR'), '천안, 고양, 성남');
  assert.equal(ctx.jevKoLoc(['Wŏnju'], 'KR'), '원주');
  assert.equal(ctx.jevKoLoc(['Tangjin'], 'KR'), '당진');
  assert.equal(ctx.jevKoLoc(['Moscow'], 'RU'), 'Moscow (러시아)');
  assert.equal(ctx.jevKoCity("Seoul'<script>"), "Seoul'<script>");

  const rep = {
    generated_at: '2026-12-23T12:00:00+09:00',
    summary: { total_clusters: 1, candidates: 1, immediate_count: 0, digest_count: 1, dropped_count: 0 },
    items: [{
      cluster_id: 'ip:125.138.242.210',
      action: 'daily_digest',
      ip: '125.138.242.210',
      ips: ['125.138.242.210'],
      cities: ['Cheonan', 'Goyang-si'],
      country: 'KR',
      device_type: 'mobile',
      isp_type: 'kr_mobile_carrier',
      traffic_source: 'paid_search',
      service_area_match: 'in',
      visits_30d: 2,
      section_count: 1,
      total_dwell_sec: 13,
      fits: 0.61,
      intensity: 0.90,
      suspect_type: '(not_used_below_0.70)',
    }],
  };
  const out = ctx.jevWatchPanelHtml({ report: rep, config: ctx.jevWatchConfig({}), isOwner: true });
  assert.match(out, /천안, 고양 · 모바일 · 국내 모바일망/);
  assert.match(out, /유료광고/);
  assert.match(out, /진료권 안/);
  assert.match(out, /jw-score-cell/);
  assert.doesNotMatch(out, /kr_mobile_carrier/);
  assert.doesNotMatch(out, /paid_search/);
});

test('신규: 영구 차단 목록 이력 서랍(banGroupLandingRowsToVisits · banHistoryDrawerHtml · 동네환자 경고)', () => {
  const ctx = makeSandbox();
  const visits = ctx.banGroupLandingRowsToVisits([
    { session_id: 's1', created_at: '2026-12-22T01:00:00Z', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0 iPhone', ad: 'homepage', event_type: 'page_view', detail: { path: '/price.php', clarity_id: 'cid1234' }, stay_sec: 45, click_ids: {} },
    { session_id: 's2', created_at: '2026-12-22T01:05:00Z', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0 iPhone', ad: 'homepage', event_type: 'click', detail: { path: '/doctor.php', label: '대표원장 이력' }, stay_sec: 80, click_ids: { n_media: 'nm1' } },
    { session_id: 's3', created_at: '2026-12-22T02:00:00Z', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0 iPhone', ad: 'homepage', event_type: 'page_view', detail: { path: '/' }, stay_sec: 30, click_ids: {} },
  ]);
  assert.equal(visits.length, 2); // 30분 내 s1+s2 병합=1회, 55분 뒤 s3=별도 1회
  const vMerged = visits.find(v => v.pageViews === 2);
  assert.ok(vMerged);
  assert.equal(vMerged.dwellSec, 300);
  assert.equal(vMerged.channel, 'paid_search');
  assert.equal(vMerged.cid, 'cid1234');
  assert.ok(vMerged.clicks.includes('대표원장 이력'));

  const snap = {
    ip: '180.67.122.155',
    cities: ['Asan'],
    country: 'KR',
    device_type: 'mobile',
    isp_type: 'kr_mobile_carrier',
    traffic_source: 'organic',
    visits_30d: 3,
    total_dwell_sec: 320,
    fits: 0.72,
    intensity: 1.25,
    suspect_type: 'periodic_monitor',
    sections_viewed: ['pricing_non_covered'],
    triggers: ['weekly_or_periodic_revisit'],
    false_ban_alert: 'warn_local_patient',
    false_ban_patient_prob: 0.81,
    false_ban_reason: '진료권 내 재방문 환자 패턴',
    ad_sync: { naver: 'synced', google: 'synced' },
  };
  const ownerHtml = ctx.banHistoryDrawerHtml({ ip: '180.67.122.155', snapshot: snap, visits, loading: false, error: '', isOwner: true });
  assert.match(ownerHtml, /동네환자 오차단 가능성/);
  assert.match(ownerHtml, /81%/);
  assert.match(ownerHtml, /returnBannedVisitor\('180\.67\.122\.155'\)/);
  assert.match(ownerHtml, /아산 · 모바일 · 국내 모바일망 · 자연검색/);
  assert.match(ownerHtml, /대표원장 이력/);
  assert.match(ownerHtml, /비급여 수가/);
  assert.match(ownerHtml, /유료광고/);
  assert.equal(ctx.banHistoryDrawerHtml({ ip: '180.67.122.155', snapshot: snap, visits, isOwner: false }), '');
});

test('신규: banIsFalseBanAlert 불리언/문자열 통일, 위험점수·버튼그룹 및 keepBannedDismissWarn', async () => {
  const ctx = makeSandbox({ trafficNormalizeIp: x => String(x || '').trim() });
  assert.equal(ctx.banIsFalseBanAlert({ false_ban_alert: true }), true);
  assert.equal(ctx.banIsFalseBanAlert({ false_ban_alert: 1 }), true);
  assert.equal(ctx.banIsFalseBanAlert({ false_ban_alert: 'warn_local_patient' }), true);
  assert.equal(ctx.banIsFalseBanAlert({ false_ban_alert: 'true' }), true);
  assert.equal(ctx.banIsFalseBanAlert({ false_ban_alert: false }), false);
  assert.equal(ctx.banIsFalseBanAlert({ false_ban_alert: 'false' }), false);
  assert.equal(ctx.banIsFalseBanAlert({ false_ban_alert: null }), false);
  assert.equal(ctx.banIsFalseBanAlert({}), false);

  const boolSnap = {
    ip: '180.67.122.155',
    cities: ['Asan'],
    country: 'KR',
    device_type: 'mobile',
    false_ban_alert: true,
    false_ban_patient_prob: 0.88,
    false_ban_risk_score: 2.3,
  };
  const drawerHtml = ctx.banHistoryDrawerHtml({ ip: '180.67.122.155', snapshot: boolSnap, visits: [], loading: false, error: '', isOwner: true });
  assert.match(drawerHtml, /동네환자 오차단 가능성/);
  assert.match(drawerHtml, /88%/);
  assert.match(drawerHtml, /위험 2\.3\/3/);
  assert.match(drawerHtml, /class="tr-btn-group"/);
  assert.match(drawerHtml, /keepBannedDismissWarn\('180\.67\.122\.155'\)/);

  const archHtml = ctx.banArchivePanelHtml({
    settings: { 'visitor_watch.ban_archive': JSON.stringify({ items: [boolSnap] }) },
    isOwner: true,
    labelMap: new Map([['ip:180.67.122.155', { label: 'banned' }]]),
  });
  assert.match(archHtml, /동네환자 가능 88%/);
  assert.match(archHtml, /🚫 차단 유지/);
  assert.match(archHtml, /class="tr-arch-details"/);

  const noWarnDrawer = ctx.banHistoryDrawerHtml({ ip: '180.67.122.155', snapshot: { ...boolSnap, false_ban_alert: false }, visits: [], isOwner: true });
  assert.doesNotMatch(noWarnDrawer, /동네환자 오차단 가능성/);

  // keepBannedDismissWarn 가드 및 원자 RPC 호출 검증 (app_settings 직접 upsert·visitor_ip_labels 무변경)
  const rpcCalls = [];
  let rendered = 0;
  const settings = { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [{ ...boolSnap }] }) };
  const makeWarnCtx = (role, locked = false) => makeSandbox({
    ME: { role },
    TRAFFIC_LABELS_LOCKED: locked,
    TRAFFIC_LOCK_MSG: '잠김',
    SETTINGS: settings,
    confirm: () => true,
    alert: () => {},
    render: async () => { rendered++; },
    sb: {
      from: tbl => { throw new Error('MUST NOT call direct from(' + tbl + ')'); },
      rpc: async (name, args) => {
        rpcCalls.push({ name, args });
        return { data: { ok: true, patched: 1, inserted: false }, error: null };
      },
    },
  });
  await makeWarnCtx('manager').keepBannedDismissWarn('180.67.122.155');
  assert.equal(rpcCalls.length, 0);
  await makeWarnCtx('owner', true).keepBannedDismissWarn('180.67.122.155');
  assert.equal(rpcCalls.length, 0);
  await makeWarnCtx('owner', false).keepBannedDismissWarn('180.67.122.155');
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, 'visitor_patch_keep_banned_atomic');
  assert.equal(rpcCalls[0].args.p_ip, '180.67.122.155');
  const saved = JSON.parse(settings['visitor_watch.ban_archive']);
  assert.equal(saved.items[0].false_ban_alert, false);
  assert.equal(saved.items[0].false_ban_reviewed, 'kept_banned');
  assert.equal(rendered, 1);
});

test('신규: panel.js 충돌 방지(jevWatchReportCard는 .card 미사용) 및 data-tr-sec 탭 소속 확인', () => {
  const ctx = makeSandbox();
  const out = ctx.jevWatchPanelHtml({ report: null, config: ctx.jevWatchConfig({}), isOwner: true });
  assert.match(out, /<div class="tr-card" id="jevWatchReportCard" data-tr-sec="suspect">/);
  assert.match(out, /<div class="card" id="jevWatchConfigCard" data-tr-sec="cfg">/);
  assert.match(out, /class="tr-empty-state"/);
});

test('신규: 캘린더 날짜 클릭 기본값(all)·인라인 IP 목록·의심자 교차 배지·검색·행 펼침 타임라인·XSS 방지', () => {
  const ctxDefault = makeSandbox({ window: {}, trafficNormalizeIp: (x) => String(x || '').trim() });
  assert.equal(ctxDefault.trafficCalState().mode, 'all');

  const rep = {
    generated_at: '2026-12-23T20:00:00+09:00',
    items: [{
      ip: '1.1.1.1',
      ips: ['1.1.1.1'],
      visit_dates: ['2026-12-21'],
      last_seen: '2026-12-21T10:00:00+09:00',
      visits_30d: 3,
      total_dwell_sec: 120,
      fits: 0.91,
      intensity: 1.82,
      suspect_type: 'organic_competitor_spy',
      sections_viewed: ['pricing_non_covered'],
      dwell_per_section: { pricing_non_covered: 120 },
      scroll_levels: { pricing_non_covered: 80 },
      triggers: ['pricing_focus'],
      cities: ['Seoul'],
      country: 'KR',
      device_type: 'desktop',
    }],
  };
  const labelMap = new Map([
    ['ip:2.2.2.2', { label: 'auto_ban_exempt' }],
  ]);

  // 1) suspect 모드: 달력 아래에 매칭 의심자 목록 + 펼침 서랍 바로 렌더
  const ctxSus = makeSandbox({ window: {}, trafficNormalizeIp: (x) => String(x || '').trim() });
  ctxSus.window._trafficCalState = {
    month: '2026-12', start: '2026-12-21', end: '2026-12-21', mode: 'suspect', query: '', expandedIp: '1.1.1.1',
    dayCounts: { '2026-12-21': 191 }, loadedMonths: { '2026-12': true }, loadingMonths: {}, allRows: [], allKey: '', allLoading: false, allError: '',
  };
  const susHtml = ctxSus.trafficCalCardHtml({ report: rep, isOwner: true, labelMap });
  assert.match(susHtml, /📋 2026-12-21 방문자 목록/);
  assert.match(susHtml, /1\.1\.1\.1/);
  assert.match(susHtml, /비급여 수가/);
  assert.match(susHtml, /jw-cal-drawer/);
  assert.match(susHtml, /스크롤 80%/);

  // 2) all 모드: 전체 방문자 IP + 환자 복구 배지 + 의심 교차 배지 + 타임라인 + XSS 방지
  const ctxAll = makeSandbox({ window: {}, trafficNormalizeIp: (x) => String(x || '').trim() });
  ctxAll.window._trafficCalState = {
    month: '2026-12', start: '2026-12-21', end: '2026-12-21', mode: 'all', query: '', expandedIp: '2.2.2.2',
    dayCounts: { '2026-12-21': 191 }, loadedMonths: { '2026-12': true }, loadingMonths: {}, allKey: '2026-12-21_2026-12-21', allLoading: false, allError: '',
    allRows: [
      { ip: '1.1.1.1', country: 'KR', city: 'Seoul', isMobile: false, events: 5, dwell: 120, paths: ['/'], clicks: ['예약'], cid: 'abc123', timeline: [], firstAt: '2026-12-21T01:00:00Z', lastAt: '2026-12-21T01:02:00Z' },
      { ip: '2.2.2.2', country: 'KR', city: 'Asan', isMobile: true, events: 3, dwell: 45, paths: ['/'], clicks: ['<script>alert(1)</script>'], cid: '', timeline: [{ at: '2026-12-21T02:00:00Z', path: '/', type: 'click', label: '<img src=x onerror=alert(2)>', stay: 12 }], firstAt: '2026-12-21T02:00:00Z', lastAt: '2026-12-21T02:01:00Z' },
    ],
  };
  const allHtml = ctxAll.trafficCalCardHtml({ report: rep, isOwner: true, labelMap });
  assert.match(allHtml, /👥 전체 방문자 \(2\)/);
  assert.match(allHtml, /🤖 의심자 \(1\)/);
  assert.match(allHtml, /🤖 의심 0\.91/);
  assert.match(allHtml, /✅ 환자 복구/);
  assert.match(allHtml, /jw-cal-tl-row/);
  assert.doesNotMatch(allHtml, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(allHtml, /<img src=x onerror=alert\(2\)>/);

  // 3) 검색 필터 동작
  ctxAll.window._trafficCalState.query = '2.2.2.2';
  const filteredBody = ctxAll.trafficCalResultsBodyHtml({ report: rep, labelMap });
  assert.match(filteredBody, /2\.2\.2\.2/);
  assert.doesNotMatch(filteredBody, /1\.1\.1\.1/);
});

test('신규: 캘린더 날짜 칸 차단 건수·차단·재접속 필터·재진입 막음·차단기기 재접속 배지', () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: (x) => String(x || '').trim() });
  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-23', end: '2026-12-23', mode: 'banned', query: '', expandedIp: '9.9.9.9',
    dayCounts: { '2026-12-23': 50 },
    dayIps: { '2026-12-23': ['9.9.9.9', '7.7.7.7'] },
    dayBlockedIps: { '2026-12-23': ['9.9.9.9'] },
    loadedMonths: { '2026-12': true }, loadingMonths: {},
    allKey: '2026-12-23_2026-12-23', allLoading: false, allError: '',
    allRows: [
      { ip: '9.9.9.9', country: 'KR', city: 'Seoul', isMobile: true, events: 2, blockedCount: 2, dwell: 0, paths: ['/'], clicks: [], cid: '', timeline: [{ at: '2026-12-23T01:00:00Z', path: '/', type: 'banned_blocked', label: '', stay: 0 }], firstAt: '2026-12-23T01:00:00Z', lastAt: '2026-12-23T01:05:00Z' },
      { ip: '7.7.7.7', country: 'KR', city: 'Asan', isMobile: true, events: 1, blockedCount: 0, dwell: 30, paths: ['/'], clicks: [], cid: '', timeline: [], firstAt: '2026-12-23T02:00:00Z', lastAt: '2026-12-23T02:01:00Z' },
    ],
  };
  const rep = {
    generated_at: '2026-12-23T20:00:00+09:00',
    items: [{
      ip: '8.8.8.8', ips: ['8.8.8.8'], visit_dates: ['2026-12-23'], last_seen: '2026-12-23T10:00:00+09:00',
      visits_30d: 2, total_dwell_sec: 40, fits: 0.92, intensity: 1.5, suspect_type: 'hostile_reporter_or_ex_staff',
      sections_viewed: ['home'], triggers: ['banned_device_reentry'], banned_device_reentry: true, reentry_after_ban: true, matched_banned_at: '2026-12-22T10:00:00Z', matched_banned_ips: ['125.138.128.118'],
      cities: ['Seongnam-si'], country: 'KR', device_type: 'mobile',
    }],
  };
  const labelMap = new Map([['ip:9.9.9.9', { label: 'banned' }]]);
  const html = ctx.trafficCalCardHtml({ report: rep, isOwner: true, labelMap });
  assert.match(html, /차단 2/);
  assert.match(html, /🚫 차단·재접속 \(2\)/);
  assert.match(html, /🛡️ 재진입 막음 2회/);
  assert.match(html, /🛡️ 차단됨\(접속 막힘\)/);
  assert.match(html, /🚨 차단 후 재접속/);
  assert.match(html, /차단 후 재접속 대상: .*125\.138\.128\.118/);
  assert.doesNotMatch(html, /7\.7\.7\.7/);
});

test('신규: 재접속 배지 2종 구분(차단 후 재접속 vs 차단기기 옛 IP) 및 legacy labelMap 폴백', () => {
  const ctx = makeSandbox({ window: { _jevWatchFilter: 'all', _jevWatchSort: 'recent' }, trafficNormalizeIp: (x) => String(x || '').trim() });
  const labelMap = new Map([
    ['ip:61.32.229.82', { label: 'banned', memo: '수원 차단', updated_at: '2026-12-23T10:00:00Z' }],
  ]);
  const rep = {
    generated_at: '2026-12-24T01:00:00+09:00',
    items: [
      { ip: '106.101.4.223', last_seen: '2026-12-18T14:37:46Z', visits_30d: 1, total_dwell_sec: 15, banned_device_reentry: true, reentry_after_ban: false, matched_banned_at: '2026-12-23T10:00:00Z', matched_banned_ips: ['61.32.229.82'], fits: 0.84, intensity: 1.42, suspect_type: 'hostile_reporter_or_ex_staff' },
      { ip: '211.235.99.10', last_seen: '2026-12-23T12:00:00Z', visits_30d: 2, total_dwell_sec: 40, banned_device_reentry: true, reentry_after_ban: true, matched_banned_at: '2026-12-23T10:00:00Z', matched_banned_ips: ['61.32.229.82'], fits: 0.91, intensity: 1.85, suspect_type: 'hostile_reporter_or_ex_staff' },
      { ip: '106.101.9.99', last_seen: '2026-12-19T01:00:00Z', visits_30d: 1, total_dwell_sec: 10, banned_device_reentry: true, matched_banned_ips: ['61.32.229.82'], fits: 0.72, intensity: 1.1, suspect_type: 'periodic_monitor' },
    ],
  };
  const jwHtml = ctx.jevWatchReportCardInnerHtml({ report: rep, isOwner: true, labelMap });
  assert.match(jwHtml, /<span class="b wait"[^>]*>🔗 차단기기 옛 IP<\/span>/);
  assert.match(jwHtml, /<span class="b no"[^>]*>🚨 차단 후 재접속<\/span>/);
  assert.match(jwHtml, /차단 전 옛 접속: .*61\.32\.229\.82 \(12-23 19:00\) · 메모: 수원 차단/);
  assert.match(jwHtml, /차단 후 재접속 대상: .*61\.32\.229\.82 \(12-23 19:00\) · 메모: 수원 차단/);
  assert.match(jwHtml, /↳ 2트랙 미발동:/);
  // legacy 항목(reentry_after_ban 없음)도 labelMap.updated_at 비교로 차단기기 옛 IP 판별
  assert.equal(ctx.trafficReentryInfo(rep.items[2], labelMap).afterBan, false);
  assert.equal(ctx.trafficReentryInfo({ banned_device_reentry: true, last_seen: '2026-12-23T15:00:00Z', matched_banned_ips: ['61.32.229.82'] }, labelMap).afterBan, true);
});

test('신규: 재접속 시 과거 차단IP 메모 자동 표시(XSS 이스케이프) 및 달력 차단 IP 메모 노출', () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: (x) => String(x || '').trim() });
  const sub = ctx.trafficReentryMemoSubHtml(
    {
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['125.138.128.118'],
      matched_banned_memos: { '125.138.128.118': 'OO 퇴사자 의심 <script>x</script>' },
    },
    new Map()
  );
  assert.match(sub, /차단 후 재접속 대상: .*125\.138\.128\.118.*메모: OO 퇴사자 의심/);
  assert.match(sub, /↳ 2트랙 미발동: 기기 지문만 일치 · 경보 유지/);
  assert.doesNotMatch(sub, /<script>x<\/script>/);

  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-23', end: '2026-12-23', mode: 'banned', query: '', expandedIp: '',
    dayCounts: { '2026-12-23': 1 }, dayIps: { '2026-12-23': ['9.9.9.9'] }, dayBlockedIps: {},
    loadedMonths: { '2026-12': true }, loadingMonths: {},
    allKey: '2026-12-23_2026-12-23', allLoading: false, allError: '',
    allRows: [{ ip: '9.9.9.9', country: 'KR', city: 'Seoul', isMobile: true, events: 1, blockedCount: 0, dwell: 0, paths: ['/'], clicks: [], cid: '', timeline: [], firstAt: '2026-12-23T01:00:00Z', lastAt: '2026-12-23T01:00:00Z' }],
  };
  const labelMap = new Map([['ip:9.9.9.9', { label: 'banned', memo: '김OO 지인 추정' }]]);
  const calHtml = ctx.trafficCalCardHtml({ report: { items: [] }, isOwner: true, labelMap });
  assert.match(calHtml, /📝 김OO 지인 추정/);
});

test('신규: 팝업·원스크롤 구역 한글 라벨(jevWatchSectionMeta) · 타임라인 80건/상세 · 🎯 팝업+의료진 필터 · banGroupLandingRowsToVisits', async () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: (x) => String(x || '').trim(), trafficNormalizeClarityId: (x) => String(x || '').trim() });

  // 1) jevWatchSectionMeta 신규 구역·팝업 라벨 및 민감(sens) 플래그
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('doctor_jung_yongtae') }, { label: '정용태 대표원장', sens: true });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('doctor_jung_yongtae_history') }, { label: '정용태 원장 약력', sens: true });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('doctor_jung_kyumin') }, { label: '정규민 원장', sens: true });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('doctor_jung_dokyoung') }, { label: '정도경 수석원장', sens: true });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('home_doctors_banner') }, { label: '3인 협진체제 배너', sens: true });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('home_sleep_implant') }, { label: '수면·의식하 임플란트', sens: true });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('home_faq') }, { label: '홈 FAQ', sens: false });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('home_directions') }, { label: '홈 오시는 길', sens: false });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('popup:pop_2') }, { label: '팝업: 수면임플란트', sens: true });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('popup:pop_1') }, { label: '팝업: 임플란트', sens: false });
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('popup:pop_custom') }, { label: '팝업: pop_custom', sens: false });

  // 2) banGroupLandingRowsToVisits에서 section_key/section_dwell/popup 추출
  const visits = ctx.banGroupLandingRowsToVisits([
    { session_id: 's1', created_at: '2026-12-23T01:00:00Z', country: 'KR', city: 'Suwon', user_agent: 'Mozilla/5.0', ad: 'homepage', event_type: 'popup_slide', stay_sec: 10, detail: { path: '/', slide_id: 'pop_2', slides_seen: ['pop_1', 'pop_2'], popup_dwell: { pop_2: 7 } } },
    { session_id: 's1', created_at: '2026-12-23T01:01:00Z', country: 'KR', city: 'Suwon', user_agent: 'Mozilla/5.0', ad: 'homepage', event_type: 'section_dwell', stay_sec: 35, detail: { path: '/', section_dwell: { doctor_jung_yongtae: 18 } } },
  ]);
  assert.equal(visits.length, 1);
  assert.ok(visits[0].sections.includes('popup:pop_2'));
  assert.ok(visits[0].sections.includes('doctor_jung_yongtae'));

  // 3) 🎯 팝업+의료진 필터 및 타임라인 상세 렌더링(80건 상한 포함)
  const fakeEvents = [];
  for (let i = 0; i < 45; i++) {
    fakeEvents.push({
      ip: '49.167.69.87', country: 'KR', city: 'Suwon', user_agent: 'Mozilla/5.0 (Windows NT 10.0)',
      ad: 'homepage', event_type: i === 0 ? 'popup_slide' : (i === 1 ? 'section_view' : 'section_dwell'),
      stay_sec: 10 + i, created_at: `2026-12-23T01:${String(Math.floor(i / 2)).padStart(2, '0')}:${String((i % 2) * 30).padStart(2, '0')}Z`,
      detail: i === 0
        ? { path: '/', slide_id: 'pop_2', method: 'next', slides_seen: ['pop_1', 'pop_2'], popup_dwell: { pop_1: 2, pop_2: 9 } }
        : (i === 1
          ? { path: '/', section_key: 'doctor_jung_yongtae_history' }
          : { path: '/', section_dwell: { doctor_jung_yongtae: 22 } }),
    });
  }
  fakeEvents.push({
    ip: '118.42.99.1', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0 (iPhone)',
    ad: 'homepage', event_type: 'popup_show', stay_sec: 5, created_at: '2026-12-23T02:00:00Z',
    detail: { path: '/', slide_id: 'pop_1', slides_seen: ['pop_1'] },
  });
  ctx.sb = {
    from: () => ({
      select: () => ({
        gte: () => ({
          lt: () => ({
            order: () => ({
              range: async (from) => ({ data: from === 0 ? fakeEvents : [], error: null }),
            }),
          }),
        }),
      }),
    }),
  };
  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-23', end: '2026-12-23', mode: 'combo', query: '', expandedIp: '49.167.69.87',
    dayCounts: { '2026-12-23': 2 }, dayIps: { '2026-12-23': ['49.167.69.87', '118.42.99.1'] }, dayBlockedIps: {},
    loadedMonths: { '2026-12': true }, loadingMonths: {}, allKey: '', allLoading: false, allError: '', allRows: [],
  };
  await ctx.trafficCalLoadAllVisitors('2026-12-23', '2026-12-23');
  const comboRow = ctx.window._trafficCalState.allRows.find((r) => r.ip === '49.167.69.87');
  assert.ok(comboRow);
  assert.equal(comboRow.timeline.length, 45); // 이전 30건 상한을 넘어 80건 상한 동작 확인

  const calHtml = ctx.trafficCalCardHtml({ report: { items: [] }, isOwner: true, labelMap: new Map() });
  assert.match(calHtml, /🎯 팝업\+의료진 \(1\)/);
  assert.match(calHtml, /49\.167\.69\.87/);
  assert.doesNotMatch(calHtml, /118\.42\.99\.1/);
  assert.match(calHtml, /팝업 넘김/);
  assert.match(calHtml, /팝업: 수면임플란트\(next\)/);
  assert.match(calHtml, /구역 열람/);
  assert.match(calHtml, /정용태 원장 약력/);
  assert.match(calHtml, /구역 체류/);

  // 4) 회귀: r과 sus 둘 다 수동 노출 pop_1만 있어도 중복 합산으로 팝업+의료진 오판 금지
  assert.equal(
    ctx.trafficCalIsPopupDoctorCombo(
      { sections: ['popup:pop_1', 'doctor_jung_yongtae'], popupSlides: ['pop_1'], hasPopupInteract: false, hasDoctor: true, paths: ['/'], clicks: [] },
      { sections_viewed: ['home', 'popup:pop_1', 'doctor_jung_yongtae'], popup_slides_seen: ['pop_1'], popup_and_doctor_combo: false }
    ),
    false
  );
  // 5) 회귀: 팝업 밖 일반 메뉴 '수면임플란트' 클릭은 팝업 조작으로 오판 금지
  assert.equal(
    ctx.trafficCalIsPopupDoctorCombo(
      { sections: ['doctor_jung_yongtae'], popupSlides: [], hasPopupInteract: false, hasDoctor: true, paths: ['/'], clicks: ['수면임플란트'] },
      null
    ),
    false
  );
  // 6) 회귀: TRAFFIC_HIDE_CLINIC 활성 시 병원 보호 IP(clinic_ignore)는 배지 카운트와 목록 양쪽에서 제외
  ctx.TRAFFIC_HIDE_CLINIC = true;
  ctx.window._trafficCalState.allRows.push({
    ip: '112.222.12.124', country: 'KR', city: 'Asan', isMobile: false, events: 5, blockedCount: 0, dwell: 30,
    paths: ['/'], sections: ['popup:pop_2', 'doctor_jung_yongtae'], popupSlides: ['pop_1', 'pop_2'],
    hasPopupInteract: true, hasDoctor: true, clicks: [], cid: '', timeline: [], firstAt: '2026-12-23T03:00:00Z', lastAt: '2026-12-23T03:01:00Z',
  });
  const clinicLabels = new Map([['ip:112.222.12.124', { label: 'clinic_ignore', memo: '병원 보조' }]]);
  const calClinicHiddenHtml = ctx.trafficCalCardHtml({ report: { items: [] }, isOwner: true, labelMap: clinicLabels });
  assert.match(calClinicHiddenHtml, /🎯 팝업\+의료진 \(1\)/);
  assert.doesNotMatch(calClinicHiddenHtml, /112\.222\.12\.124/);
});

test('신규: 공식 홈 서버 403 차단 재시도(dayHome403) 달력 건수·차단·재접속 탭·타임라인 합성·XSS 이스케이프', () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: (x) => String(x || '').trim() });
  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-23', end: '2026-12-23', mode: 'banned', query: '', expandedIp: '203.0.113.77',
    dayCounts: { '2026-12-23': 10 },
    dayIps: { '2026-12-23': [] },
    dayBlockedIps: { '2026-12-23': [] },
    dayHome403: {
      '2026-12-23': {
        '203.0.113.77': {
          count: 4,
          last_ts: '2026-12-23T18:30:00+09:00',
          paths: ['/doctor.php', '/<script>alert(1)</script>'],
          ua: 'Mozilla/5.0 (iPhone)',
        },
      },
    },
    loadedHome403Months: { '2026-12': true },
    loadingHome403Months: {},
    loadedMonths: { '2026-12': true },
    loadingMonths: {},
    allKey: '2026-12-23_2026-12-23',
    allLoading: false,
    allError: '',
    allRows: [],
  };
  const html = ctx.trafficCalCardHtml({ report: { items: [] }, isOwner: true, labelMap: new Map() });
  assert.match(html, /차단 1/);
  assert.match(html, /🚫 차단·재접속 \(1\)/);
  assert.match(html, /203\.0\.113\.77/);
  assert.match(html, /🏛️ 홈 403 막음 4회/);
  assert.match(html, /🏛️ 공식 홈 403 차단/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
});

test('신규: 달력 의심자 상세 열기 시 ?tab=traffic 포함 새 탭 URL·네이티브 <a> 링크·원래 탭 고정·딥링크 자동 선택', () => {
  const opened = [];
  const subTabCalls = [];
  const selectRowCalls = [];
  const fakeWin = { opener: { original: true } };
  const ctx = makeSandbox({
    window: {
      open: (url, target, features) => { opened.push({ url, target, features }); return fakeWin; },
    },
    location: {
      origin: 'https://jung-plant.com',
      pathname: '/hr.html',
      search: '?tab=traffic&tr_tab=suspect&tr_row=ip%3A211.229.241.221&tr_cal=2026-12-21_2026-12-21',
    },
    TRAFFIC_SUB_TAB: 'cal',
    setTrafficSubTab: (t) => { subTabCalls.push(t); },
    URLSearchParams,
    trafficNormalizeIp: (x) => String(x || '').trim(),
  });
  const origSelect = ctx.jevWatchSelectRow;
  ctx.jevWatchSelectRow = (rk) => { selectRowCalls.push(rk); return origSelect(rk); };

  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-21', end: '2026-12-21', mode: 'suspect', query: '', expandedIp: '211.229.241.221',
    dayCounts: {}, dayIps: {}, dayBlockedIps: {}, dayHome403: {}, loadedHome403Months: {}, loadingHome403Months: {},
    loadedMonths: {}, loadingMonths: {}, allRows: [], allKey: '', allLoading: false, allError: '',
  };
  const url = ctx.trafficCalDetailTabUrl('ip:211.229.241.221');
  assert.equal(url, 'https://jung-plant.com/hr.html?tab=traffic&tr_tab=suspect&tr_row=ip%3A211.229.241.221&tr_cal=2026-12-21_2026-12-21#traffic');
  assert.doesNotMatch(url, /\?k=/);

  // window.open 호출 시 noopener 문자열을 넘기지 않고 반환 창의 opener를 null 처리하며 원래 탭을 바꾸지 않는다
  const ok = ctx.trafficCalOpenSuspectDetail('ip:211.229.241.221');
  assert.equal(ok, true);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].url, url);
  assert.equal(opened[0].target, '_blank');
  assert.equal(opened[0].features, undefined);
  assert.equal(fakeWin.opener, null);
  assert.equal(subTabCalls.length, 0, '원래 탭의 서브탭을 suspect로 바꾸지 않아야 한다');
  assert.equal(selectRowCalls.length, 0, '원래 탭의 선택 행을 바꾸지 않아야 한다');

  // window.open 이 null을 반환하더라도(팝업 차단·브라우저 정책) 원래 탭을 다른 화면으로 이탈시키지 않는다
  ctx.window.open = () => null;
  const blocked = ctx.trafficCalOpenSuspectDetail('ip:211.229.241.221');
  assert.equal(blocked, false);
  assert.equal(subTabCalls.length, 0, 'window.open null 반환 시에도 원래 탭을 이탈시키지 않는다');
  assert.equal(ctx.TRAFFIC_SUB_TAB, 'cal');

  // 달력 HTML은 네이티브 <a target="_blank" rel="noopener noreferrer"> 링크로 ?tab=traffic 포함 URL을 렌더링한다
  const rep = {
    generated_at: '2026-12-23T12:00:00Z',
    items: [
      { ip: '211.229.241.221', visit_dates: ['2026-12-21'], last_seen: '2026-12-21T03:00:00Z', visits_30d: 3, total_dwell_sec: 120, fits: 0.85, intensity: 1.5, suspect_type: 'competitor_recon', sections_viewed: ['pricing'] },
      { ip: '198.51.100.9', visit_dates: ['2026-12-10'], last_seen: '2026-12-10T03:00:00Z', visits_30d: 2, total_dwell_sec: 90, fits: 0.81, intensity: 1.2, suspect_type: 'competitor_recon', sections_viewed: ['doctor'] },
    ],
  };
  const calHtml = ctx.trafficCalCardHtml({ report: rep, isOwner: true, labelMap: new Map() });
  assert.match(calHtml, /<a class="mini"[^>]*href="https:\/\/jung-plant\.com\/hr\.html\?tab=traffic&amp;tr_tab=suspect&amp;tr_row=ip%3A211\.229\.241\.221&amp;tr_cal=2026-12-21_2026-12-21#traffic"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>🔍 상세 ↗<\/a>/);
  assert.match(calHtml, /<a class="mini stamp"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>🚨 의심 감시 새 탭에서 열기 ↗<\/a>/);
  assert.doesNotMatch(calHtml, /trafficCalOpenSuspectDetail\(/, '달력 버튼은 JS 폴백 대신 네이티브 새 탭 링크를 써야 한다');

  // 새 탭 딥링크 복원 검증
  ctx.window._trafficDeepLinkApplied = false;
  ctx.window._trafficCalState.start = null;
  ctx.window._trafficCalState.end = null;
  ctx.trafficCalApplyUrlDeepLink();
  assert.equal(ctx.window._jevWatchFilter, 'all');
  assert.equal(ctx.jevWatchMkState().selectedRowKey, 'ip:211.229.241.221');
  assert.equal(ctx.window._trafficCalState.start, '2026-12-21');
  assert.equal(ctx.window._trafficCalState.end, '2026-12-21');

  // tr_cal 범위 밖이지만 report.items에 존재하는 tr_row(예: all 모드 서랍에서 연 경우)도 탈락시키지 않고 선택 유지
  ctx.jevWatchMkState().selectedRowKey = 'ip:198.51.100.9';
  const sorted = ctx.jevWatchGetSortedItems(rep);
  assert.equal(sorted.effectiveFilter, 'all');
  assert.ok(sorted.items.some((it) => it.ip === '198.51.100.9'));

  // 새 탭에서 전체(90일) / 오늘(24시간) 버튼을 누르면 cal 날짜 필터가 풀려 정상 전환된다
  ctx.window._trafficCalState.start = '2026-12-21';
  ctx.window._trafficCalState.end = '2026-12-21';
  ctx.jevWatchSetView('all', null);
  assert.equal(ctx.window._trafficCalState.start, null);
  assert.equal(ctx.window._trafficCalState.end, null);
});

test('신규: 딥링크 7일 초과 과거 날짜 mkFeed 자동 확장 · 역순 tr_cal 정규화 · 달력 필터 배지/빈 상태 · HubIntro 생략 · cal 서브탭 방문자 자동 조회', () => {
  const kstDayAgo = (n) => new Date(Date.now() + 9 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
  const d10 = kstDayAgo(10);
  const d9 = kstDayAgo(9);
  const d45 = kstDayAgo(45);
  const d2 = kstDayAgo(2);

  // 1) 10일 전 역순 tr_cal(d9_d10) → start<=end 정규화 + mkFeed days=30 자동 확장 + 스크롤 대기 플래그
  const ctx10 = makeSandbox({
    window: {},
    location: {
      origin: 'https://jung-plant.com',
      pathname: '/hr.html',
      search: `?tr_tab=suspect&tr_row=ip%3A211.218.83.233&tr_cal=${d9}_${d10}`,
    },
    TRAFFIC_SUB_TAB: 'cal',
    URLSearchParams,
    trafficNormalizeIp: (x) => String(x || '').trim(),
  });
  ctx10.trafficCalApplyUrlDeepLink();
  assert.equal(ctx10.window._trafficCalState.start, d10);
  assert.equal(ctx10.window._trafficCalState.end, d9);
  assert.equal(ctx10.jevWatchMkState().days, 30);
  assert.equal(ctx10.window._trafficDeepLinkScrollPending, true);

  // 2) 45일 전 tr_cal → mkFeed days=90 자동 확장
  const ctx45 = makeSandbox({
    window: {},
    location: {
      origin: 'https://jung-plant.com',
      pathname: '/hr.html',
      search: `?tr_tab=suspect&tr_cal=${d45}_${d45}`,
    },
    URLSearchParams,
  });
  ctx45.trafficCalApplyUrlDeepLink();
  assert.equal(ctx45.jevWatchMkState().days, 90);

  // 3) 최근 2일 tr_cal → 기본 days=7 유지
  const ctx2 = makeSandbox({
    window: {},
    location: {
      origin: 'https://jung-plant.com',
      pathname: '/hr.html',
      search: `?tr_tab=suspect&tr_cal=${d2}_${d2}`,
    },
    URLSearchParams,
  });
  ctx2.trafficCalApplyUrlDeepLink();
  assert.equal(ctx2.jevWatchMkState().days, 7);

  // 4) effectiveFilter==='cal' 일 때 필터 배지 노출 + 0건일 때 달력 전용 빈 상태 안내(리포트 없음 오표시 방지)
  const rep = {
    generated_at: '2026-12-23T12:00:00Z',
    items: [
      { ip: '211.218.83.233', visit_dates: [d10], last_seen: `${d10}T03:00:00Z`, visits_30d: 2, total_dwell_sec: 120, fits: 0.79, intensity: 1.65, suspect_type: 'competitor_recon', sections_viewed: ['pricing'] },
    ],
  };
  const activeHtml = ctx10.jevWatchReportCardInnerHtml({ report: rep, isOwner: true, labelMap: new Map() });
  assert.match(activeHtml, new RegExp(`📅 ${d10} ~ ${d9} \\(1건\\) ✕`));

  ctx10.window._trafficCalState.start = '2026-11-01';
  ctx10.window._trafficCalState.end = '2026-11-02';
  ctx10.jevWatchMkState().selectedRowKey = '';
  const emptyCalHtml = ctx10.jevWatchReportCardInnerHtml({ report: rep, isOwner: true, labelMap: new Map() });
  assert.match(emptyCalHtml, /선택 날짜\(2026-11-01 ~ 2026-11-02\)에 해당하는 의심 방문자가 없습니다/);
  assert.doesNotMatch(emptyCalHtml, /아직 저장된 Jev 판정 리포트가 없습니다/);

  // 5) hr.html 소스 확인: tr_tab 딥링크 시 HubIntro 생략 & setTrafficSubTab('cal') 시 미조회 기간 자동 로드
  assert.match(html, /new URLSearchParams\(location\.search\)\.has\('tr_tab'\)/);
  assert.match(html, /if\(!isTrafficDeepLink&&typeof HubIntro!=='undefined'&&HubIntro\.shouldShow/);
  assert.match(html, /trafficCalLoadAllVisitors\(st\.start,st\.end\)/);
});

test('신규: Jev 리포트·상세·달력에 📝 메모 버튼 및 일반 메모 표시 + IP 메모 DB 필터·내보내기', () => {
  const ctx = makeSandbox({ window: {}, trafficEmptyStateHtml: (_i, t) => String(t || '') });
  const rep = {
    generated_at: '2026-12-23T12:00:00Z',
    items: [
      { ip: '203.0.113.44', visit_dates: ['2026-12-23'], last_seen: '2026-12-23T03:00:00Z', visits_30d: 2, total_dwell_sec: 90, fits: 0.72, intensity: 1.4, suspect_type: 'competitor_recon', sections_viewed: ['pricing'] },
    ],
  };
  const labelMap = new Map([
    ['ip:203.0.113.44', { key: 'ip:203.0.113.44', label: 'memo', memo: '지인 치과 확인 <script>alert(1)</script>' }],
  ]);
  const jwHtml = ctx.jevWatchReportCardInnerHtml({ report: rep, isOwner: true, labelMap });
  assert.match(jwHtml, /📝 메모/);
  assert.match(jwHtml, /지인 치과 확인 &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(jwHtml, /<script>alert\(1\)<\/script>/);

  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-23', end: '2026-12-23', mode: 'suspect', query: '지인', expandedIp: '',
    dayCounts: { '2026-12-23': 1 }, dayIps: {}, dayBlockedIps: {}, dayHome403: {}, loadedMonths: { '2026-12': true }, loadingMonths: {},
    allRows: [], allKey: '', allLoading: false, allError: '',
  };
  const calHtml = ctx.trafficCalCardHtml({ report: rep, isOwner: true, labelMap });
  assert.match(calHtml, /203\.0\.113\.44/);
  assert.match(calHtml, /📝 메모/);
  assert.match(calHtml, /지인 치과 확인/);

  const memoRows = ctx.trafficMemoDbCollectRows({
    labelRows: [
      { key: 'ip:203.0.113.44', label: 'memo', memo: '미차단 참고', updated_at: '2026-12-23T12:00:00Z' },
      { key: 'ip:203.0.113.45', label: 'banned', memo: '차단 메모', updated_at: '2026-12-23T11:00:00Z' },
      { key: 'ip:203.0.113.46', label: 'clinic_ignore', memo: '', updated_at: '2026-12-23T10:00:00Z' },
    ],
    report: rep,
    settings: {},
    sessions: [],
  });
  assert.equal(memoRows.length, 2);
  assert.equal(ctx.trafficMemoDbFilterRows(memoRows, 'memo', '').length, 1);
  assert.equal(ctx.trafficMemoDbFilterRows(memoRows, 'banned', '').length, 1);
  assert.equal(ctx.trafficMemoDbFilterRows(memoRows, 'all', '미차단').length, 1);
  const exp = ctx.trafficMemoDbRowsForExport(memoRows);
  assert.equal(exp.length, 3);
  assert.equal(exp[0][0], '구분');
  const cardHtml = ctx.trafficMemoDbCardHtml({ rows: memoRows, isOwner: true, lblErr: null, lblErrLock: '', filter: 'all', query: '', labelMap });
  assert.match(cardHtml, /IP 메모 DB/);
  assert.match(cardHtml, /일반 메모\(미차단\) 1/);
  assert.match(cardHtml, /영구차단 1/);
});

test('신규: mkstat 직접 클릭(top_clicks) 배지·달력 자체통계 병합·크롤러 403 배지 표시', () => {
  const ctx = makeSandbox({
    window: {
      _jevWatchMkState: {
        days: 7,
        sessionsByDays: {
          7: [
            { mk_id: 'mk1', ip: '121.147.206.38', last_dt: '2026-12-23 14:10:00', first_dt: '2026-12-23 14:05:00', events: 9, device: 'desktop', entry_path: '/doctor.php', top_clicks: ['정용태 대표원장', '의료진 소개'] },
          ],
        },
      },
      _trafficCalState: {
        month: '2026-12', start: '2026-12-23', end: '2026-12-23', mode: 'all', query: '', expandedIp: '',
        dayCounts: { '2026-12-23': 1 }, dayIps: {}, dayBlockedIps: {},
        dayHome403: { '2026-12-23': { '112.169.13.38': { count: 3, crawler_count: 3, last_ts: '2026-12-23T15:00:00+09:00', paths: ['/doctor.php'], ua: 'TTE-DentalHomepageArchive/0.1' } } },
        loadedMonths: { '2026-12': true }, loadingMonths: {},
        allRows: [], allKey: '2026-12-23_2026-12-23', allLoading: false, allError: '',
      },
    },
    trafficEmptyStateHtml: (_i, t) => String(t || ''),
  });
  const rep = {
    generated_at: '2026-12-23T12:00:00Z',
    items: [
      { ip: '106.101.194.92', visit_dates: ['2026-12-23'], last_seen: '2026-12-23T05:00:00Z', visits_30d: 1, total_dwell_sec: 45, fits: 0.65, intensity: 1.2, suspect_type: 'competitor_recon', direct_clicks: ['정용태 대표원장', '비급여 비용 안내'] },
    ],
  };
  const jwHtml = ctx.jevWatchReportCardInnerHtml({ report: rep, isOwner: true, labelMap: new Map() });
  assert.match(jwHtml, /👆 직접 클릭:/);
  assert.match(jwHtml, /정용태 대표원장/);
  assert.match(jwHtml, /비급여 비용 안내/);

  const calHtml = ctx.trafficCalCardHtml({ report: rep, isOwner: true, labelMap: new Map() });
  assert.match(calHtml, /121\.147\.206\.38/);
  assert.match(calHtml, /📡 자체통계/);
  assert.match(calHtml, /정용태 대표원장/);
  assert.match(calHtml, /112\.169\.13\.38/);
  assert.match(calHtml, /🤖 크롤러 403 3회/);
});

test('신규: 용어·사용설명서 데이터·검색 필터 및 배지 마우스 툴팁(title)', () => {
  const ctx = makeSandbox({ window: {} });
  const allHtml = ctx.trafficGuideBodyHtml('');
  for (const term of ['자연검색', '직접방문', '주간재방문', '차단 후 재접속', '차단기기 옛 IP', '복구', '차단 해제', '영구차단', '일반 메모', '크롤러 403', 'WinPC', '페이지 숨김', '지역 불일치', '달력 기간 vs 최근 접속']) {
    assert.ok(allHtml.includes(term), `설명서에 ${term} 누락`);
  }
  const filtered = ctx.trafficGuideBodyHtml('재접속');
  assert.match(filtered, /차단 후 재접속/);
  assert.doesNotMatch(filtered, /자연검색/);
  const filteredOld = ctx.trafficGuideBodyHtml('옛 IP');
  assert.match(filteredOld, /차단기기 옛 IP/);
  const none = ctx.trafficGuideBodyHtml('존재하지않는단어xyz');
  assert.match(none, /해당하는 설명 항목이 없습니다/);

  assert.match(ctx.jevKoChannelTip('organic'), /검색/);
  assert.match(ctx.jevKoChannelTip('direct'), /주소창/);
  const rep = {
    generated_at: '2026-12-23T12:00:00Z',
    items: [
      { ip: '218.38.23.162', last_seen: '2026-12-23T13:39:00Z', visits_30d: 2, total_dwell_sec: 21, traffic_source: 'organic', weekly_revisit: true, banned_device_reentry: true, reentry_after_ban: true, fits: 0.92, intensity: 1.77, suspect_type: 'repeat_monitor' },
      { ip: '106.101.4.223', last_seen: '2026-12-23T12:30:00Z', visits_30d: 1, total_dwell_sec: 10, traffic_source: 'direct', weekly_revisit: false, banned_device_reentry: true, reentry_after_ban: false, fits: 0.84, intensity: 1.42, suspect_type: 'hostile_reporter_or_ex_staff' },
    ],
  };
  const jwHtml = ctx.jevWatchReportCardInnerHtml({ report: rep, isOwner: true, labelMap: new Map() });
  assert.match(jwHtml, /title="[^"]*간격을 두고 다시 들어온/);
  assert.match(jwHtml, /title="[^"]*IP만 바꿔 다시 들어온/);
  assert.match(jwHtml, /title="[^"]*차단 시각보다 이전/);
  assert.match(jwHtml, /title="[^"]*직접 검색해 무료 결과로 들어온/);
});

test('신규: 모바일 브라우저(vid:) 차단 표시·설명서·returnBannedVid 및 원본 IP 연동 복구', async () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: x => String(x || '').trim() });
  const guideHtml = ctx.trafficGuideBodyHtml('2트랙');
  assert.match(guideHtml, /재접속 2트랙 자동 차단/);

  const vidItem = {
    key: 'vid:v_mob12345',
    ip: '',
    vid: 'v_mob12345',
    observed_ip: '106.101.43.200',
    reentry_source_ip: '203.244.10.1',
    ip_version: 0,
    banned_at: '2026-12-26T11:30:00+09:00',
    status: 'banned',
    memo: '재접속 브라우저 자동BAN (원장차단 203.244.10.1 · 모바일 IP 미차단)',
    ad_sync: { naver: 'not_applicable', google: 'not_applicable' },
  };
  const archHtml = ctx.banArchivePanelHtml({
    settings: { 'visitor_watch.ban_archive': JSON.stringify({ items: [vidItem] }) },
    isOwner: true,
    labelMap: new Map([['vid:v_mob12345', { label: 'banned' }]]),
  });
  assert.match(archHtml, /📱 브라우저 v_mob12345/);
  assert.match(archHtml, /원본 차단 IP: 203\.244\.10\.1/);
  assert.match(archHtml, /해당없음\(모바일 브라우저 차단\)/);
  assert.match(archHtml, /returnBannedVid\('v_mob12345'\)/);

  const exportRows = ctx.banArchiveRowsForExport([vidItem]);
  assert.equal(exportRows[1][2], 'vid:v_mob12345');
  assert.equal(exportRows[1][3], '브라우저');
  assert.equal(exportRows[1][16], '해당없음');

  // returnBannedVid updates visitor_ip_labels + ban_archive
  const updated = [];
  const upserts = [];
  let rendered = 0;
  const rCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [{ ...vidItem }] }) },
    confirm: () => true,
    alert: () => {},
    render: async () => { rendered++; },
    sb: {
      from: tbl => ({
        update: vals => {
          const chain = {
            eq: (col, val) => { chain._eqs.push([col, val]); return chain; },
            select: async () => { updated.push({ tbl, vals, eqs: chain._eqs }); return { data: [{ key: 'vid:v_mob12345' }], error: null }; },
            _eqs: [],
          };
          return chain;
        },
        upsert: async payload => { upserts.push({ tbl, payload }); return { error: null }; },
      }),
    },
  });
  await rCtx.returnBannedVid('v_mob12345');
  assert.equal(updated.length, 1);
  assert.equal(updated[0].vals.label, 'auto_ban_exempt');
  assert.equal(upserts.length, 1);
  assert.equal(JSON.parse(upserts[0].payload.value).items[0].status, 'returned');
  assert.equal(rendered, 1);

  // returnBannedVisitor also restores linked vid: derived from that IP
  const linkedUpdated = [];
  const linkedUpserts = [];
  const lCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    TRAFFIC_LABEL_ROWS: [
      { key: 'ip:203.244.10.1', label: 'banned', memo: '원장 수동 차단' },
      { key: 'vid:v_mob12345', label: 'banned', memo: '재접속 브라우저 자동BAN (원장차단 203.244.10.1 · 모바일 IP 미차단)' },
    ],
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [{ key: 'ip:203.244.10.1', ip: '203.244.10.1', status: 'banned' }, { ...vidItem }] }) },
    confirm: () => true,
    alert: () => {},
    render: async () => {},
    trafficNormalizeIp: x => String(x || '').trim(),
    sb: {
      from: tbl => ({
        update: vals => {
          const chain = {
            eq: (col, val) => { chain._eqs.push([col, val]); return chain; },
            select: async () => { linkedUpdated.push({ tbl, vals, eqs: chain._eqs }); return { data: [{ key: 'ok' }], error: null }; },
            _eqs: [],
          };
          return chain;
        },
        upsert: async payload => { linkedUpserts.push({ tbl, payload }); return { error: null }; },
      }),
    },
  });
  await lCtx.returnBannedVisitor('203.244.10.1');
  const touchedKeys = linkedUpdated.map(u => (u.eqs.find(e => e[0] === 'key') || [])[1]);
  assert.ok(touchedKeys.includes('ip:203.244.10.1'));
  assert.ok(touchedKeys.includes('vid:v_mob12345'));
  const savedArch = JSON.parse(linkedUpserts[0].payload.value).items;
  assert.equal(savedArch.find(x => x.key === 'ip:203.244.10.1').status, 'returned');
  assert.equal(savedArch.find(x => x.key === 'vid:v_mob12345').status, 'returned');
});

test('reentry_2track_enabled UI 배지·저장 보존 및 재접속 출처·미발동 이유 표시 검증', async () => {
  // 1) 설정 UI 배지 ON/OFF
  const ctx = makeSandbox({
    SETTINGS: { 'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: true, reentry_2track_enabled: true } }) },
  });
  const htmlOn = ctx.jevWatchPanelHtml({ report: null, config: ctx.jevWatchConfig(ctx.SETTINGS), isOwner: true });
  assert.match(htmlOn, /id="jevWatchReentry2TrackOn" checked/);
  assert.match(htmlOn, /id="jevWatchReentry2TrackBadge">켜짐 \(ON\)</);

  const ctxOff = makeSandbox({
    SETTINGS: { 'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: true, reentry_2track_enabled: false } }) },
  });
  const htmlOff = ctxOff.jevWatchPanelHtml({ report: null, config: ctxOff.jevWatchConfig(ctxOff.SETTINGS), isOwner: true });
  assert.doesNotMatch(htmlOff, /id="jevWatchReentry2TrackOn" checked/);
  assert.match(htmlOff, /id="jevWatchReentry2TrackBadge">꺼짐 \(OFF\)</);

  // 2) saveJevWatchConfig saves reentry_2track_enabled=false and preserves existing flags when checkbox absent
  const upserts = [];
  const saveCtx = makeSandbox({
    ME: { role: 'owner' },
    SETTINGS: { 'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: true, reentry_2track_enabled: false, max_per_run: 15 } }) },
    setStatus: () => {},
    render: async () => {},
    sb: { from: () => ({ upsert: async p => { upserts.push(p); return { error: null }; } }) },
  });
  const rows = [{ getAttribute: () => 'asan', querySelector: s => (s === '.jw-reg-ko' ? { value: '아산시' } : s === '.jw-reg-on' ? { checked: true } : { value: '아산' }) }];
  await saveCtx.saveJevWatchConfig({
    querySelectorAll: s => (s === '#jevWatchRegionRows [data-jw-row]' ? rows : []),
    querySelector: s => {
      if (s === '#jevWatchFitsHigh') return { value: '0.75' };
      if (s === '#jevWatchFitsLow') return { value: '0.60' };
      if (s === '#jevWatchIntensityHigh') return { value: '1.8' };
      if (s === '#jevWatchAutoBanOn') return { checked: true };
      if (s === '#jevWatchSaveMsg') return { textContent: '' };
      return null;
    },
  });
  assert.equal(upserts.length, 1);
  assert.equal(JSON.parse(upserts[0].value).auto_ban.reentry_2track_enabled, false);

  await saveCtx.saveJevWatchConfig({
    querySelectorAll: s => (s === '#jevWatchRegionRows [data-jw-row]' ? rows : []),
    querySelector: s => {
      if (s === '#jevWatchFitsHigh') return { value: '0.75' };
      if (s === '#jevWatchFitsLow') return { value: '0.60' };
      if (s === '#jevWatchIntensityHigh') return { value: '1.8' };
      if (s === '#jevWatchReentry2TrackOn') return { checked: true };
      if (s === '#jevWatchSaveMsg') return { textContent: '' };
      return null;
    },
  });
  assert.equal(JSON.parse(upserts[1].value).auto_ban.reentry_2track_enabled, true);

  // 3) trafficReentryMemoSubHtml distinguishes manual_owner vs auto_ban timestamps + 1-line skip reason
  const reCtx = makeSandbox({
    SETTINGS: {
      'visitor_watch.ban_archive': JSON.stringify({
        items: [
          { key: 'ip:106.101.43.134', ip: '106.101.43.134', source: 'auto_ban', banned_at: '2026-12-23T13:36:00+09:00' },
          { key: 'ip:106.101.43.237', ip: '106.101.43.237', source: 'manual_owner', batch: 'hub', banned_at: '2026-12-26T12:03:00+09:00' },
        ],
      }),
    },
    trafficNormalizeIp: x => String(x || '').trim(),
  });
  const labelMap = new Map([
    ['ip:106.101.43.134', { label: 'banned', memo: '자동BAN (30일 5회+)', updated_at: '2026-12-23T04:36:00+00:00' }],
    ['ip:106.101.43.237', { label: 'banned', memo: '원장 수동 차단', updated_at: '2026-12-26T03:03:00+00:00' }],
  ]);
  const reHtml = reCtx.trafficReentryMemoSubHtml({
    banned_device_reentry: true,
    reentry_after_ban: true,
    last_seen: '2026-12-26T02:54:00+00:00',
    matched_banned_ips: ['106.101.43.134', '106.101.43.237'],
    matched_banned_sources: { '106.101.43.134': 'auto_ban', '106.101.43.237': 'manual_owner' },
    matched_banned_details: [
      { ip: '106.101.43.134', source: 'auto_ban', banned_at: '2026-12-23T04:36:00+00:00', after_ban: true, matched_by_vid: true },
      { ip: '106.101.43.237', source: 'manual_owner', banned_at: '2026-12-26T03:03:00+00:00', after_ban: false, matched_by_vid: true },
    ],
    reentry_2track_skip_reason: '원장차단 전 접속',
  }, labelMap);
  assert.match(reHtml, /자동BAN 106\.101\.43\.134 \(12-23 13:36\)/);
  assert.match(reHtml, /원장차단 106\.101\.43\.237 \(12-26 12:03\)/);
  assert.match(reHtml, /↳ 2트랙 미발동: 원장차단 전 접속/);

  // 4) banArchiveAppendFromBan saves linked companion vid entry cleanly without dropping ip entry
  const archUpserts = [];
  const aCtx = makeSandbox({
    ME: { role: 'owner' },
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [] }) },
    sb: { from: () => ({ upsert: async p => { archUpserts.push(p); return { error: null }; } }) },
  });
  await aCtx.banArchiveAppendFromBan('211.100.20.30', '테스트 수동 차단', { vid: 'v_comp1234', memo: '원장 수동차단 동반 브라우저 차단 (원본 211.100.20.30)' });
  assert.equal(archUpserts.length, 1);
  const savedItems = JSON.parse(archUpserts[0].value).items;
  assert.equal(savedItems.length, 2);
  const ipEntry = savedItems.find(x => x.key === 'ip:211.100.20.30');
  const vidEntry = savedItems.find(x => x.key === 'vid:v_comp1234');
  assert.ok(ipEntry && ipEntry.source === 'manual_owner');
  assert.ok(vidEntry && vidEntry.reentry_source_ip === '211.100.20.30' && vidEntry.source === 'manual_owner_companion_vid');
  assert.deepEqual(vidEntry.ad_sync, { naver: 'not_applicable', google: 'not_applicable' });

  // 5) hr.html has trafficResolveCompanionVid & banVisitorPermanently prompt wording & atomic RPC calls
  assert.match(html, /함께 차단할 브라우저 표식\(vid\)/);
  assert.match(html, /async function trafficResolveCompanionVid\(/);
  assert.match(html, /manual_owner_companion_vid/);
  assert.match(html, /sb\.rpc\('visitor_ban_atomic'/);
  assert.match(html, /sb\.rpc\('visitor_release_atomic'/);

  // 6) saveJevWatchConfig detects concurrent config drift from another tab and refuses overwrite
  let staleUpsertCnt = 0;
  let staleRenders = 0;
  const conflictMsgEl = { textContent: '' };
  const loadedCfg = JSON.stringify({ target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }], thresholds: { fits_high: 0.75, fits_low: 0.60, intensity_high: 1.8 }, auto_ban: { enabled: true, reentry_2track_enabled: true } });
  const remoteChangedCfg = JSON.stringify({ target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }], thresholds: { fits_high: 0.75, fits_low: 0.60, intensity_high: 1.8 }, auto_ban: { enabled: true, reentry_2track_enabled: false } });
  const staleCtx = makeSandbox({
    ME: { role: 'owner' },
    window: { _jevWatchConfigLoadedRaw: loadedCfg },
    SETTINGS: { 'visitor_watch.config': loadedCfg },
    setStatus: () => {},
    render: async () => { staleRenders += 1; },
    sb: {
      from: () => ({
        select: () => ({ eq: () => ({ limit: async () => ({ data: [{ value: remoteChangedCfg, updated_at: '2026-12-26T11:00:00Z' }], error: null }) }) }),
        update: () => ({ eq: () => ({ eq: () => ({ select: async () => { staleUpsertCnt++; return { data: [], error: null }; } }) }) }),
        upsert: async () => { staleUpsertCnt++; return { error: null }; },
      }),
    },
  });
  const staleHost = {
    querySelectorAll: s => (s === '#jevWatchRegionRows [data-jw-row]' ? rows : []),
    querySelector: s => {
      if (s === '#jevWatchFitsHigh') return { value: '0.75' };
      if (s === '#jevWatchFitsLow') return { value: '0.60' };
      if (s === '#jevWatchIntensityHigh') return { value: '1.8' };
      if (s === '#jevWatchReentry2TrackOn') return { checked: true };
      if (s === '#jevWatchSaveMsg') return conflictMsgEl;
      return null;
    },
  };
  await staleCtx.saveJevWatchConfig(staleHost);
  assert.equal(staleUpsertCnt, 0);
  assert.equal(staleRenders, 1);
  assert.match(conflictMsgEl.textContent, /다른 탭에서 설정이 먼저 바뀌었습니다/);
  assert.equal(JSON.parse(staleCtx.SETTINGS['visitor_watch.config']).auto_ban.reentry_2track_enabled, false);

  // 7) R2: saveJevWatchConfig refuses overwrite when form opened with NO row and another tab created one
  let createConflictWrites = 0;
  const createdByOther = JSON.stringify({ target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }], thresholds: { fits_high: 0.75, fits_low: 0.60, intensity_high: 1.8 }, auto_ban: { enabled: false, reentry_2track_enabled: false } });
  const cMsg2 = { textContent: '' };
  const absentCtx = makeSandbox({
    ME: { role: 'owner' },
    window: { _jevWatchConfigLoadedExists: false, _jevWatchConfigLoadedRaw: null },
    SETTINGS: {},
    setStatus: () => {},
    render: async () => {},
    sb: {
      from: () => ({
        select: () => ({ eq: () => ({ limit: async () => ({ data: [{ value: createdByOther, updated_at: '2026-12-26T12:00:00Z' }], error: null }) }) }),
        update: () => ({ eq: () => ({ eq: () => ({ select: async () => { createConflictWrites++; return { data: [], error: null }; } }) }) }),
        insert: async () => { createConflictWrites++; return { error: null }; },
      }),
    },
  });
  await absentCtx.saveJevWatchConfig({
    querySelectorAll: s => (s === '#jevWatchRegionRows [data-jw-row]' ? rows : []),
    querySelector: s => (s === '#jevWatchFitsHigh' ? { value: '0.75' } : s === '#jevWatchFitsLow' ? { value: '0.60' } : s === '#jevWatchIntensityHigh' ? { value: '1.8' } : s === '#jevWatchReentry2TrackOn' ? { checked: true } : s === '#jevWatchSaveMsg' ? cMsg2 : null),
  });
  assert.equal(createConflictWrites, 0);
  assert.match(cMsg2.textContent, /다른 탭에서 설정이 먼저 바뀌었습니다/);
  assert.equal(absentCtx.window._jevWatchConfigLoadedExists, true);
  assert.equal(absentCtx.SETTINGS['visitor_watch.config'], createdByOther);

  // 8) R2: update returning 0 rows reloads actual live DB row (including deletion)
  let selectCalls = 0;
  const cMsg3 = { textContent: '' };
  const delCtx = makeSandbox({
    ME: { role: 'owner' },
    window: { _jevWatchConfigLoadedExists: true, _jevWatchConfigLoadedRaw: loadedCfg },
    SETTINGS: { 'visitor_watch.config': loadedCfg },
    setStatus: () => {},
    render: async () => {},
    sb: {
      from: () => ({
        select: () => ({ eq: () => ({ limit: async () => { selectCalls++; return { data: selectCalls === 1 ? [{ value: loadedCfg, updated_at: 't1' }] : [], error: null }; } }) }),
        update: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }) }),
      }),
    },
  });
  await delCtx.saveJevWatchConfig({
    querySelectorAll: s => (s === '#jevWatchRegionRows [data-jw-row]' ? rows : []),
    querySelector: s => (s === '#jevWatchFitsHigh' ? { value: '0.75' } : s === '#jevWatchFitsLow' ? { value: '0.60' } : s === '#jevWatchIntensityHigh' ? { value: '1.8' } : s === '#jevWatchReentry2TrackOn' ? { checked: true } : s === '#jevWatchSaveMsg' ? cMsg3 : null),
  });
  assert.equal(selectCalls, 2);
  assert.equal(delCtx.window._jevWatchConfigLoadedExists, false);
  assert.equal(delCtx.window._jevWatchConfigLoadedRaw, null);
  assert.equal(Object.prototype.hasOwnProperty.call(delCtx.SETTINGS, 'visitor_watch.config'), false);

  // 9) R2: returnBannedVid prefers visitor_release_atomic RPC
  const vidRpcCalls = [];
  const vrCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    confirm: () => true,
    alert: () => {},
    render: async () => {},
    sb: {
      rpc: async (fn, args) => { vidRpcCalls.push({ fn, args }); return { data: { ok: true }, error: null }; },
      from: () => { throw new Error('MUST NOT fall back when RPC succeeds'); },
    },
  });
  await vrCtx.returnBannedVid('v_mob99999');
  assert.equal(vidRpcCalls.length, 1);
  assert.equal(vidRpcCalls[0].fn, 'visitor_release_atomic');
  assert.equal(vidRpcCalls[0].args.p_ip, 'vid:v_mob99999');
  assert.equal(vidRpcCalls[0].args.p_action, 'return');

  // 10) R4: trafficResolveCompanionVid requires finite numeric exact count, imatch lookup, and sole VID even when opts.vid is set
  assert.match(html, /select\('session_id,event_type,detail',\{count:'exact'\}\)/);
  assert.match(html, /typeof res\.count!=='number'\|\|!Number\.isFinite\(res\.count\)/);
  assert.match(html, /filter\('detail->>vid','imatch','\^\\\\s\*'\+cand\+'\\\\s\*\$'\)/);
  assert.match(html, /if\(ipVids\.size!==1\)return \{vid:'',status:'multiple_vids'\};/);

  // 11) R3: returnBannedVisitor & returnBannedVid MUST NOT fall back to direct update on data:null RPC response
  let fbWriteCalled = 0;
  const alertsR3 = [];
  const nullRpcCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    confirm: () => true,
    alert: m => alertsR3.push(String(m)),
    render: async () => {},
    trafficNormalizeIp: x => String(x || '').trim(),
    sb: {
      rpc: async () => ({ data: null, error: null }),
      from: () => ({ update: () => { fbWriteCalled++; throw new Error('direct write forbidden'); } }),
    },
  });
  await nullRpcCtx.returnBannedVisitor('203.0.113.77');
  await nullRpcCtx.returnBannedVid('v_nullrpc1');
  assert.equal(fbWriteCalled, 0);
  assert.equal(alertsR3.length, 2);
  assert.match(alertsR3[0], /원자 복구 응답 오류/);

  // 12) R3: reloadLiveConfig reports honest failure message when re-SELECT fails after conflict
  let selFailCnt = 0;
  let renderOnFail = 0;
  const failReloadMsg = { textContent: '' };
  const failReloadCtx = makeSandbox({
    ME: { role: 'owner' },
    window: { _jevWatchConfigLoadedExists: true, _jevWatchConfigLoadedRaw: loadedCfg },
    SETTINGS: { 'visitor_watch.config': loadedCfg },
    setStatus: () => {},
    render: async () => { renderOnFail++; },
    sb: {
      from: () => ({
        select: () => ({ eq: () => ({ limit: async () => { selFailCnt++; return selFailCnt === 1 ? { data: [{ value: loadedCfg, updated_at: 't1' }], error: null } : { data: null, error: { message: 'net err' } }; } }) }),
        update: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }) }),
      }),
    },
  });
  await failReloadCtx.saveJevWatchConfig({
    querySelectorAll: s => (s === '#jevWatchRegionRows [data-jw-row]' ? rows : []),
    querySelector: s => (s === '#jevWatchFitsHigh' ? { value: '0.75' } : s === '#jevWatchFitsLow' ? { value: '0.60' } : s === '#jevWatchIntensityHigh' ? { value: '1.8' } : s === '#jevWatchReentry2TrackOn' ? { checked: true } : s === '#jevWatchSaveMsg' ? failReloadMsg : null),
  });
  assert.equal(renderOnFail, 0);
  assert.match(failReloadMsg.textContent, /최신 설정 재조회에 실패했습니다/);
});

test('Stage 2: 🔥 강력차단 버튼·비공유 fp2/fp3 검증·공유기기/구형 fp 제외·원자 해제·jp_blocked_visitor 안내 검증', async () => {
  // Extract outer traffic helper functions for strongBanVisitor / trafficResolveStrongBanTargets
  const outerStart = html.indexOf('function trafficNormalizeVid(raw)');
  const outerEnd = html.indexOf('async function banManualIp()');
  assert.ok(outerStart > 0 && outerEnd > outerStart, 'strongBanVisitor helper block must exist');
  const outerCode = html.slice(outerStart, outerEnd);

  const FP2 = 'fp2_11223344aabbccdd';
  const FP3 = 'fp3_1122334455667788';
  const IP = '211.249.40.99';
  const VID = 'v_strong01';

  const makeMockSb = ({ ipRows, revVidRows, revFp2Rows, revFp3Rows, labels = [], rpcResult }) => {
    const rpcCalls = [];
    return {
      rpcCalls,
      rpc: async (fn, args) => {
        rpcCalls.push({ fn, args });
        return rpcResult ? rpcResult(fn, args) : { data: { ok: true, ip_banned: true, vid_banned: Boolean(args.p_vid), fp2_banned: Boolean(args.p_fp2), fp3_banned: Boolean(args.p_fp3), derived_keys: [] }, error: null };
      },
      from: table => {
        if (table === 'visitor_ip_labels') {
          return {
            select: () => {
              let eqKey = null, eqLabel = null;
              const chain = {
                eq: (col, val) => { if (col === 'key') eqKey = val; if (col === 'label') eqLabel = val; return chain; },
                order: () => chain,
                range: async () => ({ data: labels.filter(r => (!eqLabel || r.label === eqLabel)), count: labels.filter(r => (!eqLabel || r.label === eqLabel)).length, error: null }),
                then: (resolve, reject) => Promise.resolve({
                  data: labels.filter(r => (!eqKey || r.key === eqKey) && (!eqLabel || r.label === eqLabel)),
                  error: null,
                }).then(resolve, reject),
              };
              return chain;
            },
          };
        }
        if (table === 'landing_events') {
          return {
            select: () => ({
              eq: (col, val) => {
                if (col === 'ip') return { limit: async () => ({ data: ipRows, count: ipRows.length, error: null }) };
                return { limit: async () => ({ data: [], count: 0, error: null }) };
              },
              filter: col => ({
                limit: async () => {
                  const rows = col === 'detail->>vid' ? revVidRows : (col === 'detail->>device_fp_v2' ? revFp2Rows : revFp3Rows);
                  return { data: rows, count: rows.length, error: null };
                },
              }),
            }),
          };
        }
        throw new Error('unexpected table ' + table);
      },
    };
  };

  function makeOuterCtx(overrides = {}) {
    const base = makeSandbox({
      TRAFFIC_LABELS_LOCKED: false,
      TRAFFIC_LOCK_MSG: '잠김',
      TRAFFIC_STALE_MSG: '갱신됨',
      TRAFFIC_MY_IP: '112.222.12.123',
      TRAFFIC_LABEL_MAP: new Map(),
      TRAFFIC_LABEL_ROWS: [],
      trafficNormalizeIp: x => String(x || '').trim(),
      trafficIsNonPublicIp: x => /^(10\.|127\.|192\.168\.)/.test(String(x || '')),
      trafficNet6Of: () => '',
      trafficNormalizeNet6: x => x,
      trafficClinicProtectedLive: async () => ({ ok: true, protected: false }),
      fetchAllTrafficLabels: async () => ({ complete: true, data: [] }),
      prompt: () => '테스트 강력차단',
      confirm: () => true,
      alert: () => {},
      ...overrides,
    });
    vm.runInContext(outerCode, base);
    return base;
  }

  // 1) Shared fp2 (3 distinct vids) + unique vid + unique fp3 -> bans IP + vid + fp3, skips fp2!
  const alerts1 = [];
  const prompts1 = [];
  const sb1 = makeMockSb({
    ipRows: [{ detail: { vid: VID, device_fp: 'fp_deadbeef', device_fp_v2: FP2, device_fp_v3: FP3 } }],
    revVidRows: [{ ip: IP, detail: { vid: VID } }],
    revFp2Rows: [
      { ip: IP, detail: { vid: VID, device_fp_v2: FP2, clarity_id: 'c1^1' } },
      { ip: '203.0.113.5', detail: { vid: 'v_other1', device_fp_v2: FP2, clarity_id: 'c2' } },
      { ip: '203.0.113.6', detail: { vid: 'v_other2', device_fp_v2: FP2, clarity_id: 'c3' } },
    ],
    revFp3Rows: [
      { ip: IP, detail: { vid: VID, device_fp_v3: FP3, clarity_id: 'c1|2' } },
    ],
  });
  const ctx1 = makeOuterCtx({
    sb: sb1,
    prompt: txt => { prompts1.push(txt); return '안동형 강력차단'; },
    alert: msg => alerts1.push(String(msg)),
  });
  assert.equal(ctx1.trafficNormalizeFp2('fp_deadbeef'), '');
  assert.equal(ctx1.trafficNormalizeFp3('fp2_11223344aabbccdd'), '');
  await ctx1.strongBanVisitor(IP, 'fp_deadbeef', '의심', { vid: VID, fp2: FP2, fp3: FP3 });
  assert.match(prompts1[0], /shared_fp2/);
  assert.match(prompts1[0], /구형 지문\(fp\): 항상 제외/);
  assert.equal(sb1.rpcCalls.length, 1);
  assert.equal(sb1.rpcCalls[0].fn, 'visitor_strong_ban_atomic');
  assert.equal(sb1.rpcCalls[0].args.p_vid, VID);
  assert.equal(sb1.rpcCalls[0].args.p_fp2, '');
  assert.equal(sb1.rpcCalls[0].args.p_fp3, FP3);
  assert.match(alerts1[0], /강력차단 완료/);

  // 2) Manager role cannot call strongBanVisitor or returnBannedFp
  const mgrSb = makeMockSb({ ipRows: [], revVidRows: [], revFp2Rows: [], revFp3Rows: [] });
  const mgrCtx = makeOuterCtx({ ME: { role: 'manager' }, sb: mgrSb });
  await mgrCtx.strongBanVisitor(IP, '', '', {});
  await mgrCtx.returnBannedFp(`fp2:${FP2}`);
  assert.equal(mgrSb.rpcCalls.length, 0);

  // 3) returnBannedFp uses visitor_release_atomic strictly (fail-closed)
  const fpRpc = [];
  const fpCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    confirm: () => true,
    alert: () => {},
    render: async () => {},
    sb: { rpc: async (fn, args) => { fpRpc.push({ fn, args }); return { data: { ok: true }, error: null }; } },
  });
  await fpCtx.returnBannedFp(`fp3:${FP3}`);
  assert.equal(fpRpc.length, 1);
  assert.equal(fpRpc[0].fn, 'visitor_release_atomic');
  assert.equal(fpRpc[0].args.p_ip, `fp3:${FP3}`);
  assert.equal(fpRpc[0].args.p_action, 'return');

  // 4) banArchivePanelHtml renders fp2/fp3 derived rows & strong_ban badge + guide card owner-only
  const uiCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_BAN_FILTER: 'all',
    TRAFFIC_LABELS_LOCKED: false,
    trafficNormalizeIp: x => String(x || '').trim(),
  });
  const labelMap = new Map([
    [`ip:${IP}`, { key: `ip:${IP}`, label: 'banned' }],
    [`fp2:${FP2}`, { key: `fp2:${FP2}`, label: 'banned' }],
  ]);
  const settings = {
    'visitor_watch.ban_archive': JSON.stringify({
      updated_at: '2026-12-26T21:45:00+09:00',
      items: [
        { key: `ip:${IP}`, ip: IP, status: 'banned', strong_ban: true, ad_sync: { naver: 'pending', google: 'pending' }, memo: '원본' },
        { key: `fp2:${FP2}`, fp2: FP2, ip: '', observed_ip: IP, reentry_source_ip: IP, status: 'banned', ad_sync: { naver: 'not_applicable', google: 'not_applicable' }, memo: '파생' },
      ],
    }),
  };
  const archHtml = uiCtx.banArchivePanelHtml({ settings, isOwner: true, labelMap });
  assert.match(archHtml, /🔥 강력차단/);
  assert.match(archHtml, /정밀지문v2/);
  assert.match(archHtml, /해당없음\(정밀지문 차단\)/);
  assert.match(archHtml, /returnBannedFp\('fp2:fp2_11223344aabbccdd'\)/);

  const ownerPanel = uiCtx.jevWatchPanelHtml({ report: null, config: uiCtx.jevWatchConfig({}), isOwner: true });
  const mgrPanel = uiCtx.jevWatchPanelHtml({ report: null, config: uiCtx.jevWatchConfig({}), isOwner: false });
  assert.match(ownerPanel, /jpBlockedAudienceGuideCard/);
  assert.match(ownerPanel, /jp_blocked_visitor/);
  assert.doesNotMatch(mgrPanel, /jpBlockedAudienceGuideCard/);

  // 5) role mask strips strongBan buttons
  assert.match(html, /\[onclick\^="trafficStrongBanBtn"\],\[onclick\^="banVisitorPermanently"\],\[onclick\^="strongBanVisitor"\],\[onclick\^="returnBannedFp"\]/);
});

test('Stage 2 R1: banArchiveSaveMemo uses atomic RPC, formula-safe CSV/TSV, auto_ban_exempt msg', async () => {
  const rpcCalls = [];
  const memoCtx = makeSandbox({
    ME: { role: 'owner' },
    SETTINGS: {
      'visitor_watch.ban_archive': JSON.stringify({
        updated_at: '',
        items: [{ key: 'ip:203.244.70.1', ip: '203.244.70.1', memo: 'old' }],
      }),
    },
    alert: msg => { throw new Error('unexpected alert: ' + msg); },
    setTimeout: () => 0,
    sb: {
      from: () => { throw new Error('MUST NOT call direct app_settings upsert'); },
      rpc: async (name, args) => {
        rpcCalls.push({ name, args });
        return { data: { ok: true, patched: 1, label_updated: 1, memo: args.p_memo }, error: null };
      },
    },
  });
  const btn = { textContent: '저장', closest: () => ({ querySelector: () => ({ value: '새 메모' }) }) };
  await memoCtx.banArchiveSaveMemo('203.244.70.1', btn);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, 'visitor_patch_ban_memo_atomic');
  assert.equal(rpcCalls[0].args.p_target_key, '203.244.70.1');
  assert.equal(rpcCalls[0].args.p_memo, '새 메모');
  assert.equal(JSON.parse(memoCtx.SETTINGS['visitor_watch.ban_archive']).items[0].memo, '새 메모');

  assert.equal(memoCtx.banFormulaSafeCell('=CMD()'), "'=CMD()");
  assert.equal(memoCtx.banFormulaSafeCell('+1+1'), "'+1+1");
  assert.equal(memoCtx.banFormulaSafeCell('-2'), "'-2");
  assert.equal(memoCtx.banFormulaSafeCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(memoCtx.banFormulaSafeCell('정상 메모'), '정상 메모');
  assert.match(html, /out\.reason==='auto_ban_exempt'/);
});

test('Stage 2 R2: trafficMemoDbSaveInline uses atomic RPC & setVisitorLabel handles uppercase IPv6', async () => {
  // R2-1: trafficMemoDbSaveInline calls visitor_patch_ban_memo_atomic and never upserts app_settings
  const memoStart = html.indexOf('async function trafficMemoDbSaveInline(');
  const memoEnd = html.indexOf('async function trafficMemoDbDeleteRow(');
  assert.ok(memoStart > 0 && memoEnd > memoStart);
  const rpcCalls = [];
  const labelRow = { key: 'IP:203.244.70.9', label: 'banned', memo: 'old', updated_at: '' };
  const memoCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    TRAFFIC_LABEL_ROWS: [labelRow],
    TRAFFIC_LABEL_MAP: new Map([[labelRow.key, labelRow]]),
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [{ key: 'ip:203.244.70.9', ip: '203.244.70.9', memo: 'old' }] }) },
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    alert: msg => { throw new Error('unexpected alert: ' + msg); },
    setTimeout: () => 0,
    sb: {
      from: tbl => { throw new Error('MUST NOT call direct from(' + tbl + ') for banned IP memo'); },
      rpc: async (name, args) => {
        rpcCalls.push({ name, args });
        return { data: { ok: true, patched: 1, label_updated: 1, memo: args.p_memo }, error: null };
      },
    },
  });
  vm.runInContext(html.slice(memoStart, memoEnd), memoCtx);
  const btn = { textContent: '저장', closest: () => ({ querySelector: () => ({ value: '원자 메모' }) }) };
  await memoCtx.trafficMemoDbSaveInline(labelRow.key, 'banned', btn);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, 'visitor_patch_ban_memo_atomic');
  assert.equal(rpcCalls[0].args.p_target_key, '203.244.70.9');
  assert.equal(rpcCalls[0].args.p_memo, '원자 메모');
  assert.equal(JSON.parse(memoCtx.SETTINGS['visitor_watch.ban_archive']).items[0].memo, '원자 메모');
  assert.equal(labelRow.memo, '원자 메모');
  assert.equal(btn.textContent, '저장됨');

  // B1: RPC 실패 시 '저장됨' 미표시 및 로컬 상태 무변경
  const failAlerts = [];
  const failBtn = { textContent: '저장', closest: () => ({ querySelector: () => ({ value: '실패 메모' }) }) };
  const failRow = { key: 'ip:203.244.70.9', label: 'banned', memo: 'keep_old', updated_at: '' };
  const failCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    TRAFFIC_LABEL_ROWS: [failRow],
    TRAFFIC_LABEL_MAP: new Map([[failRow.key, failRow]]),
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [{ key: 'ip:203.244.70.9', ip: '203.244.70.9', memo: 'keep_old' }] }) },
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    alert: msg => failAlerts.push(String(msg)),
    setTimeout: () => 0,
    sb: {
      from: tbl => { throw new Error('MUST NOT call direct from(' + tbl + ')'); },
      rpc: async () => ({ data: null, error: { message: 'rpc down' } }),
    },
  });
  vm.runInContext(html.slice(memoStart, memoEnd), failCtx);
  await failCtx.trafficMemoDbSaveInline(failRow.key, 'banned', failBtn);
  assert.equal(failAlerts.length, 1);
  assert.equal(failBtn.textContent, '저장');
  assert.equal(failRow.memo, 'keep_old');
  assert.equal(JSON.parse(failCtx.SETTINGS['visitor_watch.ban_archive']).items[0].memo, 'keep_old');

  // R2-2: setVisitorLabel normalizes uppercase IPv6 prefix and routes to visitor_release_atomic
  const svStart = html.indexOf('async function setVisitorLabel(');
  const svEnd = html.indexOf('async function editVisitorMemo(');
  assert.ok(svStart > 0 && svEnd > svStart);
  const relCalls = [];
  const svCtx = makeSandbox({
    ME: { role: 'owner' },
    trafficCanView: () => true,
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    TRAFFIC_LABEL_MAP: new Map(),
    TRAFFIC_LABEL_ROWS: [],
    trafficNormalizeIp: s => String(s || '').trim().toLowerCase() === '2001:0db8:abcd:0099::10' ? '2001:db8:abcd:99::10' : String(s || '').trim().toLowerCase(),
    trafficNormalizeVid: s => String(s || '').trim().toLowerCase(),
    trafficNormalizeFp2: s => String(s || '').trim().toLowerCase(),
    trafficNormalizeFp3: s => String(s || '').trim().toLowerCase(),
    alert: msg => { throw new Error('unexpected alert: ' + msg); },
    render: async () => {},
    sb: {
      from: tbl => { throw new Error('MUST NOT call direct from(' + tbl + ')'); },
      rpc: async (name, args) => {
        relCalls.push({ name, args });
        return { data: { ok: true }, error: null };
      },
    },
  });
  vm.runInContext(html.slice(svStart, svEnd), svCtx);
  await svCtx.setVisitorLabel('IP:2001:0DB8:ABCD:0099::10', '', '', 'banned');
  assert.equal(relCalls.length, 1);
  assert.equal(relCalls[0].name, 'visitor_release_atomic');
  assert.equal(relCalls[0].args.p_ip, '2001:db8:abcd:99::10');

  // B1: trafficMemoDbSaveInline fails loudly & does NOT mutate row or button text when RPC fails
  const alertsB1 = [];
  const labelRowB1 = { key: 'IP:203.244.70.10', label: 'banned', memo: 'old-memo', updated_at: '' };
  const btnB1 = { textContent: '저장', closest: () => ({ querySelector: () => ({ value: 'fail-memo' }) }) };
  const b1Ctx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    TRAFFIC_LABEL_ROWS: [labelRowB1],
    TRAFFIC_LABEL_MAP: new Map([[labelRowB1.key, labelRowB1]]),
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [{ key: 'ip:203.244.70.10', ip: '203.244.70.10', memo: 'old-memo' }] }) },
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    alert: msg => alertsB1.push(String(msg)),
    render: async () => {},
    sb: {
      from: tbl => { throw new Error('MUST NOT call direct from(' + tbl + ')'); },
      rpc: async () => ({ data: { ok: false, reason: 'db_err' }, error: null }),
    },
  });
  vm.runInContext(html.slice(memoStart, memoEnd), b1Ctx);
  await b1Ctx.trafficMemoDbSaveInline(labelRowB1.key, 'banned', btnB1);
  assert.equal(alertsB1.length, 1);
  assert.match(alertsB1[0], /메모 저장 실패/);
  assert.equal(btnB1.textContent, '저장');
  assert.equal(labelRowB1.memo, 'old-memo');
  assert.equal(JSON.parse(b1Ctx.SETTINGS['visitor_watch.ban_archive']).items[0].memo, 'old-memo');
});

test('추가 승인 C: 기존 banned IP 행 강력차단 격상 버튼 렌더·호출·권한 가드 및 SQL 스냅샷 보존', async () => {
  const uiCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_BAN_FILTER: 'all',
    TRAFFIC_LABELS_LOCKED: false,
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
  });
  const PLAIN_IP = '203.0.113.41';
  const STRONG_IP = '203.0.113.42';
  const UPPER_IP = '203.0.113.43';
  const labelMap = new Map([
    [`ip:${PLAIN_IP}`, { key: `ip:${PLAIN_IP}`, label: 'banned', memo: '기존 일반차단' }],
    [`ip:${STRONG_IP}`, { key: `ip:${STRONG_IP}`, label: 'banned', memo: '이미 강력차단' }],
    [`IP:${UPPER_IP}`, { key: `IP:${UPPER_IP}`, label: 'banned', memo: '대문자 별칭' }],
    ['vid:v_der001', { key: 'vid:v_der001', label: 'banned' }],
    ['fp2:fp2_11223344aabbccdd', { key: 'fp2:fp2_11223344aabbccdd', label: 'banned' }],
    ['fp3:fp3_1122334455667788', { key: 'fp3:fp3_1122334455667788', label: 'banned' }],
    ['fp:fp_legacy01', { key: 'fp:fp_legacy01', label: 'banned' }],
  ]);
  const settings = {
    'visitor_watch.ban_archive': JSON.stringify({
      updated_at: '2026-12-26T22:00:00+09:00',
      items: [
        { key: `ip:${PLAIN_IP}`, ip: PLAIN_IP, status: 'banned', strong_ban: false, ad_sync: { naver: 'synced', google: 'synced' }, memo: '기존 일반차단' },
        { key: `ip:${STRONG_IP}`, ip: STRONG_IP, status: 'banned', strong_ban: true, ad_sync: { naver: 'synced', google: 'synced' }, memo: '이미 강력차단' },
        { key: `ip:${UPPER_IP}`, ip: UPPER_IP, status: 'banned', ad_sync: { naver: 'synced', google: 'synced' }, memo: '대문자 별칭' },
        { key: 'vid:v_der001', vid: 'v_der001', ip: '', status: 'banned', memo: '파생vid' },
        { key: 'fp2:fp2_11223344aabbccdd', fp2: 'fp2_11223344aabbccdd', ip: '', status: 'banned', memo: '파생fp2' },
        { key: 'fp3:fp3_1122334455667788', fp3: 'fp3_1122334455667788', ip: '', status: 'banned', memo: '파생fp3' },
        { key: 'fp:fp_legacy01', ip: '', status: 'banned', memo: '옛fp' },
      ],
    }),
  };
  const archHtml = uiCtx.banArchivePanelHtml({ settings, isOwner: true, labelMap });
  // 기존 일반 IP 행과 대문자 별칭 행에는 격상 버튼 노출 + data-owner-only="1"
  assert.match(archHtml, new RegExp(`data-owner-only="1"[^>]*onclick="strongBanVisitor\\('${PLAIN_IP.replace(/\./g, '\\.')}','','기존 일반차단',\\{requireExistingBanned:true\\}\\)">🔥 강력차단 격상<\\/button>`));
  assert.match(archHtml, new RegExp(`data-owner-only="1"[^>]*onclick="strongBanVisitor\\('${UPPER_IP.replace(/\./g, '\\.')}','','대문자 별칭',\\{requireExistingBanned:true\\}\\)">🔥 강력차단 격상<\\/button>`));
  // 이미 strong_ban=true인 행·파생키·옛 fp: 행에는 격상 버튼 미노출
  assert.doesNotMatch(archHtml, new RegExp(`strongBanVisitor\\('${STRONG_IP.replace(/\./g, '\\.')}'`));
  assert.doesNotMatch(archHtml, /strongBanVisitor\('v_der001'/);
  assert.doesNotMatch(archHtml, /strongBanVisitor\('fp2_11223344aabbccdd'/);
  assert.doesNotMatch(archHtml, /strongBanVisitor\('fp3_1122334455667788'/);
  assert.doesNotMatch(archHtml, /strongBanVisitor\('fp_legacy01'/);
  // 원장 외 권한에는 빈 문자열
  assert.equal(uiCtx.banArchivePanelHtml({ settings, isOwner: false, labelMap }), '');

  // renderBannedRow 및 applyTrafficRoleMask 가드 정적 확인
  assert.match(html, /if\(!isStrongBanned\)\{\s*pairBtns\.push\(`<button type="button" data-owner-only="1"[\s\S]*?trafficStrongBanBtn\(this\)"\$\{dattr\('upgrade-ip',cleanIp\)\}\$\{dattr\('upgrade-memo',b\.memo\|\|''\)\}>🔥 강력차단 격상<\/button>`\);/);
  assert.match(html, /\[data-owner-only="1"\],\[onclick\^="trafficBanBtn"\],\[onclick\^="trafficStrongBanBtn"\],\[onclick\^="banVisitorPermanently"\],\[onclick\^="strongBanVisitor"\]/);

  // editVisitorMemo 대문자 IP: 행도 visitor_patch_ban_memo_atomic 원자 RPC 호출 + 파생키 보존
  const evStart = html.indexOf('async function editVisitorMemo(');
  const evEnd = html.indexOf('function copyFixedSuspectIps(');
  assert.ok(evStart > 0 && evEnd > evStart);
  const evRpc = [];
  const upperRow = { key: `IP:${UPPER_IP}`, label: 'banned', memo: 'old', updated_at: '' };
  const evCtx = makeSandbox({
    ME: { role: 'owner' },
    trafficCanView: () => true,
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    TRAFFIC_LABEL_ROWS: [upperRow],
    TRAFFIC_LABEL_MAP: new Map([[upperRow.key, upperRow]]),
    SETTINGS: {
      'visitor_watch.ban_archive': JSON.stringify({
        updated_at: '',
        items: [
          { key: `ip:${UPPER_IP}`, ip: UPPER_IP, memo: 'old' },
          { key: `vid:v_keep01`, vid: 'v_keep01', ip: UPPER_IP, memo: 'keep_vid' },
        ],
      }),
    },
    trafficNormalizeIp: s => String(s || '').trim().toLowerCase(),
    prompt: () => '대문자 원자 메모',
    alert: msg => { throw new Error('unexpected alert: ' + msg); },
    render: async () => {},
    sb: {
      from: tbl => { throw new Error('MUST NOT call direct from(' + tbl + ') for banned IP memo'); },
      rpc: async (name, args) => {
        evRpc.push({ name, args });
        return { data: { ok: true, patched: 1, label_updated: 1, memo: args.p_memo }, error: null };
      },
    },
  });
  vm.runInContext(html.slice(evStart, evEnd), evCtx);
  await evCtx.editVisitorMemo(upperRow.key, 'banned', 'old');
  assert.equal(evRpc.length, 1);
  assert.equal(evRpc[0].name, 'visitor_patch_ban_memo_atomic');
  assert.equal(evRpc[0].args.p_target_key, UPPER_IP);
  assert.equal(evRpc[0].args.p_memo, '대문자 원자 메모');
  const parsedAfter = JSON.parse(evCtx.SETTINGS['visitor_watch.ban_archive']).items;
  assert.equal(parsedAfter[0].memo, '대문자 원자 메모');
  assert.equal(parsedAfter[1].memo, 'keep_vid');

  // SQL 스냅샷 보존 병합 계약 확인
  const sql = fs.readFileSync('db/visitor_watch_stage2_strong_ban_20261226.sql', 'utf8');
  assert.match(sql, /v_ip_is_upgrade\s*:=\s*\(\(v_ip_exists and v_cur_ip_label = 'banned'\) or v_has_banned_alias\) and v_prev_ip_arch is not null;/);
  assert.match(sql, /coalesce\(p_ip_archive, '\{\}'::jsonb\) \|\| v_prev_ip_arch \|\| jsonb_build_object/);
  assert.match(sql, /'strong_ban_keys', to_jsonb\(v_merged_keys\)/);
  assert.match(sql, /'upgraded', v_ip_is_upgrade/);
  assert.match(sql, /elsif p_expected_ip_label = 'banned' then/);

  // 격상 버튼은 requireExistingBanned:true로 호출하고, 격상 도중 해제(stale/label 변경) 시 재차단 방지
  assert.match(archHtml, /strongBanVisitor\('203\.0\.113\.41','','기존 일반차단',\{requireExistingBanned:true\}\)/);
  const helperStart = html.indexOf('function trafficStrongBanBtn(');
  const helperEnd = html.indexOf('function trafficLabelBtn(');
  assert.ok(helperStart > 0 && helperEnd > helperStart);
  const sbStart = html.indexOf('async function strongBanVisitor(');
  const sbEnd = html.indexOf('async function trafficResolveCompanionVid(');
  assert.ok(sbStart > 0 && sbEnd > sbStart);
  const passedOpts = [];
  const btnCtx = makeSandbox({ strongBanVisitor: (ip, fp, memo, opts) => passedOpts.push({ ip, fp, memo, opts }) });
  vm.runInContext(html.slice(helperStart, helperEnd), btnCtx);
  btnCtx.trafficStrongBanBtn({ dataset: { upgradeIp: PLAIN_IP, upgradeMemo: '기존 일반차단' } });
  assert.equal(passedOpts.length, 1);
  assert.equal(passedOpts[0].opts.requireExistingBanned, true);

  const staleAlerts = [];
  const upgRpc = [];
  const upgCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '상태 변경됨',
    TRAFFIC_MY_IP: '',
    TRAFFIC_LABEL_MAP: new Map(),
    TRAFFIC_LABEL_ROWS: [],
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficIsNonPublicIp: () => false,
    trafficNet6Of: () => '',
    trafficClinicProtectedLive: async () => ({ ok: true, protected: false }),
    trafficResolveStrongBanTargets: async () => ({ vid: { value: '', status: 'none' }, fp2: { value: '', status: 'none' }, fp3: { value: '', status: 'none' } }),
    trafficStrongSkipKo: s => s,
    prompt: () => '격상 메모',
    alert: m => staleAlerts.push(String(m)),
    render: async () => {},
    sb: {
      from: () => ({ select: () => ({ eq: async () => ({ data: [{ key: `ip:${PLAIN_IP}`, label: 'auto_ban_exempt' }], error: null }) }) }),
      rpc: async (name, args) => { upgRpc.push({ name, args }); return { data: { ok: false, reason: 'stale' }, error: null }; },
    },
  });
  vm.runInContext(html.slice(sbStart, sbEnd), upgCtx);
  await upgCtx.strongBanVisitor(PLAIN_IP, '', '기존', { requireExistingBanned: true });
  assert.equal(upgRpc.length, 0);
  assert.equal(staleAlerts[0], '상태 변경됨');

  // 소문자 ip: 행이 사라졌어도 대문자 IP: 별칭 확인을 위해 SQL에 p_expected_ip_label='banned' 강제 전달
  const missingRowCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '상태 변경됨',
    TRAFFIC_MY_IP: '',
    TRAFFIC_LABEL_MAP: new Map(),
    TRAFFIC_LABEL_ROWS: [],
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficIsNonPublicIp: () => false,
    trafficNet6Of: () => '',
    trafficClinicProtectedLive: async () => ({ ok: true, protected: false }),
    trafficResolveStrongBanTargets: async () => ({ vid: { value: '', status: 'none' }, fp2: { value: '', status: 'none' }, fp3: { value: '', status: 'none' } }),
    trafficStrongSkipKo: s => s,
    prompt: () => '격상 메모',
    alert: m => staleAlerts.push(String(m)),
    render: async () => {},
    sb: {
      from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
      rpc: async (name, args) => { upgRpc.push({ name, args }); return { data: { ok: false, reason: 'stale' }, error: null }; },
    },
  });
  vm.runInContext(html.slice(sbStart, sbEnd), missingRowCtx);
  await missingRowCtx.strongBanVisitor(PLAIN_IP, '', '기존', { requireExistingBanned: true });
  assert.equal(upgRpc.length, 1);
  assert.equal(upgRpc[0].args.p_expected_ip_label, 'banned');
});

test('P2 #1: trafficMemoDbSaveInline는 label_updated===0이면 가짜 저장됨 대신 stale 처리한다', async () => {
  const alerts = [];
  let rendered = 0;
  const settingsObj = { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ ip: '203.0.113.55', key: 'ip:203.0.113.55', status: 'banned', memo: '이전' }] }) };
  const btn = { textContent: '저장' };
  const ctx = makeSandbox({
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '다른 탭에서 상태가 변경됨',
    TRAFFIC_LABEL_ROWS: [{ key: 'ip:203.0.113.55', label: 'banned', memo: '이전' }],
    TRAFFIC_LABEL_MAP: new Map([['ip:203.0.113.55', { key: 'ip:203.0.113.55', label: 'banned', memo: '이전' }]]),
    SETTINGS: settingsObj,
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    alert: m => alerts.push(String(m)),
    render: async () => { rendered++; },
    setTimeout: () => 1,
    sb: { rpc: async () => ({ data: { ok: true, patched: 1, label_updated: 0, memo: '새메모' }, error: null }) },
  });
  await ctx.trafficMemoDbSaveInline('ip:203.0.113.55', 'banned', { closest: () => ({ querySelector: () => ({ value: '새메모' }) }), textContent: btn.textContent, set textContent(v) { btn.textContent = v; }, get textContent() { return btn.textContent; } });
  assert.equal(alerts[0], '다른 탭에서 상태가 변경됨');
  assert.equal(rendered, 1);
  assert.equal(btn.textContent, '저장');
  assert.equal(JSON.parse(settingsObj['visitor_watch.ban_archive']).items[0].memo, '이전');
});

test('A308: 채널 배지·이동 꼬리표·다채널 동일인 통합 타임라인·3항목 점검이 D-19/D-20 안전선을 지킨다', () => {
  const ctx = makeSandbox();
  // 1) 배지 및 별칭 정규화
  assert.equal(ctx.trafficNormalizeSrc('naver_blog'), 'nblog');
  assert.equal(ctx.trafficNormalizeSrc('nplace'), 'place');
  assert.match(ctx.trafficChannelBadgeHtml('tistory', 'ig'), /📝 티스토리/);
  assert.match(ctx.trafficChannelBadgeHtml('tistory', 'ig'), /인스타/);
  assert.equal(ctx.trafficFormatTrail(['인스타', '인스타', '바이오', '홈', '티스토리', '카카오']), '인스타 → 바이오 → 홈 → 티스토리 → 카카오');

  // 2) 매칭 점수 공식 (85/60/35) 및 D-19 자동 차단 금지
  const confirmed = ctx.trafficScoreLinkPair(
    { jp_x: 'x_0123456789abcdef', jp_x_verified: true, vid: 'v_abc', ip: '203.0.113.10', ts: '2026-12-26T10:00:00Z' },
    { jp_x: 'x_0123456789abcdef', jp_x_verified: true, vid: 'v_abc', ip: '203.0.113.10', ts: '2026-12-26T10:01:00Z' }
  );
  assert.equal(confirmed.score, 100);
  assert.equal(confirmed.grade, 'confirmed');
  assert.equal(confirmed.autoBanAllowed, false);

  // 3) 통합 타임라인: event_id 중복 제거 + channel_preview 제외 + 꼬리표 생성
  const built = ctx.trafficBuildUnifiedPersonas([
    { event_type: 'channel_preview', ad: 'relay', ip: '203.0.113.20', created_at: '2026-12-26T10:00:00Z', detail: { site: 'relay', src: 'ig' } },
    { event_type: 'relay_click', ad: 'relay', ip: '203.0.113.20', created_at: '2026-12-26T10:01:00Z', detail: { site: 'relay', src: 'ig', event_id: 'e_dup1', jp_x: 'x_0123456789abcdef', jp_x_verified: true, vid: 'v_u1' } },
    { event_type: 'relay_click', ad: 'relay', ip: '203.0.113.20', created_at: '2026-12-26T10:01:00Z', detail: { site: 'relay', src: 'ig', event_id: 'e_dup1', jp_x: 'x_0123456789abcdef', jp_x_verified: true, vid: 'v_u1' } },
    { event_type: 'page_view', ad: 'homepage', ip: '203.0.113.20', created_at: '2026-12-26T10:01:02Z', detail: { site: 'homepage', event_id: 'e_hp1', jp_x: 'x_0123456789abcdef', jp_x_verified: true, vid: 'v_u1', edge_sig: 'es_11223344aabbccdd' } },
    { event_type: 'page_view', ad: 'tistory', ip: '203.0.113.20', created_at: '2026-12-26T10:02:00Z', detail: { site: 'tistory', event_id: 'e_ts1', vid: 'v_u1', edge_sig: 'es_11223344aabbccdd' } },
  ]);
  assert.equal(built.dedupedCount, 1);
  assert.equal(built.personas.length, 1);
  assert.equal(built.personas[0].trail, '인스타 → 홈 → 티스토리');

  // 4) 3항목 자동 점검: 미검증 스냅샷은 가짜 정상 없이 'unverified', 허브 배지 매핑은 'ok'
  const audit0 = ctx.trafficAuditChannelMappings({});
  assert.equal(audit0.cors.status, 'unverified');
  assert.equal(audit0.site.status, 'unverified');
  assert.equal(audit0.badge.status, 'ok');
  const cardHtml = ctx.trafficTrackerHealthCardHtml({ settings: {} });
  assert.match(cardHtml, /신규 추적기 3항목 자동 점검/);
  assert.match(cardHtml, /미점검/);
});

test('메모 RPC DB 가드: 3개 실시간 호출은 p_require_label:true, banArchiveSaveMemo는 미전달, stale 응답 및 SQL 가드 확인', async () => {
  const ip = '203.0.113.77';

  // 1) editVisitorMemo: p_require_label:true 전달 + {ok:false, reason:'stale'} stale 처리(로컬 ban_archive 무변경)
  const evStart = html.indexOf('async function editVisitorMemo(');
  const evEnd = html.indexOf('function copyFixedSuspectIps(');
  assert.ok(evStart > 0 && evEnd > evStart);
  const evCalls = [];
  const evAlerts = [];
  let evRendered = 0;
  const evRow = { key: `ip:${ip}`, label: 'banned', memo: '옛메모' };
  const evSettings = { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ key: `ip:${ip}`, ip, status: 'banned', memo: '옛메모' }] }) };
  const evCtx = makeSandbox({
    ME: { role: 'owner' },
    trafficCanView: () => true,
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_LABEL_ROWS: [evRow],
    TRAFFIC_LABEL_MAP: new Map([[evRow.key, evRow]]),
    SETTINGS: evSettings,
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    prompt: () => '변경시도',
    alert: m => evAlerts.push(String(m)),
    render: async () => { evRendered++; },
    sb: {
      rpc: async (name, args) => {
        evCalls.push({ name, args });
        return { data: { ok: false, reason: 'stale', patched: 0, label_updated: 0, archive_updated: 0 }, error: null };
      },
    },
  });
  vm.runInContext(html.slice(evStart, evEnd), evCtx);
  await evCtx.editVisitorMemo(evRow.key, 'banned', '옛메모');
  assert.equal(evCalls.length, 1);
  assert.equal(evCalls[0].name, 'visitor_patch_ban_memo_atomic');
  assert.equal(evCalls[0].args.p_require_label, true);
  assert.match(evAlerts[0], /이미 해제된 차단 항목/);
  assert.equal(evRendered, 1);
  assert.equal(JSON.parse(evSettings['visitor_watch.ban_archive']).items[0].memo, '옛메모');

  // 2) saveManualIpMemo: p_require_label:true 전달 + {ok:false, reason:'stale'} stale 처리
  const smStart = html.indexOf('async function saveManualIpMemo(');
  const smEnd = html.indexOf('async function trafficMemoDbSaveInline(');
  assert.ok(smStart > 0 && smEnd > smStart);
  const smCalls = [];
  const smAlerts = [];
  let smRendered = 0;
  const ipEl = { value: ip };
  const lblEl = { value: 'memo' };
  const txtEl = { value: '수동메모' };
  const smSettings = { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ key: `ip:${ip}`, ip, status: 'banned', memo: '옛수동' }] }) };
  const smCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '상태 변경됨',
    SETTINGS: smSettings,
    document: { getElementById: id => (id === 'manualMemoIp' ? ipEl : id === 'manualMemoLabel' ? lblEl : id === 'manualMemoText' ? txtEl : null) },
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    fetchAllTrafficLabels: async () => ({ complete: true, data: [{ key: `ip:${ip}`, label: 'banned', memo: '옛수동' }] }),
    confirm: () => true,
    alert: m => smAlerts.push(String(m)),
    render: async () => { smRendered++; },
    sb: {
      rpc: async (name, args) => {
        smCalls.push({ name, args });
        return { data: { ok: false, reason: 'stale', patched: 0, label_updated: 0, archive_updated: 0 }, error: null };
      },
    },
  });
  vm.runInContext(html.slice(smStart, smEnd), smCtx);
  await smCtx.saveManualIpMemo();
  assert.equal(smCalls.length, 1);
  assert.equal(smCalls[0].name, 'visitor_patch_ban_memo_atomic');
  assert.equal(smCalls[0].args.p_require_label, true);
  assert.equal(smAlerts[0], '상태 변경됨');
  assert.equal(smRendered, 1);
  assert.equal(ipEl.value, ip);
  assert.equal(txtEl.value, '수동메모');
  assert.equal(JSON.parse(smSettings['visitor_watch.ban_archive']).items[0].memo, '옛수동');

  // 3) trafficMemoDbSaveInline: p_require_label:true 전달 + {ok:false, reason:'stale'} stale 처리 (label_updated 미포함 포함)
  const tmStart = html.indexOf('async function trafficMemoDbSaveInline(');
  const tmEnd = html.indexOf('async function trafficMemoDbDeleteRow(');
  assert.ok(tmStart > 0 && tmEnd > tmStart);
  const tmCalls = [];
  const tmAlerts = [];
  let tmRendered = 0;
  const tmRow = { key: `ip:${ip}`, label: 'banned', memo: '옛인라인' };
  const tmBtn = { textContent: '저장', closest: () => ({ querySelector: () => ({ value: '새인라인' }) }) };
  const tmSettings = { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ key: `ip:${ip}`, ip, status: 'banned', memo: '옛인라인' }] }) };
  const tmCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '상태 변경됨',
    TRAFFIC_LABEL_ROWS: [tmRow],
    TRAFFIC_LABEL_MAP: new Map([[tmRow.key, tmRow]]),
    SETTINGS: tmSettings,
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    alert: m => tmAlerts.push(String(m)),
    render: async () => { tmRendered++; },
    setTimeout: () => 0,
    sb: {
      rpc: async (name, args) => {
        tmCalls.push({ name, args });
        return { data: { ok: false, reason: 'stale' }, error: null };
      },
    },
  });
  vm.runInContext(html.slice(tmStart, tmEnd), tmCtx);
  await tmCtx.trafficMemoDbSaveInline(tmRow.key, 'banned', tmBtn);
  assert.equal(tmCalls.length, 1);
  assert.equal(tmCalls[0].name, 'visitor_patch_ban_memo_atomic');
  assert.equal(tmCalls[0].args.p_require_label, true);
  assert.equal(tmAlerts[0], '상태 변경됨');
  assert.equal(tmRendered, 1);
  assert.equal(tmBtn.textContent, '저장');
  assert.equal(tmRow.memo, '옛인라인');
  assert.equal(JSON.parse(tmSettings['visitor_watch.ban_archive']).items[0].memo, '옛인라인');

  // 4) 다른 오류 사유(corrupted_archive)가 label_updated:0 때문에 stale로 가려지지 않는지 확인
  const errAlerts = [];
  let errRendered = 0;
  const errCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '상태 변경됨',
    TRAFFIC_LABEL_ROWS: [tmRow],
    TRAFFIC_LABEL_MAP: new Map([[tmRow.key, tmRow]]),
    SETTINGS: tmSettings,
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    alert: m => errAlerts.push(String(m)),
    render: async () => { errRendered++; },
    sb: {
      rpc: async () => ({ data: { ok: false, reason: 'corrupted_archive', label_updated: 0 }, error: null }),
    },
  });
  vm.runInContext(html.slice(tmStart, tmEnd), errCtx);
  await errCtx.trafficMemoDbSaveInline(tmRow.key, 'banned', tmBtn);
  assert.match(errAlerts[0], /corrupted_archive/);
  assert.equal(errRendered, 0);

  // 5) banArchiveSaveMemo는 p_require_label을 true로 전달하지 않음(생략=false 기본값 유지)
  const baCalls = [];
  const baCtx = makeSandbox({
    ME: { role: 'owner' },
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ key: `ip:${ip}`, ip, memo: 'old' }] }) },
    alert: m => { throw new Error('unexpected alert: ' + m); },
    setTimeout: () => 0,
    sb: {
      rpc: async (name, args) => {
        baCalls.push({ name, args });
        return { data: { ok: true, patched: 1, label_updated: 0, memo: args.p_memo }, error: null };
      },
    },
  });
  await baCtx.banArchiveSaveMemo(ip, { textContent: '저장', closest: () => ({ querySelector: () => ({ value: '기록부메모' }) }) });
  assert.equal(baCalls.length, 1);
  assert.equal(baCalls[0].name, 'visitor_patch_ban_memo_atomic');
  assert.equal(Object.prototype.hasOwnProperty.call(baCalls[0].args, 'p_require_label'), false);
  assert.notEqual(baCalls[0].args.p_require_label, true);

  // 6) 마이그레이션 및 롤백 SQL 계약 검증 (오버로드 제거 + FOR UPDATE + grants)
  const migSql = fs.readFileSync('db/visitor_watch_memo_rpc_guard_20261226.sql', 'utf8');
  const rbSql = fs.readFileSync('db/visitor_watch_memo_rpc_guard_20261226_rollback.sql', 'utf8');
  assert.match(migSql, /begin;[\s\S]*drop function if exists public\.visitor_patch_ban_memo_atomic\(text, text, text\);[\s\S]*create or replace function public\.visitor_patch_ban_memo_atomic\([\s\S]*p_require_label boolean default false[\s\S]*for update;[\s\S]*'archive_updated', 0[\s\S]*revoke all on function public\.visitor_patch_ban_memo_atomic\(text, text, text, boolean\) from public, anon;[\s\S]*grant execute on function public\.visitor_patch_ban_memo_atomic\(text, text, text, boolean\) to authenticated, service_role;[\s\S]*commit;/i);
  assert.match(rbSql, /begin;[\s\S]*drop function if exists public\.visitor_patch_ban_memo_atomic\(text, text, text, boolean\);[\s\S]*create or replace function public\.visitor_patch_ban_memo_atomic\(\s*p_target_key text,\s*p_memo text,\s*p_now_iso text default ''\s*\)[\s\S]*revoke all on function public\.visitor_patch_ban_memo_atomic\(text, text, text\) from public, anon;[\s\S]*grant execute on function public\.visitor_patch_ban_memo_atomic\(text, text, text\) to authenticated, service_role;[\s\S]*commit;/i);
  assert.doesNotMatch(rbSql, /p_require_label/);
});

test('B1/B2/B5: jp_x_verified 서명 검증 가드·event_id 고유 인덱스 SQL·tracker_health 점검시각 표시', () => {
  const ctx = makeSandbox();
  const jx = 'x_0123456789abcdef';
  const jxOther = 'x_fedcba9876543210';

  // 1) B1: 미검증 jp_x(양쪽 없음/false 또는 한쪽만 검증)는 0점 처리 및 병합 금지
  assert.equal(ctx.trafficScoreLinkPair(
    { jp_x: jx, ip: '198.51.100.1', ts: '2026-12-27T10:00:00Z' },
    { jp_x: jx, ip: '203.0.113.2', ts: '2026-12-27T10:01:00Z' }
  ).score, 0);
  assert.equal(ctx.trafficScoreLinkPair(
    { jp_x: jx, jp_x_verified: true, ip: '198.51.100.1', ts: '2026-12-27T10:00:00Z' },
    { jp_x: jx, jp_x_verified: false, ip: '203.0.113.2', ts: '2026-12-27T10:01:00Z' }
  ).score, 0);
  const bothVerified = ctx.trafficScoreLinkPair(
    { jp_x: jx, jp_x_verified: true, ip: '198.51.100.1', ts: '2026-12-27T10:00:00Z' },
    { jp_x: jx, jp_x_verified: true, ip: '203.0.113.2', ts: '2026-12-27T10:01:00Z' }
  );
  assert.equal(bothVerified.score, 65);
  assert.equal(bothVerified.grade, 'likely');
  assert.equal(bothVerified.autoBanAllowed, false);

  // 2) B1 통합 타임라인 병합 및 앵커 전파 검증
  const unverifiedBuilt = ctx.trafficBuildUnifiedPersonas([
    { event_type: 'relay_click', ad: 'relay', ip: '198.51.100.1', created_at: '2026-12-27T10:00:00Z', detail: { site: 'relay', jp_x: jx } },
    { event_type: 'page_view', ad: 'homepage', ip: '203.0.113.2', created_at: '2026-12-27T10:01:00Z', detail: { site: 'homepage', jp_x: jx } },
  ]);
  assert.equal(unverifiedBuilt.personas.length, 2);

  const halfVerifiedBuilt = ctx.trafficBuildUnifiedPersonas([
    { event_type: 'relay_click', ad: 'relay', ip: '198.51.100.1', created_at: '2026-12-27T10:00:00Z', detail: { site: 'relay', jp_x: jx, jp_x_verified: true } },
    { event_type: 'page_view', ad: 'homepage', ip: '203.0.113.2', created_at: '2026-12-27T10:01:00Z', detail: { site: 'homepage', jp_x: jx, jp_x_verified: false } },
  ]);
  assert.equal(halfVerifiedBuilt.personas.length, 2);

  const verifiedBuilt = ctx.trafficBuildUnifiedPersonas([
    { event_type: 'relay_click', ad: 'relay', ip: '198.51.100.1', created_at: '2026-12-27T10:00:00Z', detail: { site: 'relay', jp_x: jx, jp_x_verified: true } },
    { event_type: 'page_view', ad: 'homepage', ip: '203.0.113.2', created_at: '2026-12-27T10:01:00Z', detail: { site: 'homepage', jp_x: jx, jp_x_verified: true } },
  ]);
  assert.equal(verifiedBuilt.personas.length, 1);
  assert.equal(verifiedBuilt.personas[0].maxScore, 65);

  // 앵커 승격(미검증 -> vid 병합된 검증 이벤트) 및 스푸핑 방지(검증된 앵커는 미검증 이벤트로 덮어씌워지지 않음)
  const promoBuilt = ctx.trafficBuildUnifiedPersonas([
    { event_type: 'page_view', ad: 'homepage', ip: '198.51.100.10', created_at: '2026-12-27T10:00:00Z', detail: { site: 'homepage', vid: 'v_same', edge_sig: 'es_1', jp_x: jxOther, jp_x_verified: false } },
    { event_type: 'page_view', ad: 'tistory', ip: '198.51.100.10', created_at: '2026-12-27T10:01:00Z', detail: { site: 'tistory', vid: 'v_same', edge_sig: 'es_1', jp_x: jx, jp_x_verified: true } },
    { event_type: 'page_view', ad: 'bio', ip: '198.51.100.10', created_at: '2026-12-27T10:02:00Z', detail: { site: 'bio', vid: 'v_same', edge_sig: 'es_1', jp_x: jxOther, jp_x_verified: false } },
    { event_type: 'page_view', ad: 'landing', ip: '203.0.113.99', created_at: '2026-12-27T10:03:00Z', detail: { site: 'landing', jp_x: jx, jp_x_verified: true } },
  ]);
  assert.equal(promoBuilt.personas.length, 1);
  assert.equal(promoBuilt.personas[0].anchor.jp_x, jx);
  assert.equal(promoBuilt.personas[0].anchor.jp_x_verified, true);

  // 3) B2 SQL 파일 계약 검증
  const b2Sql = fs.readFileSync('db/landing_events_event_id_uniq_20261227.sql', 'utf8');
  const b2RbSql = fs.readFileSync('db/landing_events_event_id_uniq_20261227_rollback.sql', 'utf8');
  assert.match(b2Sql, /create unique index if not exists idx_landing_events_event_id_uniq\s+on public\.landing_events \(\(detail->>'event_id'\)\)\s+where nullif\(detail->>'event_id', ''\) is not null;/i);
  assert.match(b2RbSql, /drop index if exists public\.idx_landing_events_event_id_uniq;/i);

  // 4) B5: trafficAuditChannelMappings checked_at + true/false/null/malformed 처리
  const aOk = ctx.trafficAuditChannelMappings({
    'visitor_watch.tracker_health': JSON.stringify({
      cors_ok: true,
      cors_note: 'CORS 허용 정상',
      site_ok: null,
      site_note: '관측(최근 90일): tistory 0 / bio 0 / relay 0',
      checked_at: '2026-12-27T00:15:42+09:00',
    }),
  });
  assert.equal(aOk.cors.status, 'ok');
  assert.equal(aOk.cors.note, 'CORS 허용 정상 (점검 12-27 00:15)');
  assert.equal(aOk.site.status, 'unverified');
  assert.equal(aOk.site.note, '관측(최근 90일): tistory 0 / bio 0 / relay 0 (점검 12-27 00:15)');
  assert.equal(aOk.badge.status, 'ok');

  const aFail = ctx.trafficAuditChannelMappings({
    'visitor_watch.tracker_health': JSON.stringify({
      cors_ok: false,
      cors_note: 'evil.example 반사됨',
      site_ok: false,
      site_note: '누락 감지',
      checked_at: '2026-12-27 01:05:00',
    }),
  });
  assert.equal(aFail.cors.status, 'fail');
  assert.equal(aFail.cors.note, 'evil.example 반사됨 (점검 12-27 01:05)');
  assert.equal(aFail.site.status, 'fail');
  assert.equal(aFail.site.note, '누락 감지 (점검 12-27 01:05)');

  const aBad = ctx.trafficAuditChannelMappings({ 'visitor_watch.tracker_health': '{broken' });
  assert.equal(aBad.cors.status, 'unverified');
  assert.equal(aBad.site.status, 'unverified');
  assert.doesNotMatch(aBad.cors.note, /\(점검 /);
});

test('v6+A308: visit_id 연결(+65/review_only)·v4/v6/ETag 증거 표시·preview_only 및 합성 롤아웃 전소비자 제외', async () => {
  const ctx = makeSandbox({
    window: {},
    SETTINGS: {},
    trafficCanView: () => true,
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficNormalizeSrc: raw => {
      const s = String(raw || '').trim().toLowerCase();
      if (s === 'naver_blog') return 'nblog';
      if (s === 'nplace') return 'place';
      return s || 'direct';
    },
    trafficNormalizeClarityId: raw => String(raw || '').trim(),
  });

  // 1) 동일 IP visit_id 일치 또는 검증된 jp_x 일치 시 +65 / autoBanAllowed=false (다른 IP 미검증 visit_id는 0점)
  const vid6 = 'v6visit_1a2b3c4d5e6f7788';
  const linkRes = ctx.trafficScoreLinkPair(
    { visit_id: vid6, ip: '198.51.100.1', ts: '2026-12-26T10:00:00Z' },
    { visit_id: vid6, ip: '198.51.100.1', ts: '2026-12-26T10:01:00Z' }
  );
  assert.equal(linkRes.score, 80); // same-IP visit_id(+65) + same-IP 24h(+15)
  assert.equal(linkRes.grade, 'likely');
  assert.equal(linkRes.autoBanAllowed, false);
  const linkVerifiedCrossIp = ctx.trafficScoreLinkPair(
    { visit_id: vid6, jp_x: 'x_1a2b3c4d5e6f7788', jp_x_verified: true, ip: '198.51.100.1', ts: '2026-12-26T10:00:00Z' },
    { visit_id: vid6, jp_x: 'x_1a2b3c4d5e6f7788', jp_x_verified: true, ip: '203.0.113.2', ts: '2026-12-26T10:01:00Z' }
  );
  assert.equal(linkVerifiedCrossIp.score, 65);
  assert.equal(linkVerifiedCrossIp.grade, 'likely');
  assert.equal(linkVerifiedCrossIp.autoBanAllowed, false);

  // 2) 통합 타임라인: /go channel_visit + revisit_marker + page_view + device_fp_v4 + device_fp_v6 연결 + review_only 증거 보존
  //    (preview_only + synthetic_test + synth_rollout_/v6test_/test_rollout_ 행은 모두 제외, missing은 0 가중치)
  const realEvents = [
    {
      event_type: 'channel_visit', ad: 'relay', ip: '203.0.113.50', created_at: '2026-12-26T10:00:00Z',
      detail: { site: 'relay', origin_key: 'landing', src: 'ig', visit_id: vid6, event_id: 'e_cv_real_1' },
    },
    {
      event_type: 'revisit_marker', ad: 'homepage', ip: '203.0.113.50', created_at: '2026-12-26T10:00:02Z',
      detail: { site: 'homepage', origin_key: 'homepage', visit_id: vid6, event_id: 'e_rev_real_1', revisit: { status: 'present', recovered_from: 'http_cache_etag', visit_id: vid6 } },
    },
    {
      event_type: 'page_view', ad: 'homepage', ip: '203.0.113.50', created_at: '2026-12-26T10:00:03Z',
      detail: { site: 'homepage', origin_key: 'homepage', event_id: 'e_pv_real_1', jp_x: 'x_1a2b3c4d5e6f7788', jp_x_verified: true },
    },
    {
      event_type: 'device_fp_v4', ad: 'homepage', ip: '203.0.113.50', created_at: '2026-12-26T10:00:04Z',
      detail: {
        site: 'homepage', origin_key: 'homepage', visit_id: vid6, event_id: 'e_v4_real_1',
        fp4_strict: 'fp4s_' + 'a'.repeat(32), fp_hw_cross: 'fp4x_' + 'b'.repeat(32),
        lie_flags: ['canvas_noise'],
      },
    },
    {
      event_type: 'device_fp_v6', ad: 'homepage', ip: '203.0.113.50', created_at: '2026-12-26T10:00:05Z',
      detail: {
        site: 'homepage', origin_key: 'homepage', visit_id: vid6, event_id: 'e_v6_real_1',
        v6_consistency: { status: 'present', checks: [{ id: 'random_integer_path', status: 'mismatch' }, { id: 'random_render_path', status: 'unsupported' }] },
        v6_markers: { marker_id: 'synthetic_link' },
      },
    },
    // 제외 대상 5종 (preview_only + synthetic_test + rollout_id + session_id + visit_id/event_id)
    { event_type: 'channel_preview', ad: 'relay', ip: '203.0.113.200', created_at: '2026-12-26T10:01:00Z', detail: { site: 'relay', kind: 'preview_only', preview_only: true } },
    { event_type: 'channel_visit', ad: 'relay', ip: '203.0.113.201', created_at: '2026-12-26T10:01:01Z', detail: { site: 'relay', synthetic_test: true, rollout_id: 'synth_rollout_1226' } },
    { event_type: 'page_view', ad: 'homepage', ip: '203.0.113.202', session_id: 'v6test_sess_01', created_at: '2026-12-26T10:01:02Z', detail: { site: 'homepage' } },
    { event_type: 'page_view', ad: 'homepage', ip: '203.0.113.203', created_at: '2026-12-26T10:01:03Z', detail: { site: 'homepage', visit_id: 'test_rollout_v1', event_id: 'e_test_1' } },
    { event_type: 'page_view', ad: 'homepage', ip: '203.0.113.204', created_at: '2026-12-26T10:01:04Z', detail: { site: 'homepage', event_id: 'synth_rollout_evt_1' } },
  ];

  const built = ctx.trafficBuildUnifiedPersonas(realEvents);
  assert.equal(built.personas.length, 1);
  assert.equal(built.personas[0].review_only, true);
  assert.deepEqual(Array.from(built.personas[0].visit_ids), [vid6]);
  assert.deepEqual(Array.from(built.personas[0].reviewEvidence.fp4_stricts), ['fp4s_' + 'a'.repeat(32)]);
  assert.deepEqual(Array.from(built.personas[0].reviewEvidence.fp_hw_crosses), ['fp4x_' + 'b'.repeat(32)]);
  assert.deepEqual(Array.from(built.personas[0].reviewEvidence.v4_lie_flags), ['canvas_noise']);
  assert.equal(built.personas[0].reviewEvidence.revisit_statuses[0].status, 'present');
  assert.equal(built.personas[0].reviewEvidence.v6_consistency_checks.length, 1);
  assert.deepEqual(Array.from(built.personas[0].reviewEvidence.v6_synthetic_markers), ['synthetic_link']);

  const cardHtml = ctx.trafficPersonaCardHtml(realEvents);
  assert.match(cardHtml, /캐시 꼬리표: 확인됨/);
  assert.match(cardHtml, /초정밀 기기지문/);
  assert.match(cardHtml, /참고 전용/);
  assert.doesNotMatch(cardHtml, /203\.0\.113\.200|203\.0\.113\.201|203\.0\.113\.202|203\.0\.113\.203|203\.0\.113\.204/);

  // 3) missing/unavailable 상태는 0점·빈 배지
  assert.equal(ctx.jevWatchReviewOnlyBadgesHtml({
    revisit_statuses: [{ status: 'missing' }],
    v6_consistency_checks: [{ id: 'random_render_path', status: 'unsupported' }],
  }), '');

  // 4) jevWatchPanelHtml에 review_only 증거 배지 표시
  const repHtml = ctx.jevWatchPanelHtml({
    report: {
      generated_at: '2026-12-26T20:00:00+09:00',
      summary: { total_clusters: 1, candidates: 1, immediate_count: 1, digest_count: 0, dropped_count: 0 },
      items: [{
        cluster_id: 'ip:203.0.113.50', action: 'immediate_alert', ip: '203.0.113.50', ips: ['203.0.113.50'],
        cities: ['Asan'], country: 'KR', device_type: 'desktop', isp_type: 'kr_wired_broadband',
        traffic_source: 'organic', visits_30d: 1, section_count: 2, total_dwell_sec: 120,
        fits: 0.85, intensity: 2.1, suspect_type: 'hostile_reporter_or_ex_staff',
        visit_ids: [vid6], channel_srcs: ['ig'],
        revisit_statuses: [{ status: 'present', recovered_from: 'http_cache_etag', visit_id: vid6 }],
        fp4_stricts: ['fp4s_' + 'a'.repeat(32)], fp_hw_crosses: ['fp4x_' + 'b'.repeat(32)],
        v4_lie_flags: ['canvas_noise'],
        v6_consistency_checks: [{ id: 'random_integer_path', status: 'mismatch' }],
        v6_synthetic_markers: ['synthetic_link'],
        review_only: true,
      }],
    },
    config: ctx.jevWatchConfig({}),
    isOwner: true,
  });
  assert.match(repHtml, /캐시 꼬리표: 확인됨/);
  assert.match(repHtml, /참고 전용/);

  // 5) trafficCalEnsureMonthCounts: detail SELECT 포함 + preview_only/합성 롤아웃 제외
  const monthSelects = [];
  const monthRows = [
    { ip: '203.0.113.50', event_type: 'page_view', detail: { site: 'homepage' }, created_at: '2026-12-26T01:00:00Z' },
    { ip: '203.0.113.210', event_type: 'channel_preview', detail: { kind: 'preview_only', preview_only: true }, created_at: '2026-12-26T01:05:00Z' },
    { ip: '203.0.113.211', event_type: 'channel_visit', detail: { synthetic_test: true, rollout_id: 'synth_rollout_cal' }, created_at: '2026-12-26T01:06:00Z' },
    { ip: '203.0.113.212', event_type: 'banned_blocked', detail: { rollout_id: 'v6test_blk' }, created_at: '2026-12-26T01:07:00Z' },
  ];
  const calCtx = makeSandbox({
    ME: { role: 'owner' },
    window: {},
    trafficNormalizeIp: x => String(x || '').trim(),
    trafficCalEnsureHome403Month: () => {},
    trafficCalRerender: () => {},
    sb: {
      from: tbl => ({
        select: cols => {
          monthSelects.push({ tbl, cols });
          return {
            gte: () => ({ lt: () => ({ order: () => ({ range: async () => ({ data: monthRows, error: null }) }) }) }),
          };
        },
      }),
    },
  });
  await calCtx.trafficCalEnsureMonthCounts('2026-12');
  assert.equal(monthSelects.length, 1);
  assert.equal(monthSelects[0].cols, 'ip,event_type,session_id,detail,created_at');
  const mSt = calCtx.trafficCalState();
  assert.equal(mSt.dayCounts['2026-12-26'], 1);
  assert.deepEqual(Array.from(mSt.dayIps['2026-12-26']), ['203.0.113.50']);
  assert.equal(mSt.dayBlockedIps['2026-12-26'], undefined);

  // 6) trafficCalLoadAllVisitors: preview_only/합성 롤아웃 제외
  const calRows = [
    { ip: '203.0.113.50', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'homepage', session_id: 's_real', event_type: 'page_view', detail: { path: '/' }, stay_sec: 30, created_at: '2026-12-26T01:00:00Z' },
    { ip: '203.0.113.210', country: 'KR', city: 'Asan', user_agent: 'KakaoTalk/1.0', ad: 'relay', session_id: 's_prev', event_type: 'channel_preview', detail: { preview_only: true }, stay_sec: 0, created_at: '2026-12-26T01:02:00Z' },
    { ip: '203.0.113.211', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'relay', session_id: 'synth_rollout_s1', event_type: 'channel_visit', detail: { rollout_id: 'synth_rollout_1' }, stay_sec: 0, created_at: '2026-12-26T01:03:00Z' },
  ];
  const allCtx = makeSandbox({
    ME: { role: 'owner' },
    window: {},
    trafficCalRerender: () => {},
    trafficNormalizeClarityId: x => String(x || ''),
    sb: {
      from: () => ({
        select: () => ({
          gte: () => ({ lt: () => ({ order: () => ({ range: async () => ({ data: calRows, error: null }) }) }) }),
        }),
      }),
    },
  });
  await allCtx.trafficCalLoadAllVisitors('2026-12-26', '2026-12-26');
  assert.deepEqual(Array.from(allCtx.trafficCalState().allRows.map(r => r.ip)), ['203.0.113.50']);

  // 7) renderTraffic 슬라이스에서도 preview_only / synthetic_test 행 제외 확인
  const escLine = html.match(/const esc=s=>[^\n]+/)[0];
  const rtStart = html.indexOf("let TRAFFIC_DAYS=7,TRAFFIC_SITE='all'");
  const rtEnd = html.indexOf('/* aicost-platform:test-start */');
  assert.ok(rtStart > 0 && rtEnd > rtStart);
  const rtEls = new Map();
  const mkRtEl = id => ({ id, value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, setAttribute() {}, querySelectorAll() { return []; } });
  ['trafficTablesWrap', 'trafficSearch', 'trafficSearchClear', 'trafficSearchMeta', 'trafficKpiRow', 'trafficHideClinicBtn', 'trafficSubTabs'].forEach(id => rtEls.set(id, mkRtEl(id)));
  const rtCtx = {
    ME: { role: 'owner' },
    SETTINGS: {},
    document: { getElementById: id => rtEls.get(id) || null },
    fetch: async () => ({ ok: false }),
    sb: {
      from: tbl => {
        if (tbl === 'landing_events') {
          return {
            select: () => ({
              gte: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      { id: 1, ip: '203.0.113.50', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'homepage', session_id: 's_real', visit_count: 1, event_type: 'page_view', detail: { site: 'homepage' }, stay_sec: 20, human_active: true, created_at: '2026-12-26T10:00:00Z' },
                      { id: 2, ip: '203.0.113.210', country: 'KR', city: 'Asan', user_agent: 'KakaoTalk/1.0', ad: 'relay', session_id: 's_prev', visit_count: 1, event_type: 'channel_preview', detail: { site: 'relay', kind: 'preview_only', preview_only: true }, stay_sec: 0, human_active: false, created_at: '2026-12-26T10:01:00Z' },
                      { id: 3, ip: '203.0.113.211', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'relay', session_id: 'v6test_rt_1', visit_count: 1, event_type: 'channel_visit', detail: { site: 'relay', synthetic_test: true, rollout_id: 'synth_rollout_rt' }, stay_sec: 0, human_active: false, created_at: '2026-12-26T10:02:00Z' },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return { select: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) };
      },
      rpc: async () => ({ data: [], error: null }),
    },
  };
  vm.createContext(rtCtx);
  vm.runInContext(`${escLine}\n${html.slice(rtStart, rtEnd)}`, rtCtx);
  const hostEl = { innerHTML: '' };
  await rtCtx.renderTraffic(hostEl);
  const tablesHtml = rtEls.get('trafficTablesWrap').innerHTML;
  assert.match(tablesHtml, /203\.0\.113\.50/);
  assert.doesNotMatch(tablesHtml, /203\.0\.113\.210|203\.0\.113\.211/);
});

test('Gate2 [B3][B5] + Challenger1: 다른IP 미검증 visit_id 비병합 · strongBan/companionVid/달력 합성 차단 · relay origin_key 마스크 해제', async () => {
  const ctx = makeSandbox({
    window: {},
    SETTINGS: {},
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficNormalizeSrc: raw => {
      const s = String(raw || '').trim().toLowerCase();
      if (s === 'naver_blog') return 'nblog';
      if (s === 'nplace') return 'place';
      return s || 'direct';
    },
    trafficNormalizeClarityId: raw => String(raw || '').trim(),
  });

  // [B3] 1) 서로 다른 두 IP가 미검증 visit_id + revisit.status=missing을 공유해도 score=0, personas=2 (비병합)
  const sharedVid = 'v6visit_deadbeef12345678';
  const pairDiffIp = ctx.trafficScoreLinkPair(
    { visit_id: sharedVid, ip: '198.51.100.1', ts: '2026-12-26T10:00:00Z' },
    { visit_id: sharedVid, ip: '203.0.113.2', ts: '2026-12-26T10:01:00Z' }
  );
  assert.equal(pairDiffIp.score, 0);
  assert.equal(pairDiffIp.grade, 'separate');
  assert.equal(pairDiffIp.autoBanAllowed, false);

  const builtB3 = ctx.trafficBuildUnifiedPersonas([
    {
      event_type: 'page_view', ad: 'homepage', ip: '198.51.100.1', created_at: '2026-12-26T10:00:00Z',
      detail: { site: 'homepage', visit_id: sharedVid, event_id: 'e_b3_h1' },
    },
    {
      event_type: 'page_view', ad: 'homepage', ip: '203.0.113.2', created_at: '2026-12-26T10:01:00Z',
      detail: { site: 'homepage', visit_id: sharedVid, event_id: 'e_b3_h2' },
    },
  ]);
  assert.equal(builtB3.personas.length, 2);

  // [2차:B1] 실제 API 형식의 revisit_marker(top-level detail.visit_id + detail.revisit.status==='missing')도 비병합·visit_ids 제외
  const builtB3MissingApi = ctx.trafficBuildUnifiedPersonas([
    {
      event_type: 'page_view', ad: 'homepage', ip: '198.51.100.1', created_at: '2026-12-26T10:00:00Z',
      detail: { site: 'homepage', visit_id: sharedVid, event_id: 'e_b3_m1' },
    },
    {
      event_type: 'revisit_marker', ad: 'homepage', ip: '198.51.100.1', created_at: '2026-12-26T10:00:01Z',
      detail: { site: 'homepage', visit_id: sharedVid, event_id: 'e_b3_m2', revisit: { status: 'missing', visit_id: sharedVid } },
    },
    {
      event_type: 'revisit_marker', ad: 'homepage', ip: '203.0.113.2', created_at: '2026-12-26T10:00:02Z',
      detail: { site: 'homepage', visit_id: sharedVid, event_id: 'e_b3_m3', revisit: { status: 'missing', visit_id: sharedVid } },
    },
  ]);
  assert.equal(builtB3MissingApi.personas.length, 3);
  const rmPersonas = builtB3MissingApi.personas.filter(p => p.events.some(e => e.event_type === 'revisit_marker'));
  assert.equal(rmPersonas.length, 2);
  rmPersonas.forEach(p => assert.deepEqual(Array.from(p.visit_ids), []));

  // Challenger #1: /go/fb (site:'relay', origin_key:'landing', src:'fb') -> sites:['relay','homepage'], trail:'페북 → 홈'
  const ch1Built = ctx.trafficBuildUnifiedPersonas([
    {
      event_type: 'channel_visit', ad: 'relay', ip: '203.0.113.70', created_at: '2026-12-26T10:00:00Z',
      detail: { site: 'relay', origin_key: 'landing', src: 'fb', visit_id: 'v6visit_1122334455667788', jp_x: 'x_1122334455667788', jp_x_verified: true, event_id: 'e_ch1_cv' },
    },
    {
      event_type: 'page_view', ad: 'homepage', ip: '203.0.113.70', created_at: '2026-12-26T10:00:03Z',
      detail: { site: 'homepage', origin_key: 'homepage', jp_x: 'x_1122334455667788', jp_x_verified: true, event_id: 'e_ch1_pv' },
    },
  ]);
  assert.equal(ch1Built.personas.length, 1);
  assert.deepEqual(Array.from(ch1Built.personas[0].sites), ['relay', 'homepage']);
  assert.equal(ch1Built.personas[0].trail, '페북 → 홈');

  // [B5] 1) trafficCalEnsureMonthCounts: session_id-only 합성 행 제외
  const calSelectCols = [];
  const calCtxB5 = makeSandbox({
    ME: { role: 'owner' },
    window: {},
    trafficNormalizeIp: x => String(x || '').trim(),
    trafficCalEnsureHome403Month: () => {},
    trafficCalRerender: () => {},
    sb: {
      from: () => ({
        select: cols => {
          calSelectCols.push(cols);
          return {
            gte: () => ({
              lt: () => ({
                order: () => ({
                  range: async () => ({
                    data: [
                      { ip: '203.0.113.80', event_type: 'page_view', session_id: 's_real_80', detail: {}, created_at: '2026-12-26T02:00:00Z' },
                      { ip: '203.0.113.81', event_type: 'page_view', session_id: 'synth_rollout_only_81', detail: {}, created_at: '2026-12-26T02:01:00Z' },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        },
      }),
    },
  });
  await calCtxB5.trafficCalEnsureMonthCounts('2026-12');
  assert.equal(calSelectCols[0], 'ip,event_type,session_id,detail,created_at');
  assert.equal(calCtxB5.trafficCalState().dayCounts['2026-12-26'], 1);
  assert.deepEqual(Array.from(calCtxB5.trafficCalState().dayIps['2026-12-26']), ['203.0.113.80']);

  // [B5] 2) trafficResolveStrongBanTargets & trafficResolveCompanionVid: 합성/preview_only 행 제외
  const outerStart = html.indexOf('function trafficNormalizeVid(raw)');
  const outerEnd = html.indexOf('async function banManualIp()');
  assert.ok(outerStart > 0 && outerEnd > outerStart);
  const outerCode = html.slice(outerStart, outerEnd);
  const selectArgs = [];
  const ipRowsB5 = [
    { session_id: 's_real', event_type: 'page_view', detail: { vid: 'v_real01', device_fp_v2: 'fp2_aaaabbbbccccdddd', device_fp_v3: 'fp3_aaaabbbbccccdddd' } },
    { session_id: 'v6test_synth_s2', event_type: 'page_view', detail: { vid: 'v_synth02', device_fp_v2: 'fp2_1111222233334444', device_fp_v3: 'fp3_1111222233334444' } },
    { session_id: 's_prev', event_type: 'channel_preview', detail: { preview_only: true, vid: 'v_prev03' } },
    { session_id: 's_st', event_type: 'page_view', detail: { synthetic_test: true, vid: 'v_synth04' } },
  ];
  const revRowsB5 = [
    { ip: '203.0.113.90', session_id: 's_real', event_type: 'page_view', detail: { vid: 'v_real01', device_fp_v2: 'fp2_aaaabbbbccccdddd', device_fp_v3: 'fp3_aaaabbbbccccdddd' } },
    // 아래 병원 IP 행은 합성 행이므로 무시되어 shared_with_clinic 오판을 유발하지 않아야 함
    { ip: '112.222.12.123', session_id: 'synth_rollout_clinic_leak', event_type: 'page_view', detail: { vid: 'v_real01', device_fp_v2: 'fp2_aaaabbbbccccdddd', device_fp_v3: 'fp3_aaaabbbbccccdddd' } },
  ];
  const outerCtxB5 = makeSandbox({
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    TRAFFIC_MY_IP: '112.222.12.123',
    TRAFFIC_LABEL_MAP: new Map(),
    TRAFFIC_LABEL_ROWS: [],
    trafficNormalizeIp: x => String(x || '').trim(),
    trafficIsNonPublicIp: () => false,
    trafficNet6Of: () => '',
    trafficNormalizeNet6: x => x,
    trafficClinicProtectedLive: async () => ({ ok: true, protected: false }),
    fetchAllTrafficLabels: async () => ({ complete: true, data: [{ key: 'ip:112.222.12.123', label: 'clinic_ignore' }] }),
    sb: {
      from: tbl => {
        if (tbl === 'visitor_ip_labels') {
          return {
            select: () => ({
              eq: () => ({
                then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
              }),
            }),
          };
        }
        if (tbl === 'landing_events') {
          return {
            select: cols => {
              selectArgs.push(cols);
              return {
                eq: () => ({ limit: async () => ({ data: ipRowsB5, count: ipRowsB5.length, error: null }) }),
                filter: () => ({ limit: async () => ({ data: revRowsB5, count: revRowsB5.length, error: null }) }),
              };
            },
          };
        }
        throw new Error('unexpected table ' + tbl);
      },
    },
  });
  vm.runInContext(outerCode, outerCtxB5);

  const strongRes = await outerCtxB5.trafficResolveStrongBanTargets('203.0.113.90', {});
  assert.equal(strongRes.vid.status, 'ready');
  assert.equal(strongRes.vid.value, 'v_real01');
  assert.equal(strongRes.fp2.status, 'ready');
  assert.equal(strongRes.fp3.status, 'ready');
  assert.ok(selectArgs.every(c => c.includes('session_id') && c.includes('event_type')));

  const compRes = await outerCtxB5.trafficResolveCompanionVid('203.0.113.90', {});
  assert.equal(compRes.status, 'ready');
  assert.equal(compRes.vid, 'v_real01');

  // [2차:B3] get_longterm_scouts_v2 (sid/session_id 없음) & search_traffic_by_query (total_matches) 클라이언트 차단 검증
  const escLine = html.match(/const esc=s=>[^\n]+/)[0];
  const rtStart = html.indexOf("let TRAFFIC_DAYS=7,TRAFFIC_SITE='all'");
  const rtEnd = html.indexOf('/* aicost-platform:test-start */');
  const rtEls = new Map();
  const mkRtEl = id => ({ id, value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, setAttribute() {}, querySelectorAll() { return []; } });
  ['trafficTablesWrap', 'trafficSearch', 'trafficSearchClear', 'trafficSearchMeta', 'trafficKpiRow', 'trafficHideClinicBtn', 'trafficSubTabs'].forEach(id => rtEls.set(id, mkRtEl(id)));
  const rtCtxB3 = {
    ME: { role: 'owner' },
    SETTINGS: {},
    setTimeout,
    clearTimeout,
    document: { getElementById: id => rtEls.get(id) || null },
    fetch: async () => ({ ok: false }),
    sb: {
      from: tbl => {
        if (tbl === 'landing_events') {
          return {
            select: () => ({
              gte: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      // 유효 방문
                      { id: 1, ip: '203.0.113.50', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'homepage', session_id: 's_real_50', visit_count: 1, event_type: 'page_view', detail: { site: 'homepage', device_fp: 'fp_real50' }, stay_sec: 30, human_active: true, created_at: '2026-12-26T10:00:00Z' },
                      // 제외 대상 1: preview_only 전용 IP (203.0.113.210)
                      { id: 2, ip: '203.0.113.210', country: 'KR', city: 'Seoul', user_agent: 'KakaoTalk/1.0', ad: 'relay', session_id: 's_prev_210', visit_count: 1, event_type: 'channel_preview', detail: { site: 'relay', kind: 'preview_only', preview_only: true, device_fp: 'fp_prev210' }, stay_sec: 0, human_active: false, created_at: '2026-12-26T10:01:00Z' },
                      // 제외 대상 2: 유효 IP(203.0.113.50)와 섞인 합성 1건 (session_count 2 -> 1로 차감 후 드롭되어야 함)
                      { id: 3, ip: '203.0.113.51', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'homepage', session_id: 's_valid_mix', visit_count: 1, event_type: 'page_view', detail: { site: 'homepage', device_fp: 'fp_mix51' }, stay_sec: 20, human_active: true, created_at: '2026-12-26T10:02:00Z' },
                      { id: 4, ip: '203.0.113.51', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'relay', session_id: 'synth_rollout_mix', visit_count: 1, event_type: 'channel_visit', detail: { site: 'relay', synthetic_test: true, rollout_id: 'synth_rollout_mix', device_fp: 'fp_mix51' }, stay_sec: 0, human_active: false, created_at: '2026-12-26T10:03:00Z' },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return { select: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) };
      },
      rpc: async (fn, args) => {
        if (fn === 'get_longterm_scouts_v2') {
          return {
            data: [
              // sid/session_id 없음 (실제 RPC 반환 형식)
              { cluster_key: 'ip:203.0.113.50', device_fp: 'fp_real50', ips: ['203.0.113.50'], session_count: 3, distinct_weeks: 2, distinct_days: 2, first_seen: '2026-12-10T00:00:00Z', last_seen: '2026-12-26T10:00:00Z', sites: ['homepage'], top_paths: ['/price.php'], lead_cnt: 0, kakao_cnt: 0, price_views: 2 },
              { cluster_key: 'ip:203.0.113.210', device_fp: 'fp_prev210', ips: ['203.0.113.210'], session_count: 2, distinct_weeks: 1, distinct_days: 1, first_seen: '2026-12-26T10:01:00Z', last_seen: '2026-12-26T10:01:00Z', sites: ['relay'], top_paths: [], lead_cnt: 0, kakao_cnt: 0, price_views: 0 },
              { cluster_key: 'fp:fp_mix51', device_fp: 'fp_mix51', ips: ['203.0.113.51'], session_count: 2, distinct_weeks: 1, distinct_days: 2, first_seen: '2026-12-26T10:02:00Z', last_seen: '2026-12-26T10:03:00Z', sites: ['homepage'], top_paths: ['/'], lead_cnt: 0, kakao_cnt: 0, price_views: 0 },
            ],
            error: null,
          };
        }
        if (fn === 'search_traffic_by_query') {
          return {
            data: [
              { ip: '203.0.113.50', session_id: 's_real_50', device_fp: 'fp_real50', site_ko: '공식 홈', last_seen: '2026-12-26T10:00:00Z', visit_count: 1, stay_sec: 30, clarity_ids: [], total_matches: 3 },
              { ip: '203.0.113.210', session_id: 's_prev_210', device_fp: 'fp_prev210', site_ko: '중계링크', last_seen: '2026-12-26T10:01:00Z', visit_count: 1, stay_sec: 0, clarity_ids: [], total_matches: 3 },
              { ip: '203.0.113.219', device_fp: 'fp_synth219', session_id: 'v6test_srv_219', site_ko: '중계링크', last_seen: '2026-12-26T10:04:00Z', visit_count: 1, stay_sec: 0, clarity_ids: [], total_matches: 3 },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    },
  };
  vm.createContext(rtCtxB3);
  vm.runInContext(`${escLine}\n${html.slice(rtStart, rtEnd)}`, rtCtxB3);
  await rtCtxB3.renderTraffic({ innerHTML: '' });
  rtCtxB3.onTrafficSearchInput('203.0.113');
  await rtCtxB3.runTrafficServerSearch();
  const srvHtml = rtEls.get('trafficTablesWrap').innerHTML;
  const serverSection = srvHtml.slice(0, srvHtml.indexOf('data-tr-sec="ban"'));
  const ltSection = srvHtml.slice(srvHtml.indexOf('🔭 장기·주기 정찰 추적'), srvHtml.indexOf('채널별 요약'));
  assert.match(serverSection, /203\.0\.113\.50/);
  assert.match(serverSection, /일치 1건/);
  assert.doesNotMatch(serverSection, /203\.0\.113\.210|203\.0\.113\.219/);
  assert.match(ltSection, /203\.0\.113\.50/);
  assert.doesNotMatch(ltSection, /203\.0\.113\.210|fp_mix51/);
});

test('UX R1: 과거→최신 시간순 정렬(방문그룹·이력서랍 25건 토글·세션탭·비변이 이벤트·캘린더 타임라인)', async () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: x => String(x || '').trim().toLowerCase() });

  // 1) banGroupLandingRowsToVisits: 역순 입력도 과거(12-21) → 최신(12-22) 순으로 반환
  const visits = ctx.banGroupLandingRowsToVisits([
    { session_id: 's_new', created_at: '2026-12-22T06:31:00Z', country: 'KR', city: 'Seoul', user_agent: 'Mozilla/5.0 iPhone', ad: 'homepage', event_type: 'page_view', detail: { path: '/' }, stay_sec: 0, click_ids: { n_media: 'n1' } },
    { session_id: 's_old', created_at: '2026-12-21T01:23:00Z', country: 'KR', city: 'Seoul', user_agent: 'Mozilla/5.0 iPhone', ad: 'homepage', event_type: 'page_view', detail: { path: '/price.php' }, stay_sec: 177, click_ids: { n_media: 'n1' } },
  ]);
  assert.equal(visits.length, 2);
  assert.equal(visits[0].day, '2026-12-21');
  assert.equal(visits[1].day, '2026-12-22');

  const drawer2 = ctx.banHistoryDrawerHtml({
    ip: '106.101.43.134',
    snapshot: { ip: '106.101.43.134', source: 'auto_ban', cities: ['Seoul'], country: 'KR', device_type: 'mobile', visits_30d: 3, total_dwell_sec: 177, fits: null, intensity: null, triggers: ['weekly_or_periodic_revisit', 'mkstat_tab_or_input_probe'] },
    visits,
    loading: false,
    error: '',
    isOwner: true,
  });
  const idx1221 = drawer2.indexOf('12-21');
  const idx1222 = drawer2.indexOf('12-22');
  assert.ok(idx1221 > 0 && idx1222 > idx1221, '12-21 방문이 12-22 방문보다 먼저(위) 렌더링되어야 함');

  // 2) >25건 방문 시 기본 최근 25건(과거→최신) 표시 + showAllMap 토글로 전체 28건 표시
  const visits28 = Array.from({ length: 28 }, (_, i) => {
    const day = String(i + 1).padStart(2, '0');
    return {
      day: `2026-12-${day}`, sid: `s_${day}`, pageViews: 1,
      firstAt: `2026-12-${day}T01:00:00Z`, lastAt: `2026-12-${day}T01:05:00Z`,
      dwellSec: 30, country: 'KR', city: 'Asan', device: 'mobile', channel: 'direct',
      events: 1, paths: ['/'], sections: [], clicks: [], cid: '',
    };
  });
  const collapsedHtml = ctx.banHistoryDrawerHtml({ ip: '198.51.100.5', snapshot: null, visits: visits28, isOwner: true });
  assert.match(collapsedHtml, /이전 방문 3건 더 보기/);
  assert.match(collapsedHtml, /toggleBannedHistoryShowAll\('198\.51\.100\.5'\)/);
  assert.doesNotMatch(collapsedHtml, /12-01 10:00/);
  assert.doesNotMatch(collapsedHtml, /12-03 10:00/);
  assert.ok(collapsedHtml.indexOf('12-04 10:00') > 0 && collapsedHtml.indexOf('12-28 10:00') > collapsedHtml.indexOf('12-04 10:00'));

  assert.equal(typeof ctx.toggleBannedHistoryShowAll, 'function');
  ctx.toggleBannedHistoryShowAll('198.51.100.5');
  assert.equal(ctx.banHistoryState().showAllMap['198.51.100.5'], true);
  const expandedHtml = ctx.banHistoryDrawerHtml({ ip: '198.51.100.5', snapshot: null, visits: visits28, isOwner: true });
  assert.doesNotMatch(expandedHtml, /이전 방문 3건 더 보기/);
  assert.ok(expandedHtml.indexOf('12-01 10:00') > 0 && expandedHtml.indexOf('12-28 10:00') > expandedHtml.indexOf('12-01 10:00'));

  // 3) jevWatchMatchSessions(과거→최신) + jevWatchPickActiveSession(기본 최신 세션 선택) + 비변이 shownEvs 정렬
  const item = { cluster_id: 'ip:106.101.44.179', ip: '106.101.44.179', ips: ['106.101.44.179'], cities: ['Seoul'], country: 'KR' };
  const matched = ctx.jevWatchMatchSessions(item, [
    { mk_id: 'mk_new', ip: '106.101.44.179', first_dt: '2026-12-22 15:00:00', last_dt: '2026-12-22 15:05:00', events: 4 },
    { mk_id: 'mk_old', ip: '106.101.44.179', first_dt: '2026-12-20 10:00:00', last_dt: '2026-12-20 10:05:00', events: 2 },
  ]);
  assert.deepEqual(Array.from(matched.map(s => s.mk_id)), ['mk_old', 'mk_new']);
  assert.equal(ctx.jevWatchPickActiveSession(matched, '').mk_id, 'mk_new');
  assert.equal(ctx.jevWatchPickActiveSession(matched, 'mk_old').mk_id, 'mk_old');

  const rawEvs = [
    { ev_dt: '2026-12-22 15:04:00', ev_type: 'page_exit', ev_val: '10', path: '/price.php' },
    { ev_dt: '2026-12-22 15:00:00', ev_type: 'page_view', ev_val: '', path: '/' },
    { ev_dt: '2026-12-22 15:02:00', ev_type: 'tab_switch', ev_val: '2', path: '/doctor.php' },
  ];
  const origOrder = rawEvs.map(e => e.ev_dt);
  const mkFeed = {
    days: 7, fetchedAt: { 7: Date.now() }, loadingDays: {}, errDays: {},
    sessionsByDays: { 7: matched },
    evById: { mk_new: rawEvs, mk_old: [] },
    evBusy: {}, selectedRowKey: 'ip:106.101.44.179', selectedMkIdByRow: {}, evFilter: 'all',
  };
  const detailOut = ctx.jevWatchDetailHtml({ item, mkFeed, isOwner: true, rowKey: 'ip:106.101.44.179' });
  assert.deepEqual(rawEvs.map(e => e.ev_dt), origOrder, 'shownEvs 정렬이 원본 evById 배열을 변이시키면 안 됨');
  const t0 = detailOut.indexOf('15:00:00');
  const t1 = detailOut.indexOf('15:02:00');
  const t2 = detailOut.indexOf('15:04:00');
  assert.ok(t0 > 0 && t1 > t0 && t2 > t1, '상세 타임라인 이벤트가 과거→최신 순이어야 함');
  assert.ok(detailOut.indexOf('mk_old') < detailOut.indexOf('mk_new'), '세션 탭도 과거→최신 순이어야 함');

  // 4) trafficCalLoadAllVisitors: created_at desc 응답을 g.timeline 과거→최신 순으로 정렬
  const descEvents = [
    { ip: '203.0.113.88', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'homepage', event_type: 'page_exit', stay_sec: 30, created_at: '2026-12-23T05:00:00Z', detail: { path: '/price.php' } },
    { ip: '203.0.113.88', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'homepage', event_type: 'page_view', stay_sec: 10, created_at: '2026-12-23T01:00:00Z', detail: { path: '/' } },
    { ip: '203.0.113.88', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'homepage', event_type: 'section_view', stay_sec: 20, created_at: '2026-12-23T03:00:00Z', detail: { path: '/doctor.php' } },
  ];
  ctx.sb = {
    from: () => ({
      select: () => ({
        gte: () => ({
          lt: () => ({
            order: () => ({
              range: async from => ({ data: from === 0 ? descEvents : [], error: null }),
            }),
          }),
        }),
      }),
    }),
  };
  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-23', end: '2026-12-23', mode: 'all', query: '', expandedIp: '203.0.113.88',
    dayCounts: {}, dayIps: {}, dayBlockedIps: {}, loadedMonths: { '2026-12': true }, loadingMonths: {},
    allKey: '', allLoading: false, allError: '', allRows: [],
  };
  await ctx.trafficCalLoadAllVisitors('2026-12-23', '2026-12-23');
  const calRow = ctx.window._trafficCalState.allRows.find(r => r.ip === '203.0.113.88');
  assert.ok(calRow);
  assert.deepEqual(
    Array.from(calRow.timeline.map(x => x.at)),
    ['2026-12-23T01:00:00Z', '2026-12-23T03:00:00Z', '2026-12-23T05:00:00Z']
  );
});

test('UX R1: 영어 개발자 라벨 한글화(jevWatchTriggerMeta 등) 및 미평가 점수 설명(의심 - / 0.00 제거)', () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: x => String(x || '').trim().toLowerCase() });

  // 1) jevWatchTriggerMeta: 모든 공식·레거시·미지 코드 한글화 검증
  const triggerCases = [
    ['mkstat_tab_or_input_probe', /창 전환|입력 탐색/],
    ['banned_device_reentry', /차단 기기 재접속/],
    ['doctor_or_price_scrutiny', /의료진.*수가/],
    ['steady_methodical_scrutiny', /찬찬한 정독/],
    ['feature_probing', /기능 탐색/],
    ['weekly_or_periodic_revisit', /주간 재방문/],
    ['evidence_gathering_trail', /신고.*증빙/],
    ['periodic_or_frequent', /반복 방문/],
    ['deep_recon_or_admin_path', /다구역.*관리자/],
    ['out_area_desktop', /타지역 PC/],
    ['mkstat_evidence_capture', /복사.*인쇄/],
    ['mkstat_stealth_network', /VPN.*시간대/],
    ['multi_section_sensitive', /민감 구역/],
    ['pricing_focus', /수가 집중/],
    ['doctor_profile_focus', /의료진/],
    ['copy_print_attempt', /복사.*인쇄/],
    ['high_action_density', /행동 밀도/],
    ['feature_probe', /기능 탐색/],
  ];
  for (const [code, rx] of triggerCases) {
    const meta = ctx.jevWatchTriggerMeta(code);
    assert.ok(meta && typeof meta.label === 'string' && typeof meta.badgeText === 'string');
    assert.match(meta.badgeText + ' ' + meta.label, rx, `${code} 한글 라벨 누락`);
    assert.doesNotMatch(meta.badgeText, new RegExp(`^${code}$`), `${code} 원시 코드가 배지에 직접 노출되면 안 됨`);
  }
  const unknownMeta = ctx.jevWatchTriggerMeta('future_unknown_signal_xyz');
  assert.doesNotMatch(unknownMeta.badgeText, /future_unknown_signal_xyz/);
  assert.match(unknownMeta.badgeText, /신호/);

  // 2) 이벤트·의심유형·출처·규칙·트랙·간격·광고제외 한글화
  const evCodes = ['page_view', 'scroll_depth', 'page_exit', 'popup_show', 'popup_slide', 'popup_action', 'section_view', 'section_dwell', 'cut', 'contextmenu', 'mousesum', 'input_dwell', 'tab_switch', 'visibility', 'dwell', 'clarity_link', 'banned_blocked', 'home_403', 'crawler_403'];
  for (const evCode of evCodes) {
    const ko = ctx.jevWatchEvLabel(evCode);
    assert.notEqual(ko, evCode, `이벤트 ${evCode}가 영어 원시값 그대로 반환됨`);
    assert.match(ko, /[가-힣]/);
  }
  assert.equal(ctx.banKoAdSync('not_applicable'), '해당 없음');
  for (const [sus, rx] of [['repeat_monitor', /반복 감시/], ['competitor_recon', /경쟁.*정탐/], ['code_only', /코드/], ['', /유형 미지정/], [null, /유형 미지정/], ['-', /유형 미지정/]]) {
    assert.match(ctx.jevWatchSuspectLabel(sus), rx);
  }
  for (const [src, rx] of [['manual_owner', /원장/], ['auto_ban', /자동 차단/], ['auto_reentry_ban', /재접속/], ['auto_reentry_vid_ban', /모바일/], ['manual_owner_companion_vid', /동반/], ['unknown', /미확인/]]) {
    assert.match(ctx.jevWatchSourceLabel(src), rx);
  }
  for (const [rule, rx] of [['30d_5v_3s', /30일 5회/], ['7d_3days', /7일/], ['both', /동시/], ['reentry_2track_wired_ip', /유선/], ['reentry_2track_mobile_vid', /모바일/]]) {
    assert.match(ctx.jevWatchRuleLabel(rule), rx);
  }
  assert.match(ctx.jevWatchBanTrackLabel('wired_ip'), /유선/);
  assert.match(ctx.jevWatchBanTrackLabel('mobile_vid'), /모바일/);
  for (const [gap, rx] of [['periodic_regular', /일정한 주기/], ['semi_regular', /준주기/], ['irregular', /불규칙/], ['same_day_multi_visit', /당일/], ['rapid_burst_seconds', /수초/], ['single_visit', /단일/], ['multi_day_few', /간격/]]) {
    assert.match(ctx.jevWatchGapLabel(gap), rx);
  }

  // 3) jevWatchScoreSummaryHtml: 숫자 있을 때 vs 없을 때(의심 - / 0.00 제거)
  assert.match(ctx.jevWatchScoreSummaryHtml({ fits: 0.8, intensity: 1.52, suspect_type: 'hostile_reporter_or_ex_staff' }), /0\.80.*1\.52.*신고·퇴사자/);
  const autoMiss = ctx.jevWatchScoreSummaryHtml({ fits: null, intensity: null, source: 'auto_ban', matched_rule: '30d_5v_3s' });
  assert.match(autoMiss, /자동 차단.*미평가/);
  assert.doesNotMatch(autoMiss, /의심\s*-|0\.00/);
  const codeMiss = ctx.jevWatchScoreSummaryHtml({ fits: null, intensity: null, action: 'fallback_code_only', suspect_type: 'code_only' });
  assert.match(codeMiss, /코드.*미평가/);
  const manualMiss = ctx.jevWatchScoreSummaryHtml({ fits: null, intensity: null });
  assert.match(manualMiss, /미기록|수동/);

  // 4) 실제 UI 패널들에서 mkstat_tab_or_input_probe 원시 배지 및 '의심 - / 심각 -' / '0.00' 미노출 확인
  const nullSnap = {
    ip: '106.101.43.134', source: 'auto_ban', matched_rule: '7d_3days',
    cities: ['Seoul'], country: 'KR', device_type: 'mobile', isp_type: 'kr_mobile_carrier', traffic_source: 'paid_search',
    visits_30d: 3, total_dwell_sec: 177, fits: null, intensity: null, suspect_type: '',
    triggers: ['weekly_or_periodic_revisit', 'mkstat_tab_or_input_probe'],
    ad_sync: { naver: 'synced', google: 'synced' },
  };
  const drawerHtml = ctx.banHistoryDrawerHtml({ ip: '106.101.43.134', snapshot: nullSnap, visits: [], isOwner: true });
  assert.match(drawerHtml, /창 전환·입력 탐색/);
  assert.match(drawerHtml, /title="[^"]*mkstat_tab_or_input_probe/);
  assert.doesNotMatch(drawerHtml, />mkstat_tab_or_input_probe</);
  assert.doesNotMatch(drawerHtml, /의심\s*<b>-<\/b>|의심\s*-|심각\s*-/);

  const archHtml = ctx.banArchivePanelHtml({
    settings: { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ ...nullSnap, key: 'ip:106.101.43.134', status: 'banned', banned_at: '2026-12-23T13:35:00+09:00' }] }) },
    isOwner: true,
    labelMap: new Map([['ip:106.101.43.134', { label: 'banned' }]]),
  });
  assert.doesNotMatch(archHtml, />mkstat_tab_or_input_probe</);
  assert.doesNotMatch(archHtml, /의심\s*-/);

  const repNull = {
    generated_at: '2026-12-26T12:00:00+09:00',
    summary: { total_clusters: 1, candidates: 1, immediate_count: 1, digest_count: 0, dropped_count: 0 },
    items: [{
      cluster_id: 'ip:106.101.43.134', action: 'fallback_code_only', ip: '106.101.43.134', ips: ['106.101.43.134'],
      visit_dates: ['2026-12-22'], last_seen: '2026-12-22T06:31:00Z', visits_30d: 3, section_count: 1, total_dwell_sec: 177,
      fits: null, intensity: null, suspect_type: 'code_only',
      triggers: ['mkstat_tab_or_input_probe'], cities: ['Seoul'], country: 'KR', device_type: 'mobile',
    }],
  };
  const jwHtml = ctx.jevWatchReportCardInnerHtml({ report: repNull, isOwner: true, labelMap: new Map() });
  assert.doesNotMatch(jwHtml, /의심\s*-|심각\s*-|0\.00/);
  assert.doesNotMatch(jwHtml, />mkstat_tab_or_input_probe</);

  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-22', end: '2026-12-22', mode: 'suspect', query: '', expandedIp: '',
    dayCounts: { '2026-12-22': 1 }, loadedMonths: { '2026-12': true }, loadingMonths: {}, allRows: [], allKey: '', allLoading: false, allError: '',
  };
  const calSusHtml = ctx.trafficCalCardHtml({ report: repNull, isOwner: true, labelMap: new Map() });
  assert.doesNotMatch(calSusHtml, /의심\s*0\.00/);
  assert.doesNotMatch(calSusHtml, />mkstat_tab_or_input_probe</);
  assert.match(calSusHtml, /창 전환·입력 탐색/);
});

test('UX R2: jevWatchBuildReentryRelation 교차연결·공유지문 제외·타이브레이커·3단계 타임라인·비교표·상세 토글', () => {
  const ctx = makeSandbox({ window: {}, trafficNormalizeIp: x => String(x || '').trim().toLowerCase() });
  const item = {
    cluster_id: 'ip:106.101.44.179',
    action: 'immediate_alert',
    ip: '106.101.44.179',
    ips: ['106.101.44.179'],
    vids: ['v_reentry_1'],
    fp: 'fp_legacy_shared',
    fp2: 'fp2_shared_collision',
    fp3: 'fp3_unique_device_1',
    shared_fp2: true,
    shared_fp3: false,
    clarity_id: 'cid_re_1',
    cities: ['Seoul'],
    country: 'KR',
    device_type: 'mobile',
    isp_type: 'kr_mobile_carrier',
    traffic_source: 'paid_search',
    visits_30d: 2,
    section_count: 1,
    total_dwell_sec: 14400,
    sections_viewed: ['home'],
    triggers: ['banned_device_reentry', 'mkstat_tab_or_input_probe'],
    banned_device_reentry: true,
    reentry_after_ban: true,
    matched_banned_at: '2026-12-23T04:35:00Z',
    matched_banned_ips: ['106.101.43.134', '106.101.43.237'],
    matched_banned_details: [
      {
        ip: '106.101.43.237', source: 'manual_owner', memo: '원장 수동 차단',
        banned_at: '2026-12-26T03:03:00Z', after_ban: false, matched_by_vid: true,
        matched_by: ['vid'], prior_first_seen: '2026-12-25T01:00:00Z', prior_last_seen: '2026-12-25T02:00:00Z',
        prior_vids: ['v_reentry_1'], prior_cities: ['Seoul'], prior_device: 'mobile', prior_traffic_source: 'direct',
        prior_sections: ['doctor_jung_yongtae'], prior_triggers: ['doctor_or_price_scrutiny'],
      },
      {
        ip: '106.101.43.134', source: 'auto_ban', memo: '자동BAN (30일 3회·1구역 / 7일 3일간 방문)',
        banned_at: '2026-12-23T04:35:00Z', after_ban: true, matched_by_vid: true,
        matched_by: ['vid', 'fp3'], prior_first_seen: '2026-12-21T01:23:00Z', prior_last_seen: '2026-12-22T06:31:00Z',
        prior_vids: ['v_reentry_1'], prior_cities: ['Seoul'], prior_device: 'mobile', prior_traffic_source: 'paid_search',
        prior_sections: ['home'], prior_triggers: ['weekly_or_periodic_revisit', 'mkstat_tab_or_input_probe'],
      },
    ],
    reentry_2track_skip_reason: '원장차단 전 접속',
    last_seen: '2026-12-26T01:23:00Z',
    fits: 0.80,
    intensity: 1.52,
    suspect_type: 'hostile_reporter_or_ex_staff',
  };

  const settings = {
    'visitor_watch.ban_archive': JSON.stringify({
      items: [
        { key: 'ip:106.101.43.134', ip: '106.101.43.134', source: 'auto_ban', banned_at: '2026-12-23T04:35:00Z', cities: ['Seoul'], country: 'KR', device_type: 'mobile', traffic_source: 'paid_search', visits_30d: 3, total_dwell_sec: 177, sections_viewed: ['home'], triggers: ['mkstat_tab_or_input_probe'] },
        { key: 'ip:198.51.100.200', ip: '198.51.100.200', fp2: 'fp2_shared_collision', source: 'auto_ban', banned_at: '2026-12-20T01:00:00Z', memo: '공유fp2 무관IP' },
        { key: 'ip:198.51.100.201', ip: '198.51.100.201', fp: 'fp_legacy_shared', source: 'auto_ban', banned_at: '2026-12-20T02:00:00Z', memo: '구형fp 무관IP' },
        { key: 'fp3:fp3_unique_device_1', fp3: 'fp3_unique_device_1', observed_ip: '106.101.43.134', source: 'strong_ban', banned_at: '2026-12-24T00:00:00Z', memo: '비공유 fp3 파생차단' },
      ],
    }),
  };
  const labelMap = new Map([
    ['ip:106.101.43.134', { key: 'ip:106.101.43.134', label: 'banned', memo: '자동BAN 라벨', updated_at: '2026-12-23T04:35:00Z' }],
    ['ip:106.101.43.237', { key: 'ip:106.101.43.237', label: 'banned', memo: '원장 수동 차단', updated_at: '2026-12-26T03:03:00Z' }],
    ['fp2:fp2_shared_collision', { key: 'fp2:fp2_shared_collision', label: 'banned', memo: '공유fp2 금지' }],
  ]);
  const mkFeed = {
    days: 7, fetchedAt: { 7: Date.now() }, loadingDays: {}, errDays: {},
    sessionsByDays: {
      7: [
        { mk_id: 'mk_prior_134', ip: '106.101.43.134', legacy_vid: 'v_reentry_1', first_dt: '2026-12-21 10:23:00', last_dt: '2026-12-21 10:25:00', channel: 'paid_search', doc_ref: 'https://m.search.naver.com/', entry_path: '/' },
        { mk_id: 'mk_cur_179', ip: '106.101.44.179', legacy_vid: 'v_reentry_1', first_dt: '2026-12-26 10:20:00', last_dt: '2026-12-26 10:23:00', channel: 'paid_search', doc_ref: 'https://m.search.naver.com/', entry_path: '/' },
      ],
    },
    evById: {}, evBusy: {}, selectedRowKey: 'ip:106.101.44.179', selectedMkIdByRow: {}, evFilter: 'all',
  };

  // 1) jevWatchBuildReentryRelation: 공유 fp2·구형 fp 차단 + after_ban===true 우선 타이브레이커
  const rel = ctx.jevWatchBuildReentryRelation({ item, labelMap, settings, mkFeed, priorEventsCache: {} });
  assert.ok(rel && typeof rel === 'object');
  const relJson = JSON.stringify(rel);
  assert.doesNotMatch(relJson, /198\.51\.100\.200/, 'shared_fp2=true일 때 공유 fp2 무관 IP를 연결하면 안 됨');
  assert.doesNotMatch(relJson, /198\.51\.100\.201/, '구형 fp로 무관 IP를 연결하면 안 됨');
  assert.match(relJson, /106\.101\.43\.134/);
  assert.match(relJson, /fp3_unique_device_1/);

  // 2) multi-block 타이브레이커: after_ban===true가 있으면 그 중 가장 이른 블록 선택, 없으면 가장 이른 블록 선택 (렌더링 비교 표 헤더 기준)
  const detailNoAfter = ctx.jevWatchDetailHtml({
    item: {
      ...item,
      reentry_after_ban: false,
      matched_banned_ips: ['198.51.100.2', '198.51.100.1'],
      matched_banned_details: [
        { ip: '198.51.100.2', source: 'manual_owner', banned_at: '2026-12-26T05:00:00Z', after_ban: false, prior_first_seen: '2026-12-25T01:00:00Z' },
        { ip: '198.51.100.1', source: 'auto_ban', banned_at: '2026-12-22T05:00:00Z', after_ban: false, prior_first_seen: '2026-12-21T01:00:00Z' },
      ],
    },
    isOwner: true,
    rowKey: 'ip:106.101.44.179',
  });
  assert.match(detailNoAfter, /이전\s*\(차단 기록:\s*[^)]*198\.51\.100\.1/);

  // 3) 3단계 타임라인 카드 · 이전·현재 원본 비교 표 · <details> 토글 렌더링 검증
  const detailHtml = ctx.jevWatchDetailHtml({ item, mkFeed, isOwner: true, labelMap, settings, rowKey: 'ip:106.101.44.179' });
  assert.match(detailHtml, /이전\s*\(차단 기록:\s*[^)]*106\.101\.43\.134/);
  assert.match(detailHtml, /class="[^"]*jw-reentry-card/);
  assert.match(detailHtml, /①.*처음 방문/);
  assert.match(detailHtml, /②.*차단/);
  assert.match(detailHtml, /③.*재접속/);
  assert.match(detailHtml, /class="jw-compare-wrap"/);
  assert.match(detailHtml, /class="[^"]*jw-compare-table/);
  assert.match(detailHtml, /이전·현재 원본 비교 표/);
  assert.match(detailHtml, /106\.101\.43\.134/);
  assert.match(detailHtml, /<details[^>]*class="[^"]*jw-rel-details/);
  assert.doesNotMatch(detailHtml, /198\.51\.100\.200/);
  assert.doesNotMatch(detailHtml, /198\.51\.100\.201/);
  assert.doesNotMatch(detailHtml, />mkstat_tab_or_input_probe</);
});

test('UX R3: hr.html CSS 계약(sticky th z-index:12·border-collapse:separate·jw-split·jw-ip·compact·mobile)', () => {
  assert.match(html, /main:has\(#trafficTablesWrap\)\s*\{[^}]*max-width\s*:\s*min\(1440px,\s*100%\)/);
  assert.match(html, /#trafficTablesWrap\s+\.tblwrap\s+table\s*\{[^}]*border-collapse\s*:\s*separate[^}]*margin\s*:\s*0/);
  assert.match(html, /#trafficTablesWrap\s+\.tblwrap\s+thead\s+th\s*\{[^}]*position\s*:\s*sticky[^}]*z-index\s*:\s*12/);
  assert.match(html, /tr\.ban-warn-row\s+td:first-child\s*\{[^}]*box-shadow\s*:\s*inset\s+3px\s+0\s+0\s+#faad14/);
  assert.match(html, /\.jw-split-left\s+tbody\s+tr\.jw-row\.jw-active\s+td:first-child\s*\{[^}]*box-shadow\s*:\s*inset\s+3px\s+0\s+0\s+#2fd9c4/);
  assert.match(html, /\.jw-split\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1\.15fr\)\s+minmax\(380px,\s*1fr\)/);
  assert.match(html, /@media\s*\(max-width:\s*1280px\)\s*\{[\s\S]*?\.jw-split\s*\{[^}]*grid-template-columns\s*:\s*1fr/);
  assert.match(html, /\.jw-ip\s*\{[^}]*white-space\s*:\s*nowrap/);
  assert.match(html, /\.jw-compare-wrap\s*\{[^}]*overflow-x\s*:\s*auto/);
  assert.match(html, /\.jw-reentry-compact\s*\{[^}]*-webkit-line-clamp\s*:\s*2/);
});

test('UX R4: makeSandbox 최소 전역 환경에서도 ReferenceError 없이 모든 신규 헬퍼가 동작한다', () => {
  const bare = makeSandbox();
  assert.ok(bare.jevWatchTriggerMeta('mkstat_tab_or_input_probe').badgeText);
  assert.ok(bare.jevWatchSourceLabel('manual_owner'));
  assert.ok(bare.jevWatchRuleLabel('30d_5v_3s'));
  assert.ok(bare.jevWatchBanTrackLabel('mobile_vid'));
  assert.ok(bare.jevWatchGapLabel('periodic_regular'));
  assert.ok(bare.jevWatchScoreSummaryHtml({ fits: null, intensity: null, source: 'auto_ban' }));
  assert.equal(bare.jevWatchPickActiveSession([{ mk_id: 'a' }, { mk_id: 'b' }], '').mk_id, 'b');
  const item = { cluster_id: 'ip:1.2.3.4', ip: '1.2.3.4', ips: ['1.2.3.4'], banned_device_reentry: true, matched_banned_ips: ['5.6.7.8'], last_seen: '2026-12-26T00:00:00Z' };
  const rel = bare.jevWatchBuildReentryRelation({ item });
  assert.ok(rel && typeof rel === 'object');
  const drawer = bare.banHistoryDrawerHtml({ ip: '5.6.7.8', snapshot: { ip: '5.6.7.8', fits: null, intensity: null }, visits: [], isOwner: true });
  assert.match(drawer, /5\.6\.7\.8/);
  const detail = bare.jevWatchDetailHtml({ item, isOwner: true, rowKey: 'ip:1.2.3.4' });
  assert.match(detail, /1\.2\.3\.4/);
});

test('Gate2 회귀: IPv6 대문자·풀어쓴 표기↔축약 표기 매칭, 타임스탬프 없는 블록 타이브레이커, fp2 오기재 방지, .jw-step-box', () => {
  // hr.html의 실제 trafficParseIpv6Groups + trafficNormalizeIp 추출
  const normStart = html.indexOf('function trafficParseIpv6Groups(');
  const normEnd = html.indexOf('function trafficCanonIp(');
  assert.ok(normStart > 0 && normEnd > normStart, 'trafficNormalizeIp 블록을 찾을 수 있어야 함');

  const upperA = '2001:4430:C248:0F6E:8FD4:F91F:17AA:C64D';
  const canonA = '2001:4430:c248:f6e:8fd4:f91f:17aa:c64d';
  const upperB = '2001:0DB8:0000:0000:0000:0000:0000:0001';
  const canonB = '2001:db8::1';

  const settings = {
    'visitor_watch.ban_archive': JSON.stringify({
      items: [
        { key: `ip:${canonA}`, ip: canonA, source: 'manual_owner', banned_at: '2026-12-23T04:35:00Z', memo: '축약A 메모', cities: ['Seoul'], country: 'KR' },
        { key: `ip:${upperB}`, ip: upperB, source: 'auto_ban', banned_at: '2026-12-24T04:35:00Z', memo: '풀어쓴B 메모', cities: ['Asan'], country: 'KR' },
      ],
    }),
    'visitor_watch.latest_report': JSON.stringify({
      items: [
        { ip: upperB, ips: [upperB], cities: ['Asan'], country: 'KR', visits_30d: 2 },
      ],
    }),
  };
  const ctx = makeSandbox({ window: {}, SETTINGS: settings });
  vm.runInContext(html.slice(normStart, normEnd), ctx);

  // 1a) banFindSnapshotForIp: 풀어쓴 대문자 <-> 축약 소문자 양방향 매칭
  const snapA = ctx.banFindSnapshotForIp(upperA, settings);
  assert.ok(snapA && snapA.memo === '축약A 메모', '풀어쓴 대문자 IPv6로 축약 스냅샷 조회 성공해야 함');
  const snapB = ctx.banFindSnapshotForIp(canonB, settings);
  assert.ok(snapB && snapB.memo === '풀어쓴B 메모', '축약 IPv6로 풀어쓴 대문자 스냅샷 조회 성공해야 함');

  // 1b) trafficReentryMemoSubHtml: 풀어쓴 대문자 <-> 축약 소문자 labelMap·archive 매칭
  const labelMap = new Map([
    [`ip:${canonA}`, { key: `ip:${canonA}`, label: 'banned', memo: '축약A 라벨메모', updated_at: '2026-12-23T04:35:00Z' }],
    [`ip:${upperB}`, { key: `ip:${upperB}`, label: 'banned', memo: '풀어쓴B 라벨메모', updated_at: '2026-12-24T04:35:00Z' }],
  ]);
  const reSubA = ctx.trafficReentryMemoSubHtml({
    banned_device_reentry: true,
    reentry_after_ban: true,
    matched_banned_ips: [upperA],
    matched_banned_sources: { [canonA]: 'manual_owner' },
  }, labelMap);
  assert.match(reSubA, /원장차단/);
  assert.match(reSubA, /축약A 라벨메모/);
  assert.match(reSubA, /12-23 13:35/);

  const reSubB = ctx.trafficReentryMemoSubHtml({
    banned_device_reentry: true,
    reentry_after_ban: true,
    matched_banned_ips: [canonB],
    matched_banned_sources: { [canonB]: 'auto_ban' },
  }, labelMap);
  assert.match(reSubB, /자동BAN/);
  assert.match(reSubB, /풀어쓴B 라벨메모/);

  // 1c) banHistoryDrawerHtml + toggleBannedHistoryShowAll (>25 visits) IPv6 표기 차이 일관성
  const visits27 = Array.from({ length: 27 }, (_, i) => {
    const day = String(i + 1).padStart(2, '0');
    return {
      day: `2026-12-${day}`, sid: `sv_${day}`, pageViews: 1,
      firstAt: `2026-12-${day}T01:00:00Z`, lastAt: `2026-12-${day}T01:05:00Z`,
      dwellSec: 20, country: 'KR', city: 'Seoul', device: 'mobile', channel: 'direct',
      events: 1, paths: ['/'], sections: [], clicks: [], cid: '',
    };
  });
  const collapsedA = ctx.banHistoryDrawerHtml({ ip: upperA, snapshot: snapA, visits: visits27, isOwner: true });
  assert.match(collapsedA, /이전 방문 2건 더 보기/);
  ctx.toggleBannedHistoryShowAll(canonA); // 축약형으로 토글
  const expandedA = ctx.banHistoryDrawerHtml({ ip: upperA, snapshot: snapA, visits: visits27, isOwner: true });
  assert.doesNotMatch(expandedA, /이전 방문 2건 더 보기/);
  assert.match(expandedA, /12-01 10:00/);

  ctx.toggleBannedHistoryShowAll(upperB); // 풀어쓴 대문자로 토글
  const expandedB = ctx.banHistoryDrawerHtml({ ip: canonB, snapshot: snapB, visits: visits27, isOwner: true });
  assert.doesNotMatch(expandedB, /이전 방문 2건 더 보기/);
  assert.match(expandedB, /12-01 10:00/);

  // 2a) 타임스탬프 없는 after_ban:true 블록이 타임스탬프 있는 블록보다 뒤에 정렬되며 primary를 빼앗지 않아야 함
  const itemTie = {
    cluster_id: 'ip:106.101.44.179',
    ip: '106.101.44.179',
    ips: ['106.101.44.179'],
    vids: ['v_only_match'],
    fp2: 'fp2_present_on_current_item',
    shared_fp2: false,
    banned_device_reentry: true,
    reentry_after_ban: true,
    last_seen: '2026-12-26T05:00:00Z',
    matched_banned_ips: ['198.51.100.90', '198.51.100.10'],
    matched_banned_details: [
      {
        ip: '198.51.100.90',
        source: 'manual_owner',
        memo: '시각 없는 블록',
        banned_at: '',
        prior_first_seen: '',
        prior_last_seen: '',
        after_ban: true,
        matched_by_vid: true,
        matched_by: ['vid'],
        matched_keys: { vids: ['v_only_match'], fp2s: [], fp3s: [], clarity_ids: [], mk_fps: [] },
      },
      {
        ip: '198.51.100.10',
        source: 'auto_ban',
        memo: '시각 있는 블록',
        banned_at: '2026-12-23T04:35:00Z',
        prior_first_seen: '2026-12-21T01:23:00Z',
        prior_last_seen: '2026-12-22T06:31:00Z',
        after_ban: true,
        matched_by_vid: true,
        matched_by: ['vid'],
        matched_keys: { vids: ['v_only_match'], fp2s: [], fp3s: [], clarity_ids: [], mk_fps: [] },
      },
    ],
  };
  const tieLabelMap = new Map([
    ['ip:198.51.100.90', { key: 'ip:198.51.100.90', label: 'banned', memo: '시각 없는 딱지', updated_at: '' }],
  ]);
  const relTie = ctx.jevWatchBuildReentryRelation({ item: itemTie, labelMap: tieLabelMap, settings: {}, mkFeed: null, priorEventsCache: {} });
  assert.ok(relTie && typeof relTie === 'object');
  assert.equal(relTie.primary && relTie.primary.ip, '198.51.100.10', '타임스탬프 있는 after_ban:true 블록이 primary여야 함');
  assert.deepEqual(Array.from((relTie.priors || []).map(p => p.ip)), ['198.51.100.10', '198.51.100.90']);
  const tieHtml = ctx.jevWatchDetailHtml({ item: itemTie, isOwner: true, labelMap: tieLabelMap, settings: {}, rowKey: 'ip:106.101.44.179' });
  assert.match(tieHtml, /이전\s*\(차단 기록:\s*[^)]*198\.51\.100\.10/);
  const detMatch = tieHtml.match(/<details[^>]*class="[^"]*jw-rel-details[\s\S]*?<\/details>/);
  assert.ok(detMatch, '관계 상세 <details>가 존재해야 함');
  const pos10 = detMatch[0].indexOf('198.51.100.10');
  const pos90 = detMatch[0].indexOf('198.51.100.90');
  assert.ok(pos10 > 0 && pos90 > pos10, '타임스탬프 있는 블록(198.51.100.10)이 타임스탬프 없는 블록(198.51.100.90)보다 먼저 정렬되어야 함');

  // 2b) matched_by는 prior block이 vid로만 일치했을 때 item.fp2가 있다는 이유만으로 'fp2'를 추가하면 안 됨
  const relVidOnly = ctx.jevWatchBuildReentryRelation({
    item: { ...itemTie, matched_banned_ips: ['198.51.100.10'], matched_banned_details: [itemTie.matched_banned_details[1]] },
    labelMap: new Map(),
    settings: {},
    mkFeed: null,
    priorEventsCache: {},
  });
  const relBlocks = relVidOnly.priors || relVidOnly.priorBlocks || relVidOnly.blocks || [];
  assert.ok(Array.isArray(relBlocks) && relBlocks.length === 1);
  assert.ok(relBlocks[0].matched_by.includes('vid'));
  assert.ok(!relBlocks[0].matched_by.includes('fp2'), 'vid 단독 매칭 블록에 fp2가 오기재되면 안 됨');
  const vidOnlyHtml = ctx.jevWatchDetailHtml({
    item: { ...itemTie, matched_banned_ips: ['198.51.100.10'], matched_banned_details: [itemTie.matched_banned_details[1]] },
    isOwner: true,
    labelMap: new Map(),
    settings: {},
    rowKey: 'ip:106.101.44.179',
  });
  const vidDet = vidOnlyHtml.match(/<details[^>]*class="[^"]*jw-rel-details[\s\S]*?<\/details>/);
  assert.ok(vidDet);
  const priorSnapRow = vidDet[0].match(/<tr>[\s\S]*?차단·스냅샷[\s\S]*?<\/tr>/);
  assert.ok(priorSnapRow, '차단·스냅샷 행이 있어야 함');
  assert.match(priorSnapRow[0], /<td>브라우저 출입증<\/td>/);
  assert.doesNotMatch(priorSnapRow[0], /정밀 기기지문 v2/);

  // 3) CSS 규칙: .jw-step-box에 overflow-x: auto 포함 확인
  assert.match(html, /\.jw-step-box\s*\{[^}]*overflow-x\s*:\s*auto/);

  // 4) 구형 latest_report 하위호환: mk_fp 별칭도 한글 '자체통계 지문'으로 변환
  assert.equal(ctx.jevWatchClueKo('mkstat_fp'), '자체통계 지문');
  assert.equal(ctx.jevWatchClueKo('mk_fp'), '자체통계 지문');
});

test('Sol 1차 회귀(B1~B4): 타 방문자 단서 격리·공유 지문 제외·차단 전 시각 가드·IPv6 경보 사유 정규화', () => {
  const ctx = makeSandbox({ window: {} });

  // B1: 과거 차단 IP를 함께 쓴 제3 브라우저(v_bystander, fp_bystander)의 제3 IP 접속이 카드/linkedRecords에 섞이면 안 됨
  const relB1 = ctx.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.179',
      ips: ['106.101.44.179'],
      vids: ['v_cur'],
      last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['106.101.43.134'],
      shared_clues: { vids: ['v_cur'], mk_fps: ['fp_cur'] },
      matched_banned_details: [{ ip: '106.101.43.134', source: 'auto_ban', banned_at: '2026-12-23T04:35:00Z', after_ban: true, matched_by: ['vid'] }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {
      sessionsByDays: {
        30: [
          { mk_id: 'm1', ip: '106.101.43.134', legacy_vid: 'v_bystander', fp: 'fp_bystander', first_dt: '2026-12-22T01:00:00Z', channel: 'organic', entry_path: '/' },
          { mk_id: 'm2', ip: '198.51.100.77', legacy_vid: 'v_bystander', fp: 'fp_bystander', first_dt: '2026-12-25T01:00:00Z', channel: 'organic', entry_path: '/' },
        ],
      },
    },
    priorEventsCache: {
      '106.101.43.134': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.134', session_id: 's_b1', created_at: '2026-12-22T01:00:00Z', event_type: 'page_view', detail: { vid: 'v_bystander', path: '/' } },
        ],
      },
    },
  });
  assert.ok(!relB1.sharedClues.vids.includes('v_bystander'));
  assert.ok(!relB1.sharedClues.mk_fps.includes('fp_bystander'));
  assert.ok(!relB1.linkedRecords.some(r => r.ip === '198.51.100.77'));

  // B2: shared_fp2/shared_fp3가 true이면 det.matched_by에 fp2/fp3가 들어 있어도 제거
  const relB2 = ctx.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.180',
      ips: ['106.101.44.180'],
      vids: ['v_cur2'],
      fp2: 'fp2_shared',
      fp3: 'fp3_shared',
      shared_fp2: true,
      shared_fp3: true,
      last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['106.101.43.135'],
      shared_clues: { fp2s: ['fp2_shared'], fp3s: ['fp3_shared'] },
      matched_banned_details: [{
        ip: '106.101.43.135',
        source: 'manual_owner',
        banned_at: '2026-12-23T04:35:00Z',
        after_ban: true,
        matched_by: ['vid', 'fp2', 'fp3'],
        matched_keys: { vids: ['v_cur2'], fp2s: ['fp2_shared'], fp3s: ['fp3_shared'] },
      }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {},
  });
  assert.ok(relB2.priors[0].matched_by.includes('vid'));
  assert.ok(!relB2.priors[0].matched_by.includes('fp2'));
  assert.ok(!relB2.priors[0].matched_by.includes('fp3'));
  assert.equal(relB2.sharedClues.fp2s.length, 0);
  assert.equal(relB2.sharedClues.fp3s.length, 0);

  // B3: 12-23 차단 이후(12-24) 방문 기록만 있을 때는 prior_first_seen이 빈 문자열이어야 함(역전 방지)
  const relB3 = ctx.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.181',
      ips: ['106.101.44.181'],
      last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['106.101.43.136'],
      matched_banned_details: [{ ip: '106.101.43.136', source: 'auto_ban', banned_at: '2026-12-23T04:35:00Z', after_ban: true, matched_by: ['vid'] }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.136': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.136', session_id: 's_post', created_at: '2026-12-24T01:00:00Z', event_type: 'page_view', detail: { path: '/' } },
        ],
      },
    },
  });
  assert.equal(relB3.priors[0].prior_first_seen, '');
  assert.equal(relB3.step1.at, '');

  // B4: IPv6 풀어 쓴 표기 vs 축약 표기의 trafficReentrySkipReason 결과 일치
  const fullV6 = '2001:0db8:0000:0000:0000:0000:0000:0001';
  const shortV6 = '2001:db8::1';
  const baseV6Item = {
    banned_device_reentry: true,
    reentry_after_ban: true,
    matched_banned_vid_keys: ['vid:v_v6'],
    matched_banned_details: [{ ip: shortV6, source: 'manual_owner', banned_at: '2026-12-23T04:35:00Z', after_ban: true, matched_by_vid: true }],
  };
  const rFull = ctx.trafficReentrySkipReason({ ...baseV6Item, matched_banned_ips: [fullV6] }, new Map(), [], { [shortV6]: 'manual_owner' });
  const rShort = ctx.trafficReentrySkipReason({ ...baseV6Item, matched_banned_ips: [shortV6] }, new Map(), [], { [shortV6]: 'manual_owner' });
  assert.equal(rFull, rShort);
  assert.equal(rFull, '차단 조건 미충족 · 경보 유지');
});

test('Sol 2차 회귀(B5~B7): 동일IP 타방문자 배제·차단후 상세집계 차단·차단후 prior_first_seen 보충조회 허용', async () => {
  const ctx = makeSandbox({ window: {} });

  // B5: 같은 과거 IP에서 타 브라우저(v_other)는 12-21, 대상 브라우저(v_target)는 12-22에 방문 → ① 처음 방문은 12-22(v_target)만 사용
  const relB5 = ctx.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.190',
      ips: ['106.101.44.190'],
      vids: ['v_target'],
      last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['106.101.43.190'],
      shared_clues: { vids: ['v_target'] },
      matched_banned_details: [{ ip: '106.101.43.190', source: 'auto_ban', banned_at: '2026-12-23T04:35:00Z', after_ban: true, matched_by: ['vid'] }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.190|2026-12-23T04:35:00Z': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.190', session_id: 's_other', created_at: '2026-12-21T01:00:00Z', event_type: 'page_view', stay_sec: 50, detail: { vid: 'v_other', path: '/price.php' } },
          { ip: '106.101.43.190', session_id: 's_target', created_at: '2026-12-22T02:00:00Z', event_type: 'page_view', stay_sec: 30, detail: { vid: 'v_target', path: '/' } },
        ],
      },
    },
  });
  assert.equal(relB5.priors[0].prior_first_seen, '2026-12-22T02:00:00Z');
  assert.ok(!relB5.priors[0].prior_vids.includes('v_other'));
  assert.equal(relB5.priors[0].prior_visits_30d, 1);

  // B6: 차단 직전(04:30)·직후(04:40) 이벤트가 같은 세션으로 섞여 있어도 차단 후 행은 방문 집계·구역에서 제외
  const relB6 = ctx.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.191',
      ips: ['106.101.44.191'],
      last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['106.101.43.191'],
      matched_banned_details: [{ ip: '106.101.43.191', source: 'auto_ban', banned_at: '2026-12-23T04:35:00Z', after_ban: true, matched_by: ['vid'] }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.191|2026-12-23T04:35:00Z': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.191', session_id: 's_post_only', created_at: '2026-12-24T01:00:00Z', event_type: 'page_view', stay_sec: 123, detail: { path: '/' } },
        ],
      },
    },
  });
  assert.equal(relB6.priors[0].prior_visits_30d, null);
  assert.equal(relB6.priors[0].prior_dwell_sec, null);
  assert.equal(relB6.priors[0].prior_sections.length, 0);

  // B6b: 차단 직전과 직후가 같은 세션 ID에 섞여 있어도 차단 후 구역은 제외
  const relB6b = ctx.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.192',
      ips: ['106.101.44.192'],
      last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['106.101.43.192'],
      matched_banned_details: [{ ip: '106.101.43.192', source: 'auto_ban', banned_at: '2026-12-23T04:35:00Z', after_ban: true, matched_by: ['vid'] }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.192|2026-12-23T04:35:00Z': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.192', session_id: 's_mix', created_at: '2026-12-23T04:30:00Z', event_type: 'section_view', stay_sec: 20, detail: { section_key: 'home', path: '/' } },
          { ip: '106.101.43.192', session_id: 's_mix', created_at: '2026-12-23T04:40:00Z', event_type: 'section_view', stay_sec: 80, detail: { section_key: 'price', path: '/price.php' } },
        ],
      },
    },
  });
  assert.deepEqual(Array.from(relB6b.priors[0].prior_sections), ['home']);
  assert.equal(relB6b.priors[0].prior_dwell_sec, 20);

  // B7: 리포트의 prior_first_seen이 banned_at 이후면 jevWatchEnsureReentryPriors가 보충 조회를 생략하지 않아야 함
  let queryCalls = 0;
  const ctxB7 = makeSandbox({
    window: {},
    ME: { role: 'owner' },
    sb: {
      from(tbl) {
        assert.equal(tbl, 'landing_events');
        return {
          select() { return this; },
          eq() { return this; },
          order() { return this; },
          limit() {
            queryCalls += 1;
            return Promise.resolve({
              data: [{ ip: '106.101.43.193', session_id: 's_pre', created_at: '2026-12-21T01:00:00Z', event_type: 'page_view', stay_sec: 15, detail: { path: '/' } }],
              error: null,
            });
          },
        };
      },
    },
  });
  await ctxB7.jevWatchEnsureReentryPriors({
    ip: '106.101.44.193',
    banned_device_reentry: true,
    reentry_after_ban: true,
    matched_banned_ips: ['106.101.43.193'],
    matched_banned_details: [{
      ip: '106.101.43.193',
      source: 'auto_ban',
      banned_at: '2026-12-23T04:35:00Z',
      prior_first_seen: '2026-12-24T01:00:00Z',
      after_ban: true,
    }],
  });
  assert.equal(queryCalls, 2);
});

test('Sol 3차 회귀(B8~B12): 캐시 키 분리·ready 캐시 우선·페이지네이션·기록부 차단시각·det.matched_keys 필터', async () => {
  // B8: 같은 IP에서 12-23 차단 카드 → 12-25 차단 카드 순으로 조회해도 캐시 충돌 없이 12-25 카드는 2회 유지
  const rowsB8 = [
    { ip: '106.101.43.200', session_id: 's1', created_at: '2026-12-22T01:00:00Z', event_type: 'page_view', stay_sec: 10, detail: { path: '/' } },
    { ip: '106.101.43.200', session_id: 's2', created_at: '2026-12-24T01:00:00Z', event_type: 'page_view', stay_sec: 10, detail: { path: '/' } },
  ];
  const winB8 = {};
  const ctxB8 = makeSandbox({
    window: winB8,
    ME: { role: 'owner' },
    sb: {
      from() {
        let cutoff = null;
        return {
          select() { return this; },
          eq() { return this; },
          lte(_col, val) { cutoff = val; return this; },
          order() { return this; },
          range(from, to) {
            const filtered = cutoff ? rowsB8.filter(r => r.created_at <= cutoff) : rowsB8;
            return Promise.resolve({ data: filtered.slice(from, to + 1), error: null });
          },
        };
      },
    },
  });
  const item23 = {
    ip: '106.101.44.200', banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.200'],
    matched_banned_details: [{ ip: '106.101.43.200', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z', after_ban: true }],
  };
  const item25 = {
    ip: '106.101.44.200', banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.200'],
    matched_banned_details: [{ ip: '106.101.43.200', source: 'auto_ban', banned_at: '2026-12-25T00:00:00Z', after_ban: true }],
  };
  await ctxB8.jevWatchEnsureReentryPriors(item23);
  await ctxB8.jevWatchEnsureReentryPriors(item25);
  const rel23 = ctxB8.jevWatchBuildReentryRelation({ item: item23, labelMap: new Map(), settings: {}, mkFeed: {} });
  const rel25 = ctxB8.jevWatchBuildReentryRelation({ item: item25, labelMap: new Map(), settings: {}, mkFeed: {} });
  assert.equal(rel23.priors[0].prior_visits_30d, 1);
  assert.equal(rel25.priors[0].prior_visits_30d, 2);

  // B9: ready 캐시 필터 결과(12-22, 20초, ['home'])가 det/archive 요약값(12-21, 80초, ['price'])보다 우선
  const ctxB9 = makeSandbox({ window: {} });
  const relB9 = ctxB9.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.201', vids: ['v_b9'], last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.201'],
      matched_banned_details: [{
        ip: '106.101.43.201', source: 'auto_ban', banned_at: '2026-12-23T04:35:00Z', after_ban: true,
        prior_first_seen: '2026-12-21T01:00:00Z', prior_dwell_sec: 80, prior_sections: ['price'],
      }],
    },
    labelMap: new Map(),
    settings: { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ key: 'ip:106.101.43.201', ip: '106.101.43.201', source: 'auto_ban', banned_at: '2026-12-23T04:35:00Z', total_dwell_sec: 99, sections_viewed: ['doctor'] }] }) },
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.201|2026-12-23T04:35:00Z': {
        status: 'ready',
        rows: [{ ip: '106.101.43.201', session_id: 's_b9', created_at: '2026-12-22T02:00:00Z', event_type: 'section_view', stay_sec: 20, detail: { vid: 'v_b9', section_key: 'home', path: '/' } }],
      },
    },
  });
  assert.equal(relB9.priors[0].prior_first_seen, '2026-12-22T02:00:00Z');
  assert.equal(relB9.priors[0].prior_dwell_sec, 20);
  assert.deepEqual(Array.from(relB9.priors[0].prior_sections), ['home']);

  // B10: 타 방문자 50건 + 대상 1건 + 타 방문자 50건(총 101건)도 페이지네이션으로 누락 없이 회수
  const rowsB10 = [];
  for (let i = 0; i < 50; i++) {
    rowsB10.push({ ip: '106.101.43.202', session_id: `pre_${i}`, created_at: `2026-12-20T00:${String(i).padStart(2, '0')}:00Z`, event_type: 'page_view', stay_sec: 5, detail: { vid: 'v_other', path: '/' } });
  }
  rowsB10.push({ ip: '106.101.43.202', session_id: 'mid_target', created_at: '2026-12-21T00:00:00Z', event_type: 'page_view', stay_sec: 42, detail: { vid: 'v_mid', path: '/' } });
  for (let i = 0; i < 50; i++) {
    rowsB10.push({ ip: '106.101.43.202', session_id: `post_${i}`, created_at: `2026-12-22T00:${String(i).padStart(2, '0')}:00Z`, event_type: 'page_view', stay_sec: 5, detail: { vid: 'v_other', path: '/' } });
  }
  const winB10 = {};
  const ctxB10 = makeSandbox({
    window: winB10,
    ME: { role: 'owner' },
    sb: {
      from() {
        return {
          select() { return this; },
          eq() { return this; },
          lte() { return this; },
          order() { return this; },
          range(from, to) { return Promise.resolve({ data: rowsB10.slice(from, to + 1), error: null }); },
        };
      },
    },
  });
  const itemB10 = {
    ip: '106.101.44.202', vids: ['v_mid'], last_seen: '2026-12-26T10:00:00Z',
    banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.202'],
    matched_banned_details: [{ ip: '106.101.43.202', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z', after_ban: true }],
  };
  await ctxB10.jevWatchEnsureReentryPriors(itemB10);
  const relB10 = ctxB10.jevWatchBuildReentryRelation({ item: itemB10, labelMap: new Map(), settings: {}, mkFeed: {} });
  assert.equal(relB10.priors[0].prior_first_seen, '2026-12-21T00:00:00Z');
  assert.equal(relB10.priors[0].prior_visits_30d, 1);
  assert.equal(relB10.priors[0].prior_dwell_sec, 42);

  // B11: det.banned_at 없이 ban_archive에만 12-23 차단 시각이 있어도 보충 조회를 생략하지 않음
  let qB11 = 0;
  const ctxB11 = makeSandbox({
    window: {},
    ME: { role: 'owner' },
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ key: 'ip:106.101.43.203', ip: '106.101.43.203', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z' }] }) },
    sb: {
      from() {
        return {
          select() { return this; },
          eq() { return this; },
          lte() { return this; },
          order() { return this; },
          range() { qB11++; return Promise.resolve({ data: [], error: null }); },
        };
      },
    },
  });
  await ctxB11.jevWatchEnsureReentryPriors({
    ip: '106.101.44.203', banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.203'],
    matched_banned_details: [{ ip: '106.101.43.203', source: 'auto_ban', prior_first_seen: '2026-12-24T01:00:00Z', after_ban: true }],
  });
  assert.ok(qB11 >= 1, 'ban_archive 차단 시각 기준으로 보충 조회가 실행돼야 함');

  // B12: 상위 vids/shared_clues가 비어 있고 det.matched_keys.vids에만 단서가 있어도 타 방문자를 배제
  const ctxB12 = makeSandbox({ window: {} });
  const relB12 = ctxB12.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.204', last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.204'],
      matched_banned_details: [{
        ip: '106.101.43.204', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z', after_ban: true,
        matched_by: ['vid'], matched_keys: { vids: ['v_only_in_det'] },
      }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.204|2026-12-23T00:00:00Z': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.204', session_id: 's_stranger', created_at: '2026-12-21T01:00:00Z', event_type: 'page_view', stay_sec: 10, detail: { vid: 'v_stranger', path: '/' } },
          { ip: '106.101.43.204', session_id: 's_det', created_at: '2026-12-22T01:00:00Z', event_type: 'page_view', stay_sec: 25, detail: { vid: 'v_only_in_det', path: '/' } },
        ],
      },
    },
  });
  assert.equal(relB12.priors[0].prior_first_seen, '2026-12-22T01:00:00Z');
  assert.equal(relB12.priors[0].prior_visits_30d, 1);
  assert.ok(!relB12.priors[0].prior_vids.includes('v_stranger'));
});

test('Sol 4차 회귀(B13~B15·N2): IP단독 캐시 격리·ready pVids 단일소스·2000행 초과 오류·30일 방문 경계', async () => {
  // B13: 차단시각 미상(키='ip') 빈 캐시가 있어도 차단시각 있는 카드의 요약값(12-21)이 사라지지 않아야 함
  const ctxB13 = makeSandbox({ window: {} });
  const relB13 = ctxB13.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.210', last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.210'],
      matched_banned_details: [{ ip: '106.101.43.210', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z', prior_first_seen: '2026-12-21T00:00:00Z', after_ban: true }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: { '106.101.43.210': { status: 'ready', rows: [] } },
  });
  assert.equal(relB13.priors[0].prior_first_seen, '2026-12-21T00:00:00Z');

  // B14: hasReadyCache일 때는 effectivePriorRows에 없는 det/archive/mkstat 브라우저 ID가 pVids에 합쳐지지 않아야 함
  const ctxB14 = makeSandbox({ window: {} });
  const relB14 = ctxB14.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.211', vids: ['v_real', 'v_mk'], last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.211'],
      matched_banned_details: [{
        ip: '106.101.43.211', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z', after_ban: true,
        matched_by: ['vid'], matched_keys: { vids: ['v_det_extra'] },
      }],
    },
    labelMap: new Map(),
    settings: { 'visitor_watch.ban_archive': JSON.stringify({ items: [{ key: 'vid:v_arch_extra', vid: 'v_arch_extra', reentry_source_ip: '106.101.43.211', source: 'auto_reentry_vid_ban' }] }) },
    mkFeed: { sessionsByDays: { 30: [{ mk_id: 'mk1', ip: '106.101.43.211', legacy_vid: 'v_mk', first_dt: '2026-12-22T00:00:00Z', channel: 'organic', entry_path: '/' }] } },
    priorEventsCache: {
      '106.101.43.211|2026-12-23T00:00:00Z': {
        status: 'ready',
        rows: [{ ip: '106.101.43.211', session_id: 's1', created_at: '2026-12-22T01:00:00Z', event_type: 'page_view', stay_sec: 10, detail: { vid: 'v_real', path: '/' } }],
      },
    },
  });
  assert.deepEqual(Array.from(relB14.priors[0].prior_vids), ['v_real']);

  // B15: 2,001행 초과 시 ready 완료가 아니라 error 상태로 표시
  const rowsB15 = Array.from({ length: 2001 }, (_, i) => ({
    ip: '106.101.43.212', session_id: `s_${i}`, created_at: '2026-12-22T00:00:00Z', event_type: 'page_view', stay_sec: 1, detail: { path: '/' },
  }));
  const winB15 = {};
  const ctxB15 = makeSandbox({
    window: winB15,
    ME: { role: 'owner' },
    sb: {
      from() {
        return {
          select() { return this; },
          eq() { return this; },
          lte() { return this; },
          order() { return this; },
          range(from, to) { return Promise.resolve({ data: rowsB15.slice(from, to + 1), error: null }); },
        };
      },
    },
  });
  await ctxB15.jevWatchEnsureReentryPriors({
    ip: '106.101.44.212', banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.212'],
    matched_banned_details: [{ ip: '106.101.43.212', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z', after_ban: true }],
  });
  const entryB15 = winB15._jevReentryPriorCache['106.101.43.212|2026-12-23T00:00:00Z'];
  assert.equal(entryB15.status, 'error');
  assert.match(entryB15.error, /2,000/);

  // N2: 12-23 차단 기준 10-01(오래된 방문)과 12-22(최근 30일 방문)가 있으면 prior_visits_30d === 1
  const ctxN2 = makeSandbox({ window: {} });
  const relN2 = ctxN2.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.213', last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.213'],
      matched_banned_details: [{ ip: '106.101.43.213', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z', after_ban: true }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.213|2026-12-23T00:00:00Z': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.213', session_id: 's_old', created_at: '2026-10-01T01:00:00Z', event_type: 'page_view', stay_sec: 10, detail: { path: '/' } },
          { ip: '106.101.43.213', session_id: 's_recent', created_at: '2026-12-22T01:00:00Z', event_type: 'page_view', stay_sec: 10, detail: { path: '/' } },
        ],
      },
    },
  });
  assert.equal(relN2.priors[0].prior_visits_30d, 1);
});

test('Sol R3 [3차:B1][3차:B2][3차:B3]: 365일 제외조회 · ckey/session_id 정밀 귀속 · 81f6c02 재진입 제외 필터', async () => {
  const escLine = html.match(/const esc=s=>[^\n]+/)[0];
  const rtStart = html.indexOf("let TRAFFIC_DAYS=7,TRAFFIC_SITE='all'");
  const rtEnd = html.indexOf('/* aicost-platform:test-start */');
  const rtEls = new Map();
  const mkRtEl = id => ({ id, value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, setAttribute() {}, querySelectorAll() { return []; } });
  ['trafficTablesWrap', 'trafficSearch', 'trafficSearchClear', 'trafficSearchMeta', 'trafficKpiRow', 'trafficHideClinicBtn', 'trafficSubTabs'].forEach(id => rtEls.set(id, mkRtEl(id)));

  const nowMs = Date.now();
  const isoAgo = days => new Date(nowMs - days * 86400000).toISOString();
  let orFilterSeen = '';
  const ev7dRows = [
    // [B1a] 같은 IP + 같은 device_fp에 정상 1건 + 합성(비합성 sid, detail.synthetic_test=true) 1건
    { id: 101, ip: '203.0.113.60', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'homepage', session_id: 's_norm_1', visit_count: 1, event_type: 'page_view', detail: { site: 'homepage', device_fp: 'fp_same60' }, stay_sec: 25, human_active: true, created_at: isoAgo(1) },
    { id: 102, ip: '203.0.113.60', country: 'KR', city: 'Asan', user_agent: 'Mozilla/5.0', ad: 'relay', session_id: 's_real_but_synth', visit_count: 1, event_type: 'channel_visit', detail: { site: 'relay', synthetic_test: true, device_fp: 'fp_same60' }, stay_sec: 0, human_active: false, created_at: isoAgo(1) },
    // [B2a] 같은 IP(203.0.113.61) 공유: fp_real 정상 2건 vs fp_synth 합성 1건 + fp없음 미리보기 1건
    { id: 103, ip: '203.0.113.61', country: 'KR', city: 'Cheonan', user_agent: 'Mozilla/5.0', ad: 'homepage', session_id: 's_fp_real_1', visit_count: 1, event_type: 'page_view', detail: { site: 'homepage', device_fp: 'fp_real61' }, stay_sec: 40, human_active: true, created_at: isoAgo(2) },
    { id: 104, ip: '203.0.113.61', country: 'KR', city: 'Cheonan', user_agent: 'Mozilla/5.0', ad: 'homepage', session_id: 's_fp_real_2', visit_count: 1, event_type: 'page_view', detail: { site: 'homepage', device_fp: 'fp_real61' }, stay_sec: 55, human_active: true, created_at: isoAgo(1) },
    { id: 105, ip: '203.0.113.61', country: 'KR', city: 'Cheonan', user_agent: 'Mozilla/5.0', ad: 'relay', session_id: 's_fp_synth_1', visit_count: 1, event_type: 'channel_visit', detail: { site: 'relay', synthetic_test: true, device_fp: 'fp_synth61' }, stay_sec: 0, human_active: false, created_at: isoAgo(1) },
    { id: 106, ip: '203.0.113.61', country: 'KR', city: 'Cheonan', user_agent: 'KakaoTalk/1.0', ad: 'relay', session_id: 's_nofp_prev_1', visit_count: 1, event_type: 'channel_preview', detail: { site: 'relay', preview_only: true }, stay_sec: 0, human_active: false, created_at: isoAgo(1) },
    // [B2b] IP_1(203.0.113.62)에 최근 preview 봇(v6visit_bot) 존재
    { id: 107, ip: '203.0.113.62', country: 'KR', city: 'Seoul', user_agent: 'KakaoTalk/1.0', ad: 'relay', session_id: 'v6visit_bot', visit_count: 1, event_type: 'channel_preview', detail: { site: 'relay', preview_only: true, kind: 'preview_only' }, stay_sec: 0, human_active: false, created_at: isoAgo(1) },
  ];
  const excl365Rows = [
    ...ev7dRows.filter(r => r.event_type === 'channel_preview' || (r.detail && r.detail.synthetic_test)),
    // [B1b] 7일 evRes 바깥(8일 전)에 있는 합성/미리보기 행
    { id: 201, ip: '203.0.113.63', session_id: 's_8d_old_synth', event_type: 'channel_visit', detail: { site: 'relay', synthetic_test: true, device_fp: 'fp_8d_old' }, created_at: isoAgo(8) },
    { id: 202, ip: '203.0.113.64', session_id: 's_8d_old_prev', event_type: 'channel_preview', detail: { site: 'relay', preview_only: true, device_fp: 'fp_8d_prev' }, created_at: isoAgo(8) },
  ];

  const rtCtxR3 = {
    ME: { role: 'owner' },
    SETTINGS: {},
    setTimeout,
    clearTimeout,
    document: { getElementById: id => rtEls.get(id) || null },
    fetch: async () => ({ ok: false }),
    sb: {
      from: tbl => {
        if (tbl === 'landing_events') {
          return {
            select: () => ({
              gte: () => ({
                order: () => ({
                  limit: async () => ({ data: ev7dRows, error: null }),
                }),
                or: expr => {
                  orFilterSeen = expr;
                  return {
                    order: () => ({
                      limit: async () => ({ data: excl365Rows, error: null }),
                    }),
                  };
                },
              }),
            }),
          };
        }
        return { select: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) };
      },
      rpc: async fn => {
        if (fn === 'get_longterm_scouts_v2') {
          return {
            data: [
              // [B1a] 정상1+합성1 혼합 (session_count 2 -> 1 차감 후 드롭)
              { cluster_key: 'fp:fp_same60', device_fp: 'fp_same60', ips: ['203.0.113.60'], session_count: 2, distinct_weeks: 1, distinct_days: 1, first_seen: isoAgo(1), last_seen: isoAgo(1), sites: ['homepage'], top_paths: ['/'], lead_cnt: 0, kakao_cnt: 0, price_views: 0 },
              // [B2a] 같은 IP(.61)의 다른 기기(fp_real61)는 영향 없이 session_count=2 유지!
              { cluster_key: 'fp:fp_real61', device_fp: 'fp_real61', ips: ['203.0.113.61'], session_count: 2, distinct_weeks: 1, distinct_days: 2, first_seen: isoAgo(2), last_seen: isoAgo(1), sites: ['homepage'], top_paths: ['/price.php'], lead_cnt: 0, kakao_cnt: 0, price_views: 2 },
              // [B1b] 8일 전 7d 밖 합성 전용 행 -> 365d exclRes로 포착되어 드롭
              { cluster_key: 'fp:fp_8d_old', device_fp: 'fp_8d_old', ips: ['203.0.113.63'], session_count: 2, distinct_weeks: 1, distinct_days: 1, first_seen: isoAgo(8), last_seen: isoAgo(8), sites: ['relay'], top_paths: [], lead_cnt: 0, kakao_cnt: 0, price_views: 0 },
            ],
            error: null,
          };
        }
        if (fn === 'search_traffic_by_query') {
          return {
            data: [
              // [B1a] 정상 1건 + 합성 1건 (total_matches: 2 -> 1)
              { ip: '203.0.113.60', session_id: 's_norm_1', device_fp: 'fp_same60', site_ko: '공식 홈', last_seen: isoAgo(1), visit_count: 1, stay_sec: 25, clarity_ids: [], total_matches: 4 },
              { ip: '203.0.113.60', session_id: 's_real_but_synth', device_fp: 'fp_same60', site_ko: '중계링크', last_seen: isoAgo(1), visit_count: 1, stay_sec: 0, clarity_ids: [], total_matches: 4 },
              // [B1b] 8일 전 7d 밖 preview 행 -> 드롭
              { ip: '203.0.113.64', session_id: 's_8d_old_prev', device_fp: 'fp_8d_prev', site_ko: '중계링크', last_seen: isoAgo(8), visit_count: 1, stay_sec: 0, clarity_ids: [], total_matches: 4 },
              // [B2b] IP_1(203.0.113.62)에 최근 preview 봇(v6visit_bot)이 있어도 과거 정상 방문(hp_past_real)은 유지!
              { ip: '203.0.113.62', session_id: 'hp_past_real', device_fp: 'fp_past62', site_ko: '공식 홈', last_seen: isoAgo(20), visit_count: 1, stay_sec: 90, clarity_ids: [], total_matches: 4 },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    },
  };
  vm.createContext(rtCtxR3);
  vm.runInContext(`${escLine}\n${html.slice(rtStart, rtEnd)}`, rtCtxR3);
  await rtCtxR3.renderTraffic({ innerHTML: '' });
  rtCtxR3.onTrafficSearchInput('203.0.113');
  await rtCtxR3.runTrafficServerSearch();

  assert.match(orFilterSeen, /event_type\.eq\.channel_preview/);
  assert.match(orFilterSeen, /detail->>synthetic_test\.eq\.true/);

  const htmlOut = rtEls.get('trafficTablesWrap').innerHTML;
  const serverSection = htmlOut.slice(0, htmlOut.indexOf('data-tr-sec="ban"'));
  const ltSection = htmlOut.slice(htmlOut.indexOf('🔭 장기·주기 정찰 추적'), htmlOut.indexOf('채널별 요약'));

  // [B1a] & [B1b] & [B2b] 서버 검색: s_real_but_synth와 s_8d_old_prev(203.0.113.64) 제거, s_norm_1(.60) & hp_past_real(.62) 유지 (4 -> 2건)
  assert.match(serverSection, /203\.0\.113\.60/);
  assert.match(serverSection, /203\.0\.113\.62/);
  assert.doesNotMatch(serverSection, /203\.0\.113\.64|fp_8d_prev/);
  assert.match(serverSection, /일치 2건/);

  // [B1a] & [B1b] & [B2a] 장기 추적: fp_same60과 fp_8d_old(.63) 드롭, 같은 IP의 정상 fp_real61(.61)은 유지!
  assert.doesNotMatch(ltSection, /fp_same60|203\.0\.113\.63|fp_8d_old/);
  assert.match(ltSection, /fp_real61|203\.0\.113\.61/);

  // [81f6c02 호환] 재진입 priorEventsCache 안의 channel_preview / synthetic_test 행 제외 확인
  const jwCtx = makeSandbox({ window: {}, trafficNormalizeIp: x => String(x || '').trim().toLowerCase() });
  const relExcl = jwCtx.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.213', last_seen: '2026-12-26T10:00:00Z',
      banned_device_reentry: true, reentry_after_ban: true, matched_banned_ips: ['106.101.43.213'],
      matched_banned_details: [{ ip: '106.101.43.213', source: 'auto_ban', banned_at: '2026-12-23T00:00:00Z', after_ban: true }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.213|2026-12-23T00:00:00Z': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.213', session_id: 's_prev_prior', created_at: '2026-12-21T01:00:00Z', event_type: 'channel_preview', stay_sec: 0, detail: { preview_only: true } },
          { ip: '106.101.43.213', session_id: 's_real_prior', created_at: '2026-12-22T01:00:00Z', event_type: 'page_view', stay_sec: 15, detail: { path: '/' } },
        ],
      },
    },
  });
  assert.equal(relExcl.priors[0].prior_visits_30d, 1);
});

test('Sol R4 [4차:B1][4차:B2][4차:B3][4차:B4]: 2000건 초과 제외 페이지네이션 · session_id 다른IP/FP 보존 · 50건 RPC 한도 365일 폴백 복구 · 합성 Clarity ID 스트립', async () => {
  const escLine = html.match(/const esc=s=>[^\n]+/)[0];
  const rtStart = html.indexOf("let TRAFFIC_DAYS=7,TRAFFIC_SITE='all'");
  const rtEnd = html.indexOf('/* aicost-platform:test-start */');
  const rtEls = new Map();
  const mkRtEl = id => ({ id, value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, setAttribute() {}, querySelectorAll() { return []; } });
  ['trafficTablesWrap', 'trafficSearch', 'trafficSearchClear', 'trafficSearchMeta', 'trafficKpiRow', 'trafficHideClinicBtn', 'trafficSubTabs'].forEach(id => rtEls.set(id, mkRtEl(id)));

  const nowMs = Date.now();
  const isoAgo = days => new Date(nowMs - days * 86400000).toISOString();

  // [4차:B1] 2,050건의 최근 제외 행 + 40일 전 합성 행 1건(페이지 3번째에 위치)
  const exclOver2k = [];
  for (let i = 0; i < 2050; i++) {
    exclOver2k.push({
      id: 5000 + i,
      ip: '203.0.113.190',
      session_id: `s_bulk_prev_${i}`,
      event_type: 'channel_preview',
      detail: { site: 'relay', preview_only: true, device_fp: 'fp_bulk_prev' },
      created_at: isoAgo(1),
    });
  }
  const synth40dRow = {
    id: 9001,
    ip: '203.0.113.71',
    session_id: 's_40d_synth',
    event_type: 'channel_visit',
    detail: { site: 'relay', synthetic_test: true, device_fp: 'fp_40d_synth' },
    created_at: isoAgo(40),
  };
  // [4차:B2] 같은 session_id='s_shared_sid'이지만 IP/FP가 다른 8일 전 합성 행 vs 10일 전 정상 행
  const b2Synth8d = {
    id: 9002,
    ip: '203.0.113.72',
    session_id: 's_shared_sid',
    event_type: 'channel_visit',
    detail: { site: 'relay', synthetic_test: true, device_fp: 'fp_synth72' },
    created_at: isoAgo(8),
  };
  const b2Real10d = {
    id: 9003,
    ip: '203.0.113.73',
    city: 'Asan',
    country: 'KR',
    ad: 'homepage',
    session_id: 's_shared_sid',
    event_type: 'page_view',
    detail: { site: 'homepage', device_fp: 'fp_real73', path: '/price.php' },
    visit_count: 1,
    stay_sec: 45,
    created_at: isoAgo(10),
  };
  // [4차:B4] 같은 device_fp('fp_b4_mix')에 정상 2건(cid_real_b4) + 합성 1건(cid_synth_b4)
  const b4Real1 = {
    id: 9004, ip: '203.0.113.74', city: 'Asan', country: 'KR', ad: 'homepage',
    session_id: 's_b4_r1', event_type: 'page_view',
    detail: { site: 'homepage', device_fp: 'fp_b4_mix', clarity_id: 'cid_real_b4', path: '/' },
    visit_count: 1, stay_sec: 30, created_at: isoAgo(2),
  };
  const b4Real2 = {
    id: 9005, ip: '203.0.113.74', city: 'Asan', country: 'KR', ad: 'homepage',
    session_id: 's_b4_r2', event_type: 'page_view',
    detail: { site: 'homepage', device_fp: 'fp_b4_mix', clarity_id: 'cid_real_b4', path: '/price.php' },
    visit_count: 1, stay_sec: 60, created_at: isoAgo(1),
  };
  const b4Synth = {
    id: 9006, ip: '203.0.113.74',
    session_id: 's_b4_s1', event_type: 'channel_visit',
    detail: { site: 'relay', synthetic_test: true, device_fp: 'fp_b4_mix', clarity_id: 'cid_synth_b4' },
    created_at: isoAgo(1),
  };
  // [4차:B3] 50건의 channel_preview가 RPC 50건 상한을 채우고, 51번째 과거 정상 방문을 가림
  const b3Prev50 = [];
  for (let i = 0; i < 50; i++) {
    b3Prev50.push({
      id: 9500 + i,
      ip: '198.51.100.80',
      session_id: `s_b3_prev_${i}`,
      event_type: 'channel_preview',
      detail: { site: 'relay', preview_only: true, device_fp: 'fp_b3_prev', clarity_id: 'cid_b3_hit' },
      created_at: isoAgo(1),
    });
  }
  const b3Real51 = {
    id: 9600,
    ip: '198.51.100.81',
    city: 'Cheonan',
    country: 'KR',
    ad: 'homepage',
    session_id: 's_b3_real_51',
    event_type: 'page_view',
    detail: { site: 'homepage', device_fp: 'fp_b3_real51', clarity_id: 'cid_b3_hit', path: '/price.php' },
    visit_count: 2,
    stay_sec: 77,
    created_at: isoAgo(15),
  };

  const allExclPaginated = [...exclOver2k, synth40dRow, b2Synth8d, b4Synth, ...b3Prev50];
  const allLanding365 = [b4Real1, b4Real2, b2Real10d, b3Real51, ...allExclPaginated];
  const ev7dRows = [b4Real1, b4Real2, b4Synth];

  let exclMaxRangeEnd = -1;
  const rtCtxR4 = {
    ME: { role: 'owner' },
    SETTINGS: {},
    setTimeout,
    clearTimeout,
    document: { getElementById: id => rtEls.get(id) || null },
    fetch: async () => ({ ok: false }),
    sb: {
      from: tbl => {
        if (tbl === 'landing_events') {
          return {
            select: () => ({
              gte: () => ({
                order: () => ({
                  limit: async () => ({ data: ev7dRows, error: null }),
                }),
                or: () => ({
                  order: () => ({
                    range: async (from, to) => {
                      exclMaxRangeEnd = Math.max(exclMaxRangeEnd, to);
                      return { data: allExclPaginated.slice(from, to + 1), error: null };
                    },
                  }),
                }),
                neq: () => ({
                  order: () => ({
                    range: async (from, to) => ({ data: allLanding365.slice(from, to + 1), error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        return { select: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) };
      },
      rpc: async (fn, args) => {
        if (fn === 'get_longterm_scouts_v2') {
          return {
            data: [
              // [B1] 40일 전 합성 행 (2050건 이후 3페이지에서 포착되어야 함)
              { cluster_key: 'fp:fp_40d_synth', device_fp: 'fp_40d_synth', ips: ['203.0.113.71'], session_count: 2, distinct_weeks: 1, distinct_days: 1, first_seen: isoAgo(40), last_seen: isoAgo(40), sites: ['relay'], top_paths: [], lead_cnt: 0, kakao_cnt: 0, price_views: 0 },
              // [B4] 같은 fp_b4_mix에 cid_real_b4 + cid_synth_b4 공존 (session_count 3 -> 2, cid_synth_b4만 제거)
              { cluster_key: 'fp:fp_b4_mix', device_fp: 'fp_b4_mix', ips: ['203.0.113.74'], session_count: 3, distinct_weeks: 1, distinct_days: 2, first_seen: isoAgo(2), last_seen: isoAgo(1), sites: ['homepage'], top_paths: ['/price.php'], clarity_ids: ['cid_real_b4', 'cid_synth_b4'], clarity_ip_map: { cid_real_b4: ['203.0.113.74'], cid_synth_b4: ['203.0.113.74'] }, lead_cnt: 0, kakao_cnt: 0, price_views: 1 },
            ],
            error: null,
          };
        }
        if (fn === 'search_traffic_by_query') {
          const q = String((args && args.p_query) || '').trim();
          if (q === 's_shared_sid' || q === '203.0.113.7') {
            return {
              data: [
                { ip: '203.0.113.72', session_id: 's_shared_sid', device_fp: 'fp_synth72', site_ko: '중계링크', last_seen: isoAgo(8), visit_count: 1, stay_sec: 0, clarity_ids: [], total_matches: 2 },
                { ip: '203.0.113.73', session_id: 's_shared_sid', device_fp: 'fp_real73', site_ko: '공식 홈', last_seen: isoAgo(10), visit_count: 1, stay_sec: 45, clarity_ids: [], total_matches: 2 },
              ],
              error: null,
            };
          }
          if (q === 'cid_b3_hit') {
            // [B3] 50건의 channel_preview가 RPC 50건 상한을 채움 (total_matches: 51)
            return {
              data: b3Prev50.map(r => ({
                ip: r.ip, session_id: r.session_id, device_fp: 'fp_b3_prev',
                site_ko: '중계링크', last_seen: r.created_at, visit_count: 1, stay_sec: 0,
                clarity_ids: ['cid_b3_hit'], total_matches: 51,
              })),
              error: null,
            };
          }
          // cid_synth_b4 검색 시 합성 행 1건만 있거나 0건
          if (q === 'cid_synth_b4') {
            return {
              data: [
                { ip: '203.0.113.74', session_id: 's_b4_s1', device_fp: 'fp_b4_mix', site_ko: '중계링크', last_seen: isoAgo(1), visit_count: 1, stay_sec: 0, clarity_ids: ['cid_synth_b4'], total_matches: 1 },
              ],
              error: null,
            };
          }
          return { data: [], error: null };
        }
        return { data: [], error: null };
      },
    },
  };

  vm.createContext(rtCtxR4);
  vm.runInContext(`${escLine}\n${html.slice(rtStart, rtEnd)}`, rtCtxR4);
  await rtCtxR4.renderTraffic({ innerHTML: '' });

  // [4차:B1] 페이지네이션이 2,000건 넘어 3페이지(2999)까지 조회해 40일 전 합성 행을 장기 표에서 제거
  assert.ok(exclMaxRangeEnd >= 2999, `expected paginated fetch beyond 2000, got ${exclMaxRangeEnd}`);
  const initHtml = rtEls.get('trafficTablesWrap').innerHTML;
  const initLt = initHtml.slice(initHtml.indexOf('🔭 장기·주기 정찰 추적'), initHtml.indexOf('채널별 요약'));
  assert.doesNotMatch(initLt, /203\.0\.113\.71|fp_40d_synth/);
  assert.match(initLt, /203\.0\.113\.74|fp_b4_mix/);
  assert.match(initLt, /cid_real_b4/);
  assert.doesNotMatch(initLt, /cid_synth_b4/);

  // [4차:B2] 같은 session_id지만 IP·FP가 다른 10일 전 정상 행(203.0.113.73) 보존 확인
  rtCtxR4.onTrafficSearchInput('s_shared_sid');
  await rtCtxR4.runTrafficServerSearch();
  let srvHtml = rtEls.get('trafficTablesWrap').innerHTML;
  let srvSec = srvHtml.slice(0, srvHtml.indexOf('data-tr-sec="ban"'));
  assert.match(srvSec, /203\.0\.113\.73/);
  assert.doesNotMatch(srvSec, /203\.0\.113\.72/);
  assert.match(srvSec, /일치 1건/);

  // [4차:B3] 50건 preview로 잘린 RPC 한도를 365일 폴백으로 복구해 51번째 정상 행(198.51.100.81) 표시 (일치 1건)
  rtCtxR4.onTrafficSearchInput('cid_b3_hit');
  await rtCtxR4.runTrafficServerSearch();
  srvHtml = rtEls.get('trafficTablesWrap').innerHTML;
  srvSec = srvHtml.slice(0, srvHtml.indexOf('data-tr-sec="ban"'));
  assert.match(srvSec, /198\.51\.100\.81/);
  assert.doesNotMatch(srvSec, /198\.51\.100\.80|fp_b3_prev/);
  assert.match(srvSec, /일치 1건/);

  // [4차:B4] 합성 전용 Clarity ID(cid_synth_b4) 검색 시 서버 표·장기 표 모두 0건
  rtCtxR4.onTrafficSearchInput('cid_synth_b4');
  await rtCtxR4.runTrafficServerSearch();
  srvHtml = rtEls.get('trafficTablesWrap').innerHTML;
  srvSec = srvHtml.slice(0, srvHtml.indexOf('data-tr-sec="ban"'));
  const ltAfterB4 = srvHtml.slice(srvHtml.indexOf('🔭 장기·주기 정찰 추적'), srvHtml.indexOf('채널별 요약'));
  assert.doesNotMatch(srvSec, /203\.0\.113\.74/);
  assert.match(srvSec, /일치하는 방문이 없습니다/);
  assert.doesNotMatch(ltAfterB4, /203\.0\.113\.74|fp_b4_mix/);
});

test('신규 P0: 면제부(+1) 3종 한글 경고 딱지·유입 13종 쉬운 한글·7일 고밀도 설정 왕복 검증', () => {
  const ctx = makeSandbox({ window: {} });
  const exHtml = ctx.jevWatchExemptionBadgesHtml({
    exemption_reasons: ['landing_ad', 'foreign_lang_device', 'search_direct_info'],
  });
  assert.match(exHtml, /면제부 적용 · 광고랜딩/);
  assert.match(exHtml, /면제부 적용 · 외국어기기/);
  assert.match(exHtml, /면제부 적용 · 검색유입/);

  assert.equal(ctx.jevKoSrcWord('nplace'), '네이버 지도');
  assert.equal(ctx.jevKoSrcWord('direct'), '직접 접속');
  assert.equal(ctx.jevKoInflowChannel('naver_search'), '네이버 검색');
  assert.equal(ctx.jevKoInflowChannel('naver_map'), '네이버 지도');
  assert.equal(ctx.jevKoInflowChannel('naver_cafe'), '네이버 카페');
  assert.equal(ctx.jevKoInflowChannel('naver_blog'), '네이버 블로그');
  assert.equal(ctx.jevKoInflowChannel('naver_blog_cafe'), '네이버 블로그·카페');
  assert.equal(ctx.jevKoInflowChannel('tistory'), '티스토리');
  assert.equal(ctx.jevKoInflowChannel('google_search'), '구글 검색');
  assert.equal(ctx.jevKoInflowChannel('daum_search'), '다음 검색');
  assert.equal(ctx.jevKoInflowChannel('bing_search'), '빙 검색');
  assert.equal(ctx.jevKoInflowChannel('ai_search'), 'AI 추천');
  assert.equal(ctx.jevKoInflowChannel('paid_google'), '구글 유료광고');
  assert.equal(ctx.jevKoInflowChannel('paid_naver'), '네이버 유료광고');
  assert.equal(ctx.jevKoInflowChannel('daangn'), '당근마켓');
  assert.equal(ctx.jevKoInflowChannel('sns'), 'SNS');
  assert.equal(ctx.jevKoInflowChannel('tistory_relay'), '티스토리·중계');
  assert.equal(ctx.jevKoInflowChannel('direct'), '직접 접속');

  const ex8Html = ctx.jevWatchExemptionBadgesHtml({
    exemption_reasons: ['landing_implant_ad', 'landing_ortho_ad', 'ai_search', 'daangn', 'naver_cafe', 'tistory', 'foreign_lang_device', 'sns'],
  });
  for (const label of ['임플란트 랜딩', '교정 랜딩', 'AI추천', '당근마켓', '네이버 카페', '티스토리', '외국어기기', 'SNS']) {
    assert.ok(ex8Html.includes(label), `missing exemption badge label: ${label}`);
  }

  // 원장 전용 방문자관제 사용법 데이터·렌더·권한 가드 검증
  const ug = vm.runInContext('TRAFFIC_USAGE_GUIDE_DATA', ctx);
  assert.equal(ug.inflow_channels.filter(x => x.exempt).length, 8);
  assert.equal(ug.inflow_channels.filter(x => !x.exempt).length, 8);
  assert.equal(ug.fingerprint_catalog.length, 19);
  assert.match(ctx.trafficUsageGuideBodyHtml('inflow_o', ''), /네이버 카페/);
  assert.doesNotMatch(ctx.trafficUsageGuideBodyHtml('inflow_o', ''), /네이버 블로그<\/b>/);
  assert.match(ctx.trafficUsageGuideBodyHtml('inflow_x', ''), /네이버 블로그/);
  assert.match(ctx.trafficUsageGuideBodyHtml('fp', 'fp4_strict'), /초정밀 기기지문/);
  const staffCtx = makeSandbox({ ME: { role: 'staff' }, trafficCanView: () => false, document: { getElementById: () => { throw new Error('must not touch DOM for staff'); } } });
  staffCtx.openTrafficUsageGuideModal();
  const mgrCtx = makeSandbox({ ME: { role: 'manager' }, trafficCanView: () => false, document: { getElementById: () => { throw new Error('must not touch DOM for manager'); } } });
  mgrCtx.openTrafficUsageGuideModal();

  assert.match(ctx.trafficChannelBadgeHtml('homepage', 'place'), /네이버 지도/);
  assert.match(ctx.trafficChannelBadgeHtml('homepage', 'nplace'), /네이버 지도/);
  assert.equal(ctx.trafficNormalizeSrc('nplace'), 'place');
  assert.deepEqual({ ...ctx.jevWatchSectionMeta('landing_relay') }, { label: '중계 링크 랜딩', sens: false });
  assert.match(ctx.jevWatchRuleLabel('7d_3days_high_density'), /하루 2회/);

  const roHtml = ctx.jevWatchReviewOnlyBadgesHtml({
    channel_srcs: ['nplace', 'direct'],
    revisit_statuses: [{ status: 'present', recovered_from: 'http_cache_etag' }],
    fp4_stricts: ['fp4s_' + 'a'.repeat(32)],
  });
  assert.match(roHtml, /네이버 지도/);
  assert.match(roHtml, /직접 접속/);
  assert.match(roHtml, /초정밀 기기지문/);
  assert.match(roHtml, /브라우저 캐시/);
  assert.doesNotMatch(roHtml, /\bnplace\b|\bdirect\b|\bfp4_strict\b|ETag:|review_only/);

  const cfg = ctx.jevWatchConfig({ 'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: true, days_7d_min_visits_per_day: 3, days_7d_require_sensitive: true } }) });
  assert.equal(cfg.auto_ban.days_7d_min_visits_per_day, 3);
  assert.equal(cfg.auto_ban.days_7d_require_sensitive, true);
  const val = ctx.jevWatchValidateConfig(cfg);
  assert.equal(val.ok, true);
  assert.equal(val.config.auto_ban.days_7d_min_visits_per_day, 3);
  assert.equal(val.config.auto_ban.days_7d_require_sensitive, true);

  const repHtml = ctx.jevWatchPanelHtml({
    report: {
      generated_at: '2026-12-29T01:00:00+09:00',
      summary: { total_clusters: 1, candidates: 1, immediate_count: 0, digest_count: 1, dropped_count: 0 },
      items: [{
        cluster_id: 'ip:203.0.113.99', action: 'daily_digest', ip: '203.0.113.99', ips: ['203.0.113.99'],
        cities: ['Asan'], country: 'KR', device_type: 'mobile', isp_type: 'kr_mobile_carrier',
        first_inflow_channel: 'naver_search', first_ref_host: 'm.search.naver.com', browser_lang: 'ko-KR',
        exemption_applied: true, exemption_reasons: ['search_direct_info'],
        exemption_labels_ko: ['면제부 적용 · 검색유입'],
        visits_30d: 3, section_count: 1, total_dwell_sec: 40,
      }],
    },
    config: cfg,
    isOwner: true,
  });
  assert.match(repHtml, /면제부 적용 · 검색유입/);
  assert.match(repHtml, /네이버 검색/);
});

test('T4 3차 v3: ban_archive 출처 매핑·캘린더 위험경고 필터·메인 이유/6종확률/세부접기·기본설정·사용법 동기화', () => {
  const ctx = makeSandbox({
    window: { _trafficCalState: { month: '2026-12', start: '2026-12-28', end: '2026-12-28', mode: 'warn', query: '', expandedIp: '', dayCounts: {}, dayIps: {}, dayBlockedIps: {}, dayHome403: {}, loadedHome403Months: {}, loadingHome403Months: {}, loadedMonths: { '2026-12': true }, loadingMonths: {}, allRows: [], allKey: '', allLoading: false, allError: '' } },
    ME: { role: 'owner' },
    SETTINGS: {},
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficNet6Of: () => '',
  });

  // 1) jevWatchSourceLabel: 89건 미확인 원인 매핑 전부 해결
  assert.equal(ctx.jevWatchSourceLabel('manual_owner_strong'), '원장 강력차단 (IP)');
  assert.equal(ctx.jevWatchSourceLabel('manual_owner_strong_vid'), '원장 강력차단 (브라우저)');
  assert.equal(ctx.jevWatchSourceLabel('manual_owner_strong_fp2'), '원장 강력차단 (정밀지문 v2)');
  assert.equal(ctx.jevWatchSourceLabel('manual_owner_strong_fp3'), '원장 강력차단 (정밀지문 v3)');
  assert.equal(ctx.jevWatchSourceLabel('andong_jev_plan_a'), '안동 즉시 차단 (A안)');
  assert.equal(ctx.jevWatchSourceLabel('kr_vpn_instant'), '자동 차단 (한국어 VPN 즉시)');
  assert.equal(ctx.jevWatchSourceLabel('andong_unconditional'), '자동 차단 (안동 무조건)');
  assert.equal(ctx.jevWatchSourceLabel('ctrl_3strike'), '자동 차단 (Ctrl 3진 아웃)');
  assert.equal(ctx.jevWatchSourceLabel('fp4_strict_reban'), '자동 재차단 (초정밀 지문 일치)');
  assert.equal(ctx.jevWatchSourceLabel('cookie_recovery_reban'), '자동 재차단 (브라우저 표식 복구)');
  assert.notEqual(ctx.jevWatchSourceLabel(null, { memo: '원장 핵심9건 차단(2026-12-24)' }), '차단 출처 미확인');
  assert.notEqual(ctx.jevWatchSourceLabel('', { memo: '날짜조회 차단 (2026-12-20)' }), '차단 출처 미확인');
  assert.notEqual(ctx.jevWatchSourceLabel(undefined, { memo: '원장 12-18 지시 영구 차단' }), '차단 출처 미확인');

  // 2) 기본 설정 days_7d_require_sensitive === false
  const defCfg = vm.runInContext('JEV_WATCH_DEFAULT_CONFIG', ctx);
  assert.equal(defCfg.auto_ban.days_7d_require_sensitive, false);
  const parsedDefault = ctx.jevWatchConfig({});
  assert.equal(parsedDefault.auto_ban.days_7d_require_sensitive, false);
  const panelDefaultHtml = ctx.jevWatchPanelHtml({ report: null, config: parsedDefault, isOwner: true });
  assert.match(panelDefaultHtml, /id="jevWatchAbReqSens"\s*>/);

  // 3) 캘린더 날짜별 ⚠️ 경고 N 배지 + warn 클릭 필터 + 메인 이유/6종 확률/세부 근거 접기
  const v3Rep = {
    generated_at: '2026-12-29T03:00:00+09:00',
    summary: { total_clusters: 2, candidates: 2, immediate_count: 1, digest_count: 1, warning_count: 1, dropped_count: 0 },
    items: [
      {
        cluster_id: 'ip:203.0.113.55', action: 'immediate_alert', ip: '203.0.113.55', ips: ['203.0.113.55'],
        cities: ['Busan'], country: 'KR', device_type: 'mobile',
        visit_dates: ['2026-12-28'], last_seen: '2026-12-28T10:00:00+09:00',
        visits_30d: 2, section_count: 2, total_dwell_sec: 80,
        primary_reason: '⚠️ Ctrl 단축키 2회 경고',
        warning_risk: true, warning_badges: ['⚠️ 단축키 경고 (Ctrl 2회 [c,+])', '📍 외지 접속 참고 · 부산'],
        ctrl_count: 2, ctrl_keys: ['c', '+'],
        fits: 0.81, hunter_prob: 0.74, deep_recon_prob: 0.52, local_patient_prob: 0.19, intensity: 2.1,
        suspect_type: 'hostile_reporter_or_ex_staff',
        suspect_type_probs: { hostile_reporter_or_ex_staff: 0.68, organic_competitor_spy: 0.22, periodic_monitor: 0.10 },
        llm_advice: '203.0.113.55 부산 모바일 <script>alert(1)</script> 요약임.',
        llm_advice_source: 'gemini-2.5-flash',
      },
      {
        cluster_id: 'ip:203.0.113.66', action: 'daily_digest', ip: '203.0.113.66', ips: ['203.0.113.66'],
        cities: ['Asan'], country: 'KR', device_type: 'desktop',
        visit_dates: ['2026-12-28'], last_seen: '2026-12-28T11:00:00+09:00',
        visits_30d: 2, section_count: 1, total_dwell_sec: 40,
        warning_risk: false, warning_badges: [],
      },
    ],
  };
  const calHtml = ctx.trafficCalCardHtml({ report: v3Rep, isOwner: true, labelMap: new Map() });
  assert.match(calHtml, /⚠️ 경고 1/);
  assert.match(calHtml, /⚠️ 위험경고 \(1\)/);
  assert.match(calHtml, /trafficCalSetMode\('warn'\)/);
  assert.match(calHtml, /203\.0\.113\.55/);
  assert.doesNotMatch(calHtml, /203\.0\.113\.66/);
  assert.doesNotMatch(calHtml, /<script>alert\(1\)<\/script>/);

  const repHtmlV3 = ctx.jevWatchPanelHtml({ report: v3Rep, config: parsedDefault, isOwner: true });
  assert.match(repHtmlV3, /⚠️ 위험경고 1건/);
  assert.match(repHtmlV3, /⚠️ Ctrl 단축키 2회 경고/);
  assert.match(repHtmlV3, /종합의심 81%/);
  assert.match(repHtmlV3, /신고채증 74%/);
  assert.match(repHtmlV3, /넓은정탐 52%/);
  assert.match(repHtmlV3, /동네환자 19%/);
  assert.match(repHtmlV3, /신고형 68%/);
  assert.match(repHtmlV3, /경쟁형 22%/);
  assert.match(repHtmlV3, /주기형 10%/);
  assert.match(repHtmlV3, /<details/);
  assert.match(repHtmlV3, /세부 근거 접기·펼치기/);
  assert.doesNotMatch(repHtmlV3, /🩺 의료진·수가 집중/);

  // 4) 원장 사용법 모달 v3 규칙 동기화 확인
  const ug = vm.runInContext('TRAFFIC_USAGE_GUIDE_DATA', ctx);
  assert.match(JSON.stringify(ug.principles), /days_7d_require_sensitive=false/);
  assert.match(JSON.stringify(ug.changelog), /T4 3차 v3 통합 완료/);

  // 5) Sol R1/R2 [N2/N4]: andong_legacy_skip 배지 문구 범위 정확화
  const skipBadgeHtml = ctx.jevWatchWarningBadgesHtml({ andong_legacy_skip: true, warning_badges: [] });
  assert.match(skipBadgeHtml, /안동 기존 예외\(안동 지역 규칙 제외\)/);
});

test('T4 검색어 표시·연동: 255자 절단 복구·n_query 우선·카드/상세/차단이력/달력/설명서 칩 표시', () => {
  const ctx = makeSandbox({
    window: {
      _jevWatchFilter: 'all',
      _jevWatchSort: 'recent',
      _jevWatchMkState: {
        days: 7,
        sessionsByDays: {
          7: [{
            mk_id: 'mk-search-1',
            ip: '1.214.242.74',
            legacy_vid: 'v_kw1',
            last_dt: '2026-12-23 08:36:10',
            first_dt: '2026-12-23 08:35:00',
            events: 5,
            channel: 'paid_search',
            entry_path: '/doctor.php',
            doc_ref: 'https://pcmap.place.naver.com/hospital/1234/home?n_query=%EC%8B%A0%EC%B0%BD%EC%B9%98%EA%B3%BC&searchText=%EC%8B%A0%EC%B0%BD%2',
            click_ids: { n_media: '27758', utm_term: '아산정플란트치과' },
            top_clicks: [],
          }],
          90: [{
            mk_id: 'mk-search-1',
            ip: '1.214.242.74',
            legacy_vid: 'v_kw1',
            last_dt: '2026-12-23 08:36:10',
            first_dt: '2026-12-23 08:35:00',
            events: 5,
            channel: 'paid_search',
            entry_path: '/doctor.php',
            doc_ref: 'https://pcmap.place.naver.com/hospital/1234/home?n_query=%EC%8B%A0%EC%B0%BD%EC%B9%98%EA%B3%BC&searchText=%EC%8B%A0%EC%B0%BD%2',
            click_ids: { n_media: '27758' },
            top_clicks: [],
          }],
        },
        selectedRowKey: 'ip:1.214.242.74',
        selectedMkIdByRow: {},
        evById: {},
        evBusy: {},
        errDays: {},
        loadingDays: {},
        fetchedAt: { 7: Date.now() },
      },
      _trafficCalState: {
        month: '2026-12', start: '2026-12-23', end: '2026-12-23', mode: 'all', query: '', expandedIp: '',
        dayCounts: { '2026-12-23': 1 }, dayIps: {}, dayBlockedIps: {}, dayHome403: {},
        loadedHome403Months: {}, loadingHome403Months: {}, loadedMonths: { '2026-12': true }, loadingMonths: {},
        allRows: [], allKey: '2026-12-23_2026-12-23', allLoading: false, allError: '',
      },
    },
    ME: { role: 'owner' },
    SETTINGS: {},
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficNet6Of: () => '',
  });

  // 1) 실측 255자 절단(searchText=%2) + n_query 우선 선택 + 브랜드 구분
  const r1 = ctx.jevWatchExtractSearchKeywords({
    urls: ['https://pcmap.place.naver.com/hospital/1/home?n_query=%EC%8B%A0%EC%B0%BD%EC%B9%98%EA%B3%BC&searchText=%EC%8B%A0%EC%B0%BD%2'],
  });
  assert.equal(r1.keyword_kind, 'general_local');
  assert.deepEqual(Array.from(r1.keywords), ['신창치과']);

  const r2 = ctx.jevWatchExtractSearchKeywords({
    urls: ['https://pcmap.place.naver.com/hospital/list?searchText=%EC%8B%A0%EC%B0%BD%EC%B9'],
  });
  assert.deepEqual(Array.from(r2.keywords), ['신창']);
  assert.ok(!r2.keywords[0].includes('\ufffd'));

  const r3 = ctx.jevWatchExtractSearchKeywords({
    urls: ['https://lp.jung-plant.com/?utm_term=%EC%95%84%EC%82%B0%EC%A0%95%ED%94%8C%EB%9E%80%ED%8A%B8%EC%B9%98%EA%B3%BC'],
  });
  assert.equal(r3.keyword_kind, 'brand_direct');
  assert.deepEqual(Array.from(r3.keywords), ['아산정플란트치과']);

  const rHidden = ctx.jevWatchExtractSearchKeywords({
    mkstatSessions: [{ doc_ref: 'https://search.naver.com/', referer: 'https://www.google.com/', entry_path: '/' }],
  });
  assert.equal(rHidden.keyword_kind, 'none');
  assert.equal(rHidden.keywords.length, 0);

  // 2) 의심 감시 카드·상세 이력 패널에 검색어 칩 표시
  const repHtml = ctx.jevWatchPanelHtml({
    report: {
      generated_at: '2026-12-29T04:40:00+09:00',
      summary: { total_clusters: 1, candidates: 1, immediate_count: 0, digest_count: 1, dropped_count: 0 },
      items: [{
        cluster_id: 'ip:1.214.242.74', action: 'daily_digest', ip: '1.214.242.74', ips: ['1.214.242.74'],
        vids: ['v_kw1'], cities: ['Asan'], country: 'KR', device_type: 'desktop',
        last_seen: '2026-12-23T08:36:10+09:00', visits_30d: 1, section_count: 1, total_dwell_sec: 60,
      }],
    },
    config: ctx.jevWatchConfig({}),
    isOwner: true,
    mkFeed: ctx.window._jevWatchMkState,
  });
  assert.match(repHtml, /🟢 검색어: 신창치과 \(일반 검색\)/);
  assert.match(repHtml, /🔎 검색어: 아산정플란트치과 \(병원명 직접\)/);

  // 3) 차단 목록 상세 이력 타임라인(landing_events 기반) 검색어 칩 표시
  const grouped = ctx.banGroupLandingRowsToVisits([{
    session_id: 's1', created_at: '2026-12-23T00:00:00Z', country: 'KR', city: 'Asan',
    user_agent: 'Mozilla/5.0', ad: 'homepage', event_type: 'page_view',
    detail: { doc_ref: 'https://pcmap.place.naver.com/?searchText=%EC%95%84%EC%82%B0+%EC%B9%98%EA%B3%BC' },
    stay_sec: 30, click_ids: { n_query: '아산 치과' },
  }]);
  const drawerHtml = ctx.banHistoryDrawerHtml({
    ip: '1.214.242.74',
    snapshot: { search_keywords: ['아산정플란트'], visits_30d: 2, total_dwell_sec: 30 },
    visits: grouped,
    loading: false,
    error: '',
    isOwner: true,
  });
  assert.match(drawerHtml, /🔎 검색어: 아산정플란트 \(병원명 직접\)/);
  assert.match(drawerHtml, /🟢 검색어: 아산 치과 \(일반 검색\)/);

  // 4) 달력 mkstat 원시 세션 병합 화면 검색어 칩 표시
  const calHtml = ctx.trafficCalResultsBodyHtml({ report: { items: [] }, labelMap: new Map(), isOwner: true });
  assert.match(calHtml, /🟢 검색어: 신창치과 \(일반 검색\)/);

  // 5) 용어·사용설명서 및 원장 전용 사용법 모달 동기화 확인
  assert.match(ctx.trafficGuideBodyHtml('검색어'), /PC 네이버 지도\(searchText\)/);
  assert.match(ctx.trafficGuideBodyHtml('검색어'), /네이버·구글·다음 일반 검색/);
  assert.match(ctx.trafficUsageGuideBodyHtml('all', 'searchText'), /포털 정책상 검색어를 숨깁니다/);
  const ug = vm.runInContext('TRAFFIC_USAGE_GUIDE_DATA', ctx);
  assert.equal(ug.inflow_channels.filter(x => x.exempt).length, 8);
  assert.equal(ug.inflow_channels.filter(x => !x.exempt).length, 8);
  assert.equal(ug.fingerprint_catalog.length, 19);
});

test('Sol R3 회귀(B10~B12): 자동차단 엄격 불리언 파싱·Clarity 프로젝트 격리·최신 모바일 기기/통신망 표시', async () => {
  // B10: "false"/"0"/"no"/"off" 문자열 입력 시 읽기·검증·체크박스·저장 모두 enabled:false 유지
  for (const falsy of ['false', 'FALSE', '0', 'no', 'off', '', false, 0, null]) {
    const ctxB10 = makeSandbox({ window: {}, SETTINGS: { 'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: falsy } }) } });
    const cfg = ctxB10.jevWatchConfig(ctxB10.SETTINGS);
    assert.equal(cfg.auto_ban.enabled, false, `jevWatchConfig should parse ${JSON.stringify(falsy)} as false`);
    const v = ctxB10.jevWatchValidateConfig({ ...cfg, auto_ban: { ...cfg.auto_ban, enabled: falsy } });
    assert.equal(v.ok, true);
    assert.equal(v.config.auto_ban.enabled, false, `jevWatchValidateConfig should parse ${JSON.stringify(falsy)} as false`);
    const panelHtml = ctxB10.jevWatchPanelHtml({ report: null, config: cfg, isOwner: true });
    assert.doesNotMatch(panelHtml, /id="jevWatchAutoBanOn"[^>]*checked/, `checkbox must be unchecked for ${JSON.stringify(falsy)}`);
  }
  const trueCfgCtx = makeSandbox({ window: {} });
  assert.equal(trueCfgCtx.jevWatchConfig({ 'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: 'true' } }) }).auto_ban.enabled, true);
  assert.equal(trueCfgCtx.jevWatchConfig({ 'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: true } }) }).auto_ban.enabled, true);
  assert.equal(trueCfgCtx.jevWatchConfig({ 'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: 1 } }) }).auto_ban.enabled, true);

  let savedCfgRaw = null;
  const strFalseRaw = JSON.stringify({ version: 1, auto_ban: { enabled: 'false' } });
  const saveCtx = makeSandbox({
    window: { _jevWatchConfigLoadedExists: true, _jevWatchConfigLoadedRaw: strFalseRaw },
    ME: { role: 'owner' },
    SETTINGS: { 'visitor_watch.config': strFalseRaw },
    setStatus() {},
    document: { querySelector: () => null },
    sb: {
      from() {
        return {
          select() { return this; },
          eq() { return this; },
          limit() { return Promise.resolve({ data: [{ key: 'visitor_watch.config', value: strFalseRaw }], error: null }); },
          update(row) { savedCfgRaw = row.value; return { eq() { return { eq() { return { select() { return Promise.resolve({ data: [{ key: 'visitor_watch.config' }], error: null }); } }; } }; } }; },
        };
      },
    },
  });
  const fakeHost = {
    querySelectorAll: (sel) => (sel === '#jevWatchRegionRows [data-jw-row]' ? [{
      getAttribute: (k) => (k === 'data-jw-id' ? 'asan' : null),
      querySelector: (s) => ({ '.jw-reg-on': { checked: true }, '.jw-reg-ko': { value: '아산시' }, '.jw-reg-aliases': { value: '아산, asan' } }[s] || null),
    }] : []),
    querySelector: (sel) => (sel === '#jevWatchSaveMsg' ? { textContent: '' } : null),
  };
  await saveCtx.saveJevWatchConfig(fakeHost);
  assert.ok(savedCfgRaw, 'saveJevWatchConfig should write config');
  assert.equal(JSON.parse(savedCfgRaw).auto_ban.enabled, false);
  // Also test checked:false DOM checkbox path and string "false" base when checkbox absent
  let savedCfgRaw2 = null;
  const saveCtx2 = makeSandbox({
    window: { _jevWatchConfigLoadedExists: true, _jevWatchConfigLoadedRaw: strFalseRaw },
    ME: { role: 'owner' },
    SETTINGS: { 'visitor_watch.config': strFalseRaw },
    setStatus() {},
    document: { querySelector: () => null },
    sb: {
      from() {
        return {
          select() { return this; },
          eq() { return this; },
          limit() { return Promise.resolve({ data: [{ key: 'visitor_watch.config', value: strFalseRaw }], error: null }); },
          update(row) { savedCfgRaw2 = row.value; return { eq() { return { eq() { return { select() { return Promise.resolve({ data: [{ key: 'visitor_watch.config' }], error: null }); } }; } }; } }; },
        };
      },
    },
  });
  const fakeHostChecked = {
    querySelectorAll: fakeHost.querySelectorAll,
    querySelector: (sel) => {
      if (sel === '#jevWatchAutoBanOn') return { checked: false };
      if (sel === '#jevWatchSaveMsg') return { textContent: '' };
      return null;
    },
  };
  await saveCtx2.saveJevWatchConfig(fakeHostChecked);
  assert.ok(savedCfgRaw2, 'saveJevWatchConfig (checkbox path) should write config');
  assert.equal(JSON.parse(savedCfgRaw2).auto_ban.enabled, false);

  // B11: 같은 과거 IP에서 homepage와 landing의 clarity_id 문자열이 같아도 랜딩 방문 1회·25초만 포함
  const ctxB11 = makeSandbox({ window: {} });
  const relB11 = ctxB11.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.250',
      last_seen: '2026-12-29T04:00:00Z',
      clarity_id: 'dup_cid_99',
      clarity_player_url: 'https://clarity.microsoft.com/player/ztdr9m0tp8/dup_cid_99/sess_lp',
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['106.101.43.250'],
      matched_banned_details: [{
        ip: '106.101.43.250',
        source: 'auto_ban',
        banned_at: '2026-12-28T00:00:00Z',
        after_ban: true,
        matched_by: ['clarity_id'],
        matched_keys: { vids: [], fp2s: [], fp3s: [], clarity_ids: ['dup_cid_99'] },
      }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.250|2026-12-28T00:00:00Z': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.250', session_id: 'hp_s1', created_at: '2026-12-27T01:00:00Z', ad: 'homepage', event_type: 'page_view', stay_sec: 10, detail: { site: 'homepage', clarity_id: 'dup_cid_99', path: '/' } },
          { ip: '106.101.43.250', session_id: 'lp_s1', created_at: '2026-12-27T03:00:00Z', ad: 'landing', event_type: 'page_view', stay_sec: 25, detail: { site: 'landing', clarity_id: 'dup_cid_99', path: '/implant' } },
        ],
      },
    },
  });
  assert.equal(relB11.priors[0].prior_visits_30d, 1);
  assert.equal(relB11.priors[0].prior_dwell_sec, 25);

  // B12: hr.html 표·상세·재접속 요약이 device_type/isp_type 대신 last_device_type/last_isp_type 우선 표시
  const ctxB12 = makeSandbox({ window: {} });
  const mixedItem = {
    cluster_id: 'ip:211.10.70.1',
    action: 'immediate_alert',
    ip: '223.39.10.2',
    ips: ['223.39.10.2', '211.10.70.1'],
    vids: ['v_b12'],
    cities: ['Asan'],
    country: 'KR',
    device_type: 'desktop',
    isp_type: 'kr_wired_broadband',
    last_device_type: 'mobile',
    last_isp_type: 'kr_mobile_carrier',
    last_is_mobile: true,
    traffic_source: 'organic',
    last_seen: '2026-12-29T04:00:00Z',
    visits_30d: 4,
    section_count: 2,
    total_dwell_sec: 50,
    banned_device_reentry: true,
    reentry_after_ban: true,
    matched_banned_ips: ['106.101.43.250'],
    matched_banned_details: [{ ip: '106.101.43.250', source: 'auto_ban', banned_at: '2026-12-28T00:00:00Z', after_ban: true }],
  };
  const b12Panel = ctxB12.jevWatchPanelHtml({
    report: { generated_at: '2026-12-29T05:00:00+09:00', summary: { total_clusters: 1, candidates: 1, immediate_count: 1, digest_count: 0, dropped_count: 0 }, items: [mixedItem] },
    config: ctxB12.jevWatchConfig({}),
    isOwner: true,
  });
  assert.match(b12Panel, /모바일/);
  assert.match(b12Panel, /모바일 통신사|국내 모바일/);
  assert.doesNotMatch(b12Panel, /223\.39\.10\.2[\s\S]{0,400}유선 인터넷/);
  const b12Rel = ctxB12.jevWatchBuildReentryRelation({ item: mixedItem, labelMap: new Map(), settings: {}, mkFeed: {}, priorEventsCache: {} });
  assert.equal(b12Rel.step3.device, '모바일');
  assert.match(b12Rel.step3.isp, /모바일/);
});

test('Sol R4 회귀(B14·B17): 홈페이지 대표 URL이 있는 과거 리포트에서도 랜딩 프로젝트 격리 및 vid: 오차단 경고 필터 포함', () => {
  // B14: 과거 대표 녹화가 homepage(ztdrdbe1m8)여도 matched_keys.clarity_ids=['ztdr9m0tp8:dup_cid_99']면 랜딩 1회·25초만 유지하고 홈페이지 URL 제거
  const ctxB14 = makeSandbox({ window: {} });
  const relB14 = ctxB14.jevWatchBuildReentryRelation({
    item: {
      ip: '106.101.44.250',
      last_seen: '2026-12-29T04:00:00Z',
      clarity_id: 'dup_cid_99',
      clarity_player_url: 'https://clarity.microsoft.com/player/ztdr9m0tp8/dup_cid_99/sess_lp_cur',
      banned_device_reentry: true,
      reentry_after_ban: true,
      matched_banned_ips: ['106.101.43.250'],
      shared_clues: { vids: [], fp2s: [], fp3s: [], clarity_ids: ['ztdr9m0tp8:dup_cid_99'] },
      matched_banned_details: [{
        ip: '106.101.43.250',
        source: 'auto_ban',
        banned_at: '2026-12-28T00:00:00Z',
        after_ban: true,
        matched_by: ['clarity_id'],
        matched_keys: { vids: [], fp2s: [], fp3s: [], clarity_ids: ['ztdr9m0tp8:dup_cid_99'] },
        prior_clarity_id: 'dup_cid_99',
        prior_clarity_player_url: 'https://clarity.microsoft.com/player/ztdrdbe1m8/dup_cid_99/sess_hp_old',
        prior_visits_30d: 1,
        prior_dwell_sec: 25,
      }],
    },
    labelMap: new Map(),
    settings: {},
    mkFeed: {},
    priorEventsCache: {
      '106.101.43.250|2026-12-28T00:00:00Z': {
        status: 'ready',
        rows: [
          { ip: '106.101.43.250', session_id: 'hp_s1', created_at: '2026-12-27T01:00:00Z', ad: 'homepage', event_type: 'page_view', stay_sec: 10, detail: { site: 'homepage', clarity_id: 'dup_cid_99', path: '/' } },
          { ip: '106.101.43.250', session_id: 'lp_s1', created_at: '2026-12-27T03:00:00Z', ad: 'landing', event_type: 'page_view', stay_sec: 25, detail: { site: 'landing', clarity_id: 'dup_cid_99', path: '/implant' } },
        ],
      },
    },
  });
  assert.equal(relB14.priors[0].prior_visits_30d, 1);
  assert.equal(relB14.priors[0].prior_dwell_sec, 25);
  assert.equal(relB14.priors[0].prior_clarity_player_url, '');

  // B17: BAN 기록부 warn 필터·배지가 vid: 항목도 포함(단, fp2:/fp3:/fp:는 계속 제외)
  const ctxB17 = makeSandbox({ window: {}, TRAFFIC_BAN_FILTER: 'warn', TRAFFIC_LABELS_LOCKED: false });
  const warnHtml = ctxB17.banArchivePanelHtml({
    isOwner: true,
    labelMap: new Map([
      ['vid:v_mob_warn', { label: 'banned', memo: '모바일' }],
      ['fp2:fp2_abcdef12', { label: 'banned', memo: '지문' }],
    ]),
    settings: {
      'visitor_watch.ban_archive': JSON.stringify({
        items: [
          { key: 'vid:v_mob_warn', vid: 'v_mob_warn', ip: '', status: 'banned', false_ban_alert: true, false_ban_patient_prob: 0.88, device_type: 'mobile', isp_type: 'kr_mobile_carrier' },
          { key: 'fp2:fp2_abcdef12', fp2: 'fp2_abcdef12', ip: '', status: 'banned', false_ban_alert: true, false_ban_patient_prob: 0.90 },
        ],
      }),
    },
  });
  assert.match(warnHtml, /v_mob_warn/);
  assert.match(warnHtml, /동네환자 가능 88%/);
  assert.doesNotMatch(warnHtml, /fp2_abcdef12/);
});

test('Sol R1 B2/B4 회귀: 레거시 2026-12-16 IP 차단 가드(허브·SQL 4개 RPC) 및 visitor_ip_labels 직렬화 트리거', async () => {
  const LEGACY_IP = '2001:2d8:71b1:98df:2084:c48a:7515:c1ea';
  const LEGACY_IP_EXPANDED = '2001:02d8:71b1:98df:2084:c48a:7515:c1ea';
  const outerStart = html.indexOf('function trafficParseIpv6Groups(');
  const outerEnd = html.indexOf('async function setVisitorLabel(');
  assert.ok(outerStart > 0 && outerEnd > outerStart);
  const outerSlice = html.slice(outerStart, outerEnd);

  const alerts = [];
  const rpcCalls = [];
  const ctx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: 'stale',
    TRAFFIC_MY_IP: '1.2.3.4',
    TRAFFIC_LABEL_MAP: new Map(),
    TRAFFIC_LABEL_ROWS: [],
    alert: msg => alerts.push(String(msg)),
    confirm: () => true,
    prompt: (_t, d) => d || '메모',
    render: async () => {},
    trafficClinicProtectedLive: async () => ({ ok: true, protected: false }),
    trafficResolveStrongBanTargets: async () => ({ vid: { status: 'none' }, fp2: { status: 'none' }, fp3: { status: 'none' } }),
    trafficResolveCompanionVid: async () => ({ status: 'none', vid: '' }),
    sb: {
      from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
      rpc: async (name, args) => {
        rpcCalls.push({ name, args });
        return { data: { ok: false, reason: 'legacy_20261216_excluded' }, error: null };
      },
    },
  });
  vm.runInContext(outerSlice, ctx);

  await ctx.strongBanVisitor(LEGACY_IP, '', '테스트', {});
  await ctx.strongBanVisitor(LEGACY_IP_EXPANDED, '', '테스트', {});
  await ctx.banVisitorPermanently(LEGACY_IP, '', '테스트', {});
  await ctx.banVisitorPermanently(LEGACY_IP_EXPANDED, '', '테스트', {});
  assert.equal(rpcCalls.length, 0, '레거시 보호 IP는 RPC 호출 전에 허브에서 차단되어야 함');
  assert.equal(alerts.length, 4);
  for (const a of alerts) assert.match(a, /2026-12-16 레거시 보호 대상 IP/);

  // RPC가 legacy_20261216_excluded를 반환할 때도 한글 안내를 표시하는지 검증
  alerts.length = 0;
  await ctx.strongBanVisitor('203.0.113.99', '', '테스트', {});
  await ctx.banVisitorPermanently('203.0.113.99', '', '테스트', {});
  assert.equal(rpcCalls.length, 2);
  assert.match(alerts[0], /2026-12-16 레거시 보호 대상 IP로 강력차단에서 제외/);
  assert.match(alerts[1], /2026-12-16 레거시 보호 대상 IP로 차단에서 제외/);

  // 마이그레이션 SQL: 4개 차단 RPC 레거시 가드 + visitor_ip_labels 직렬화 트리거 확인
  const migSql = fs.readFileSync('db/visitor_watch_mobile_strong_ban_draft_20261229.sql', 'utf8');
  for (const fnName of [
    'visitor_mobile_strong_ban_atomic',
    'visitor_strong_ban_atomic',
    'visitor_auto_ban_atomic',
    'visitor_ban_atomic',
  ]) {
    const m = migSql.match(new RegExp(`create or replace function public\\.${fnName}\\([\\s\\S]*?\\$fn\\$;`));
    assert.ok(m, `${fnName} 정의가 마이그레이션 SQL에 있어야 함`);
    assert.match(m[0], /2001:2d8:71b1:98df:2084:c48a:7515:c1ea/);
    assert.match(m[0], /legacy_20261216_excluded/);
  }
  assert.match(migSql, /create or replace function public\._vw_labels_advisory_lock_trg\(\)/);
  assert.match(migSql, /perform pg_advisory_xact_lock\(hashtext\('visitor_watch_ban_lock'\)\);/);
  assert.match(migSql, /create trigger trg_vw_visitor_ip_labels_advisory_lock\s+before insert or update or delete on public\.visitor_ip_labels\s+for each statement\s+execute function public\._vw_labels_advisory_lock_trg\(\);/);

  // Sol R2 B6: visitor_ban_atomic auto_ban_exempt 거부 + visitor_strong_ban_atomic 수동 호출 기존 파생 라벨 보존 + 허브 안내 동기화
  const banAtomicMatch = migSql.match(/create or replace function public\.visitor_ban_atomic\([\s\S]*?\$fn\$;/);
  assert.ok(banAtomicMatch);
  assert.match(banAtomicMatch[0], /l\.key = any\(v_alias_keys\) and l\.label = 'auto_ban_exempt'/);
  assert.match(banAtomicMatch[0], /v_ip_exists and v_cur_ip_label = 'auto_ban_exempt'/);
  assert.match(banAtomicMatch[0], /'reason', 'auto_ban_exempt'/);

  const strongAtomicMatch = migSql.match(/create or replace function public\.visitor_strong_ban_atomic\([\s\S]*?\$fn\$;/);
  assert.ok(strongAtomicMatch);
  const manualGuardHits = strongAtomicMatch[0].match(/if found and \(v_eff_source = 'manual_owner_strong' or v_cur_label in \('clinic_ignore', 'auto_ban_exempt', 'banned'\)\) then/g) || [];
  assert.equal(manualGuardHits.length, 3, 'vid/fp2/fp3 3곳 모두 수동 호출 시 기존 파생 라벨 건너뜀 보존 필요');

  // 허브 banVisitorPermanently: auto_ban_exempt 사전 차단 및 RPC 응답 한글 안내 검증
  const exAlerts = [];
  const exRpcCalls = [];
  const exCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: 'stale',
    TRAFFIC_MY_IP: '1.2.3.4',
    TRAFFIC_LABEL_MAP: new Map(),
    TRAFFIC_LABEL_ROWS: [],
    alert: msg => exAlerts.push(String(msg)),
    confirm: () => true,
    prompt: (_t, d) => d || '메모',
    render: async () => {},
    trafficClinicProtectedLive: async () => ({ ok: true, protected: false }),
    trafficResolveStrongBanTargets: async () => ({ vid: { status: 'none' }, fp2: { status: 'none' }, fp3: { status: 'none' } }),
    trafficResolveCompanionVid: async () => ({ status: 'none', vid: '' }),
    sb: {
      from: () => ({
        select: () => ({
          eq: async (_c, k) => ({
            data: k === 'ip:203.0.113.77' ? [{ key: k, label: 'auto_ban_exempt' }] : [],
            error: null,
          }),
        }),
      }),
      rpc: async (name, args) => {
        exRpcCalls.push({ name, args });
        return { data: { ok: false, reason: 'auto_ban_exempt' }, error: null };
      },
    },
  });
  vm.runInContext(outerSlice, exCtx);
  await exCtx.banVisitorPermanently('203.0.113.77', '', '테스트', {});
  await exCtx.strongBanVisitor('203.0.113.77', '', '테스트', {});
  assert.equal(exRpcCalls.length, 0, '현재 라벨이 auto_ban_exempt면 RPC 호출 전에 허브에서 중단해야 함');
  assert.match(exAlerts[0], /복구\(자동 차단 제외\) 상태의 IP/);
  assert.match(exAlerts[1], /복구\(자동 차단 제외\) 상태의 IP/);

  exAlerts.length = 0;
  await exCtx.banVisitorPermanently('203.0.113.78', '', '테스트', {});
  assert.equal(exRpcCalls.length, 1);
  assert.equal(exRpcCalls[0].name, 'visitor_ban_atomic');
  assert.match(exAlerts[0], /복구\(자동 차단 제외\) 상태의 IP/);

  // 사용법 모달 문구: 모바일 404 폴백 없음(Fail-Closed) 반영 확인
  assert.doesNotMatch(html, /미적용 시 vid 단일 RPC 자동 폴백|404 시 vid 단일 RPC 폴백/);
  assert.match(html, /미배포 404 시 안전 중단\[Fail-Closed · 구 RPC 폴백 없음\]/);

  // Sol R3 B3 + R4 B2: 대소문자·탭/개행 포함 비표준 키 보호 조회 (5개 SQL 함수 전체 regexp_replace 통일 + hr.html)
  assert.match(banAtomicMatch[0], /where lower\(regexp_replace\(coalesce\(l\.key, ''\), '\^\\s\+\|\\s\+\$', '', 'g'\)\) = v_vid_key\s+order by case l\.label when 'clinic_ignore' then 0 when 'auto_ban_exempt' then 1 when 'banned' then 2 else 3 end\s+limit 1;/);
  const nonCommentSql = migSql.split('\n').filter(l => !l.trimStart().startsWith('--')).join('\n');
  assert.doesNotMatch(nonCommentSql, /btrim\((?:l\.)?key\)/, '모든 SQL 라벨 키 조회·정리는 btrim 대신 whitespace regexp_replace를 사용해야 함');
  assert.match(migSql, /create or replace function public\._vw_ip_is_clinic\(p_ip text\)/);

  // Sol R4 B1: 유선/모바일 RPC 다중 지문(landing_events 관측 + check_vids/check_fp2s/check_fp3s) 선재검증 확인
  const mobileAtomicMatch = migSql.match(/create or replace function public\.visitor_mobile_strong_ban_atomic\([\s\S]*?\$fn\$;/);
  assert.ok(mobileAtomicMatch);
  for (const fnBody of [strongAtomicMatch[0], mobileAtomicMatch[0]]) {
    assert.match(fnBody, /check_vids/);
    assert.match(fnBody, /check_fp2s/);
    assert.match(fnBody, /check_fp3s/);
    assert.match(fnBody, /unnest\(v_chk_fp2s\)/);
    assert.match(fnBody, /unnest\(v_chk_fp3s\)/);
  }

  const makeVidCaseCtx = (labelRows, clinicRows = []) => {
    const c = makeSandbox({
      ME: { role: 'owner' },
      fetchAllTrafficLabels: async () => ({ complete: true, data: clinicRows }),
      sb: {
        from: tbl => ({
          select: () => {
            if (tbl === 'landing_events') {
              return {
                eq: () => ({
                  limit: async () => ({
                    data: [{ ip: '203.0.113.55', session_id: 's1', event_type: 'page_view', detail: { vid: 'v_upper01' } }],
                    count: 1,
                    error: null,
                  }),
                }),
                filter: () => ({
                  limit: async () => ({
                    data: [{ ip: '203.0.113.55', session_id: 's1', event_type: 'page_view', detail: { vid: 'v_upper01' } }],
                    count: 1,
                    error: null,
                  }),
                }),
              };
            }
            if (tbl === 'visitor_ip_labels') {
              const allLbls = [...labelRows, ...clinicRows];
              return {
                filter: async (_col, op, pat) => {
                  assert.equal(op, 'imatch');
                  const re = new RegExp(pat, 'i');
                  return { data: allLbls.filter(r => re.test(r.key)), error: null };
                },
                eq: async (col, val) => ({ data: allLbls.filter(r => r[col] === val), error: null }),
              };
            }
            return {};
          },
        }),
      },
    });
    vm.runInContext(outerSlice, c);
    return c;
  };

  // 1) 대문자/공백 VID가 auto_ban_exempt(및 동시 watch 존재)일 때 보호 우선순위로 auto_ban_exempt 감지
  const ctxUpperExempt = makeVidCaseCtx([
    { key: 'vid:v_upper01', label: 'watch' },
    { key: ' VID:V_UPPER01 ', label: 'auto_ban_exempt' },
  ]);
  const resCompExempt = await ctxUpperExempt.trafficResolveCompanionVid('203.0.113.55', {});
  assert.equal(resCompExempt.vid, '');
  assert.equal(resCompExempt.status, 'existing_label:auto_ban_exempt');

  const resStrongExempt = await ctxUpperExempt.trafficResolveStrongBanTargets('203.0.113.55', {});
  assert.equal(resStrongExempt.vid.value, '');
  assert.equal(resStrongExempt.vid.status, 'existing_label:auto_ban_exempt');

  // 2) 대문자/공백 VID가 clinic_ignore 목록(fetchAllTrafficLabels)에 있을 때도 clinic_vid로 차단
  const ctxUpperClinic = makeVidCaseCtx([], [{ key: ' VID:V_UPPER01 ', label: 'clinic_ignore' }]);
  const resCompClinic = await ctxUpperClinic.trafficResolveCompanionVid('203.0.113.55', {});
  assert.equal(resCompClinic.vid, '');
  assert.equal(resCompClinic.status, 'clinic_vid');
});

test('알림 구독 신호 표시 전용: 배지 헬퍼, KPI 집계, 상세·행·상단 3곳 렌더링', async () => {
  const ctx = makeSandbox({ window: {} });

  // 1) jevWatchPushBadgeHtml
  const bSub = ctx.jevWatchPushBadgeHtml({ has_push: 1, consented: 1, push_at: '2026-12-29 14:30:00' });
  assert.match(bSub, /🔔 알림구독/);
  assert.match(bSub, /class="b ok"/);
  assert.match(bSub, /2026-12-29 14:30:00/);
  assert.match(bSub, /표시 전용\(판정 미반영\)/);

  const bSubNoAt = ctx.jevWatchPushBadgeHtml({ has_push: 1, consented: 0 });
  assert.match(bSubNoAt, /🔔 알림구독/);

  const bClickOnly = ctx.jevWatchPushBadgeHtml({ has_push: 0, consented: 1 });
  assert.match(bClickOnly, /👆 알림클릭\(미구독\)/);
  assert.match(bClickOnly, /class="b mid"/);

  assert.equal(ctx.jevWatchPushBadgeHtml({ has_push: 0, consented: 0 }), '');
  assert.equal(ctx.jevWatchPushBadgeHtml(null), '');

  // XSS escape on push_at
  const bXss = ctx.jevWatchPushBadgeHtml({ has_push: 1, push_at: '<script>1</script>' });
  assert.doesNotMatch(bXss, /<script>/);
  assert.match(bXss, /&lt;script&gt;1&lt;\/script&gt;/);

  // 2) jevWatchPushSummaryCount
  assert.equal(ctx.jevWatchPushSummaryCount({ days: 7, summaryByDays: {}, sessionsByDays: {} }), null);
  assert.equal(ctx.jevWatchPushSummaryCount({
    days: 7,
    summaryByDays: { 7: { push_sessions: 5 } },
    sessionsByDays: { 7: [{ has_push: 1 }] },
  }), 5);
  assert.equal(ctx.jevWatchPushSummaryCount({
    days: 7,
    summaryByDays: { 7: { push_sessions: 0 } },
    sessionsByDays: { 7: [{ has_push: 1 }] },
  }), 0);
  assert.equal(ctx.jevWatchPushSummaryCount({
    days: 7,
    summaryByDays: { 7: {} },
    sessionsByDays: { 7: [{ has_push: 1 }, { has_push: 0, consented: 1 }, { has_push: 1 }] },
  }), 2);
  assert.equal(ctx.jevWatchPushSummaryCount({
    days: 30,
    summaryByDays: { 7: { push_sessions: 9 }, 30: null },
    sessionsByDays: { 30: [{ has_push: 0 }, { has_push: 1 }] },
  }), 1);

  // 3) jevWatchMkState default includes summaryByDays
  const initSt = ctx.jevWatchMkState();
  assert.ok(initSt.summaryByDays && typeof initSt.summaryByDays === 'object');

  // 4) jevWatchLoadMkFeed stores summaryByDays[d]
  const feedCtx = makeSandbox({
    window: {},
    ME: { role: 'owner' },
    mkstatOwnerJwt: async () => 'JWT_OK',
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, summary: { push_sessions: 4 }, sessions: [{ mk_id: 's1', has_push: 1 }] }),
    }),
  });
  await feedCtx.jevWatchLoadMkFeed(7, true);
  assert.deepEqual(feedCtx.jevWatchMkState().summaryByDays[7], { push_sessions: 4 });

  // 5) Render all 3 locations (detail, row, top KPI)
  const rep = {
    generated_at: '2026-12-29T15:00:00+09:00',
    summary: { total_clusters: 2, candidates: 2, immediate_count: 0, digest_count: 2, dropped_count: 0 },
    items: [
      { cluster_id: 'ip:1.1.1.1', ip: '1.1.1.1', ips: ['1.1.1.1'], cities: ['Asan'], country: 'KR', last_seen: '2026-12-29T14:50:00+09:00' },
      { cluster_id: 'ip:2.2.2.2', ip: '2.2.2.2', ips: ['2.2.2.2'], cities: ['Asan'], country: 'KR', last_seen: '2026-12-29T14:40:00+09:00' },
    ],
  };
  const mkFeed = {
    days: 7,
    summaryByDays: { 7: { push_sessions: 3 } },
    fetchedAt: { 7: Date.now() },
    loadingDays: {},
    errDays: {},
    sessionsByDays: {
      7: [
        { mk_id: 'sess-sub', ip: '1.1.1.1', last_dt: '2026-12-29 14:50:00', has_push: 1, consented: 1, push_at: '2026-12-29 14:48:00', events: 10 },
        { mk_id: 'sess-click', ip: '2.2.2.2', last_dt: '2026-12-29 14:40:00', has_push: 0, consented: 1, events: 5 },
      ],
    },
    evById: {},
    evBusy: {},
    selectedRowKey: 'ip:1.1.1.1',
    selectedMkIdByRow: {},
    evFilter: 'all',
  };
  const panelOut = ctx.jevWatchPanelHtml({ report: rep, config: ctx.jevWatchConfig({}), isOwner: true, mkFeed });
  assert.match(panelOut, /id="jevWatchPushKpi"/);
  assert.match(panelOut, /기간 내 접속 구독 세션\(최근 7일\): <b>3<\/b>건/);
  assert.match(panelOut, /🔔 알림구독/);
  assert.match(panelOut, /👆 알림클릭\(미구독\)/);
  assert.doesNotMatch(panelOut, /🔔 알림동의/);

  // Detail panel for clicked-only session
  const detailClickOnly = ctx.jevWatchDetailHtml({ item: rep.items[1], mkFeed, isOwner: true, rowKey: 'ip:2.2.2.2' });
  assert.match(detailClickOnly, /👆 알림클릭\(미구독\)/);
  assert.doesNotMatch(detailClickOnly, /🔔 알림동의/);

  // When unloaded (no summaryByDays & no sessionsByDays), KPI badge is omitted
  const unloadedFeed = { days: 7, summaryByDays: {}, fetchedAt: {}, loadingDays: {}, errDays: {}, sessionsByDays: {}, evById: {}, evBusy: {}, selectedRowKey: 'ip:1.1.1.1', selectedMkIdByRow: {}, evFilter: 'all' };
  const unloadedOut = ctx.jevWatchPanelHtml({ report: rep, config: ctx.jevWatchConfig({}), isOwner: true, mkFeed: unloadedFeed });
  assert.doesNotMatch(unloadedOut, /id="jevWatchPushKpi"/);
});

test('알림 endpoint SHA-256 해시(push_ep_hash) 표시·대조 전용: 64-hex 검증·소문자 정규화·XSS 차단', () => {
  const ctx = makeSandbox({ window: {} });
  const hashLower = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const hashUpper = hashLower.toUpperCase();

  // Valid lowercase 64-hex
  const outLower = ctx.jevWatchPushHashHtml({ push_ep_hash: hashLower });
  assert.match(outLower, /알림해시 a1b2c3d4/);
  assert.match(outLower, new RegExp(`알림 해시\\(SHA-256\\): ${hashLower}`));
  assert.match(outLower, /기존 fp·vid와 병용/);
  assert.match(outLower, /표시·대조 전용\(판정 미반영\)/);

  // Valid uppercase 64-hex normalized to lowercase
  const outUpper = ctx.jevWatchPushHashHtml({ push_ep_hash: hashUpper });
  assert.match(outUpper, /알림해시 a1b2c3d4/);
  assert.match(outUpper, new RegExp(`알림 해시\\(SHA-256\\): ${hashLower}`));

  // Invalid / short / long / non-hex / XSS / empty
  assert.equal(ctx.jevWatchPushHashHtml({ push_ep_hash: '' }), '');
  assert.equal(ctx.jevWatchPushHashHtml({ push_ep_hash: hashLower.slice(0, 63) }), '');
  assert.equal(ctx.jevWatchPushHashHtml({ push_ep_hash: hashLower + '0' }), '');
  assert.equal(ctx.jevWatchPushHashHtml({ push_ep_hash: 'g'.repeat(64) }), '');
  assert.equal(ctx.jevWatchPushHashHtml({ push_ep_hash: '<script>alert(1)</script>' }), '');
  assert.equal(ctx.jevWatchPushHashHtml({ push_ep_hash: ` ${hashLower}` }), '');
  assert.equal(ctx.jevWatchPushHashHtml({ push_ep_hash: null }), '');
  assert.equal(ctx.jevWatchPushHashHtml(null), '');

  // Detail panel renders valid hash next to push badge and omits invalid hash
  const item = { cluster_id: 'ip:3.3.3.3', ip: '3.3.3.3', ips: ['3.3.3.3'], cities: ['Asan'], country: 'KR' };
  const feedValid = {
    days: 7,
    summaryByDays: {},
    fetchedAt: { 7: Date.now() },
    loadingDays: {},
    errDays: {},
    sessionsByDays: { 7: [{ mk_id: 'sess-hash', ip: '3.3.3.3', last_dt: '2026-12-29 19:00:00', has_push: 1, consented: 1, push_ep_hash: hashUpper, events: 3 }] },
    evById: {},
    evBusy: {},
    selectedRowKey: 'ip:3.3.3.3',
    selectedMkIdByRow: {},
    evFilter: 'all',
  };
  const detailValid = ctx.jevWatchDetailHtml({ item, mkFeed: feedValid, isOwner: true, rowKey: 'ip:3.3.3.3' });
  assert.match(detailValid, /🔔 알림구독/);
  assert.match(detailValid, /알림해시 a1b2c3d4/);
  assert.match(detailValid, new RegExp(`알림 해시\\(SHA-256\\): ${hashLower}`));
  assert.match(detailValid, /기존 fp·vid와 병용/);

  const feedBad = {
    ...feedValid,
    sessionsByDays: { 7: [{ mk_id: 'sess-bad', ip: '3.3.3.3', last_dt: '2026-12-29 19:00:00', has_push: 1, consented: 1, push_ep_hash: 'bad<img src=x>', events: 3 }] },
  };
  const detailBad = ctx.jevWatchDetailHtml({ item, mkFeed: feedBad, isOwner: true, rowKey: 'ip:3.3.3.3' });
  assert.doesNotMatch(detailBad, /알림해시/);
  assert.doesNotMatch(detailBad, /<img src=x>/);
});

test('Jev A안 개편 & Gemini 4 Helium(medium): 채증의도/구매직전보호/IP신뢰등급 표시 및 원단어 매칭표 동기화', () => {
  const ctx = makeSandbox({
    window: {},
    ME: { role: 'owner' },
    SETTINGS: {},
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficNet6Of: () => '',
  });
  const htmlProtected = ctx.jevWatch6ProbsHtml({
    fits: 0.62,
    hunter_prob: 0.15,
    deep_recon_prob: 0.22,
    evidence_vs_pre_purchase_prob: 0.14,
    local_patient_prob: 0.88,
    pre_purchase_protected: true,
    geo_reliability: 'low_mobile_cgnat',
    intensity: 1.05,
    suspect_type_probs: { hostile_reporter_or_ex_staff: 0.2, organic_competitor_spy: 0.5, periodic_monitor: 0.3 },
  });
  assert.match(htmlProtected, /채증의도 14%/);
  assert.match(htmlProtected, /구매직전 보호/);
  assert.match(htmlProtected, /모바일기지국\(위치오차\)/);

  const htmlRisky = ctx.jevWatch6ProbsHtml({
    fits: 0.91,
    evidence_vs_pre_purchase_prob: 0.89,
    pre_purchase_protected: false,
    geo_reliability: 'untrusted_vpn_dc',
    intensity: 2.6,
  });
  assert.match(htmlRisky, /채증의도 89%/);
  assert.doesNotMatch(htmlRisky, /구매직전 보호/);
  assert.match(htmlRisky, /VPN·DC\(신뢰낮음\)/);

  const ug = vm.runInContext('TRAFFIC_USAGE_GUIDE_DATA', ctx);
  assert.ok(Array.isArray(ug.glossary) && ug.glossary.length >= 18);
  assert.match(JSON.stringify(ug.principles), /gemini-4-helium/);
  assert.match(JSON.stringify(ug.principles), /7문항/);
  assert.match(JSON.stringify(ug.changelog), /gemini-4-helium/);
  assert.match(ctx.trafficUsageGuideBodyHtml('glossary', 'nplace'), /네이버 지도\(플레이스\) 유입/);
  assert.match(ctx.trafficUsageGuideBodyHtml('glossary', 'heroSection'), /랜딩 페이지 내부 화면 블록 이름/);
  assert.match(ctx.trafficUsageGuideBodyHtml('glossary', 'revisit_hmac_verified'), /별도 분리/);
  assert.match(ctx.trafficUsageGuideBodyHtml('glossary', 'geo_reliability'), /IP 위치 신뢰도 등급/);
  assert.match(ctx.trafficUsageGuideBodyHtml('glossary', 'evidence_vs_pre_purchase_check'), /Q4 구매 직전/);
  assert.match(ctx.trafficUsageGuideBodyHtml('glossary', 'samsung_noise_filtered'), /삼성 인터넷 노이즈/);
  assert.match(JSON.stringify(ug.principles), /maxOutputTokens: 4096/);
  assert.match(JSON.stringify(ug.principles), /의료진 또는 수가 중 한쪽이라도 실제 열람한 방문자에 한해/);
  assert.match(JSON.stringify(ug.principles), /행동 빈도·위험신호·열람 경로·연락 클릭과 함께/);
  assert.ok(html.indexOf("['changelog','이력']") < html.indexOf("['glossary','용어 매칭']"));
  assert.equal(ug.inflow_channels.filter(x => x.exempt).length, 8);
  assert.equal(ug.inflow_channels.filter(x => !x.exempt).length, 8);
  assert.equal(ug.fingerprint_catalog.length, 19);
  assert.match(html, /data-ug-sec="glossary"|'glossary','용어 매칭'/);
});

test('Sol R1 회귀(B1~B4): 구매직전 보호 리포트 전달·0.2999 경계·unknown_kr_fixed End-to-End', () => {
  const ctx = makeSandbox({
    window: { _jevWatchFilter: 'all', _jevWatchSort: 'recent' },
    ME: { role: 'owner' },
    SETTINGS: {},
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficNet6Of: () => '',
  });
  // B2: Q4 = 0.2999 -> '29.9%' (ok), not rounded to '30%'
  const edgeHtml = ctx.jevWatch6ProbsHtml({
    fits: 0.66,
    evidence_vs_pre_purchase_prob: 0.2999,
    pre_purchase_protected: true,
    geo_reliability: 'unknown_kr_fixed',
    intensity: 1.25,
  });
  assert.match(edgeHtml, /채증의도 29\.9%/);
  assert.match(edgeHtml, /class="b ok"[^>]*>채증의도 29\.9%/);
  assert.doesNotMatch(edgeHtml, />채증의도 30%</);
  assert.match(edgeHtml, /🛍️ 구매직전 보호/);
  // B4: unknown_kr_fixed -> 국내IP(통신망미확인), not 유선IP(신뢰높음)
  assert.match(edgeHtml, /국내IP\(통신망미확인\)/);
  assert.doesNotMatch(edgeHtml, /유선IP\(신뢰높음\)/);

  // B1: End-to-end report payload -> jevWatchReport -> jevWatchReportCardInnerHtml
  const e2eRep = {
    generated_at: '2026-12-30T01:20:00+09:00',
    mode: 'all',
    dry_run: true,
    summary: { total_clusters: 10, candidates: 2, immediate_count: 0, digest_count: 1, warning_count: 0, pre_purchase_protected_count: 1, dropped_count: 1 },
    items: [
      {
        cluster_id: 'ip:1.1.1.10',
        action: 'pre_purchase_protected',
        ip: '1.1.1.10',
        ips: ['1.1.1.10'],
        cities: ['Asan'],
        country: 'KR',
        device_type: 'desktop',
        isp_type: 'kr_wired_or_other',
        geo_reliability: 'unknown_kr_fixed',
        visits_30d: 2,
        section_count: 2,
        total_dwell_sec: 120,
        last_seen: '2026-12-30T01:10:00+09:00',
        fits: 0.66,
        evidence_vs_pre_purchase_prob: 0.2999,
        pre_purchase_protected: true,
        local_patient_prob: 0.85,
        intensity: 1.25,
      },
    ],
  };
  const parsed = ctx.jevWatchReport({ 'visitor_watch.latest_report': JSON.stringify(e2eRep) });
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.summary.pre_purchase_protected_count, 1);
  const card = ctx.jevWatchReportCardInnerHtml({ report: parsed, isOwner: true, labelMap: new Map(), mkFeed: { sessionsByDays: {} } });
  assert.match(card, /🛍️ 구매직전 보호 1건 포함/);
  assert.match(card, /<span class="b ok">🛍️ 구매직전<\/span>/);
  assert.doesNotMatch(card, /<span class="b wait">📋 요약<\/span>/);
  assert.match(card, /채증의도 29\.9%/);
  assert.match(card, /국내IP\(통신망미확인\)/);
});

test('Sol R2 회귀(B5): 구매직전 보호 방문자는 달력 의심자·위험경고에서 제외되고 메인 표 배지만 유지', () => {
  const ctx = makeSandbox({
    window: { _jevWatchFilter: 'all', _jevWatchSort: 'recent', _trafficCalState: { month: '2026-12', start: '2026-12-30', end: '2026-12-30', mode: 'all', dayCounts: {}, loadedMonths: { '2026-12': true }, loadingMonths: {} } },
    ME: { role: 'owner' },
    SETTINGS: {},
    trafficNormalizeIp: x => String(x || '').trim().toLowerCase(),
    trafficNet6Of: () => '',
  });
  const protItem = {
    cluster_id: 'ip:1.2.3.4',
    action: 'pre_purchase_protected',
    pre_purchase_protected: true,
    mobile_region_ref_label: '통신사 모바일 위치참고',
    ip: '1.2.3.4',
    ips: ['1.2.3.4'],
    cities: ['Suwon'],
    country: 'KR',
    device_type: 'mobile',
    geo_reliability: 'low_mobile_cgnat',
    visit_dates: ['2026-12-30'],
    last_seen: '2026-12-30T01:10:00+09:00',
    fits: 0.64,
    evidence_vs_pre_purchase_prob: 0.14,
    intensity: 1.1,
  };
  assert.equal(ctx.jevWatchIsWarningItem(protItem), false);
  const rep = {
    generated_at: '2026-12-30T01:20:00+09:00',
    summary: { total_clusters: 1, candidates: 1, immediate_count: 0, digest_count: 0, warning_count: 0, pre_purchase_protected_count: 1, dropped_count: 1 },
    items: [protItem],
  };
  assert.equal(ctx.trafficCalSuspectsForRange(rep, '2026-12-30', '2026-12-30').length, 0);
  const calHtml = ctx.trafficCalCardHtml({ report: rep, isOwner: true, labelMap: new Map() });
  assert.doesNotMatch(calHtml, /의심자 \(1\)/);
  assert.doesNotMatch(calHtml, /경고 1/);
  const mainCard = ctx.jevWatchReportCardInnerHtml({ report: rep, isOwner: true, labelMap: new Map(), mkFeed: { sessionsByDays: {} } });
  assert.match(mainCard, /<span class="b ok">🛍️ 구매직전<\/span>/);
  assert.match(mainCard, /채증의도 14%/);
});

test('3축 개편 R2: 7·10·30일 표기, 90일 최초진입 한 줄 띠, 30일 상시 미니 달력(클릭 필터/복귀), 시간순 행동 스토리 & XSS 방어', () => {
  // 1) window === undefined(Node 최소 샌드박스)에서도 jevWatchMkState·R2 렌더러가 안전하게 동작함
  const bare = makeSandbox();
  assert.ok(bare.jevWatchMkState().selectedDateByRow && typeof bare.jevWatchMkState().selectedDateByRow === 'object');
  assert.ok(bare.jevWatchMkState().journeyOrderByRow && typeof bare.jevWatchMkState().journeyOrderByRow === 'object');
  bare.jevWatchSelectJourneyDate('ip:1.1.1.1', '2026-12-28');
  assert.equal(bare.jevWatchMkState().selectedDateByRow['ip:1.1.1.1'], '2026-12-28');
  bare.jevWatchSelectJourneyDate('ip:1.1.1.1', '');
  assert.equal(bare.jevWatchMkState().selectedDateByRow['ip:1.1.1.1'], undefined);
  bare.jevWatchToggleJourneyOrder('ip:1.1.1.1');
  assert.equal(bare.jevWatchMkState().journeyOrderByRow['ip:1.1.1.1'], 'desc');

  // 2) 31~90일 전 최초 진입(광고 랜딩 + 검색어) vs 최근 30일 내 재방문(홈페이지 메인 + 직접 접속) 구분
  const item90d = {
    cluster_id: 'ip:10.20.30.40',
    action: 'immediate_alert',
    ip: '10.20.30.40',
    ips: ['10.20.30.40'],
    cities: ['Asan'],
    country: 'KR',
    device_type: 'desktop',
    visits_7d: 3,
    visits_10d: 4,
    visits_30d: 6,
    section_count: 4,
    total_dwell_sec: 420,
    last_seen: '2026-12-30T10:15:00+09:00',
    first_seen: '2026-11-10T09:00:00+09:00',
    first_landing_kind: 'ad_landing',
    first_landing_kind_ko: '광고 랜딩(lp.jung-plant.com)',
    first_inflow_channel: 'paid_naver',
    first_site: 'implant',
    first_path: '/implant',
    first_ref_host: 'adcr.naver.com',
    first_search_keyword: '아산 임플란트',
    first_search_keyword_kind: 'general_local',
    daily_visits_30d: {
      '2026-12-05': 1,
      '2026-12-20': 2,
      '2026-12-29': 3,
    },
    visit_journey_30d: [
      {
        visit_index: 1,
        date_kst: '2026-12-05',
        started_at: '2026-12-05T10:00:00+09:00',
        ended_at: '2026-12-05T10:05:00+09:00',
        dwell_sec: 300,
        is_first_landing: true,
        landing_kind: 'main',
        landing_kind_ko: '홈페이지 메인',
        inflow_channel: 'direct',
        inflow_channel_ko: '직접 접속',
        ref_host: '',
        search_keyword: '',
        search_keyword_kind: 'none',
        search_keyword_reason: '직접 접속·즐겨찾기(검색어 없음)',
        entry_path: '/index.php',
        sections: ['home', 'pricing_non_covered'],
        clicks: ['비급여 안내'],
        security_signals: { copy: 0, print: 0, rightclick: 0, tab_switch: 0, ctrl: 0 },
        summary_ko: '12월 5일 홈페이지 메인으로 직접 들어와 비급여 수가를 5분간 살펴봤습니다.',
      },
      {
        visit_index: 2,
        date_kst: '2026-12-29',
        started_at: '2026-12-29T14:00:00+09:00',
        ended_at: '2026-12-29T14:08:00+09:00',
        dwell_sec: 480,
        is_first_landing: false,
        landing_kind: 'detail',
        landing_kind_ko: '상세 페이지',
        inflow_channel: 'naver_search',
        inflow_channel_ko: '네이버 검색',
        ref_host: 'search.naver.com',
        search_keyword: '',
        search_keyword_kind: 'none',
        search_keyword_reason: '포털 정책상 검색어 비공개',
        entry_path: '/doctor.php',
        sections: ['doctors_staff', 'doctor_jung_yongtae'],
        clicks: ['의료진 약력'],
        security_signals: { copy: 1, print: 0, rightclick: 2, tab_switch: 4, ctrl: 1 },
        summary_ko: '12월 29일 네이버 검색으로 상세 페이지에 들어와 의료진 약력을 복사·우클릭하며 정독했습니다.',
      },
    ],
  };

  const strip90d = bare.jevWatchInitialEntryStripHtml(item90d);
  assert.match(strip90d, /광고 랜딩\(lp\.jung-plant\.com\)/);
  assert.match(strip90d, /네이버 유료광고/);
  assert.match(strip90d, /아산 임플란트/);
  assert.doesNotMatch(strip90d, /직접 접속·즐겨찾기/);

  // 90일 first_* 누락 시에만 visit_journey_30d[0] 폴백
  const itemFallbackFirst = {
    cluster_id: 'ip:10.20.30.41',
    ip: '10.20.30.41',
    visit_journey_30d: [
      {
        visit_index: 1,
        date_kst: '2026-12-28',
        started_at: '2026-12-28T11:00:00+09:00',
        landing_kind: 'detail',
        landing_kind_ko: '상세 페이지',
        inflow_channel: 'naver_search',
        inflow_channel_ko: '네이버 검색',
        ref_host: 'search.naver.com',
        search_keyword: '',
        search_keyword_kind: 'none',
        search_keyword_reason: '포털 정책상 검색어 비공개',
        entry_path: '/price.php',
      },
    ],
  };
  const stripFb = bare.jevWatchInitialEntryStripHtml(itemFallbackFirst);
  assert.match(stripFb, /상세 페이지/);
  assert.match(stripFb, /네이버 검색/);
  assert.match(stripFb, /포털 정책상 검색어 비공개/);

  // 3) 30일 미니 달력 히트맵 농도 클래스 + 7일/10일 구간 테두리 & 범례 & reportGeneratedAt 기준 30일 그리드
  const calHtml = bare.jevWatchMiniCal30Html(item90d, '2026-12-29', '2026-12-30T11:00:00+09:00', 'ip:10.20.30.40');
  assert.equal((calHtml.match(/data-jw-mcal-date=/g) || []).length, 30);
  assert.match(calHtml, /class="jw-mcal-cell jw-mcal-1" data-jw-mcal-date="2026-12-05"/);
  assert.match(calHtml, /class="jw-mcal-cell jw-mcal-2" data-jw-mcal-date="2026-12-20"/);
  assert.match(calHtml, /class="jw-mcal-cell jw-mcal-0 jw-mcal-10d" data-jw-mcal-date="2026-12-21"/);
  assert.match(calHtml, /class="jw-mcal-cell jw-mcal-0 jw-mcal-10d" data-jw-mcal-date="2026-12-23"/);
  assert.match(calHtml, /class="jw-mcal-cell jw-mcal-0 jw-mcal-7d" data-jw-mcal-date="2026-12-24"/);
  assert.match(calHtml, /class="jw-mcal-cell jw-mcal-3 jw-mcal-7d jw-mcal-sel" data-jw-mcal-date="2026-12-29"/);
  assert.match(calHtml, /class="jw-mcal-cell jw-mcal-0 jw-mcal-7d" data-jw-mcal-date="2026-12-30"/);
  assert.match(calHtml, /<i class="jw-mcal-sw jw-mcal-7d"><\/i>\s*최근 7일/);
  assert.match(calHtml, /<i class="jw-mcal-sw jw-mcal-10d"><\/i>\s*최근 10일/);
  assert.match(calHtml, /전체 회차 보기/);

  // mkFeed가 전혀 로드되지 않아도 상세창 상단에 최초 진입 띠 + 30일 미니 달력 + 시간순 행동 스토리가 상시 노출됨
  const detailEl = { innerHTML: '' };
  const domCtx = makeSandbox({
    window: { _jevWatchFilter: 'all', _jevWatchSort: 'recent' },
    document: {
      getElementById: id => (id === 'jevWatchSplitDetail' ? detailEl : null),
      querySelectorAll: () => [],
    },
  });
  const rep = {
    generated_at: '2026-12-30T11:00:00+09:00',
    summary: { total_clusters: 1, candidates: 1, immediate_count: 1, digest_count: 0, dropped_count: 0 },
    items: [item90d],
  };
  const panelHtml = domCtx.jevWatchPanelHtml({ report: rep, config: domCtx.jevWatchConfig({}), isOwner: true, labelMap: new Map() });
  assert.match(panelHtml, /<th>방문\(7·10·30일\) · 구역<\/th>/);
  assert.match(panelHtml, /<b>7일 3회 · 10일 4회 · 30일 6회<\/b> \/ 4구역/);
  assert.match(panelHtml, /최초 진입 한 줄 요약/);
  assert.match(panelHtml, /30일 미니 달력/);
  assert.match(panelHtml, /1회차→2회차 시간순 행동 스토리/);
  assert.match(panelHtml, /복사 1회 · 우클릭 2회 · 탭전환 4회 · Ctrl 1회/);
  // 기본 과거→최신순 확인 (1회차가 2회차보다 먼저 렌더됨)
  assert.ok(panelHtml.indexOf('data-jw-visit-idx="1"') < panelHtml.indexOf('data-jw-visit-idx="2"'));

  // 4) 달력 날짜 클릭 필터 + 전체 회차 보기 복귀 + 최신순 토글 인터랙션
  domCtx.jevWatchSelectJourneyDate('ip:10.20.30.40', '2026-12-29');
  assert.match(detailEl.innerHTML, /jw-mcal-3 jw-mcal-7d jw-mcal-sel" data-jw-mcal-date="2026-12-29"/);
  assert.doesNotMatch(detailEl.innerHTML, /data-jw-visit-idx="1"/);
  assert.match(detailEl.innerHTML, /data-jw-visit-idx="2"/);
  assert.match(detailEl.innerHTML, /전체 회차 보기/);

  domCtx.jevWatchSelectJourneyDate('ip:10.20.30.40', '');
  assert.match(detailEl.innerHTML, /data-jw-visit-idx="1"/);
  assert.match(detailEl.innerHTML, /data-jw-visit-idx="2"/);

  domCtx.jevWatchToggleJourneyOrder('ip:10.20.30.40');
  assert.ok(detailEl.innerHTML.indexOf('data-jw-visit-idx="2"') < detailEl.innerHTML.indexOf('data-jw-visit-idx="1"'));
  assert.match(detailEl.innerHTML, /최신→과거순/);

  // 5) 구버전 리포트(visit_journey_30d 없음, visit_timeline만 존재) 폴백 & XSS 방어
  const xssItem = {
    cluster_id: 'ip:9.9.9.9',
    ip: '9.9.9.9',
    ips: ['9.9.9.9'],
    first_seen: '2026-12-27T09:00:00+09:00',
    first_path: '/price.php?q=<script>alert(1)</script>',
    first_ref_host: 'evil<img src=x onerror=alert(1)>.com',
    first_search_keyword: '아산<script>x</script>치과',
    visit_timeline: [
      {
        started_at: '2026-12-27T09:00:00+09:00',
        ended_at: '2026-12-27T09:02:00+09:00',
        inflow_channel: 'naver_search',
        ref_host: 'search.naver.com',
        path: '/price.php?k=<svg onload=alert(1)>',
        dwell_sec: 120,
        sections: ['pricing_non_covered'],
        events: ['클릭<img src=x>'],
      },
    ],
  };
  const xssDetail = bare.jevWatchDetailHtml({ item: xssItem, isOwner: true, rowKey: 'ip:9.9.9.9', reportGeneratedAt: '2026-12-30T00:00:00+09:00' });
  assert.doesNotMatch(xssDetail, /<script>/i);
  assert.doesNotMatch(xssDetail, /<svg/i);
  assert.doesNotMatch(xssDetail, /<img\s+src=x/i);
  assert.match(xssDetail, /1회차→1회차 시간순 행동 스토리/);
  assert.match(xssDetail, /비급여 수가/);
});

test('3축 개편 R3: fits 결합 자동BAN·알림해시 재차단 설정 UI·검증·저장·규칙 라벨·사용법 모달', async () => {
  const ctx = makeSandbox({ window: {} });
  const def = ctx.jevWatchConfig({});
  assert.equal(def.auto_ban.push_ep_hash_reban_enabled, true);
  assert.equal(def.auto_ban.fits_auto_ban_enabled, true);
  assert.equal(def.auto_ban.fits_auto_ban_min, 0.70);
  assert.equal(def.auto_ban.days_7d_fits_min, 3);
  assert.equal(def.auto_ban.visits_7d_fits_min, 4);
  assert.equal(def.auto_ban.visits_10d_fits_min, 5);
  assert.equal(def.auto_ban.visits_30d_single_sec_fits_min, 6);
  assert.equal(def.auto_ban.local_patient_hold_threshold, 0.85);

  // 경계값 검증 실패 케이스
  const baseCfg = { target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }], thresholds: def.thresholds };
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { fits_auto_ban_min: 0.05 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { fits_auto_ban_min: 1.05 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { days_7d_fits_min: 1 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { days_7d_fits_min: 8 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { visits_7d_fits_min: 1 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { visits_7d_fits_min: 31 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { visits_10d_fits_min: 51 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { visits_30d_single_sec_fits_min: 1 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { local_patient_hold_threshold: 0.45 } }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({ ...baseCfg, auto_ban: { local_patient_hold_threshold: 1.0 } }).ok, false);

  // 정상 설정 UI 렌더링 확인
  const panelHtml = ctx.jevWatchPanelHtml({ report: null, config: def, isOwner: true });
  for (const id of [
    'jevWatchPushEpRebanOn',
    'jevWatchFitsAutoBanOn',
    'jevWatchAbFitsMin',
    'jevWatchAbDays7Fits',
    'jevWatchAbVisits7Fits',
    'jevWatchAbVisits10Fits',
    'jevWatchAbVisits30SingleFits',
    'jevWatchAbLocalPatientHold',
  ]) {
    assert.match(panelHtml, new RegExp(`id="${id}"`));
  }

  // saveJevWatchConfig: 신규 DOM 입력 반영
  const upserts = [];
  const saveCtx = makeSandbox({
    window: {},
    ME: { role: 'owner' },
    SETTINGS: {},
    sb: {
      from: () => ({
        upsert: async payload => { upserts.push(payload); return { error: null }; },
      }),
    },
  });
  const msgEl = { textContent: '' };
  const rows = [{
    getAttribute: k => (k === 'data-jw-id' ? 'asan' : null),
    querySelector: sel => (sel === '.jw-reg-ko' ? { value: '아산시' } : sel === '.jw-reg-on' ? { checked: true } : { value: '아산' }),
  }];
  const els = {
    '#jevWatchFitsHigh': { value: '0.70' },
    '#jevWatchFitsLow': { value: '0.30' },
    '#jevWatchIntensityHigh': { value: '2.0' },
    '#jevWatchPushEpRebanOn': { checked: false },
    '#jevWatchFitsAutoBanOn': { checked: true },
    '#jevWatchAbFitsMin': { value: '0.75' },
    '#jevWatchAbDays7Fits': { value: '4' },
    '#jevWatchAbVisits7Fits': { value: '5' },
    '#jevWatchAbVisits10Fits': { value: '6' },
    '#jevWatchAbVisits30SingleFits': { value: '8' },
    '#jevWatchAbLocalPatientHold': { value: '0.80' },
    '#jevWatchSaveMsg': msgEl,
  };
  await saveCtx.saveJevWatchConfig({
    querySelectorAll: sel => (sel === '#jevWatchRegionRows [data-jw-row]' ? rows : []),
    querySelector: sel => els[sel] || null,
  });
  assert.equal(upserts.length, 1);
  const saved = JSON.parse(saveCtx.SETTINGS['visitor_watch.config']);
  assert.equal(saved.auto_ban.push_ep_hash_reban_enabled, false);
  assert.equal(saved.auto_ban.fits_auto_ban_enabled, true);
  assert.equal(saved.auto_ban.fits_auto_ban_min, 0.75);
  assert.equal(saved.auto_ban.days_7d_fits_min, 4);
  assert.equal(saved.auto_ban.visits_7d_fits_min, 5);
  assert.equal(saved.auto_ban.visits_10d_fits_min, 6);
  assert.equal(saved.auto_ban.visits_30d_single_sec_fits_min, 8);
  assert.equal(saved.auto_ban.local_patient_hold_threshold, 0.80);

  // 신규 규칙 라벨 및 사용법 모달 동기화 확인
  assert.match(ctx.jevWatchRuleLabel('7d_fits_combined'), /7일/);
  assert.match(ctx.jevWatchRuleLabel('10d_fits_combined'), /10일/);
  assert.match(ctx.jevWatchRuleLabel('30d_single_sec_fits_combined'), /30일/);
  assert.match(ctx.jevWatchRuleLabel('push_ep_hash_reban'), /알림 해시/);
  const ug = vm.runInContext('TRAFFIC_USAGE_GUIDE_DATA', ctx);
  assert.equal(ug.updated_at, '2026-12-30');
  assert.match(JSON.stringify(ug.principles), /3축 개편/);
  assert.match(JSON.stringify(ug.glossary), /push_ep_hash_reban/);
  assert.match(JSON.stringify(ug.changelog), /방문자 관제 3축 개편 반영/);
});

test('후속 기능 #1(달력 7·10일 테두리 비겹침·범례) & #2(알림해시 복구면제 같이 + clinic_ignore 보호 + push_ep: 메모 DB)', async () => {
  const H_IP = 'a'.repeat(64);
  const H_REP = 'b'.repeat(64);
  const H_MK = 'c'.repeat(64);
  const H_CLINIC = 'd'.repeat(64);
  const H_VID = 'e'.repeat(64);
  const H_FP = 'f'.repeat(64);

  // 1) CSS 규칙 우선순위 확인: .jw-mcal-10d(점선), .jw-mcal-7d(청록 실선), .jw-mcal-sel(최후순위)
  const idx10d = html.indexOf('.jw-mcal-cell.jw-mcal-10d,.jw-mcal-sw.jw-mcal-10d');
  const idx7d = html.indexOf('.jw-mcal-cell.jw-mcal-7d,.jw-mcal-sw.jw-mcal-7d');
  const idxSel = html.indexOf('.jw-mcal-cell.jw-mcal-sel');
  assert.ok(idx10d > 0 && idx7d > idx10d && idxSel > idx7d, '7d/10d/sel CSS 순서가 겹침 없이 유지돼야 함');

  // 2) jevWatchCollectPushHashesForTarget: archive + report + mkFeed 통합 수집 및 64-hex 필터링
  const bare = makeSandbox();
  const collected = bare.jevWatchCollectPushHashesForTarget('ip', '203.0.113.55', {
    archive: {
      items: [
        { key: 'ip:203.0.113.55', ip: '203.0.113.55', push_ep_hash: H_IP.toUpperCase(), push_ep_hashes: ['invalid_short', H_CLINIC] },
        { key: 'vid:v_link1', ip: '', vid: 'v_link1', reentry_source_ip: '203.0.113.55', push_ep_hash: H_VID },
        { key: 'ip:198.51.100.9', ip: '198.51.100.9', push_ep_hash: '9'.repeat(64) },
      ],
    },
    report: {
      items: [
        {
          cluster_id: 'ip:203.0.113.55',
          ip: '203.0.113.55',
          ips: ['203.0.113.55'],
          matched_banned_details: [{ ip: '203.0.113.55', matched_keys: { push_ep_hashes: [H_REP] } }],
        },
      ],
    },
    mkFeed: {
      sessionsByDays: {
        30: [{ mk_id: 'mk1', ip: '203.0.113.55', legacy_vid: 'v_link1', push_ep_hash: H_MK }],
      },
    },
  });
  assert.deepEqual(Array.from(collected), [H_IP, H_REP, H_MK, H_CLINIC, H_VID]);

  // 3) returnBannedVisitor (RPC 성공 경로): fresh ban_archive 조회 + push_ep:<hash> auto_ban_exempt 등록 + clinic_ignore 보호
  const insertedLabels = [];
  const labelRows = [
    { key: `push_ep:${H_CLINIC}`, label: 'clinic_ignore', memo: '우리병원 기기' },
  ];
  const labelMap = new Map(labelRows.map(r => [r.key, r]));
  let freshFetchCalled = 0;
  const freshArchJson = JSON.stringify({
    updated_at: '2026-12-30T05:00:00+09:00',
    items: [
      { key: 'ip:203.0.113.55', ip: '203.0.113.55', status: 'banned', push_ep_hashes: [H_IP, H_CLINIC] },
      { key: 'vid:v_rel1', ip: '', vid: 'v_rel1', strong_ban_source_ip: '203.0.113.55', push_ep_hash: H_VID },
    ],
  });
  const ipRpcCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    TRAFFIC_LABEL_ROWS: labelRows,
    TRAFFIC_LABEL_MAP: labelMap,
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [] }) },
    confirm: () => true,
    alert: () => {},
    render: async () => {},
    trafficNormalizeIp: x => String(x || '').trim(),
    sb: {
      rpc: async (fn, args) => {
        assert.equal(fn, 'visitor_release_atomic');
        assert.equal(args.p_ip, '203.0.113.55');
        return { data: { ok: true, released_vids: ['vid:v_rel1'], released_fps: [] }, error: null };
      },
      from: tbl => {
        if (tbl === 'app_settings') {
          return {
            select: () => ({
              eq: () => ({
                limit: async () => {
                  freshFetchCalled++;
                  return { data: [{ value: freshArchJson }], error: null };
                },
              }),
            }),
          };
        }
        if (tbl === 'visitor_ip_labels') {
          return {
            select: () => ({
              in: async (_col, keys) => ({
                data: labelRows.filter(r => keys.includes(r.key)),
                error: null,
              }),
            }),
            insert: async rows => {
              insertedLabels.push(...rows);
              return { error: null };
            },
          };
        }
        return {};
      },
    },
  });
  await ipRpcCtx.returnBannedVisitor('203.0.113.55');
  assert.equal(freshFetchCalled, 1, '복구 전 최신 ban_archive 재조회 호출 확인');
  const insKeys = insertedLabels.map(r => r.key).sort();
  assert.deepEqual(insKeys, [`push_ep:${H_IP}`, `push_ep:${H_VID}`]);
  assert.ok(insertedLabels.every(r => r.label === 'auto_ban_exempt'));
  assert.equal(labelMap.get(`push_ep:${H_CLINIC}`).label, 'clinic_ignore', 'clinic_ignore 알림 해시는 덮어쓰지 않아야 함');
  assert.equal(labelMap.get(`push_ep:${H_IP}`).label, 'auto_ban_exempt', '캐시된 TRAFFIC_LABEL_MAP도 갱신돼야 함');

  // 4) returnBannedVid (non-RPC fallback 경로) & returnBannedFp (RPC 경로 + optional write error 비차단)
  const vidInserted = [];
  const vidCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [{ key: 'vid:v_mobpush1', ip: '', vid: 'v_mobpush1', status: 'banned', push_ep_hash: H_VID }] }) },
    confirm: () => true,
    alert: () => {},
    render: async () => {},
    sb: {
      from: tbl => {
        if (tbl === 'visitor_ip_labels') {
          return {
            select: () => ({ in: async () => ({ data: [], error: null }) }),
            update: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: [{ key: 'vid:v_mobpush1' }], error: null }) }) }) }),
            insert: async rows => { vidInserted.push(...rows); return { error: null }; },
          };
        }
        return { upsert: async () => ({ error: null }) };
      },
    },
  });
  await vidCtx.returnBannedVid('v_mobpush1');
  assert.equal(vidInserted.length, 1);
  assert.equal(vidInserted[0].key, `push_ep:${H_VID}`);
  assert.equal(vidInserted[0].label, 'auto_ban_exempt');

  const fpAlerts = [];
  let fpRendered = 0;
  const fpCtx = makeSandbox({
    ME: { role: 'owner' },
    TRAFFIC_LABELS_LOCKED: false,
    TRAFFIC_LOCK_MSG: '잠김',
    TRAFFIC_STALE_MSG: '갱신됨',
    SETTINGS: { 'visitor_watch.ban_archive': JSON.stringify({ updated_at: '', items: [{ key: 'fp2:fp2_aabbccdd11223344', fp2: 'fp2_aabbccdd11223344', status: 'banned', push_ep_hash: H_FP }] }) },
    confirm: () => true,
    alert: m => fpAlerts.push(String(m)),
    render: async () => { fpRendered++; },
    sb: {
      rpc: async () => ({ data: { ok: true, released_vids: [], released_fps: ['fp2:fp2_aabbccdd11223344'] }, error: null }),
      from: tbl => {
        if (tbl === 'visitor_ip_labels') {
          return {
            select: () => ({ in: async () => ({ data: [], error: null }) }),
            insert: async () => ({ error: { message: 'optional push_ep write error' } }),
          };
        }
        return {};
      },
    },
  });
  await fpCtx.returnBannedFp('fp2:fp2_aabbccdd11223344');
  assert.equal(fpRendered, 1, '선택적 push_ep: 저장 실패가 주 복구 성공을 막아선 안 됨');
  assert.equal(fpAlerts.length, 0);

  // 5) trafficMemoDbCollectRows: push_ep: 접두어 제거 표시
  const memoRows = bare.trafficMemoDbCollectRows({
    labelRows: [{ key: `push_ep:${H_IP}`, label: 'auto_ban_exempt', memo: '원장 복구 · 2026-12-30', updated_at: '2026-12-30T05:10:00Z' }],
  });
  assert.equal(memoRows.length, 1);
  assert.equal(memoRows[0].disp, H_IP);
  assert.equal(memoRows[0].group, 'clinic');
});

test('Gate 2 회귀: visit_journey_30d[0] is_first_landing=false 보존 · config null/빈문자 폴백 · landing_ref 검색어 추출', () => {
  const ctx = makeSandbox();
  // 1) 45일 전 최초 진입 + 30일 내 재방문(visit_index: 1, is_first_landing: false) 시 (최초 랜딩)으로 덮어쓰지 않아야 함
  const item45d = {
    cluster_id: 'ip:198.51.100.45',
    ip: '198.51.100.45',
    first_seen: '2026-11-15T09:00:00+09:00',
    first_landing_kind: 'ad_landing',
    first_inflow_channel: 'paid_naver',
    first_search_keyword: '아산 임플란트',
    visit_journey_30d: [
      {
        visit_index: 1,
        date_kst: '2026-12-20',
        started_at: '2026-12-20T10:00:00+09:00',
        ended_at: '2026-12-20T10:03:00+09:00',
        dwell_sec: 180,
        is_first_landing: false,
        landing_kind: 'main',
        inflow_channel: 'direct',
        entry_path: '/index.php',
        sections: ['home'],
      },
    ],
  };
  const normList = ctx.jevWatchNormalizeJourneyList(item45d);
  assert.equal(normList[0].is_first_landing, false);
  const storyHtml = ctx.jevWatchJourneyStoryHtml(item45d, { rowKey: 'ip:198.51.100.45' });
  assert.match(storyHtml, />1회차</);
  assert.doesNotMatch(storyHtml, /\(최초 랜딩\)/);

  // 2) jevWatchConfig: auto_ban 수치 필드에 null 또는 ''이 들어와도 0으로 강제 변환하지 않고 기본값으로 폴백
  const cfgNull = ctx.jevWatchConfig({
    'visitor_watch.config': JSON.stringify({
      auto_ban: {
        fits_auto_ban_min: null,
        days_7d_fits_min: '',
        visits_7d_fits_min: null,
        visits_10d_fits_min: '',
        visits_30d_single_sec_fits_min: null,
        local_patient_hold_threshold: '',
      },
    }),
  });
  assert.equal(cfgNull.auto_ban.fits_auto_ban_min, 0.70);
  assert.equal(cfgNull.auto_ban.days_7d_fits_min, 3);
  assert.equal(cfgNull.auto_ban.visits_7d_fits_min, 4);
  assert.equal(cfgNull.auto_ban.visits_10d_fits_min, 5);
  assert.equal(cfgNull.auto_ban.visits_30d_single_sec_fits_min, 6);
  assert.equal(cfgNull.auto_ban.local_patient_hold_threshold, 0.85);

  // 3) JEV_KW_DETAIL_URL_KEYS에 landing_ref 포함 → detail.landing_ref에서 검색어 추출
  const kwRes = ctx.jevWatchExtractSearchKeywords({
    landingEvents: [
      {
        detail: {
          landing_ref: 'https://m.map.naver.com/search2/searchMore.naver?query=%EC%95%84%EC%82%B0%20%EC%B9%98%EA%B3%BC',
        },
      },
    ],
  });
  assert.ok(kwRes.keywords.includes('아산 치과'));
});

test('쁘락치 덫 2단계: 기본값·원격 누락 Fail-Closed·유효성 검증·배지·UI·사용법 모달이 일치한다', () => {
  const ctx = makeSandbox();
  const defCfg = ctx.jevWatchConfig({});
  assert.equal(defCfg.jp_trap_auto_ban_enabled, false);
  assert.equal(defCfg.llm_trap_guard_enabled, true);
  assert.equal(defCfg.gemini_bot_protect_enabled, true);
  assert.equal(defCfg.trap_noul_min, 0.50);
  assert.deepEqual({ ...defCfg.invite_tags }, {});
  assert.deepEqual(Array.from(defCfg.canary_phrases), []);

  // 원격 JSON에 jp_trap_auto_ban_enabled 키가 없으면 Fail-Closed(false) 유지
  const remoteNoTrap = ctx.jevWatchConfig({
    'visitor_watch.config': JSON.stringify({ auto_ban: { enabled: true } }),
  });
  assert.equal(remoteNoTrap.jp_trap_auto_ban_enabled, false);
  assert.equal(remoteNoTrap.llm_trap_guard_enabled, true);
  assert.equal(remoteNoTrap.gemini_bot_protect_enabled, true);

  // [B9] 사용자 지정 목적지에 내부 태그·추적 파라미터 포함 거부
  const badDestTagLeak = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    invite_tags: { p7k2: { tag: 'partner_a', label: '파트너A', dest: 'https://jungplantdental.co.kr/?utm_source=partner_a' } },
  });
  assert.equal(badDestTagLeak.ok, false);
  const badDestQuery = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    invite_tags: { p7k2: { tag: 'partner_a', label: '파트너A', dest: 'https://jungplantdental.co.kr/?invite_tag=abc' } },
  });
  assert.equal(badDestQuery.ok, false);

  // [N1] 카나리 50행 초과 / 길이 초과 거부
  const tooManyCanary = Array.from({ length: 51 }, (_, i) => ({ channel: `ch${i}` }));
  assert.equal(ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    canary_phrases: tooManyCanary,
  }).ok, false);
  assert.equal(ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    canary_phrases: [{ channel: '가'.repeat(61) }],
  }).ok, false);

  // 유효성 검증: 예약 슬러그 / 외부 도메인 / 잘못된 문턱 거부
  const badSlug = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    invite_tags: { fb: { tag: 'x1', label: 'X', enabled: true } },
  });
  assert.equal(badSlug.ok, false);
  const badDest = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    invite_tags: { p7k2: { tag: 'x1', label: 'X', dest: 'https://evil.example/' } },
  });
  assert.equal(badDest.ok, false);
  const badMin = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    trap_noul_min: 0.05,
  });
  assert.equal(badMin.ok, false);

  const good = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    jp_trap_auto_ban_enabled: true,
    llm_trap_guard_enabled: true,
    gemini_bot_protect_enabled: true,
    trap_noul_min: 0.70,
    invite_tags: { p7k2: { tag: 'partner_a', label: '파트너A', enabled: true } },
    canary_phrases: [{ channel: '채널1', price: '50만원', hours: '평일 10:00', term: '당일인레이', note: '테스트' }],
  });
  assert.equal(good.ok, true);
  assert.equal(good.config.invite_tags.p7k2.tag, 'partner_a');
  assert.equal(good.config.canary_phrases.length, 1);

  // 배지 및 의심자 표·상세창·설정 UI 렌더링 검증
  assert.equal(ctx.jevWatchSuspectLabel('agency_or_trap_probe'), '미끼·대행사 탐색형');
  const rep = ctx.jevWatchReport({
    'visitor_watch.latest_report': JSON.stringify({
      generated_at: '2026-12-30T18:30:00+09:00',
      summary: { immediate_count: 1, digest_count: 0, candidates: 1 },
      items: [{
        cluster_id: 'ip:211.200.10.20',
        ip: '211.200.10.20',
        action: 'immediate_alert',
        suspect_type: 'agency_or_trap_probe',
        jp_trap_hit: true,
        trap_probe_prob: 0.93,
        invite_tag: 'partner_a',
        invite_tag_label: '파트너A',
        invite_slug: 'p7k2',
        warning_badges: ['🪤 미끼링크 통과', '🎫 초대(파트너A)'],
      }],
    }),
  });
  const panel = ctx.jevWatchPanelHtml({ report: rep, config: good.config, isOwner: true });
  assert.match(panel, /🪤 미끼 93%/);
  assert.match(panel, /🎫 초대\(파트너A\)/);
  assert.match(panel, /🪤 미끼·대행사 탐색/);
  assert.match(panel, /id="jevWatchTrapAutoBanOn"/);
  assert.match(panel, /id="jevWatchLlmTrapGuardOn"/);
  assert.match(panel, /id="jevWatchGeminiBotProtectOn"/);
  assert.match(panel, /id="jevWatchTrapNoulMin"/);
  assert.match(panel, /id="jevWatchInviteRows"/);
  assert.match(panel, /id="jevWatchCanaryRows"/);
  // 중복 🪤 미끼링크 통과 배지 칩 방지 확인 (제목 1줄 요약 텍스트와 구분)
  assert.equal((panel.match(/<span[^>]*>🪤 미끼링크 통과<\/span>/g) || []).length, 0);

  // 사용법 모달 정본 동기화 확인
  assert.match(html, /looks_like_trap_or_scraper_probe/);
  assert.match(html, /agency_or_trap_probe/);
  assert.match(html, /jp_trap_auto_ban_enabled/);
  assert.match(html, /JEV_TRAP_RULE=0/);

  // [B9] 33자 태그 및 동적 공용 /go/ 슬러그 충돌 거부
  const badLen = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    invite_tags: { ok1: { tag: 'a'.repeat(33), label: '김', enabled: true } },
  });
  assert.equal(badLen.ok, false);
  const badDyn = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    reserved_relay_slugs: ['summer-evt'],
    invite_tags: { 'summer-evt': { tag: 'partner_b', label: '파트너B', enabled: true } },
  });
  assert.equal(badDyn.ok, false);
  // [R3-B5] 일반 설정 저장 후에도 reserved_relay_slugs 보존 -> 재로드·재저장 시에도 충돌 차단
  const savedDyn = ctx.jevWatchValidateConfig({
    target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
    reserved_relay_slugs: ['summer-evt'],
    invite_tags: {},
  });
  assert.equal(savedDyn.ok, true);
  assert.deepEqual(Array.from(savedDyn.config.reserved_relay_slugs), ['summer-evt']);
  const reloadedDyn = ctx.jevWatchConfig({ 'visitor_watch.config': JSON.stringify(savedDyn.config) }, { preserveLoaded: true });
  assert.equal(ctx.jevWatchValidateConfig({ ...reloadedDyn, invite_tags: { 'summer-evt': { tag: 'partner_b', label: '파트너B', enabled: true } } }).ok, false);

  // [N1] 기존 저장된 초과 카나리(51행·61자)는 로드 시 잘리지 않고 저장 검증에서 차단됨
  const overRows = Array.from({ length: 51 }, (_, i) => ({
    channel: i === 0 ? 'c'.repeat(61) : `ch_${i}`,
    price: 'p', hours: 'h', term: 't', note: 'n',
  }));
  const loadedOver = ctx.jevWatchConfig({
    'visitor_watch.config': JSON.stringify({
      target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
      canary_phrases: overRows,
    }),
  }, { preserveLoaded: true });
  assert.equal(loadedOver.canary_phrases.length, 51);
  assert.equal(loadedOver.canary_phrases[0].channel.length, 61);
  assert.equal(ctx.jevWatchValidateConfig(loadedOver).ok, false);

  // [R4-B3] 기존 DB의 잘못된 trap_noul_min(문자열/null)은 0.70으로 바꾸지 않고 저장 차단·오류 표시
  for (const badVal of ['bad_value', null, 0.05, 1.2]) {
    const ldBad = ctx.jevWatchConfig({
      'visitor_watch.config': JSON.stringify({
        target_regions: [{ id: 'asan', label_ko: '아산시', enabled: true, aliases: ['아산'] }],
        jp_trap_auto_ban_enabled: true,
        trap_noul_min: badVal,
      }),
    }, { preserveLoaded: true });
    assert.equal(ldBad._trap_noul_min_invalid, true);
    assert.equal(ctx.jevWatchValidateConfig(ldBad).ok, false);
    const panelBad = ctx.jevWatchPanelHtml({ report: null, config: ldBad, isOwner: true });
    assert.match(panelBad, /DB 값 오류/);
  }

  // [N2/N3/N4] 사용법 모달에 문턱 0.50 단독 충족 불가 · 면제 경보 제외 · 비검증 제미나이 경보 유지 명시
  assert.match(html, /jp_trap_hit 단독 충족 불가/);
  assert.match(html, /비검증 제미나이 유입\(document\.referrer\)이 미끼를 밟은 경우 차단만 제외하고 경보는 유지/);
  assert.match(html, /안동·VPN·초정밀지문·알림해시·미끼 경보도 함께 제외됩니다/);
});

test('T8 UX 1: 우측 상세창 시간순 전체 방문 타임라인 (최초 진입~최신순) — 임플란트 랜딩·티스토리·합성제외·비동기 조회', async () => {
  const ip6A = '2001:4430:d702:2124:c1e6:a242:b4c1:9abd';
  const ip6B = '2001:4430:4180:ffa9:ec78:4e2:a4c8:799a';
  const ip6C = '2001:4430:4185:11e4:3d4c:d4a5:1811:5b48';
  const landingRows = [
    // 일부러 역순·합성 노이즈 섞어 정렬·제외 검증
    {
      id: 99, created_at: '2026-12-29T05:09:10Z', ip: ip6C, ad: 'implant', session_id: 'synth_rollout_x',
      event_type: 'page_view', stay_sec: 1, detail: { site: 'landing', preview_only: true },
    },
    {
      id: 3, created_at: '2026-12-29T05:09:00Z', ip: ip6C, ad: 'implant', session_id: 's3',
      event_type: 'page_view', stay_sec: 59,
      detail: { site: 'landing', inflow_channel: 'daangn', inapp: 'daangn', path: '/', vid: 'v_g2rprbdw', device_fp_v3: 'fp3_1111222233334444', clarity_id: '1ozvymr', clarity_session_id: '1ye0ww6' },
    },
    {
      id: 4, created_at: '2026-12-29T05:09:15Z', ip: ip6C, ad: 'implant', session_id: 's3',
      event_type: 'offer_popup_show', stay_sec: 59,
      detail: { site: 'landing', inflow_channel: 'daangn', path: '/', vid: 'v_g2rprbdw' },
    },
    {
      id: 1, created_at: '2026-12-23T06:46:00Z', ip: ip6A, ad: 'implant', session_id: 's1',
      event_type: 'page_view', stay_sec: 12,
      detail: { site: null, path: '/', vid: 'v_g2rprbdw', device_fp_v3: 'fp3_1111222233334444', clarity_id: '1ozvymr', clarity_session_id: 'digq0c' },
    },
    {
      id: 2, created_at: '2026-12-25T11:30:00Z', ip: ip6B, ad: 'implant', session_id: 's2',
      event_type: 'offer_popup_show', stay_sec: 33,
      detail: { site: null, path: '/', vid: 'v_g2rprbdw', device_fp_v3: 'fp3_1111222233334444', clarity_id: '1ozvymr', clarity_session_id: '1amfok7' },
    },
  ];
  const ctx = makeSandbox({
    window: {},
    ME: { role: 'owner' },
    sb: {
      from(tbl) {
        assert.equal(tbl, 'landing_events');
        return {
          select() { return this; },
          in() { return this; },
          eq() { return this; },
          order() { return this; },
          range() { return Promise.resolve({ data: landingRows, error: null }); },
          limit() { return Promise.resolve({ data: [], error: null }); },
        };
      },
    },
  });

  const item = {
    cluster_id: 'ip:' + ip6C,
    ip: ip6C,
    ips: [ip6C, ip6A, ip6B],
    vids: ['v_g2rprbdw'],
    cities: ['Asan'],
    country: 'KR',
    device_type: 'mobile',
    visits_30d: 3,
    total_dwell_sec: 104,
    last_seen: '2026-12-29T14:09:15+09:00',
  };
  await ctx.jevWatchEnsureVisitorTimeline(item, true);
  const detHtml = ctx.jevWatchDetailHtml({ item, mkFeed: { days: 7, fetchedAt: { 7: Date.now() }, sessionsByDays: { 7: [] } }, isOwner: true });

  // 상단 요약 스트립: 최초 진입(12-23 15:46, 임플란트 랜딩, 직접방문) + 최근 접속 + 총 3회차
  assert.match(detHtml, /🧭 시간순 전체 방문 타임라인 \(최초 진입 → 최신순\)/);
  assert.match(detHtml, /🚪 최초 진입/);
  assert.match(detHtml, /12-23 15:46/);
  assert.match(detHtml, /🎯 임플란트 랜딩/);
  assert.match(detHtml, /임플란트 랜딩 메인/);
  assert.match(detHtml, /총 3회차/);
  // 시간순(1회차 12-23 → 2회차 12-25 → 3회차 12-29) 순서 검증
  const i1 = detHtml.indexOf('<b>1회차</b>');
  const i2 = detHtml.indexOf('<b>2회차</b>');
  const i3 = detHtml.indexOf('<b>3회차</b>');
  assert.ok(i1 > 0 && i2 > i1 && i3 > i2, '1회차 -> 2회차 -> 3회차 과거→최신순이어야 함');
  assert.match(detHtml, /혜택 팝업 노출/);
  assert.match(detHtml, /당근마켓/);
  assert.match(detHtml, /같은 브라우저\(vid\)/);
  assert.doesNotMatch(detHtml, /synth_rollout_x/);
  // Phase 2 precomputed visit_timeline 폴백(티스토리 221.142.107.80)
  const tistoryItem = {
    cluster_id: 'ip:221.142.107.80',
    ip: '221.142.107.80',
    ips: ['221.142.107.80'],
    sites: ['tistory'],
    first_seen: '2026-12-29T10:38:00+09:00',
    last_seen: '2026-12-29T10:39:00+09:00',
    clarity_id: '16x1j64',
    clarity_session_id: '1lcmdv3',
    clarity_player_url: '',
    clarity_recordings_url: 'https://clarity.microsoft.com/projects/view//impressions',
    visit_timeline: [{
      started_at: '2026-12-29T10:38:00+09:00',
      ended_at: '2026-12-29T10:38:57+09:00',
      ip: '221.142.107.80',
      site: 'tistory',
      inflow_channel: 'tistory_relay',
      inapp: 'kakao',
      path: '/46',
      title: '치아교정 부작용, 한번 내려간 잇몸은 다시 올라오지 않습니다',
      dwell_sec: 57,
      sections: ['doctor_jung_yongtae'],
      events: [{ at: '2026-12-29T10:38:00+09:00', type: 'page_view', path: '/46' }, { at: '2026-12-29T10:38:57+09:00', type: 'page_exit', stay_sec: 57 }],
      clarity_id: '16x1j64',
      clarity_session_id: '1lcmdv3',
    }],
  };
  const tsHtml = ctx.jevWatchDetailHtml({ item: tistoryItem, mkFeed: { days: 7, fetchedAt: { 7: Date.now() }, sessionsByDays: { 7: [] } }, isOwner: true, timelineCache: {} });
  assert.match(tsHtml, /📝 티스토리/);
  assert.match(tsHtml, /티스토리·중계 \(카카오 앱\)/);
  assert.match(tsHtml, /치아교정 부작용, 한번 내려간 잇몸은 다시 올라오지 않습니다/);
  assert.match(tsHtml, /정용태 대표원장/);
  assert.match(tsHtml, /페이지 열람/);
  assert.match(tsHtml, /이탈/);
});

test('T8 UX 2: Clarity 영상 바로 보기 / 녹화목록 항상 제공 + 깨진 /view//impressions 차단 + 티스토리 ztdrdbe1m8 보정 + 달력 Clarity 링크', () => {
  const ctx = makeSandbox({ window: {} });

  // 1) 깨진 /view//impressions + 티스토리(221.142.107.80) → ztdrdbe1m8 자동 보정
  const clTs = ctx.jevWatchResolveClarity({
    sites: ['tistory'],
    clarity_id: '16x1j64',
    clarity_session_id: '1lcmdv3',
    clarity_player_url: '',
    clarity_recordings_url: 'https://clarity.microsoft.com/projects/view//impressions',
  });
  assert.equal(clTs.playerUrl, 'https://clarity.microsoft.com/player/ztdrdbe1m8/16x1j64/1lcmdv3');
  assert.equal(clTs.recordingsUrl, 'https://clarity.microsoft.com/projects/view/ztdrdbe1m8/impressions');
  assert.equal(clTs.cid, '16x1j64');

  // 2) 프로젝트 없는 bio 사이트 + 깨진 URL → 절대 /view//impressions 생성 금지
  const clBio = ctx.jevWatchResolveClarity({
    sites: ['bio'],
    clarity_id: 'abc1234',
    clarity_recordings_url: 'https://clarity.microsoft.com/projects/view//impressions',
    clarity_player_url: 'javascript:alert(1)',
  });
  assert.equal(clBio.playerUrl, '');
  assert.equal(clBio.recordingsUrl, '');
  assert.equal(clBio.cid, 'abc1234');

  // 3) clarity_session_id 누락된 홈페이지 방문자 → 녹화목록 + 복사 가능한 Clarity ID 배지 표시
  const noSessHtml = ctx.jevWatchDetailHtml({
    item: {
      cluster_id: 'ip:118.42.10.55',
      ip: '118.42.10.55',
      ips: ['118.42.10.55'],
      sites: ['homepage'],
      clarity_id: 'olduser99',
      clarity_recordings_url: 'https://clarity.microsoft.com/projects/view/ztdrdbe1m8/impressions',
    },
    isOwner: true,
    timelineCache: {},
  });
  assert.doesNotMatch(noSessHtml, /🎥 Clarity 영상 바로 보기/);
  assert.match(noSessHtml, /📺 Clarity 녹화목록/);
  assert.match(noSessHtml, /https:\/\/clarity\.microsoft\.com\/projects\/view\/ztdrdbe1m8\/impressions/);
  assert.match(noSessHtml, /📋 Clarity ID: olduser99/);
  assert.doesNotMatch(noSessHtml, /\/view\/\/impressions/);

  // 4) playerUrl 있는 방문자 → 🎥 Clarity 영상 바로 보기 + 동반 📺 Clarity 녹화목록 + ID 복사
  const withSessHtml = ctx.jevWatchDetailHtml({
    item: {
      cluster_id: 'ip:221.142.107.80',
      ip: '221.142.107.80',
      ips: ['221.142.107.80'],
      sites: ['tistory'],
      clarity_id: '16x1j64',
      clarity_session_id: '1lcmdv3',
      clarity_recordings_url: 'https://clarity.microsoft.com/projects/view//impressions',
    },
    isOwner: true,
    timelineCache: {},
  });
  assert.match(withSessHtml, /🎥 Clarity 영상 바로 보기/);
  assert.match(withSessHtml, /📺 Clarity 녹화목록/);
  assert.match(withSessHtml, /https:\/\/clarity\.microsoft\.com\/player\/ztdrdbe1m8\/16x1j64\/1lcmdv3/);
  assert.doesNotMatch(withSessHtml, /\/view\/\/impressions/);

  // 5) 캘린더 펼침 행에도 Clarity 링크 제공
  ctx.window._trafficCalState = {
    month: '2026-12', start: '2026-12-29', end: '2026-12-29', mode: 'all', query: '',
    expandedIp: '221.142.107.80',
    dayCounts: { '2026-12-29': 1 }, dayIps: {}, dayBlockedIps: {}, dayHome403: {},
    loadedHome403Months: {}, loadingHome403Months: {}, loadedMonths: { '2026-12': true }, loadingMonths: {},
    allRows: [{
      ip: '221.142.107.80', country: 'KR', city: 'Asan', isMobile: true,
      events: 10, blockedCount: 0, dwell: 57, paths: ['/46'], sections: ['doctor_jung_yongtae'],
      clicks: [], cid: '16x1j64', csid: '1lcmdv3', sites: ['tistory'],
      timeline: [{ at: '2026-12-29T01:38:00Z', path: '/46', type: 'page_view', label: '', stay: 57 }],
      firstAt: '2026-12-29T01:38:00Z', lastAt: '2026-12-29T01:39:00Z',
    }],
    allKey: '2026-12-29_2026-12-29', allLoading: false, allError: '',
    blockHistOpen: {}, blockHistCache: {},
  };
  const calHtml = ctx.trafficCalResultsBodyHtml({ report: { items: [] }, labelMap: new Map(), isOwner: true });
  assert.match(calHtml, /🎥 Clarity/);
  assert.match(calHtml, /📺 Clarity 목록/);
  assert.match(calHtml, /https:\/\/clarity\.microsoft\.com\/player\/ztdrdbe1m8\/16x1j64\/1lcmdv3/);
});

test('T8 UX 3: 달력 🛡️ 재진입 막음 행(211.249.40.22)에서 차단 원본(211.249.40.23) 및 기존 진입 기록 보기', async () => {
  const settings = {
    'visitor_watch.ban_archive': JSON.stringify({
      updated_at: '2026-12-29T06:00:00+09:00',
      items: [
        {
          key: 'fp3:fp3_389dbe0d198ba9f3',
          fp3: 'fp3_389dbe0d198ba9f3',
          ip: '',
          strong_ban_source_ip: '211.249.40.23',
          banned_at: '2026-12-27T02:25:00+09:00',
          source: 'manual_owner_strong_fp3',
          memo: '강력차단 파생 fp3',
        },
        {
          key: 'ip:211.249.40.23',
          ip: '211.249.40.23',
          banned_at: '2026-12-23T12:52:02+09:00',
          source: 'manual_owner_strong',
          memo: '원장 일괄 차단(2026-12-23) · 서울 PC 주기감시',
          strong_ban_keys: ['fp3:fp3_389dbe0d198ba9f3'],
          clarity_id: '1r5gnrp',
          clarity_session_id: 'j2eyf0',
          clarity_player_url: 'https://clarity.microsoft.com/player/ztdrdbe1m8/1r5gnrp/j2eyf0',
          clarity_recordings_url: 'https://clarity.microsoft.com/projects/view/ztdrdbe1m8/impressions',
        },
      ],
    }),
  };
  const priorRows = [
    {
      id: 101, created_at: '2026-12-15T15:44:00Z', ip: '211.249.40.23', ad: 'homepage', session_id: 'p1',
      event_type: 'page_view', stay_sec: 33, detail: { site: 'homepage', path: '/', inflow_channel: 'direct' },
    },
    {
      id: 102, created_at: '2026-12-22T05:33:00Z', ip: '211.249.40.23', ad: 'homepage', session_id: 'p2',
      event_type: 'page_view', stay_sec: 30,
      detail: { site: 'homepage', path: '/', clarity_id: '1r5gnrp', clarity_session_id: 'j2eyf0', section_key: 'pricing_non_covered' },
    },
    {
      id: 103, created_at: '2026-12-22T08:04:00Z', ip: '211.249.40.6', ad: 'homepage', session_id: 'p3',
      event_type: 'page_view', stay_sec: 61,
      detail: { site: 'homepage', path: '/', device_fp_v3: 'fp3_389dbe0d198ba9f3', clarity_id: '1lz3hf9', clarity_session_id: 'xnc7k3' },
    },
  ];
  const labelMap = new Map([
    ['ip:211.249.40.23', { key: 'ip:211.249.40.23', label: 'banned', memo: '원장 일괄 차단(2026-12-23) · 서울 PC 주기감시', updated_at: '2026-12-23T12:52:02+09:00' }],
    ['fp3:fp3_389dbe0d198ba9f3', { key: 'fp3:fp3_389dbe0d198ba9f3', label: 'banned', memo: '강력차단 fp3', updated_at: '2026-12-27T02:25:00+09:00' }],
  ]);

  const ctx = makeSandbox({
    window: {
      _trafficCalState: {
        month: '2026-12', start: '2026-12-29', end: '2026-12-29', mode: 'all', query: '',
        expandedIp: '211.249.40.22',
        dayCounts: { '2026-12-29': 1 }, dayIps: {}, dayBlockedIps: { '2026-12-29': ['211.249.40.22'] }, dayHome403: {},
        loadedHome403Months: {}, loadingHome403Months: {}, loadedMonths: { '2026-12': true }, loadingMonths: {},
        allRows: [{
          ip: '211.249.40.22', country: 'KR', city: 'Seoul', isMobile: false,
          events: 3, blockedCount: 1, blockReasons: ['fp3'],
          vids: [], fp2s: [], fp3s: ['fp3_389dbe0d198ba9f3'], sites: ['homepage'],
          dwell: 1, paths: ['/'], sections: [], clicks: [], cid: '', csid: '',
          timeline: [
            { at: '2026-12-28T20:48:58Z', path: '/', type: 'popup_show', label: '', stay: 0 },
            { at: '2026-12-28T20:48:59Z', path: '/', type: 'banned_blocked', label: '', stay: 0, reason: 'fp3', fp3: 'fp3_389dbe0d198ba9f3' },
          ],
          firstAt: '2026-12-28T20:48:58Z', lastAt: '2026-12-28T20:48:59Z',
        }],
        allKey: '2026-12-29_2026-12-29', allLoading: false, allError: '',
        blockHistOpen: {}, blockHistCache: {},
      },
      _jevWatchLastArgs: { report: { items: [] }, labelMap },
    },
    ME: { role: 'owner' },
    SETTINGS: settings,
    TRAFFIC_LABEL_MAP: labelMap,
    sb: {
      from(tbl) {
        return {
          select() { return this; },
          eq(_c, v) { this._v = v; return this; },
          in(_c, arr) { this._arr = arr; return this; },
          order() { return this; },
          limit() {
            if (tbl === 'landing_events') {
              if (this._v === '211.249.40.23') return Promise.resolve({ data: priorRows.slice(0, 2), error: null });
              if (this._v === 'fp3_389dbe0d198ba9f3') return Promise.resolve({ data: [priorRows[2]], error: null });
            }
            return Promise.resolve({ data: [], error: null });
          },
        };
      },
    },
  });

  // 1) 닫힌 상태: 📜 기존 차단·진입 기록 보기 버튼 노출 + 타임라인에 근거(정밀지문 v3 일치) 표시
  const beforeHtml = ctx.trafficCalResultsBodyHtml({ report: { items: [] }, labelMap, isOwner: true, settings });
  assert.match(beforeHtml, /🛡️ 재진입 막음 1회/);
  assert.match(beforeHtml, /📜 기존 차단·진입 기록 보기/);
  assert.match(beforeHtml, /근거: 정밀지문 v3 일치/);

  // 2) 버튼 열기 + 비동기 로드 → ① 차단 원본(211.249.40.23 · 메모 · 정밀지문 v3) + ② 시간순 기존 진입 기록(12-16 → 12-22)
  ctx.window._trafficCalState.blockHistOpen['211.249.40.22'] = true;
  await ctx.trafficCalLoadBlockHistory('211.249.40.22', true);
  const afterHtml = ctx.trafficCalResultsBodyHtml({ report: { items: [] }, labelMap, isOwner: true, settings });
  assert.match(afterHtml, /① 차단 원본:/);
  assert.match(afterHtml, /211\.249\.40\.23/);
  assert.match(afterHtml, /원장 일괄 차단\(2026-12-23\) · 서울 PC 주기감시/);
  assert.match(afterHtml, /정밀지문 v3 일치/);
  assert.match(afterHtml, /② 기존 진입 기록 \(시간순 · 과거→최신순 · 3회차\)/);
  assert.match(afterHtml, /12-16 00:44/);
  assert.match(afterHtml, /12-22 14:33/);
  assert.match(afterHtml, /12-22 17:04/);
  assert.match(afterHtml, /211\.249\.40\.6/);
  assert.match(afterHtml, /https:\/\/clarity\.microsoft\.com\/player\/ztdrdbe1m8\/1r5gnrp\/j2eyf0/);
  assert.match(afterHtml, /https:\/\/clarity\.microsoft\.com\/player\/ztdrdbe1m8\/1lz3hf9\/xnc7k3/);
});

test('T8 UX 4: 방문연결 v6visit_·캐시 꼬리표(current)·기기 검증 일치 2건 쉬운 한글 개편 및 기술 단서 접힘', () => {
  const ctx = makeSandbox();
  const html = ctx.jevWatchReviewOnlyBadgesHtml({
    first_seen: '2026-12-23T15:46:00+09:00',
    sites: ['implant'],
    first_inflow_channel: 'direct',
    visit_ids: ['v6visit_255ac9407c024b74'],
    revisit_statuses: [{ status: 'present', recovered_from: 'current', visit_id: 'v6visit_255ac9407c024b74' }],
    fp4_stricts: ['fp4s_' + 'a'.repeat(32)],
    v6_consistency_checks: [{ id: 'c1', status: 'match' }, { id: 'c2', status: 'match' }],
  });

  const idxDetails = html.indexOf('<details');
  assert.ok(idxDetails > 0, '기술 단서 <details> 블록이 있어야 함');
  const mainPart = html.slice(0, idxDetails);
  const detailsPart = html.slice(idxDetails);

  // 메인 화면에는 쉬운 한글 요약만 표시 (원시 코드 없음)
  assert.match(mainPart, /🚪 최초 진입: 12-23 임플란트 랜딩\(직접 접속\)/);
  assert.match(mainPart, /🔗 연결 근거: 같은 브라우저 저장소 재확인 \+ 초정밀 기기지문 일치 \+ 기기 환경 정상 확인/);
  assert.doesNotMatch(mainPart, /v6visit_|current|fp4s_|consistency|방문연결 v6visit|캐시 꼬리표|기기 검증 일치/);

  // 원시 내부 코드는 접힌 <details> 안으로 이동
  assert.match(detailsPart, /<summary>기술 단서 상세 보기 \(참고 전용\)<\/summary>/);
  assert.match(detailsPart, /v6visit_255ac9407c024b74/);
  assert.match(detailsPart, /현재 브라우저 저장소 · current/);
  assert.match(detailsPart, /fp4s_aaaaaaaaaaa/);
  assert.match(detailsPart, /일치 2건/);
});

test('T8 UX 보안·XSS: 신규 타임라인·Clarity·차단기록·배지의 XSS 완전 이스케이프 및 매니저 비동기 조회 차단', async () => {
  let sbCalled = 0;
  const mgrCtx = makeSandbox({
    ME: { role: 'manager' },
    sb: { from() { sbCalled++; return {}; } },
  });
  await mgrCtx.jevWatchEnsureVisitorTimeline({ ip: '1.2.3.4', ips: ['1.2.3.4'] }, true);
  await mgrCtx.trafficCalLoadBlockHistory('1.2.3.4', true);
  assert.equal(sbCalled, 0, '매니저는 타임라인·차단기록 Supabase 조회 불가');

  const ctx = makeSandbox({ window: {} });
  const xssItem = {
    cluster_id: 'ip:1.2.3.4',
    ip: '1.2.3.4',
    ips: ['1.2.3.4'],
    sites: ['tistory'],
    clarity_id: '16x1j64"<img src=x>',
    clarity_player_url: 'https://evil.example/<script>alert(1)</script>',
    clarity_recordings_url: 'https://clarity.microsoft.com/projects/view//impressions',
    visit_ids: ['v6visit_1234567890abcdef'],
    v4_lie_flags: ['<script>xss_lie()</script>'],
    visit_timeline: [{
      started_at: '2026-12-29T10:00:00+09:00',
      ip: '1.2.3.4',
      site: 'tistory',
      inflow_channel: 'tistory_relay',
      ref_host: 'evil.test/<img src=x onerror=alert(1)>',
      path: '/<script>p()</script>',
      title: '<img src=x onerror=alert(2)>제목',
      dwell_sec: 10,
      events: [{ at: '2026-12-29T10:00:00+09:00', type: 'click', label: '<script>ev()</script>', reason: '<img src=x>' }],
      link_basis: '<svg onload=alert(3)>',
    }],
  };
  const detOut = ctx.jevWatchDetailHtml({ item: xssItem, isOwner: true, timelineCache: {} });
  assert.doesNotMatch(detOut, /<script>|<img src=x|<svg onload=/);
  assert.doesNotMatch(detOut, /\/view\/\/impressions/);
  assert.match(detOut, /&lt;img src=x onerror=alert\(2\)&gt;제목/);
  assert.match(detOut, /&lt;script&gt;xss_lie\(\)&lt;\/script&gt;/);

  const blockXss = ctx.trafficCalBlockHistoryBoxHtml({
    ip: '211.249.40.22',
    row: { ip: '211.249.40.22', blockReasons: ['<script>r()</script>'], fp3s: ['fp3_1111222233334444'] },
    labelMap: new Map([['ip:211.249.40.23', { label: 'banned', memo: '<img src=x onerror=alert(9)>메모' }]]),
    settings: {
      'visitor_watch.ban_archive': JSON.stringify({
        items: [{ key: 'fp3:fp3_1111222233334444', fp3: 'fp3_1111222233334444', strong_ban_source_ip: '211.249.40.23' }],
      }),
    },
    cacheEntry: { status: 'ready', visits: [] },
  });
  assert.doesNotMatch(blockXss, /<script>|<img src=x/);
  assert.match(blockXss, /&lt;img src=x onerror=alert\(9\)&gt;메모/);
});

test('T8 UX 검증 보완 3건: visit_dates 날짜전용 가짜 09:00 방지·homepage_ru 분류·최신 2,000건 문구', () => {
  const ctx = makeSandbox();

  // 1) visit_dates 날짜 전용("2026-12-23") 폴백 시 "12-23"만 출력(가짜 "12-23 09:00" 금지) + 절단 시 "(최신 2,000건 기준)"
  const tlHtml = ctx.jevWatchVisitorTimelineHtml({
    item: {
      ip: '1.2.3.4',
      visit_dates: ['2026-12-25', '2026-12-23'],
      last_seen: '2026-12-29T14:10:00+09:00',
      sites: ['homepage_ru'],
      visits_30d: 2,
      total_dwell_sec: 45,
    },
    timelineEntry: { status: 'ready', visits: [], truncated: true, error: '' },
  });
  assert.match(tlHtml, /<b>12-23<\/b>/);
  assert.doesNotMatch(tlHtml, /12-23 09:00/);
  assert.match(tlHtml, /🇷🇺 러시아어 홈/);
  assert.match(tlHtml, /\(최신 2,000건 기준\)/);
  assert.doesNotMatch(tlHtml, /\(최초 2,000건 기준\)/);

  // 2) jevWatchReviewOnlyBadgesHtml: sites=['homepage_ru'] 오분류 방지 + 구리포트 visit_dates 폴백
  const ruBadgeHtml = ctx.jevWatchReviewOnlyBadgesHtml({
    visit_dates: ['2026-12-26', '2026-12-23'],
    sites: ['homepage_ru'],
    first_inflow_channel: 'direct',
    visit_ids: ['v6visit_abcdef1234567890'],
  });
  assert.match(ruBadgeHtml, /🚪 최초 진입: 12-23 러시아어 홈\(직접 접속\)/);
  assert.doesNotMatch(ruBadgeHtml, /상담 랜딩/);
});

test('M1-A 긴급보강 1~7 및 v3 알림(jevWatchPushKpi·jevWatchPushHashHtml) 보존 종합 검증', async () => {
  // 1) fetchByIps 공용 IP 타 vid 혼입 차단 + vid/site 변경 시 회차 분리(homepage<->homepage_ru 통합)
  const sharedIp = '203.244.50.10';
  const orderCalls = [];
  const mixedRows = [
    { id: 1, created_at: '2026-12-29T01:00:00Z', ip: sharedIp, ad: 'homepage', session_id: 's1', event_type: 'page_view', stay_sec: 10, detail: { site: 'homepage', path: '/', vid: 'v_target1' } },
    { id: 2, created_at: '2026-12-29T01:02:00Z', ip: sharedIp, ad: 'homepage', session_id: 's1', event_type: 'page_view', stay_sec: 15, detail: { site: 'homepage_ru', path: '/index_rs.php', vid: 'v_target1' } },
    { id: 3, created_at: '2026-12-29T01:03:00Z', ip: sharedIp, ad: '', session_id: 's1', event_type: 'revisit_marker', stay_sec: 0, detail: { path: '/' } }, // site/ad·vid 모두 없는 보조/구형 이벤트 → 허용 및 미분할
    { id: 4, created_at: '2026-12-29T01:04:00Z', ip: sharedIp, ad: 'implant', session_id: 's2', event_type: 'page_view', stay_sec: 20, detail: { site: 'landing', path: '/', vid: 'v_target1' } },
    { id: 5, created_at: '2026-12-29T01:05:00Z', ip: sharedIp, ad: 'tistory', session_id: 's3', event_type: 'page_view', stay_sec: 25, detail: { site: 'tistory', path: '/46', vid: 'v_target1' } },
    { id: 6, created_at: '2026-12-29T01:06:00Z', ip: sharedIp, ad: 'relay', session_id: 's4', event_type: 'channel_visit', stay_sec: 5, detail: { site: 'relay', path: '/r', vid: 'v_target1' } },
    { id: 7, created_at: '2026-12-29T01:01:30Z', ip: sharedIp, ad: 'implant', session_id: 'other', event_type: 'page_view', stay_sec: 99, detail: { site: 'landing', path: '/evil_other', vid: 'v_other99' } },
  ];
  const ctx1 = makeSandbox({
    window: {},
    ME: { role: 'owner' },
    sb: {
      from(tbl) {
        assert.equal(tbl, 'landing_events');
        let mode = 'ip';
        return {
          select() { return this; },
          eq(col) { if (col === 'detail->>vid') mode = 'vid'; return this; },
          in() { mode = 'ip'; return this; },
          order(col, opts) { orderCalls.push({ mode, col, opts }); return this; },
          range() { return Promise.resolve({ data: mode === 'ip' ? mixedRows : [], error: null }); },
          limit() { return Promise.resolve({ data: [], error: null }); },
        };
      },
    },
  });
  const item1 = { cluster_id: 'ip:' + sharedIp, ip: sharedIp, ips: [sharedIp], vids: ['V_TARGET1'] };
  await ctx1.jevWatchEnsureVisitorTimeline(item1, true);
  const entry1 = ctx1.jevWatchTimelineCache()['ip:' + sharedIp];
  assert.equal(entry1.status, 'ready');
  // (4) fetchByIps는 created_at descending 순서 요청
  assert.ok(orderCalls.some(o => o.mode === 'ip' && o.col === 'created_at' && o.opts && o.opts.ascending === false));
  // 타 vid(v_other99) 제외 + vid 없는 구형 이벤트 허용
  assert.ok(!entry1.rows.some(r => r.detail && r.detail.vid === 'v_other99'));
  assert.ok(entry1.rows.some(r => r.event_type === 'revisit_marker'));
  // homepage + homepage_ru(한↔러 전환)는 1회차 유지, 이후 landing → tistory → relay 각각 분리되어 총 4회차
  assert.equal(entry1.visits.length, 4);
  assert.equal(entry1.visits[0].siteInfo.key, 'homepage');
  assert.equal(entry1.visits[1].siteInfo.key, 'implant');
  assert.equal(entry1.visits[2].siteInfo.key, 'tistory');
  assert.equal(entry1.visits[3].siteInfo.key, 'relay');

  // 동일 사이트 계열 내에서도 다른 vid가 들어오면 회차 분리
  const vidSplitVisits = ctx1.jevWatchGroupLandingTimeline([
    { id: 10, created_at: '2026-12-29T02:00:00Z', ip: sharedIp, ad: 'homepage', event_type: 'page_view', detail: { site: 'homepage', vid: 'v_aaa' } },
    { id: 11, created_at: '2026-12-29T02:01:00Z', ip: sharedIp, ad: 'homepage', event_type: 'page_view', detail: { site: 'homepage', vid: 'v_bbb' } },
  ]);
  assert.equal(vidSplitVisits.length, 2);

  // 2) headClarity 단일 방문 원자 추출 (playerUrl > recordingsUrl&&cid > cid; 타 방문 짜깁기 금지)
  const ctx2 = makeSandbox({ window: {} });
  const detAtomic = ctx2.jevWatchDetailHtml({
    item: { cluster_id: 'ip:9.9.9.9', ip: '9.9.9.9', ips: ['9.9.9.9'], sites: ['homepage'] },
    isOwner: true,
    rowKey: 'ip:9.9.9.9',
    timelineCache: {
      'ip:9.9.9.9': {
        status: 'ready',
        visits: [
          {
            index: 1, started_at: '2026-12-29T01:00:00Z', ended_at: '2026-12-29T01:01:00Z',
            ip: '9.9.9.9', siteInfo: { key: 'homepage', label: '공식홈', badge: '🌐 공식홈', cls: 'b ok' },
            inflowLabel: '직접방문', entryPath: '/', paths: ['/'], sections: [], events: [], blockReasons: [],
            clarity: { playerUrl: 'https://clarity.microsoft.com/player/ztdrdbe1m8/cid_p1/sess_p1', recordingsUrl: 'https://clarity.microsoft.com/projects/view/ztdrdbe1m8/impressions', cid: 'cid_p1', csid: 'sess_p1', proj: 'ztdrdbe1m8' },
          },
          {
            index: 2, started_at: '2026-12-29T02:00:00Z', ended_at: '2026-12-29T02:01:00Z',
            ip: '9.9.9.9', siteInfo: { key: 'implant', label: '임플란트 랜딩', badge: '🎯 임플란트 랜딩', cls: 'b ok' },
            inflowLabel: '직접방문', entryPath: '/', paths: ['/'], sections: [], events: [], blockReasons: [],
            clarity: { playerUrl: '', recordingsUrl: 'https://clarity.microsoft.com/projects/view/ztdr9m0tp8/impressions', cid: 'cid_v2_other', csid: '', proj: 'ztdr9m0tp8' },
          },
        ],
      },
    },
  });
  const headPart = detAtomic.slice(0, detAtomic.indexOf('🧭 시간순 전체 방문 타임라인'));
  assert.match(headPart, /https:\/\/clarity\.microsoft\.com\/player\/ztdrdbe1m8\/cid_p1\/sess_p1/);
  assert.match(headPart, /Clarity ID: cid_p1/);
  assert.doesNotMatch(headPart, /cid_v2_other/);

  // 3) 📺 Clarity 녹화목록 클릭 시 cid 복사 + 비차단 토스트 (alert/prompt 차단 없음)
  const recBtns = ctx2.jevWatchClarityButtonsHtml({
    playerUrl: '',
    recordingsUrl: 'https://clarity.microsoft.com/projects/view/ztdrdbe1m8/impressions',
    cid: 'cid_copy99',
  }, { compact: false, stopProp: true });
  assert.match(recBtns, /onclick="event\.stopPropagation\(\);jevWatchCopyCid\('cid_copy99',\{silent:true\}\)"/);
  assert.match(recBtns, /📺 Clarity 녹화목록/);

  const copiedTexts = [];
  const toastNodes = {};
  let alertCalls = 0, promptCalls = 0;
  const toastCtx = makeSandbox({
    navigator: { clipboard: { writeText: async t => { copiedTexts.push(t); } } },
    alert: () => { alertCalls++; },
    prompt: () => { promptCalls++; },
    setTimeout: () => 1,
    clearTimeout: () => {},
    document: {
      body: { appendChild: el => { toastNodes[el.id] = el; } },
      getElementById: id => toastNodes[id] || null,
      createElement: () => ({ id: '', style: {}, setAttribute() {}, textContent: '' }),
    },
  });
  toastCtx.jevWatchCopyCid('cid_copy99', { silent: true });
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(copiedTexts, ['cid_copy99']);
  assert.equal(alertCalls, 0);
  assert.equal(promptCalls, 0);
  assert.match(toastNodes.jevWatchToast.textContent, /Clarity ID\(cid_copy99\)를 복사했습니다 — 녹화목록 필터에 붙여넣기/);

  // 4) fetchByVids 오류 표면화 + 5분 TTL 재조회 검증
  let fetchCnt = 0;
  const ttlItem = { cluster_id: 'ip:7.7.7.7', ip: '7.7.7.7', ips: ['7.7.7.7'], vids: ['v_failvid1'] };
  const ttlCtx = makeSandbox({
    window: {},
    ME: { role: 'owner' },
    sb: {
      from() {
        let isVid = false;
        return {
          select() { return this; },
          eq(col) { if (col === 'detail->>vid') isVid = true; return this; },
          in() { return this; },
          order() { return this; },
          range() {
            fetchCnt++;
            return Promise.resolve({ data: [{ id: 1, created_at: '2026-12-29T01:00:00Z', ip: '7.7.7.7', ad: 'homepage', event_type: 'page_view', detail: { site: 'homepage', vid: 'v_failvid1' } }], error: null });
          },
          limit() {
            if (isVid) return Promise.resolve({ data: null, error: { message: 'vid query timeout' } });
            return Promise.resolve({ data: [], error: null });
          },
        };
      },
    },
  });
  await ttlCtx.jevWatchEnsureVisitorTimeline(ttlItem, false);
  assert.equal(fetchCnt, 1);
  const ttlEntry = ttlCtx.jevWatchTimelineCache()['ip:7.7.7.7'];
  assert.equal(ttlEntry.vidError, 'vid query timeout');
  assert.ok(Number.isFinite(ttlEntry.fetchedAt) && ttlEntry.fetchedAt > 0);
  const errHtml = ttlCtx.jevWatchVisitorTimelineHtml({ item: ttlItem, timelineEntry: ttlEntry });
  assert.match(errHtml, /일부 브라우저\(vid\) 추가 이력 조회 실패: vid query timeout/);

  // 5분 이내 재호출 → 캐시 적중(fetchCnt 증가 없음), 5분 초과 시 → 재조회
  await ttlCtx.jevWatchEnsureVisitorTimeline(ttlItem, false);
  assert.equal(fetchCnt, 1);
  ttlEntry.fetchedAt = Date.now() - 300001;
  await ttlCtx.jevWatchEnsureVisitorTimeline(ttlItem, false);
  assert.equal(fetchCnt, 2);

  // 5) 미번역 영문 이벤트 9종 한글화
  const evPairs = [
    ['ctrl_shortcut', 'Ctrl 단축키'],
    ['contextmenu', '우클릭'],
    ['copy', '복사 시도'],
    ['print', '인쇄 시도'],
    ['device_fp_v6', '기기지문 v6 확인'],
    ['relay_log', '중계링크 기록'],
    ['form_input', '상담 폼 입력'],
    ['lead_submit', '상담 신청 제출'],
    ['consult_submit', '상담 접수 완료'],
  ];
  for (const [evKey, evKo] of evPairs) {
    assert.equal(ctx2.jevWatchTimelineEvKo(evKey), evKo);
  }

  // 6) Clarity 프로젝트 매핑 단일화 (TRAFFIC_CLARITY_PROJECTS + jevWatchClarityProjForSite + jevWatchClarityProjKey)
  assert.match(html, /const TRAFFIC_CLARITY_PROJECTS=\{homepage:'ztdrdbe1m8',homepage_ru:'ztdrdbe1m8',tistory:'ztdrdbe1m8',landing:'ztdr9m0tp8',implant:'ztdr9m0tp8',ortho:'ztdr9m0tp8'\};/);
  assert.equal(ctx2.jevWatchClarityProjForSite('homepage_ru', ''), 'ztdrdbe1m8');
  assert.equal(ctx2.jevWatchClarityProjForSite('tistory', ''), 'ztdrdbe1m8');
  assert.equal(ctx2.jevWatchClarityProjForSite('landing', ''), 'ztdr9m0tp8');
  assert.equal(ctx2.jevWatchClarityProjForSite('bio', ''), '');
  assert.equal(ctx2.jevWatchClarityProjKey({ site: 'homepage_ru' }), 'ztdrdbe1m8');
  assert.equal(ctx2.jevWatchClarityProjKey({ sites: ['homepage', 'homepage_ru'] }), 'ztdrdbe1m8');
  const ruCl = ctx2.jevWatchResolveClarity({ sites: ['homepage_ru'], clarity_id: 'ru9999', clarity_session_id: 'rsess1' });
  assert.equal(ruCl.playerUrl, 'https://clarity.microsoft.com/player/ztdrdbe1m8/ru9999/rsess1');
  assert.equal(ruCl.recordingsUrl, 'https://clarity.microsoft.com/projects/view/ztdrdbe1m8/impressions');

  // 7) 4상태 분리(loading / error / fallback / empty) + 1280px 이하 jevWatchSelectRow 자동 스크롤
  const stateItem = { ip: '5.5.5.5', ips: ['5.5.5.5'], sites: ['homepage'] };
  const sLoading = ctx2.jevWatchVisitorTimelineHtml({ item: stateItem, timelineEntry: { status: 'loading', visits: [] } });
  const sErr = ctx2.jevWatchVisitorTimelineHtml({ item: stateItem, timelineEntry: { status: 'error', error: 'DB 다운', visits: [] } });
  const sEmpty = ctx2.jevWatchVisitorTimelineHtml({ item: stateItem, timelineEntry: { status: 'ready', visits: [] } });
  const sFallback = ctx2.jevWatchVisitorTimelineHtml({
    item: {
      ...stateItem,
      visit_timeline: [{ started_at: '2026-12-29T10:00:00+09:00', site: 'homepage', path: '/', dwell_sec: 10, events: [] }],
    },
    timelineEntry: { status: 'loading', visits: [] },
  });
  assert.match(sLoading, /불러오는 중…/);
  assert.doesNotMatch(sLoading, /기록이 없습니다/);
  assert.match(sErr, /전체 방문 타임라인 조회 실패: DB 다운/);
  assert.match(sEmpty, /저장된 상세 방문 이벤트 기록이 없습니다/);
  assert.match(sFallback, /요약본/);
  assert.match(sFallback, /1회차/);

  const scrollCalls = [];
  const makeScrollCtx = width => makeSandbox({
    window: { innerWidth: width },
    document: {
      querySelectorAll: () => [],
      getElementById: id => (id === 'jevWatchSplitDetail'
        ? { innerHTML: '', scrollIntoView: opts => scrollCalls.push({ width, opts }) }
        : null),
    },
  });
  makeScrollCtx(1280).jevWatchSelectRow('ip:1.1.1.1');
  makeScrollCtx(1440).jevWatchSelectRow('ip:1.1.1.1');
  assert.equal(scrollCalls.length, 1);
  assert.equal(scrollCalls[0].width, 1280);
  assert.equal(scrollCalls[0].opts.behavior, 'smooth');
  assert.equal(scrollCalls[0].opts.block, 'start');

  // 8) v3 알림 보존 (jevWatchPushKpi & jevWatchPushHashHtml)
  const hashVal = '0123456789abcdef'.repeat(4);
  const v3Panel = ctx2.jevWatchPanelHtml({
    report: {
      generated_at: '2026-12-29T20:00:00+09:00',
      summary: { total_clusters: 1, candidates: 1, immediate_count: 0, digest_count: 1, dropped_count: 0 },
      items: [{ cluster_id: 'ip:8.8.4.4', ip: '8.8.4.4', ips: ['8.8.4.4'], cities: ['Asan'], country: 'KR' }],
    },
    isOwner: true,
    mkFeed: {
      days: 7,
      summaryByDays: { 7: { push_sessions: 2 } },
      fetchedAt: { 7: Date.now() },
      sessionsByDays: { 7: [{ mk_id: 'mk1', ip: '8.8.4.4', last_dt: '2026-12-29 19:50:00', has_push: 1, consented: 1, push_ep_hash: hashVal, events: 4 }] },
      selectedRowKey: 'ip:8.8.4.4',
      selectedMkIdByRow: {},
      evById: {},
      evBusy: {},
      evFilter: 'all',
    },
  });
  assert.match(v3Panel, /id="jevWatchPushKpi"/);
  assert.match(v3Panel, /알림해시 01234567/);
});

test('M2-A: 달력 경합 가드(allReqSeq/monthReqSeq/home403ReqSeq), jevWatchIsWarningItem 단일 정본, normSiteFamily unknown 폴백', async () => {
  // 1) trafficCalLoadAllVisitors 경합 가드 (느린 구요청 성공·실패 및 동일날짜 재요청 모두 차단)
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const d1 = deferred();
  const d2 = deferred();
  const d3 = deferred();
  let callIdx = 0;
  const calRaceCtx = makeSandbox({
    ME: { role: 'owner' },
    window: {},
    trafficCalRerender: () => {},
    sb: {
      from() {
        return {
          select() { return this; },
          gte() { return this; },
          lt() { return this; },
          order() { return this; },
          range() {
            callIdx++;
            if (callIdx === 1) return d1.promise;
            if (callIdx === 2) return d2.promise;
            return d3.promise;
          },
        };
      },
    },
  });
  const p1 = calRaceCtx.trafficCalLoadAllVisitors('2026-12-20', '2026-12-20'); // seq 1 (slow)
  const p2 = calRaceCtx.trafficCalLoadAllVisitors('2026-12-21', '2026-12-21'); // seq 2 (fast)
  d2.resolve({
    data: [{ ip: '2.2.2.2', country: 'KR', city: 'Seoul', ad: 'homepage', event_type: 'page_view', detail: {}, created_at: '2026-12-21T01:00:00Z' }],
    error: null,
  });
  await p2;
  assert.equal(calRaceCtx.trafficCalState().allRows.length, 1);
  assert.equal(calRaceCtx.trafficCalState().allRows[0].ip, '2.2.2.2');
  assert.equal(calRaceCtx.trafficCalState().allLoading, false);

  // 이제 오래된 p1이 뒤늦게 오류 또는 구데이터로 완료돼도 p2 결과를 덮어쓰지 않음
  d1.resolve({ data: null, error: { message: 'stale error' } });
  await p1;
  assert.equal(calRaceCtx.trafficCalState().allKey, '2026-12-21_2026-12-21');
  assert.equal(calRaceCtx.trafficCalState().allError, '');
  assert.equal(calRaceCtx.trafficCalState().allRows.length, 1);
  assert.equal(calRaceCtx.trafficCalState().allRows[0].ip, '2.2.2.2');

  // 동일 날짜(2026-12-21) 재요청 중 새 요청(seq 3)이 먼저 시작한 뒤 구요청이 끼어들어도 seq로 차단
  const d1b = deferred();
  callIdx = 0;
  const calSameCtx = makeSandbox({
    ME: { role: 'owner' },
    window: {},
    trafficCalRerender: () => {},
    sb: {
      from() {
        return {
          select() { return this; },
          gte() { return this; },
          lt() { return this; },
          order() { return this; },
          range() {
            callIdx++;
            if (callIdx === 1) return d1b.promise;
            if (callIdx === 2) return Promise.resolve({ data: [], error: null });
            return Promise.resolve({ data: [{ ip: '9.9.9.9', country: 'KR', city: 'Asan', ad: 'homepage', event_type: 'page_view', detail: {}, created_at: '2026-12-20T05:00:00Z' }], error: null });
          },
        };
      },
    },
  });
  const s1 = calSameCtx.trafficCalLoadAllVisitors('2026-12-20', '2026-12-20'); // seq 1
  const s2 = calSameCtx.trafficCalLoadAllVisitors('2026-12-21', '2026-12-21'); // seq 2
  await s2;
  const s3 = calSameCtx.trafficCalLoadAllVisitors('2026-12-20', '2026-12-20'); // seq 3 (same key as s1!)
  await s3;
  d1b.resolve({ data: [{ ip: '1.1.1.1', country: 'KR', city: 'Busan', ad: 'homepage', event_type: 'page_view', detail: {}, created_at: '2026-12-20T01:00:00Z' }], error: null });
  await s1;
  assert.equal(calSameCtx.trafficCalState().allRows.length, 1);
  assert.equal(calSameCtx.trafficCalState().allRows[0].ip, '9.9.9.9');

  // 2) trafficCalEnsureMonthCounts & trafficCalEnsureHome403Month 경합 가드
  const m1 = deferred();
  const m2 = deferred();
  let mIdx = 0;
  const monthRaceCtx = makeSandbox({
    ME: { role: 'owner' },
    window: {},
    trafficNormalizeIp: x => String(x || '').trim(),
    trafficCalEnsureHome403Month: () => {},
    trafficCalRerender: () => {},
    sb: {
      from() {
        return {
          select() { return this; },
          gte() { return this; },
          lt() { return this; },
          order() { return this; },
          range() { mIdx++; return mIdx === 1 ? m1.promise : m2.promise; },
        };
      },
    },
  });
  const mp1 = monthRaceCtx.trafficCalEnsureMonthCounts('2026-12');
  const mp2 = monthRaceCtx.trafficCalEnsureMonthCounts('2026-12', true);
  m2.resolve({ data: [{ ip: '22.22.22.22', event_type: 'page_view', detail: {}, created_at: '2026-12-28T03:00:00Z' }], error: null });
  await mp2;
  m1.resolve({ data: [{ ip: '11.11.11.11', event_type: 'page_view', detail: {}, created_at: '2026-12-28T01:00:00Z' }], error: null });
  await mp1;
  assert.deepEqual(Array.from(monthRaceCtx.trafficCalState().dayIps['2026-12-28']), ['22.22.22.22']);
  assert.equal(monthRaceCtx.trafficCalState().loadingMonths['2026-12'], false);

  const h1 = deferred();
  const h2 = deferred();
  let hIdx = 0;
  const h403Ctx = makeSandbox({
    ME: { role: 'owner' },
    window: {},
    trafficNormalizeIp: x => String(x || '').trim(),
    trafficCalRerender: () => {},
    sb: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
    fetch: async () => { hIdx++; return hIdx === 1 ? h1.promise : h2.promise; },
  });
  const hp1 = h403Ctx.trafficCalEnsureHome403Month('2026-12');
  await new Promise(r => setTimeout(r, 0));
  const hp2 = h403Ctx.trafficCalEnsureHome403Month('2026-12', true);
  h2.resolve({ ok: true, json: async () => ({ ok: true, by_day: { '2026-12-28': { '44.44.44.44': { count: 2 } } } }) });
  await hp2;
  h1.resolve({ ok: true, json: async () => ({ ok: true, by_day: { '2026-12-28': { '33.33.33.33': { count: 9 } } } }) });
  await hp1;
  assert.deepEqual(Object.keys(h403Ctx.trafficCalState().dayHome403['2026-12-28']), ['44.44.44.44']);
  assert.equal(h403Ctx.trafficCalState().loadingHome403Months['2026-12'], false);

  // 3) jevWatchIsWarningItem 단일 정본: mobile_region_ref_label 제외 · warning_risk 최우선 · 정보배지 제외 · ctrl_strike_count 우선
  const wCtx = makeSandbox({ window: {} });
  assert.equal(wCtx.jevWatchIsWarningItem({ mobile_region_ref_label: '📍 서울 기지국 참고', warning_risk: false }), false);
  assert.equal(wCtx.jevWatchIsWarningItem({ mobile_region_ref_label: '📍 서울 기지국 참고' }), false);
  assert.equal(wCtx.jevWatchIsWarningItem({ warning_risk: false, warning_badges: ['🚨 거짓배지'], ctrl_count: 3 }), false);
  assert.equal(wCtx.jevWatchIsWarningItem({ warning_risk: true, warning_badges: [] }), true);
  // 레거시(warning_risk 미포함): 정보성 배지만 있으면 false, 위험 배지면 true, ctrl_strike_count=0이면 ctrl_count 무시
  assert.equal(wCtx.jevWatchIsWarningItem({ warning_badges: ['ℹ️ 안내', '🍏 아이폰', '📍 부산 참고', '🔗 중계'] }), false);
  assert.equal(wCtx.jevWatchIsWarningItem({ ctrl_strike_count: 0, ctrl_count: 2 }), false);
  assert.equal(wCtx.jevWatchIsWarningItem({ ctrl_strike_count: 1 }), true);
  for (const rb of ['🚨 VPN', '⚠️ 단축키', '🔎 지문', '📋 복사', '🖨️ 인쇄', '🔄 재접속', '🌐 해외']) {
    assert.equal(wCtx.jevWatchIsWarningItem({ warning_badges: ['📍 부산 참고', rb] }), true, `${rb} must count as warning`);
  }

  // warnRepCnt와 달력 warnMatchedCnt 일치 검증
  const repItems = [
    { cluster_id: 'ip:1.1.1.1', ip: '1.1.1.1', visit_dates: ['2026-12-28'], last_seen: '2026-12-28T10:00:00+09:00', warning_risk: true, warning_badges: ['⚠️ 단축키'] },
    { cluster_id: 'ip:2.2.2.2', ip: '2.2.2.2', visit_dates: ['2026-12-28'], last_seen: '2026-12-28T11:00:00+09:00', warning_risk: false, mobile_region_ref_label: '📍 서울 기지국 참고' },
  ];
  const repMatchHtml = wCtx.jevWatchPanelHtml({
    report: { generated_at: '2026-12-28T12:00:00+09:00', summary: { total_clusters: 2, candidates: 2, immediate_count: 1, digest_count: 1, dropped_count: 0 }, items: repItems },
    isOwner: true,
  });
  wCtx.window._trafficCalState = { month: '2026-12', start: '2026-12-28', end: '2026-12-28', mode: 'warn', dayCounts: {}, dayIps: {}, dayBlockedIps: {}, dayHome403: {}, loadedHome403Months: { '2026-12': true }, loadingHome403Months: {}, loadedMonths: { '2026-12': true }, loadingMonths: {}, allRows: [], allKey: '', allLoading: false, allError: '', blockHistOpen: {}, blockHistCache: {} };
  const calMatchHtml = wCtx.trafficCalCardHtml({ report: { items: repItems }, isOwner: true, labelMap: new Map() });
  assert.match(repMatchHtml, /⚠️ 위험경고 1건/);
  assert.match(calMatchHtml, /⚠️ 위험경고 \(1\)/);

  // 4) normSiteFamily: site === 'unknown'일 때 adVal('implant')로 폴백
  const unkVisits = wCtx.jevWatchGroupLandingTimeline([
    { id: 1, created_at: '2026-12-29T03:00:00Z', ip: '8.8.8.8', ad: 'implant', event_type: 'page_view', detail: { site: 'unknown', path: '/', vid: 'v_unk1' } },
    { id: 2, created_at: '2026-12-29T03:01:00Z', ip: '8.8.8.8', ad: 'implant', event_type: 'offer_popup_show', detail: { site: 'landing', path: '/', vid: 'v_unk1' } },
    { id: 3, created_at: '2026-12-29T03:02:00Z', ip: '8.8.8.8', ad: 'homepage', event_type: 'page_view', detail: { site: 'homepage', path: '/', vid: 'v_unk1' } },
  ]);
  assert.equal(unkVisits.length, 2, 'unknown+implant와 landing+implant는 한 방문, 이후 homepage는 분리');
  assert.equal(unkVisits[0].siteInfo.key, 'implant');
  assert.equal(unkVisits[1].siteInfo.key, 'homepage');
});

test('M3-A: #trafficHealthStrip · 8대 신호등 · 치명결함 빨간 오버라이드 · 2클릭 드릴다운 · SETTINGS worker_heartbeat 우선', () => {
  const nowMs = Date.parse('2026-12-29T15:00:00+09:00');
  const isoAgo = min => new Date(nowMs - min * 60000).toISOString();
  const baseHealthyArgs = {
    nowMs,
    report: {
      generated_at: isoAgo(10),
      config_ok: true,
      labels_truncated: false,
      mkstat_status: 'ok',
      fail_open_summary: { total_hits: 0 },
      sync_health: {
        cf_sync: { ok: true, status: 'synced', age_min: 5 },
        ban_wal: { ok: true, unresolved_total: 0, stale_30m: false },
        feed_truncated: false,
      },
      items: [
        { ip: '1.1.1.1', sites: ['tistory'], clarity_session_id: 'cs1', clarity_player_url: 'https://clarity.microsoft.com/player/ztdrdbe1m8/c1/cs1' },
        { ip: '2.2.2.2', sites: ['homepage_ru'], clarity_session_id: 'cs2' },
        { ip: '3.3.3.3', sites: ['bio'] }, // Clarity 대상 외 채널
      ],
    },
    trackerHealth: {
      checked_at: isoAgo(15),
      site_ok: true,
      cors_ok: true,
      mkstat_status: 'ok',
      channel_stats: {
        homepage: { ok: true, count_24h: 10, median_28d: 8 },
        homepage_ru: { ok: true, count_24h: 4, median_28d: 3 },
        landing: { ok: true, count_24h: 12, median_28d: 10 },
        tistory: { ok: true, count_24h: 5, median_28d: 4 },
        relay: { ok: true, count_24h: 3, median_28d: 3 },
        bio: { ok: false, count_24h: 0, median_28d: 0 }, // 은퇴 채널은 정상 판정에 영향 없음
      },
    },
    banArchive: { items: [{ key: 'ip:9.9.9.9', ip: '9.9.9.9', ad_sync: { naver: 'synced', google: 'synced' } }] },
    settings: {
      'visitor_watch.worker_heartbeat': JSON.stringify({
        checked_at: isoAgo(5),
        ok: true,
        status: 'ok',
        pc_watch_ok: true,
        pc_watch_age_min: 10,
        ban_check_ok: true,
        ban_check_status: 200,
        supabase_read_ok: true,
        tracker_site_ok: true,
        issues: [],
      }),
    },
    calState: { allError: '' },
    timelineCache: {},
  };

  const ctx = makeSandbox({ window: {}, SETTINGS: baseHealthyArgs.settings });
  const mOk = ctx.jevWatchComputeHealthModel(baseHealthyArgs);
  assert.equal(mOk.signals.length, 8);
  assert.equal(mOk.status, 'ok');
  assert.equal(mOk.score, 100);
  assert.equal(mOk.coveragePct, 100);
  assert.equal(mOk.criticalOverride, false);
  assert.ok(mOk.signals.every(s => s.level === 'ok'));

  // 2) 치명 결함 빨간 오버라이드: 7/8 ok(88점)인데 1개 핵심 신호(cf_waf_sync)가 bad면 critical 강제
  const critArgs = {
    ...baseHealthyArgs,
    report: {
      ...baseHealthyArgs.report,
      sync_health: { ...baseHealthyArgs.report.sync_health, cf_sync: { ok: false, status: 'stale_60m', stale_60m: true, age_min: 75 } },
    },
  };
  const mCrit = ctx.jevWatchComputeHealthModel(critArgs);
  assert.equal(mCrit.score, 88);
  assert.equal(mCrit.coveragePct, 100);
  assert.equal(mCrit.criticalOverride, true);
  assert.equal(mCrit.status, 'critical');
  const stripCrit = ctx.jevWatchHealthStripHtml(mCrit);
  assert.match(stripCrit, /id="trafficHealthStrip"/);
  assert.match(stripCrit, /🔴 치명 고장/);
  assert.match(stripCrit, /건강점수 <b>88<\/b>|건강점수 <b>88점<\/b>/);
  assert.match(stripCrit, /측정커버리지 <b>100%<\/b>/);
  assert.match(stripCrit, /onclick="setTrafficSubTab\('health'\)"/);

  // 비핵심 신호(clarity_coverage)만 bad이면 criticalOverride=false, status='warn'
  const warnNonCrit = ctx.jevWatchComputeHealthModel({
    ...baseHealthyArgs,
    report: {
      ...baseHealthyArgs.report,
      items: [
        { ip: '1.1.1.1', sites: ['tistory'], clarity_session_id: '' },
        { ip: '2.2.2.2', sites: ['homepage'], clarity_session_id: '' },
        { ip: '3.3.3.3', sites: ['landing'], clarity_session_id: '' },
      ],
    },
  });
  assert.equal(warnNonCrit.criticalOverride, false);
  assert.equal(warnNonCrit.status, 'warn');

  // 3) M4 이전 fail_open_summary 미존재 + worker_heartbeat 미연결 중립 처리 (가짜 치명/0 오인 금지)
  const preDeployArgs = {
    ...baseHealthyArgs,
    report: {
      ...baseHealthyArgs.report,
      mkstat_status: undefined,
      fail_open_summary: undefined,
      sync_health: { cf_sync: { ok: true, status: 'synced', age_min: 5 }, ban_wal: { ok: true, unresolved_total: 0 } },
    },
    trackerHealth: { ...baseHealthyArgs.trackerHealth, mkstat_status: undefined },
    settings: {},
  };
  const ctxPre = makeSandbox({ window: {}, SETTINGS: {} });
  const mPre = ctxPre.jevWatchComputeHealthModel(preDeployArgs);
  const sigMk = mPre.signals.find(s => s.id === 'cafe24_mkstat');
  const sigHb = mPre.signals.find(s => s.id === 'cf_worker_heartbeat');
  assert.equal(sigMk.level, 'unconnected');
  assert.match(sigMk.summary, /미연결/);
  assert.doesNotMatch(sigMk.summary, /0건/);
  assert.equal(sigHb.level, 'unconnected');
  assert.equal(mPre.coveragePct, 75);
  assert.equal(mPre.score, 100);
  assert.equal(mPre.status, 'ok');

  // mkstat_status='ok' 이고 fail_open_summary만 없을 때는 ok + 'Fail-Open 미연결'
  const mPreMk = ctxPre.jevWatchComputeHealthModel({
    ...preDeployArgs,
    trackerHealth: { ...baseHealthyArgs.trackerHealth, mkstat_status: 'ok' },
  });
  const sigMkOk = mPreMk.signals.find(s => s.id === 'cafe24_mkstat');
  assert.equal(sigMkOk.level, 'ok');
  assert.match(sigMkOk.summary, /Fail-Open 미연결/);

  // 4) SETTINGS['visitor_watch.worker_heartbeat'] 직접 값이 latest_report 폴백보다 우선
  const mHbOverride = ctx.jevWatchComputeHealthModel({
    ...baseHealthyArgs,
    report: {
      ...baseHealthyArgs.report,
      worker_heartbeat: { checked_at: isoAgo(120), ok: false, status: 'stale', pc_watch_ok: false },
    },
    settings: {
      'visitor_watch.worker_heartbeat': JSON.stringify({
        checked_at: isoAgo(3),
        ok: true,
        status: 'ok',
        pc_watch_ok: true,
        pc_watch_age_min: 10,
        ban_check_ok: true,
        ban_check_status: 200,
        supabase_read_ok: true,
        tracker_site_ok: true,
        issues: [],
      }),
    },
  });
  assert.equal(mHbOverride.heartbeatSource, 'settings');
  assert.equal(mHbOverride.signals.find(s => s.id === 'cf_worker_heartbeat').level, 'ok');

  // SETTINGS worker_heartbeat가 stale(>30m warn, >60m/ok=false bad)인 경우
  const mHbWarn = ctx.jevWatchComputeHealthModel({
    ...baseHealthyArgs,
    settings: {
      'visitor_watch.worker_heartbeat': JSON.stringify({
        checked_at: isoAgo(40), ok: true, status: 'warn', pc_watch_ok: true, ban_check_ok: true, supabase_read_ok: true,
      }),
    },
  });
  assert.equal(mHbWarn.signals.find(s => s.id === 'cf_worker_heartbeat').level, 'warn');

  // 5) 관제 상태 패널 렌더 + 2클릭 드릴다운
  const panelHtml = ctx.jevWatchHealthPanelHtml(mCrit);
  assert.match(panelHtml, /id="trafficHealthPanel"/);
  assert.match(panelHtml, /data-tr-sec="health"/);
  assert.match(panelHtml, /치명 결함 오버라이드 발동/);
  for (const sig of mCrit.signals) {
    assert.match(panelHtml, new RegExp(`data-health-card="${sig.id}"`));
    assert.match(panelHtml, new RegExp(`data-health-drill="${sig.id}"`));
  }

  const drillCalls = [];
  const drillCtx = makeSandbox({
    window: { _jevWatchFilter: '24h' },
    setTrafficSubTab: tab => drillCalls.push(['tab', tab]),
    setTrafficBanFilter: f => drillCalls.push(['banFilter', f]),
    document: {
      getElementById: () => ({ scrollIntoView: () => drillCalls.push(['scroll']) }),
    },
  });
  drillCtx.trafficHealthDrilldown('ban', { banFilter: 'warn' });
  drillCtx.trafficHealthDrilldown('suspect', { suspectFilter: 'all' });
  assert.deepEqual(drillCalls, [['tab', 'ban'], ['banFilter', 'warn'], ['scroll'], ['tab', 'suspect'], ['scroll']]);
  assert.equal(drillCtx.window._jevWatchFilter, 'all');

  // 6) hr.html 정적 배선 + 기존 기능 보존 확인
  assert.match(html, /#trafficTablesWrap\[data-tr-active="health"\]/);
  assert.match(html, /id:'health',label:'🩺 관제 상태'/);
  assert.match(html, /async function trafficRefreshVisitorWatchSettings\(/);
  assert.match(html, /jevWatchPushKpi/);
  assert.match(html, /jevWatchPushHashHtml/);
  assert.match(html, /allReqSeq/);
  assert.match(html, /typeof it\.warning_risk==='boolean'/);
});

test('M3-A Gate2 회귀: jevWatchReport M3 필드 보존(SETTINGS→HealthModel 종단) 및 Signal #8 cfg 드릴다운 대상', () => {
  const nowMs = Date.parse('2026-12-29T16:00:00+09:00');
  const isoAgo = min => new Date(nowMs - min * 60000).toISOString();
  const fullSettings = {
    'visitor_watch.latest_report': JSON.stringify({
      generated_at: isoAgo(8),
      mode: 'all',
      dry_run: false,
      jev_disabled: false,
      config_ok: false,
      labels_truncated: true,
      mkstat_status: 'ok',
      fail_open_summary: { total_hits: 4 },
      sync_health: {
        cf_sync: { ok: false, status: 'stale_60m', stale_60m: true, age_minutes: 72 },
        ban_wal: { ok: false, pending_count: 3, stale_count: 2 },
        feed_truncated: true,
      },
      tracker_health: { checked_at: isoAgo(10), site_ok: true, cors_ok: true },
      worker_heartbeat: { checked_at: isoAgo(95), ok: false, status: 'stale' },
      summary: { total_clusters: 1 },
      items: [],
    }),
    'visitor_watch.worker_heartbeat': JSON.stringify({
      checked_at: isoAgo(4),
      ok: true,
      status: 'ok',
      pc_watch_ok: true,
      pc_watch_age_min: 8,
      ban_check_ok: true,
      ban_check_status: 200,
      supabase_read_ok: true,
      tracker_site_ok: true,
      alert_active: false,
      issues: [],
    }),
  };

  const ctx = makeSandbox({ window: {}, SETTINGS: fullSettings });
  const parsedRep = ctx.jevWatchReport(fullSettings);
  assert.ok(parsedRep.sync_health, 'sync_health must not be stripped');
  assert.equal(parsedRep.sync_health.cf_sync.age_minutes, 72);
  assert.equal(parsedRep.sync_health.ban_wal.stale_count, 2);
  assert.equal(parsedRep.mkstat_status, 'ok');
  assert.equal(parsedRep.labels_truncated, true);
  assert.equal(parsedRep.config_ok, false);
  assert.equal(parsedRep.fail_open_summary.total_hits, 4);
  assert.ok(parsedRep.worker_heartbeat);
  assert.ok(parsedRep.tracker_health);

  // SETTINGS만 넘겼을 때 jevWatchReport(SETTINGS) 경로를 통해 HealthModel이 정확히 bad/warn/critical 반영
  const m = ctx.jevWatchComputeHealthModel({ settings: fullSettings, nowMs });
  assert.equal(m.status, 'critical');
  assert.equal(m.criticalOverride, true);
  assert.equal(m.signals.find(s => s.id === 'cf_waf_sync').level, 'bad');
  assert.match(m.signals.find(s => s.id === 'cf_waf_sync').detail, /72분 경과/);
  assert.equal(m.signals.find(s => s.id === 'ad_sync_parity').level, 'bad');
  assert.equal(m.signals.find(s => s.id === 'db_errors_truncation').level, 'bad');
  assert.match(m.signals.find(s => s.id === 'db_errors_truncation').summary, /라벨 잘림.*설정 미로드/);
  assert.equal(m.signals.find(s => s.id === 'cafe24_mkstat').level, 'warn');
  assert.match(m.signals.find(s => s.id === 'cafe24_mkstat').summary, /Fail-Open 4건/);
  assert.equal(m.signals.find(s => s.id === 'cf_worker_heartbeat').level, 'ok');

  // Signal #8 드릴다운 타겟이 data-tr-sec="cfg" 안의 #trafficWorkerHeartbeatCfgCard를 가리키는지 검증
  const sig8 = m.signals.find(s => s.id === 'cf_worker_heartbeat');
  assert.equal(sig8.targetTab, 'cfg');
  assert.equal(sig8.targetFilter.focusId, 'trafficWorkerHeartbeatCfgCard');
  const cfgCardHtml = ctx.jevWatchWorkerHeartbeatCfgCardHtml(m);
  assert.match(cfgCardHtml, /id="trafficWorkerHeartbeatCfgCard" data-tr-sec="cfg"/);
  assert.match(cfgCardHtml, /\*\/15 \* \* \* \*/);
  assert.match(cfgCardHtml, /HTTP 200/);
  assert.match(cfgCardHtml, /PC 감시관 생존/);

  // 390px 모바일 폭 오버플로우 방지 CSS 검증
  assert.match(html, /minmax\(min\(260px,100%\),1fr\)/);
  assert.match(html, /\.tr-health-card\{[^}]*min-width:0;overflow-wrap:anywhere/);

  // 2) Signal #5 (cafe24_mkstat): fetch_mkstat_feed 상태값 분류 및 effReport 우선 적용 검증
  const baseMk = {
    nowMs,
    report: { generated_at: isoAgo(5), config_ok: true, items: [] },
    trackerHealth: { checked_at: isoAgo(5), site_ok: true, cors_ok: true, mkstat_status: 'ok' },
  };
  for (const failSt of ['fetch_error:HTTP Error 500', 'invalid_payload', 'http_502']) {
    const mFail = ctx.jevWatchComputeHealthModel({
      ...baseMk,
      report: { ...baseMk.report, mkstat_status: failSt },
    });
    const s5 = mFail.signals.find(s => s.id === 'cafe24_mkstat');
    assert.equal(s5.level, 'bad', `${failSt} must be bad`);
    assert.match(s5.summary, /자체통계 수집 실패/);
    assert.equal(mFail.status, 'critical');
    assert.equal(mFail.criticalOverride, true);
  }
  const mUnk = ctx.jevWatchComputeHealthModel({
    nowMs,
    report: { generated_at: isoAgo(5), config_ok: true, mkstat_status: 'unknown', sync_health: { feed_truncated: false }, items: [] },
    trackerHealth: { checked_at: isoAgo(5), site_ok: true, cors_ok: true },
  });
  assert.equal(mUnk.signals.find(s => s.id === 'cafe24_mkstat').level, 'unconnected');
  const mNoTok = ctx.jevWatchComputeHealthModel({
    nowMs,
    report: { generated_at: isoAgo(5), config_ok: true, mkstat_status: 'no_token', items: [] },
    trackerHealth: { checked_at: isoAgo(5), site_ok: true, cors_ok: true },
  });
  const s5NoTok = mNoTok.signals.find(s => s.id === 'cafe24_mkstat');
  assert.equal(s5NoTok.level, 'unconnected');
  assert.match(s5NoTok.summary, /토큰 미설정/);
  const mOverride = ctx.jevWatchComputeHealthModel({
    ...baseMk,
    report: { ...baseMk.report, mkstat_status: 'fetch_error:500' },
    trackerHealth: { checked_at: isoAgo(5), site_ok: true, cors_ok: true, mkstat_status: 'ok' },
  });
  assert.equal(mOverride.signals.find(s => s.id === 'cafe24_mkstat').level, 'bad');
  assert.equal(mOverride.status, 'critical');
});

test('B2/B14 회귀: jevWatchConfig → jevWatchValidateConfig 저장 시 description·version·13키(내부 _키 제외)를 정확히 보존한다', () => {
  const ctx = makeSandbox({ window: {}, SETTINGS: {} });
  const orig = {
    version: 2,
    description: '운영 메모 보존 확인',
    target_regions: [{ id: 'asan', label_ko: '아산', aliases: ['asan'], enabled: true }],
    thresholds: { fits_high: 0.75, fits_low: 0.6, intensity_high: 1.8, intensity_low: 1.0 },
    auto_ban: { enabled: true, local_patient_hold_threshold: 0.85 },
    messages: { immediate_title: '즉시', digest_title: '요약' },
    jp_trap_auto_ban_enabled: false,
    trap_noul_min: 0.5,
    llm_trap_guard_enabled: true,
    gemini_bot_protect_enabled: true,
    invite_tags: {},
    canary_phrases: [],
    reserved_relay_slugs: [],
  };
  const loaded = ctx.jevWatchConfig({ 'visitor_watch.config': JSON.stringify(orig) });
  assert.equal(loaded._trap_noul_min_invalid, false);
  const res = ctx.jevWatchValidateConfig(loaded);
  assert.equal(res.ok, true);
  assert.equal(res.config.version, 2);
  assert.equal(res.config.description, '운영 메모 보존 확인');
  assert.equal(res.config.trap_noul_min, 0.5);
  assert.equal(res.config.jp_trap_auto_ban_enabled, false);
  assert.equal(res.config.auto_ban.local_patient_hold_threshold, 0.85);
  assert.equal(Object.prototype.hasOwnProperty.call(res.config, '_trap_noul_min_invalid'), false);
  assert.deepEqual(Object.keys(res.config).filter(k => k.startsWith('_')), []);
  assert.equal(Object.keys(res.config).length, 13);
  assert.deepEqual(Object.keys(res.config.auto_ban).length, 21);

  // 실제 운영 사전 백업 파일이 있으면 무변경 왕복 시 최상위 키 집합(13키)·auto_ban(21키)·값 보존 확인
  const bp = 'Z:\\12_외부AI\\Antigravity\\방문자_의심감시관_Jev\\backup_m1m5_deploy_20261230\\pre_apply_app_settings_backup.json';
  if (fs.existsSync(bp)) {
    const bak = JSON.parse(fs.readFileSync(bp, 'utf8'));
    const rows = Array.isArray(bak) ? bak : (bak.rows || bak.data || []);
    const cfgRow = rows.find(r => r.key === 'visitor_watch.config');
    assert.ok(cfgRow);
    const liveOrig = JSON.parse(cfgRow.value);
    const liveLoaded = ctx.jevWatchConfig({ 'visitor_watch.config': cfgRow.value });
    const liveVal = ctx.jevWatchValidateConfig(liveLoaded);
    assert.equal(liveVal.ok, true);
    assert.deepEqual(Object.keys(liveVal.config).sort(), Object.keys(liveOrig).sort());
    assert.equal(Object.keys(liveVal.config).length, 13);
    assert.deepEqual(Object.keys(liveVal.config.auto_ban).sort(), Object.keys(liveOrig.auto_ban).sort());
    assert.equal(Object.keys(liveVal.config.auto_ban).length, 21);
    assert.equal(liveVal.config.version, liveOrig.version);
    assert.equal(liveVal.config.description, liveOrig.description);
    assert.equal(liveVal.config.trap_noul_min, 0.5);
    assert.equal(liveVal.config.jp_trap_auto_ban_enabled, false);
    assert.equal(liveVal.config.auto_ban.local_patient_hold_threshold, 0.85);
    assert.deepEqual(Object.keys(liveVal.config).filter(k => k.startsWith('_')), []);
  }
});

test('Note 6: trap_noul_min 렌더·저장 기본 폴백 0.50 (fits_high/fits_auto_ban_min 0.70 보존)', () => {
  const ctx = makeSandbox();
  const def = ctx.jevWatchConfig({});
  assert.equal(def.trap_noul_min, 0.50);
  assert.equal(def.thresholds.fits_high, 0.70);
  assert.equal(def.auto_ban.fits_auto_ban_min, 0.70);
  assert.ok(html.includes("cfg.trap_noul_min!=null?cfg.trap_noul_min:0.50"));
  assert.ok(html.includes("Object.prototype.hasOwnProperty.call(base,'trap_noul_min')?base.trap_noul_min:0.50"));
  assert.ok(!html.includes("미끼+Jev 0.70+ 즉시 자동 차단"));
  assert.ok(html.includes("미끼+Jev 0.50+ 즉시 자동 차단"));
  assert.ok(html.includes("fits_high:0.70"));
  assert.ok(html.includes("fits_auto_ban_min:0.70"));
});
