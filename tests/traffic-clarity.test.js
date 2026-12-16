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
    `${escLine}\n${block}\nthis.h={TRAFFIC_CLARITY_PROJECTS,normalizeTrafficQuery,trafficRowMatchesQuery,trafficFormatLoc,trafficBuildIpLocMap,trafficIpLinesHtml,trafficClarityLinksHtml,trafficClarityBadgesHtml,applyTrafficRoleMask};`,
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
    querySelectorAll(sel) {
      // manager 권한 마스크 확인용 간단 매칭
      if (sel.includes('banVisitorPermanently') && this._innerHTML.includes('banVisitorPermanently')) {
        return [{ matches: () => false, textContent: '🚫 차단', remove: () => { this._banRemoved = true; } }];
      }
      return [];
    }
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
        return Promise.resolve({ data: opts.longterm || [], error: null });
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
    `${escLine}\n${slice}\nthis.api={renderTraffic,onTrafficSearchInput,clearTrafficSearch,copyTrafficClarityId,getQuery:()=>TRAFFIC_QUERY};`,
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

test('매니저 권한: 검색 후에도 영구차단 단추 마스킹(applyTrafficRoleMask)이 유지됨', async () => {
  const now = new Date().toISOString();
  const { api, elements } = loadFullTrafficModule({
    role: 'manager',
    events: [
      {
        id: 1, session_id: 's1', ip: '119.204.91.196', city: 'Sejong', country: 'KR',
        ad: 'homepage', event_type: 'page_view', visit_count: 1, stay_sec: 10, human_active: true,
        click_ids: {}, detail: { site: 'homepage', device_fp: 'fp_aaaa1111', clarity_id: '4ldqae' }, created_at: now
      }
    ]
  });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.equal(wrap._banRemoved, true);
  wrap._banRemoved = false;
  api.onTrafficSearchInput('4ldqae');
  assert.equal(wrap._banRemoved, true);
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
