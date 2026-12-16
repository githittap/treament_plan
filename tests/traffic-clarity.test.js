const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const hr = fs.readFileSync(path.join(root, 'hr.html'), 'utf8');

function extractBlock(startMarker, endMarker) {
  const s = hr.indexOf(startMarker);
  const e = hr.indexOf(endMarker);
  assert.ok(s >= 0 && e > s, `블록을 찾지 못함: ${startMarker}`);
  return hr.slice(s, e + endMarker.length);
}

function loadTrafficHelpers(role = 'owner') {
  const escLine = hr.match(/const esc=s=>[^\n]+/)[0];
  const block = extractBlock('/* traffic-clarity:test-start */', '/* traffic-clarity:test-end */');
  const ctx = { ME: { role } };
  vm.createContext(ctx);
  vm.runInContext(
    `${escLine}\n${block}\nthis.h={TRAFFIC_CLARITY_PROJECTS,normalizeTrafficQuery,trafficRowMatchesQuery,trafficFormatLoc,trafficBuildIpLocMap,trafficIpLinesHtml,trafficClarityLinksHtml,trafficClarityBadgesHtml,trafficResolveRowActionTarget,applyTrafficRoleMask};`,
    ctx
  );
  return ctx.h;
}

function loadFullTrafficModule(opts = {}) {
  const escLine = hr.match(/const esc=s=>[^\n]+/)[0];
  const startIdx = hr.indexOf("let TRAFFIC_DAYS=7,TRAFFIC_SITE='all'");
  const endIdx = hr.indexOf('/* aicost-platform:test-start */');
  assert.ok(startIdx >= 0 && endIdx > startIdx, '방문자 관제 코드 범위를 찾지 못함');
  const slice = hr.slice(startIdx, endIdx);

  const elements = new Map();
  const makeEl = id => ({
    id,
    value: '',
    textContent: '',
    style: {},
    dataset: {},
    _innerHTML: '',
    focused: false,
    focus() { this.focused = true; },
    set innerHTML(v) { this._innerHTML = String(v); },
    get innerHTML() { return this._innerHTML; },
    querySelectorAll() { return []; }
  });
  ['trafficTablesWrap', 'trafficSearch', 'trafficSearchClear', 'trafficSearchMeta'].forEach(id => elements.set(id, makeEl(id)));

  const copied = [];
  const timers = [];
  const sb = {
    from(table) {
      const q = {
        select() { return q; },
        gte() { return q; },
        order() { return q; },
        limit() { return q; },
        then(res, rej) {
          const out = table === 'landing_events'
            ? { data: opts.events || [], error: null }
            : table === 'visitor_ip_labels'
              ? { data: opts.labels || [], error: null }
              : { data: [], error: null };
          return Promise.resolve(out).then(res, rej);
        }
      };
      return q;
    },
    rpc(name) {
      if (name === 'get_longterm_scouts') {
        return Promise.resolve({ data: opts.longtermError ? null : (opts.longterm || []), error: opts.longtermError || null });
      }
      if (name === 'search_traffic_by_query') {
        return Promise.resolve({ data: opts.searchError ? null : (opts.searchRows || []), error: opts.searchError || null });
      }
      return Promise.resolve({ data: [], error: null });
    }
  };

  const ctx = {
    ME: { role: opts.role || 'owner' },
    sb,
    document: {
      getElementById(id) { return elements.get(id) || null; }
    },
    navigator: {
      clipboard: {
        writeText(txt) { copied.push(txt); return Promise.resolve(); }
      }
    },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(opts.myIp || { ip: '1.2.3.4', city: 'Asan', country: 'KR' }) }),
    render: () => {},
    alert: () => {},
    prompt: () => '',
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    Map, Set, Array, Object, String, Number, Date, Promise
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${escLine}\n${slice}\nthis.api={renderTraffic,onTrafficSearchInput,clearTrafficSearch,copyTrafficClarityId,runTrafficServerSearch,getQuery:()=>TRAFFIC_QUERY};`,
    ctx
  );
  return { ctx, api: ctx.api, elements, copied, timers };
}

test('hr.html 모든 <script> 블록 구문 오류 0건', () => {
  let count = 0;
  for (const m of hr.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    if (m[1].trim()) {
      new vm.Script(m[1]);
      count++;
    }
  }
  assert.ok(count >= 1);
});

test('Clarity ID 배지·복사 단추·프로젝트 바로가기(홈페이지 ztdrdbe1m8 · 랜딩 ztdr9m0tp8) 및 XSS 이스케이프', () => {
  const h = loadTrafficHelpers();
  const homeHtml = h.trafficClarityBadgesHtml(['4ldqae'], ['homepage']);
  assert.match(homeHtml, /Clarity: 4ldqae/);
  assert.match(homeHtml, /data-clarity-copy="4ldqae"/);
  assert.match(homeHtml, /ztdrdbe1m8\/dashboard/);
  assert.doesNotMatch(homeHtml, /ztdr9m0tp8/);

  const landHtml = h.trafficClarityBadgesHtml(['9xy12z'], ['implant']);
  assert.match(landHtml, /Clarity: 9xy12z/);
  assert.match(landHtml, /ztdr9m0tp8\/dashboard/);
  assert.doesNotMatch(landHtml, /ztdrdbe1m8/);

  const bothHtml = h.trafficClarityBadgesHtml(['4ldqae'], ['공식 홈', '임플란트 광고']);
  assert.match(bothHtml, /ztdrdbe1m8\/dashboard/);
  assert.match(bothHtml, /ztdr9m0tp8\/dashboard/);

  // XSS 방지: <script> / 따옴표 이스케이프
  const evil = h.trafficClarityBadgesHtml(['a\'"><script>x</script>'], ['homepage']);
  assert.doesNotMatch(evil, /<script>x<\/script>/);
  assert.match(evil, /&lt;script&gt;x&lt;\/script&gt;/);
});

test('IP 옆 지역명 표시: ipLocMap 우선 · 단일 IP fallback · 미보유 시 빈칸', () => {
  const h = loadTrafficHelpers();
  const map = h.trafficBuildIpLocMap([
    { ip: '119.204.91.196', city: '', country: 'KR' },
    { ip: '119.204.91.196', city: 'Sejong', country: 'KR' },
    { ip: '222.100.1.5', city: 'Seoul', country: 'KR' }
  ]);
  assert.equal(map.get('119.204.91.196'), 'Sejong, KR');

  const singleMapped = h.trafficIpLinesHtml(['119.204.91.196'], map, '');
  assert.match(singleMapped, /119\.204\.91\.196.*\(Sejong, KR\)/);

  const singleFallback = h.trafficIpLinesHtml(['8.8.8.8'], map, 'Daejeon, KR');
  assert.match(singleFallback, /8\.8\.8\.8.*\(Daejeon, KR\)/);

  const noLoc = h.trafficIpLinesHtml(['9.9.9.9'], map, '');
  assert.equal(noLoc, '<code>9.9.9.9</code>');

  const multiMapped = h.trafficIpLinesHtml(['119.204.91.196', '222.100.1.5'], map, '');
  assert.match(multiMapped, /Sejong, KR/);
  assert.match(multiMapped, /Seoul, KR/);
});

test('renderTraffic 통합: Clarity ID 수집·상단표 지역 채우기·통합 검색 필터링(🚫 차단·🕵️ 감시 유지)', async () => {
  const now = new Date().toISOString();
  const prevDay = new Date(Date.now() - 86400000).toISOString();
  const { api, elements, copied } = loadFullTrafficModule({
    events: [
      {
        id: 1, session_id: 's1', ip: '119.204.91.196', city: 'Sejong', country: 'KR',
        ad: 'homepage', event_type: 'page_view', visit_count: 3, stay_sec: 20, human_active: true,
        click_ids: { n_media: 'nm1' },
        detail: { site: 'homepage', path: '/price.php', device_fp: 'fp_aaaa1111', vid: 'v_1', clarity_id: '4ldqae' },
        created_at: now
      },
      {
        id: 10, session_id: 's1b', ip: '119.204.91.196', city: 'Sejong', country: 'KR',
        ad: 'homepage', event_type: 'page_view', visit_count: 2, stay_sec: 15, human_active: true,
        click_ids: { n_media: 'nm2' },
        detail: { site: 'homepage', path: '/price.php', device_fp: 'fp_aaaa1111', vid: 'v_1', clarity_id: '4ldqae' },
        created_at: prevDay
      },
      {
        id: 2, session_id: 's2', ip: '211.100.20.30', city: 'Busan', country: 'KR',
        ad: 'implant', event_type: 'page_view', visit_count: 1, stay_sec: 12, human_active: true,
        click_ids: {},
        detail: { path: '/', device_fp: 'fp_bbbb2222', vid: 'v_2', clarity_id: '7zz999' },
        created_at: now
      }
    ],
    longterm: [
      {
        cluster_key: 'fp:fp_aaaa1111', primary_key: 'ip:119.204.91.196', device_fp: 'fp_aaaa1111',
        ips: ['119.204.91.196'], city: '', country: '',
        first_seen: now, last_seen: now, span_days: 14, distinct_days: 4, distinct_weeks: 3,
        session_count: 5, avg_gap_hours: 72, gap_regularity: 0.85, lead_cnt: 0, kakao_cnt: 0,
        price_views: 3, sites: ['공식 홈'], top_paths: ['/price.php'], label: '', memo: ''
      },
      {
        cluster_key: 'ip:55.66.77.88', primary_key: 'ip:55.66.77.88', device_fp: '',
        ips: ['55.66.77.88'], city: '', country: '',
        first_seen: now, last_seen: now, span_days: 5, distinct_days: 2, distinct_weeks: 2,
        session_count: 2, avg_gap_hours: 48, gap_regularity: null, lead_cnt: 0, kakao_cnt: 0,
        price_views: 0, sites: ['임플란트 광고'], top_paths: ['/'], label: '', memo: ''
      }
    ]
  });

  const m = { innerHTML: '' };
  await api.renderTraffic(m);

  // 검색칸 존재 확인
  assert.match(m.innerHTML, /id="trafficSearch"/);
  const wrap = elements.get('trafficTablesWrap');

  // 장기 추적표 & 의심 감시반(watchRows) 모두 IP 옆 지역명 + 55.66.77.88 지역 미상 빈칸 확인
  assert.match(wrap.innerHTML, /119\.204\.91\.196<\/code> <span class="sub">\(Sejong, KR\)<\/span>/);
  assert.match(wrap.innerHTML, /<code>55\.66\.77\.88<\/code><\/td>/);
  assert.match(wrap.innerHTML, /광고 반복클릭/);

  // Clarity ID 배지 + 복사 버튼 + 프로젝트 링크 확인
  assert.match(wrap.innerHTML, /Clarity: 4ldqae/);
  assert.match(wrap.innerHTML, /Clarity: 7zz999/);
  assert.match(wrap.innerHTML, /ztdrdbe1m8\/dashboard/);
  assert.match(wrap.innerHTML, /ztdr9m0tp8\/dashboard/);

  // Clarity ID 검색('4ldqae') -> 해당 줄만 남고 다른 방문자(211.100.20.30, 55.66.77.88)는 숨겨짐 + 차단/감시 버튼 존재
  api.onTrafficSearchInput('4ldqae');
  assert.match(wrap.innerHTML, /119\.204\.91\.196/);
  assert.doesNotMatch(wrap.innerHTML, /211\.100\.20\.30/);
  assert.doesNotMatch(wrap.innerHTML, /55\.66\.77\.88/);
  assert.match(wrap.innerHTML, /🚫 차단/);
  assert.match(wrap.innerHTML, /🕵️ 감시/);
  assert.match(wrap.innerHTML, /🚫 영구차단/);
  assert.match(elements.get('trafficSearchMeta').textContent, /장기 1 · 의심 1 · 최근 2건/);

  // IP 검색('211.100') -> 211.100.20.30만 노출 (표 본문 tbody 기준 검증)
  api.onTrafficSearchInput('211.100');
  const tbodies = Array.from(wrap.innerHTML.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)).map(x => x[1]).join('\n');
  assert.match(tbodies, /211\.100\.20\.30/);
  assert.doesNotMatch(tbodies, /119\.204\.91\.196/);

  // 초기화 -> 전체 복귀
  api.clearTrafficSearch();
  assert.equal(api.getQuery(), '');
  assert.match(wrap.innerHTML, /119\.204\.91\.196/);
  assert.match(wrap.innerHTML, /211\.100\.20\.30/);

  // 복사 단추 동작
  const fakeBtn = { textContent: '복사', dataset: {} };
  await api.copyTrafficClarityId('4ldqae', fakeBtn);
  assert.deepEqual(copied, ['4ldqae']);
  assert.equal(fakeBtn.textContent, '✓ 복사됨');
});

test('장기 추적 응답의 clarity_ids만 있어도(최근 기록 없음) 배지·복사·프로젝트 링크가 보이고 검색에 걸린다', async () => {
  const now = new Date().toISOString();
  const { api, elements } = loadFullTrafficModule({
    events: [],
    longterm: [
      {
        cluster_key: 'fp:fp_old00001', primary_key: 'ip:5.6.7.8', device_fp: 'fp_old00001',
        ips: ['5.6.7.8'], city: 'Daejeon', country: 'KR',
        first_seen: now, last_seen: now, span_days: 200, distinct_days: 5, distinct_weeks: 4,
        session_count: 6, avg_gap_hours: 100, gap_regularity: 0.7, lead_cnt: 0, kakao_cnt: 0,
        price_views: 0, sites: ['공식 홈'], top_paths: ['/'], label: '', memo: '', clarity_ids: ['old999']
      },
      {
        cluster_key: 'ip:9.9.9.9', primary_key: 'ip:9.9.9.9', device_fp: '',
        ips: ['9.9.9.9'], city: '', country: '',
        first_seen: now, last_seen: now, span_days: 100, distinct_days: 3, distinct_weeks: 2,
        session_count: 3, avg_gap_hours: 50, gap_regularity: null, lead_cnt: 0, kakao_cnt: 0,
        price_views: 0, sites: ['임플란트 광고'], top_paths: ['/'], label: '', memo: '', clarity_ids: []
      }
    ]
  });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.match(wrap.innerHTML, /Clarity: old999/);
  assert.match(wrap.innerHTML, /data-clarity-copy="old999"/);
  assert.match(wrap.innerHTML, /ztdrdbe1m8\/dashboard/);
  api.onTrafficSearchInput('old999');
  const tbodies = Array.from(wrap.innerHTML.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)).map(x => x[1]).join('\n');
  assert.match(tbodies, /5\.6\.7\.8/);
  assert.doesNotMatch(tbodies, /9\.9\.9\.9/);
});

/* ───── Astra 1차 결함 재현 시험 (B1·B2·B3·N1) ───── */
const NOW = () => new Date().toISOString();
const ev = (id, sid, ip, extra) => Object.assign({
  id, session_id: sid, ip, city: 'Seoul', country: 'KR', ad: 'homepage', event_type: 'page_view',
  visit_count: 1, stay_sec: 5, human_active: true, click_ids: {}, created_at: NOW()
}, extra);
const tbodiesOf = html => Array.from(html.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)).map(x => x[1]).join('\n');
const banArgs = html => Array.from(html.matchAll(/banVisitorPermanently\('([^']*)','([^']*)'/g)).map(x => [x[1], x[2]]);

function sharedFpHarness(opts) {
  const events = [
    ev(1, 'sA', '192.0.2.11', { detail: { site: 'homepage', device_fp: 'fp_shared01', vid: 'v_A', clarity_id: 'cidAAA', path: '/price.php' } }),
    ev(2, 'sA2', '192.0.2.11', { detail: { site: 'homepage', device_fp: 'fp_shared01', vid: 'v_A', clarity_id: 'cidAAA', path: '/price.php' }, created_at: new Date(Date.now() - 86400000).toISOString() }),
    ev(3, 'sB', '192.0.2.22', { detail: { site: 'homepage', device_fp: 'fp_shared01', vid: 'v_B', clarity_id: 'cidBBB', path: '/price.php' } }),
    ev(4, 'sB2', '192.0.2.22', { detail: { site: 'homepage', device_fp: 'fp_shared01', vid: 'v_B', clarity_id: 'cidBBB', path: '/price.php' }, created_at: new Date(Date.now() - 86400000).toISOString() })
  ];
  const longterm = [{
    cluster_key: 'fp:fp_shared01', primary_key: 'ip:192.0.2.11', device_fp: 'fp_shared01',
    ips: ['192.0.2.11', '192.0.2.22'], city: 'Seoul', country: 'KR', first_seen: NOW(), last_seen: NOW(), span_days: 30,
    distinct_days: 4, distinct_weeks: 3, session_count: 4, avg_gap_hours: 24, gap_regularity: 0.7, lead_cnt: 0, kakao_cnt: 0,
    price_views: 4, sites: ['공식 홈'], top_paths: ['/price.php'], label: '', memo: '',
    clarity_ids: ['cidAAA', 'cidBBB'], clarity_ip_map: { cidAAA: ['192.0.2.11'], cidBBB: ['192.0.2.22'] }, shared_fp: true
  }];
  return loadFullTrafficModule(Object.assign({ events, longterm }, opts || {}));
}

test('B1: 같은 기기 흔적을 둘이 나눠 써도 cidBBB 검색 뒤 차단 단추는 192.0.2.22만 가리키고 192.0.2.11·공유 기기 흔적은 안 넣는다', async () => {
  const { api, elements } = sharedFpHarness();
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  // 검색 전: 공유 기기라 일괄(두 IP) 차단 단추가 없음
  const before = banArgs(tbodiesOf(wrap.innerHTML));
  assert.ok(before.every(([ip, fp]) => fp === ''), '공유 기기 흔적이 차단 인자에 들어감: ' + JSON.stringify(before));
  assert.match(wrap.innerHTML, /공유 기기/);
  api.onTrafficSearchInput('cidBBB');
  const html = tbodiesOf(wrap.innerHTML);
  const args = banArgs(html);
  assert.ok(args.length >= 2, '장기·의심·최근 표에 차단 단추가 있어야 함');
  args.forEach(([ip, fp]) => { assert.equal(ip, '192.0.2.22'); assert.equal(fp, ''); });
  assert.doesNotMatch(html, /setVisitorLabel\('ip:192\.0\.2\.11'/);   // 딱지도 다른 방문자 IP에 붙지 않음
  assert.doesNotMatch(html, /banVisitorPermanently\('[^']*','fp_shared01'/);
});

test('B2: 고정 의심 IP 복사는 검색 뒤 남은 행의 IP만, 이미 차단된 대상은 영구 차단 목록에 1/N으로 남는다', async () => {
  const day = n => new Date(Date.now() - n * 86400000).toISOString();
  const rowsFor = (id0, ip, fp, vid, cid) => [0, 1, 2].map((n, k) => ev(id0 + k, 's' + id0 + k, ip, { detail: { site: 'homepage', device_fp: fp, vid, clarity_id: cid, path: '/price.php' }, ad: 'homepage', click_ids: { n_media: 'x' }, stay_sec: 2, created_at: day(n) }));
  const events = [...rowsFor(10, '198.51.100.1', 'fp_p1p1p1p1', 'v_p1', 'cidP1'), ...rowsFor(20, '198.51.100.2', 'fp_p2p2p2p2', 'v_p2', 'cidP2')];
  const labels = [{ key: 'ip:198.51.100.1', label: 'banned', memo: '차단됨', updated_at: NOW() }, { key: 'ip:198.51.100.9', label: 'banned', memo: '다른 차단', updated_at: NOW() }];
  const { api, elements } = loadFullTrafficModule({ events, labels });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.match(wrap.innerHTML, /copyFixedSuspectIps\('198\.51\.100\.1,198\.51\.100\.2'\)|copyFixedSuspectIps\('198\.51\.100\.2,198\.51\.100\.1'\)/);
  api.onTrafficSearchInput('cidP1');
  const m = wrap.innerHTML.match(/copyFixedSuspectIps\('([^']*)'\)/);
  assert.equal(m[1], '198.51.100.1');
  assert.match(wrap.innerHTML, /\(1\/2건/);               // 차단 목록: cidP1이 실제 연결된 IP의 차단만 1/2건
  assert.match(tbodiesOf(wrap.innerHTML), /198\.51\.100\.1/);
});

test('B3: 장기 응답의 3번째 이후 ID(id11)도 검색 시 배지·복사 단추가 나오고, 서버 전체 검색 결과가 카드에 실제 접속 IP로 표시·차단된다', async () => {
  const ids = Array.from({ length: 11 }, (_, i) => 'id' + String(i + 1).padStart(2, '0'));
  const longterm = [{
    cluster_key: 'fp:fp_many0001', primary_key: 'ip:203.0.113.9', device_fp: 'fp_many0001', ips: ['203.0.113.9'], city: 'Daejeon', country: 'KR',
    first_seen: NOW(), last_seen: NOW(), span_days: 30, distinct_days: 5, distinct_weeks: 3, session_count: 11, avg_gap_hours: 24, gap_regularity: 0.5,
    lead_cnt: 0, kakao_cnt: 0, price_views: 0, sites: ['공식 홈'], top_paths: ['/'], label: '', memo: '',
    clarity_ids: ids, clarity_ip_map: Object.fromEntries(ids.map(i => [i, ['203.0.113.9']])), shared_fp: true
  }];
  const searchRows = [{ session_id: 'sOld', ip: '203.0.113.9', city: 'Daejeon', country: 'KR', device_fp: 'fp_many0001', vid: 'vM', clarity_ids: ['id11'], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 3, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: true }];
  const { api, elements } = loadFullTrafficModule({ events: [], longterm, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('id11');
  assert.match(wrap.innerHTML, /Clarity: id11/);                         // 11번째 ID도 배지
  assert.match(wrap.innerHTML, /data-clarity-copy="id11"/);
  await api.runTrafficServerSearch();
  assert.match(wrap.innerHTML, /서버 전체 직접 검색/);
  assert.match(wrap.innerHTML, /일치 1건/);
  const card = wrap.innerHTML.slice(0, wrap.innerHTML.indexOf('영구 차단 목록'));
  assert.match(card, /203\.0\.113\.9/);
  assert.deepEqual(banArgs(card), [['203.0.113.9', '']]);               // 공유 기기라 기기 흔적은 제외
});

test('B3: 서버 검색이 실패하면 실패 문구를 보여 주고, 장기 조회 실패는 빈 목록과 구분해 보여 준다', async () => {
  const { api, elements } = loadFullTrafficModule({ events: [], longtermError: { message: 'lt boom' }, searchError: { message: 'srv boom' } });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.match(wrap.innerHTML, /장기 추적 조회 실패: lt boom/);
  api.onTrafficSearchInput('zz999');
  await api.runTrafficServerSearch();
  assert.match(wrap.innerHTML, /서버 검색 실패: srv boom/);
});

test('N1: 매니저 화면의 실제 생성 HTML에 영구차단·차단·차단 해제·직접 차단 입력이 한 개도 없다(메모가 비어 있어도)', async () => {
  const labels = [{ key: 'ip:198.51.100.9', label: 'banned', memo: '', updated_at: NOW() }];
  const day = n => new Date(Date.now() - n * 86400000).toISOString();
  const events = [0, 1, 2].map(n => ev(30 + n, 'sm' + n, '198.51.100.7', { detail: { site: 'homepage', device_fp: 'fp_mgr00001', vid: 'v_m', clarity_id: 'cidMgr', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: day(n) }));
  const longterm = [{
    cluster_key: 'fp:fp_mgr00001', primary_key: 'ip:198.51.100.7', device_fp: 'fp_mgr00001', ips: ['198.51.100.7'], city: 'Seoul', country: 'KR',
    first_seen: NOW(), last_seen: NOW(), span_days: 30, distinct_days: 4, distinct_weeks: 3, session_count: 4, avg_gap_hours: 24, gap_regularity: 0.7,
    lead_cnt: 0, kakao_cnt: 0, price_views: 0, sites: ['공식 홈'], top_paths: ['/'], label: '', memo: '', clarity_ids: ['cidMgr'], clarity_ip_map: {}, shared_fp: false
  }];
  const searchRows = [{ session_id: 's', ip: '198.51.100.7', city: 'Seoul', country: 'KR', device_fp: 'fp_mgr00001', vid: 'v', clarity_ids: ['cidMgr'], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: false }];
  const { api, elements } = loadFullTrafficModule({ role: 'manager', events, labels, longterm, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  const check = () => {
    assert.doesNotMatch(wrap.innerHTML, /banVisitorPermanently/);
    assert.doesNotMatch(wrap.innerHTML, /banManualIp|manualBanIp|manualBanMemo/);
    assert.doesNotMatch(wrap.innerHTML, /차단 해제<\/button>/);
    assert.doesNotMatch(wrap.innerHTML, /data-owner-only/);
    assert.match(wrap.innerHTML, /setVisitorLabel/);                       // 딱지·병원제외는 매니저도 가능
  };
  check();
  api.onTrafficSearchInput('cidMgr');
  await api.runTrafficServerSearch();
  assert.match(wrap.innerHTML, /서버 전체 직접 검색/);
  check();
});

test('N1: 원장 화면에는 영구차단 단추와 직접 차단 입력이 그대로 있다', async () => {
  const day = n => new Date(Date.now() - n * 86400000).toISOString();
  const events = [0, 1, 2].map(n => ev(40 + n, 'so' + n, '198.51.100.8', { detail: { site: 'homepage', device_fp: 'fp_own00001', vid: 'v_o', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: day(n) }));
  const { api, elements } = loadFullTrafficModule({ role: 'owner', events });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.match(wrap.innerHTML, /banVisitorPermanently\('198\.51\.100\.8','fp_own00001'/);
  assert.match(wrap.innerHTML, /manualBanIp/);
});
