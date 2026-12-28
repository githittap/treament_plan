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
    `${escLine}\n${block}\nthis.h={TRAFFIC_CLARITY_PROJECTS,normalizeTrafficQuery,trafficNormalizeIp,trafficCanonIp,trafficNet6Of,trafficNormalizeNet6,trafficNormalizeClarityId,trafficIsNonPublicIp,trafficIsExactIpQuery,trafficRowMatchesQuery,trafficFormatLoc,trafficBuildIpLocMap,trafficIpLinesHtml,trafficClarityLinksHtml,trafficClarityBadgesHtml,trafficResolveRowActionTarget,applyTrafficRoleMask};`,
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
  ['trafficTablesWrap', 'trafficSearch', 'trafficSearchClear', 'trafficSearchMeta', 'trafficKpiRow', 'trafficHideClinicBtn', 'manualBanIp', 'manualBanMemo', 'trafficAlertSlot', 'trafficSubTabs'].forEach(id => elements.set(id, makeEl(id)));

  const copied = [];
  const alerts = [];
  const timers = [];
  const rpcCalls = [];
  const upserts = [];
  const deletes = [];
  const confirms = [];
  const prompts = [];
  const updates = [];
  const live = (opts.liveLabels || opts.labels || []).map(x => Object.assign({}, x));
  const inserts = [];
  const labelQuery = () => {
    const st = { op: 'select', conds: [], negs: [], vals: null, from: null, to: null };
    const matches = r => st.conds.every(([c, v]) => r[c] === v) && st.negs.every(([c, v]) => r[c] !== v);
    const run = () => {
      if (st.op === 'select') {
        if (opts.labelsError) return { data: null, error: opts.labelsError };
        if (opts.labelsPageFail && st.from !== null && st.from >= opts.labelsPageFail) return { data: null, error: { message: 'page boom' } };
        let rows = live.filter(matches);
        const total = rows.length;
        if (st.from !== null && !opts.ignoreRange) rows = rows.slice(st.from, st.to + 1);
        return { data: rows.map(r => Object.assign({}, r)), error: null, count: opts.countOverride !== undefined ? opts.countOverride : total };
      }
      if (st.op === 'insert') {
        if (opts.insertResult) return opts.insertResult;
        const arr = Array.isArray(st.vals) ? st.vals : [st.vals];
        inserts.push(arr);
        for (const r of arr) {
          if (live.some(x => x.key === r.key)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
          live.push(Object.assign({}, r));
        }
        return { data: arr, error: null };
      }
      if (st.op === 'update') {
        updates.push({ vals: st.vals, conds: st.conds.slice() });
        if (opts.updateResult) return opts.updateResult;
        const hit = live.filter(matches);
        hit.forEach(r => Object.assign(r, st.vals));
        return { data: hit.map(r => ({ key: r.key })), error: null };
      }
      if (st.op === 'delete') {
        st.conds.filter(c => c[0] === 'key').forEach(c => deletes.push(c[1]));
        deleteConds.push({ conds: st.conds.slice(), negs: st.negs.slice() });
        if (opts.deleteResult) return opts.deleteResult;
        const hit = live.filter(matches);
        hit.forEach(r => live.splice(live.indexOf(r), 1));
        return { data: hit.map(r => ({ key: r.key })), error: null };
      }
      return { data: [], error: null };
    };
    const q = {
      select() { return q; },
      eq(c, v) { st.conds.push([c, v]); return q; },
      neq(c, v) { st.negs.push([c, v]); return q; },
      order() { return q; },
      range(a, b) { st.from = a; st.to = b; return q; },
      insert(rows) { st.op = 'insert'; st.vals = rows; return q; },
      update(vals) { st.op = 'update'; st.vals = vals; return q; },
      delete() { st.op = 'delete'; return q; },
      upsert(rows) { upserts.push(rows); const arr = Array.isArray(rows) ? rows : [rows]; arr.forEach(r => { const i = live.findIndex(x => x.key === r.key); if (i >= 0) live[i] = Object.assign({}, r); else live.push(Object.assign({}, r)); }); return Promise.resolve(opts.upsertResult || { error: null }); },
      then(res, rej) { return Promise.resolve(run()).then(res, rej); }
    };
    return q;
  };
  const deleteConds = [];
  const sb = {
    from(table) {
      if (table === 'visitor_ip_labels') return labelQuery();
      const q = {
        select() { return q; },
        gte() { return q; },
        order() { return q; },
        limit() { return q; },
        then(res, rej) {
          const out = table === 'landing_events' ? { data: opts.events || [], error: null } : { data: [], error: null };
          return Promise.resolve(out).then(res, rej);
        }
      };
      return q;
    },
    rpc(name, args) {
      rpcCalls.push(name);
      if (name === 'get_longterm_scouts_v2') {
        return Promise.resolve({ data: opts.longtermError ? null : (opts.longterm || []), error: opts.longtermError || null });
      }
      if (name === 'search_traffic_by_query') {
        return Promise.resolve({ data: opts.searchError ? null : (opts.searchRows || []), error: opts.searchError || null });
      }
      if (name === 'visitor_ban_atomic' && args) {
        const ip = String(args.p_ip || '').trim();
        const key = 'ip:' + ip;
        const ex = live.find(x => x.key === key);
        if (ex && ex.label === 'clinic_ignore') return Promise.resolve({ data: { ok: false, reason: 'clinic_ignore' }, error: null });
        if (opts.insertResult && !ex) return Promise.resolve({ data: null, error: opts.insertResult.error || { message: 'insert failed' } });
        const row = { key, label: 'banned', memo: args.p_memo || '영구 차단', updated_at: args.p_now_iso || new Date().toISOString() };
        if (ex) {
          updates.push({ vals: { label: 'banned', memo: row.memo }, conds: [['key', key]] });
          Object.assign(ex, row);
        } else {
          inserts.push([row]);
          live.push(row);
        }
        return Promise.resolve({ data: { ok: true, ip_banned: true, vid_banned: false, vid_skip_reason: '', archive_updated: true }, error: null });
      }
      if (name === 'visitor_release_atomic' && args) {
        if (opts.deleteResult) {
          if (opts.deleteResult.error) return Promise.resolve({ data: null, error: opts.deleteResult.error });
          if (Array.isArray(opts.deleteResult.data) && !opts.deleteResult.data.length) return Promise.resolve({ data: { ok: false, reason: 'stale' }, error: null });
        }
        const raw = String(args.p_ip || '').trim();
        const isVid = raw.toLowerCase().startsWith('vid:');
        const target = isVid ? raw.toLowerCase() : ('ip:' + raw);
        const hit = live.filter(x => x.label === 'banned' && (isVid ? x.key === target : (x.key === target || (x.key.startsWith('ip:') && ctx.trafficNormalizeIp && ctx.trafficNormalizeIp(x.key.slice(3)) === raw))));
        if (!hit.length) return Promise.resolve({ data: { ok: false, reason: 'stale' }, error: null });
        if (args.p_action === 'unban') {
          hit.forEach(r => {
            deletes.push(r.key);
            deleteConds.push({ conds: [['key', r.key], ['label', 'banned']], negs: [] });
            const i = live.indexOf(r);
            if (i >= 0) live.splice(i, 1);
          });
        } else {
          hit.forEach(r => {
            updates.push({ vals: { label: 'auto_ban_exempt', memo: args.p_memo || '' }, conds: [['key', r.key]] });
            r.label = 'auto_ban_exempt';
          });
        }
        return Promise.resolve({ data: { ok: true, action: args.p_action, released_keys: hit.map(r => r.key), released_vids: [] }, error: null });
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
    alert: msg => { alerts.push(String(msg)); },
    prompt: (...a) => { prompts.push(a); return opts.promptValue === undefined ? '' : opts.promptValue; },
    confirm: (...a) => { confirms.push(a); return true; },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    Map, Set, Array, Object, String, Number, Date, Promise
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${escLine}\n${slice}\nthis.api={renderTraffic,trafficCanView,fetchAllTrafficLabels,onTrafficSearchInput,clearTrafficSearch,copyTrafficClarityId,runTrafficServerSearch,trafficBanBtn,trafficLabelBtn,trafficMemoBtn,setVisitorLabel,banManualIp,banVisitorPermanently,editVisitorMemo,excludeCurrentClinicIp,copyFixedSuspectIps,setTrafficSubTab,setTrafficBanFilter,trafficJumpToFalseBanWarn,trafficLocalIsFalseBanAlert,getQuery:()=>TRAFFIC_QUERY,getSubTab:()=>TRAFFIC_SUB_TAB,getBanFilter:()=>TRAFFIC_BAN_FILTER};`,
    ctx
  );
  return { ctx, api: ctx.api, elements, copied, timers, alerts, rpcCalls, upserts, deletes, confirms, prompts, updates, inserts, live, deleteConds };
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
const banArgs = html => Array.from(html.matchAll(/data-ban-ip="([^"]*)" data-ban-fp="([^"]*)"/g)).map(x => [x[1], x[2]]);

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
  assert.doesNotMatch(html, /data-lbl-key="ip:192\.0\.2\.11"/);   // 딱지도 다른 방문자 IP에 붙지 않음
  assert.doesNotMatch(html, /data-ban-fp="fp_shared01"/);
});

test('B2: 고정 의심 IP 복사는 검색 뒤 남은 행의 IP만, 이미 차단된 대상은 영구 차단 목록에 1/N으로 남는다', async () => {
  const day = n => new Date(Date.now() - n * 86400000).toISOString();
  const rowsFor = (id0, ip, fp, vid, cid) => [0, 1, 2].map((n, k) => ev(id0 + k, 's' + id0 + k, ip, { detail: { site: 'homepage', device_fp: fp, vid, clarity_id: cid, path: '/price.php' }, ad: 'homepage', click_ids: { n_media: 'x' }, stay_sec: 2, created_at: day(n) }));
  const events = [...rowsFor(10, '198.51.100.1', 'fp_p1p1p1p1', 'v_p1', 'cidP1'), ...rowsFor(20, '198.51.100.2', 'fp_p2p2p2p2', 'v_p2', 'cidP2')];
  const labels = [{ key: 'ip:198.51.100.1', label: 'banned', memo: '차단됨', updated_at: NOW() }, { key: 'ip:198.51.100.9', label: 'banned', memo: '다른 차단', updated_at: NOW() }];
  const { api, elements } = loadFullTrafficModule({ events, labels });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.match(wrap.innerHTML, /data-ips-csv="198\.51\.100\.1,198\.51\.100\.2"|data-ips-csv="198\.51\.100\.2,198\.51\.100\.1"/);
  api.onTrafficSearchInput('cidP1');
  const m = wrap.innerHTML.match(/data-ips-csv="([^"]*)"/);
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
  assert.deepEqual(banArgs(card), [['203.0.113.9', ''], ['203.0.113.9', '']]); // 일반 차단 + 강력차단 모두 공유 기기 흔적 제외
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

test('N1: 방문자 관제는 원장 단독 — 매니저·실장·직원·부원장은 화면·검색·딱지·메모·병원제외·차단·복사가 전면 차단된다', async () => {
  const labels = [{ key: 'ip:198.51.100.9', label: 'banned', memo: '', updated_at: NOW() }];
  const day = n => new Date(Date.now() - n * 86400000).toISOString();
  const events = [0, 1, 2].map(n => ev(30 + n, 'sm' + n, '198.51.100.7', { detail: { site: 'homepage', device_fp: 'fp_mgr00001', vid: 'v_m', clarity_id: 'cidMgr', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: day(n) }));
  const longterm = [{
    cluster_key: 'fp:fp_mgr00001', primary_key: 'ip:198.51.100.7', device_fp: 'fp_mgr00001', ips: ['198.51.100.7'], city: 'Seoul', country: 'KR',
    first_seen: NOW(), last_seen: NOW(), span_days: 30, distinct_days: 4, distinct_weeks: 3, session_count: 4, avg_gap_hours: 24, gap_regularity: 0.7,
    lead_cnt: 0, kakao_cnt: 0, price_views: 0, sites: ['공식 홈'], top_paths: ['/'], label: '', memo: '', clarity_ids: ['cidMgr'], clarity_ip_map: {}, shared_fp: false
  }];
  const searchRows = [{ session_id: 's', ip: '198.51.100.7', city: 'Seoul', country: 'KR', device_fp: 'fp_mgr00001', vid: 'v', clarity_ids: ['cidMgr'], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: false }];
  for (const role of ['manager', 'chief', 'staff', 'deputy']) {
    const h = loadFullTrafficModule({ role, events, labels, longterm, searchRows });
    assert.equal(h.api.trafficCanView(), false, `${role} trafficCanView`);
    const m = { innerHTML: '' };
    await h.api.renderTraffic(m);
    assert.match(m.innerHTML, /원장 전용 화면입니다\./, `${role} 메시지`);
    assert.doesNotMatch(m.innerHTML + h.elements.get('trafficTablesWrap').innerHTML, /198\.51\.100|cidMgr|trafficBanBtn|trafficLabelBtn|trafficMemoBtn|banManualIp|manualBanIp/);
    assert.equal(h.rpcCalls.length, 0, `${role} renderTraffic RPC 호출 금지`);
    h.api.onTrafficSearchInput('cidMgr');
    await h.api.runTrafficServerSearch();
    assert.equal(h.rpcCalls.length, 0, `${role} 서버 검색 RPC 호출 금지`);
    await h.api.setVisitorLabel('ip:198.51.100.7', 'competitor', '메모', '');
    await h.api.editVisitorMemo('ip:198.51.100.7', 'watch', '옛');
    await h.api.excludeCurrentClinicIp('198.51.100.7');
    await h.api.banVisitorPermanently('198.51.100.7', '', '차단');
    h.api.copyFixedSuspectIps('198.51.100.7');
    assert.equal(h.inserts.length, 0);
    assert.equal(h.updates.length, 0);
    assert.equal(h.upserts.length, 0);
    assert.equal(h.deletes.length, 0);
    assert.equal(h.copied.length, 0);
  }
});

test('N1: 원장 화면에는 영구차단 단추와 직접 차단 입력이 그대로 있다', async () => {
  const day = n => new Date(Date.now() - n * 86400000).toISOString();
  const events = [0, 1, 2].map(n => ev(40 + n, 'so' + n, '198.51.100.8', { detail: { site: 'homepage', device_fp: 'fp_own00001', vid: 'v_o', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: day(n) }));
  const { api, elements } = loadFullTrafficModule({ role: 'owner', events });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.match(wrap.innerHTML, /data-ban-ip="198\.51\.100\.8" data-ban-fp=""/);
  assert.doesNotMatch(wrap.innerHTML, /data-ban-fp="fp_/);   // 기기 흔적은 영구 차단 대상으로 쓰지 않음(IP 전용)
  assert.match(wrap.innerHTML, /manualBanIp/);
});


/* ───── Astra 2차 결함 재현 시험 (세션 중 IP 변경 · 대표 IP 폴백 · 공유 기기 판정 · 정확 일치 · 우리병원 숨김 · 안전한 단추 · 매니저 해제) ───── */
const attrUnescape = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const dayAgo = n => new Date(Date.now() - n * 86400000).toISOString();
const ltRow = (o) => Object.assign({
  cluster_key: 'x', primary_key: 'ip:0.0.0.0', device_fp: '', ips: [], city: 'Seoul', country: 'KR', first_seen: NOW(), last_seen: NOW(), span_days: 30,
  distinct_days: 4, distinct_weeks: 3, session_count: 4, avg_gap_hours: 24, gap_regularity: 0.7, lead_cnt: 0, kakao_cnt: 0, price_views: 0,
  sites: ['공식 홈'], top_paths: ['/'], label: '', memo: '', clarity_ids: [], clarity_ip_map: {}, shared_fp: false
}, o);

test('R2-1: 한 세션 안에서 IP가 바뀌어도 cidSwA 검색은 192.0.2.11만 가리키고 192.0.2.22·고정 IP 복사·차단 목록에 섞이지 않는다', async () => {
  const d = { site: 'homepage', device_fp: 'fp_sw000001', vid: 'v_S', path: '/price.php' };
  const events = [
    ev(1, 'sSw', '192.0.2.11', { detail: Object.assign({ clarity_id: 'cidSwA' }, d), click_ids: { n_media: 'x' }, stay_sec: 2 }),
    ev(2, 'sSw', '192.0.2.22', { detail: Object.assign({ clarity_id: 'cidSwB' }, d), click_ids: { n_media: 'x' }, stay_sec: 2 }),
    ev(3, 'sSw2', '192.0.2.11', { detail: Object.assign({ clarity_id: 'cidSwA' }, d), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(1) }),
    ev(4, 'sSw3', '192.0.2.11', { detail: Object.assign({ clarity_id: 'cidSwA' }, d), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(2) }),
    ev(5, 'sSw4', '192.0.2.22', { detail: Object.assign({ clarity_id: 'cidSwB' }, d), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(1) })
  ];
  const labels = [{ key: 'ip:192.0.2.11', label: 'banned', memo: 'A', updated_at: NOW() }, { key: 'ip:192.0.2.22', label: 'banned', memo: 'B', updated_at: NOW() }];
  const { api, elements } = loadFullTrafficModule({ events, labels });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('cidSwA');
  const html = wrap.innerHTML;
  const tb = tbodiesOf(html);
  assert.ok(banArgs(tb).length >= 1);
  banArgs(tb).forEach(([ip, fp]) => { assert.equal(ip, '192.0.2.11'); assert.equal(fp, ''); });
  assert.doesNotMatch(html, /data-ban-ip="192\.0\.2\.22"|data-lbl-key="ip:192\.0\.2\.22"/);
  const bannedSec = html.slice(html.indexOf('영구 차단 목록'), html.indexOf('장기·주기 정찰'));
  const recentSec = html.slice(html.indexOf('최근 방문자 IP'));
  assert.doesNotMatch(bannedSec, /192\.0\.2\.22/);
  assert.doesNotMatch(recentSec, /192\.0\.2\.22/);
  const csv = (html.match(/data-ips-csv="([^"]*)"/) || [, ''])[1];
  assert.doesNotMatch(csv, /192\.0\.2\.22/);
  assert.match(html, /\(1\/2건/);                          // 차단 목록: .11만 남음
});

test('R2-2: 공유 기기에서 검색한 ID의 IP가 미상이면 다른 방문자 IP(.22)로 되돌아가지 않고 모든 IP 단추를 막는다', async () => {
  const longterm = [ltRow({ cluster_key: 'fp:fp_shared02', primary_key: 'ip:192.0.2.22', device_fp: 'fp_shared02', ips: ['192.0.2.22'], clarity_ids: ['cidA', 'cidB'], clarity_ip_map: { cidB: ['192.0.2.22'] }, shared_fp: true })];
  const { api, elements } = loadFullTrafficModule({ events: [], longterm });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('cidA');
  const tb = tbodiesOf(wrap.innerHTML);
  assert.match(tb, /Clarity: cidA/);
  assert.match(tb, /IP 미상/);
  assert.doesNotMatch(tb, /data-ban-ip="192\.0\.2\.22"/);
  assert.doesNotMatch(tb, /data-lbl-key="ip:192\.0\.2\.22"/);
  assert.doesNotMatch(tb, /trafficMemoBtn/);
});

test('R2-3: 검색한 ID가 IP 2개(.22 .33)에 걸리면 대표 IP(.11)로 폴백하지 않고 모든 IP 단추를 막으며 차단 목록에도 .11이 안 섞인다', async () => {
  const longterm = [ltRow({ cluster_key: 'fp:fp_shared03', primary_key: 'ip:192.0.2.11', device_fp: 'fp_shared03', ips: ['192.0.2.11', '192.0.2.22', '192.0.2.33'], clarity_ids: ['cidA', 'cidB'], clarity_ip_map: { cidA: ['192.0.2.22', '192.0.2.33'], cidB: ['192.0.2.11'] }, shared_fp: true })];
  const labels = [{ key: 'ip:192.0.2.11', label: 'banned', memo: 'B', updated_at: NOW() }, { key: 'ip:192.0.2.22', label: 'banned', memo: 'A', updated_at: NOW() }];
  const { api, elements } = loadFullTrafficModule({ events: [], longterm, labels });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('cidA');
  const tb = tbodiesOf(wrap.innerHTML);
  assert.match(tb, /IP 2개/);
  assert.doesNotMatch(tb, /data-ban-ip="/);
  assert.doesNotMatch(tb, /data-lbl-key="ip:192\.0\.2\.11"/);
  assert.match(wrap.innerHTML, /\(1\/2건/);                  // 차단 목록에 .22만(.11은 다른 방문자)
});

test('R2-4: 기기 흔적은 영구 차단 인자에 한 번도 들어가지 않는다(검색 전·서버 응답 대기·서버 응답 뒤 모두) — 서버가 공유 기기로 알려 주면 공유 배지만 동기화', async () => {
  const events = [0, 1, 2].map(n => ev(60 + n, 'sSolo' + n, '192.0.2.50', { detail: { site: 'homepage', device_fp: 'fp_solo0001', vid: 'v_solo', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(n) }));
  const searchRows = [{ session_id: 'sOld', ip: '192.0.2.50', city: 'Seoul', country: 'KR', device_fp: 'fp_solo0001', vid: 'v_other', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: true, total_matches: 1 }];
  const { api, elements } = loadFullTrafficModule({ events, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  const before = banArgs(tbodiesOf(wrap.innerHTML));
  assert.ok(before.length >= 2, '검색 전에도 IP 차단 단추는 있음');
  before.forEach(([, fp]) => assert.equal(fp, ''));
  api.onTrafficSearchInput('192.0.2.50');
  await api.runTrafficServerSearch();
  const args = banArgs(tbodiesOf(wrap.innerHTML));
  assert.ok(args.length >= 3, '의심·최근·서버 표 모두 차단 단추');
  args.forEach(([ip, fp]) => { assert.equal(ip, '192.0.2.50'); assert.equal(fp, ''); });
  assert.match(wrap.innerHTML, /공유 기기/);
});

test('R2-5: 서버 검색 결과가 50건을 넘으면 「N건 중 상위 50건」으로 잘렸음을 알려 준다', async () => {
  const searchRows = Array.from({ length: 50 }, (_, i) => ({ session_id: 's' + i, ip: '192.0.2.' + (100 + i), city: 'Seoul', country: 'KR', device_fp: '', vid: '', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: false, total_matches: 56 }));
  const { api, elements } = loadFullTrafficModule({ events: [], searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('192.0.2.1');
  await api.runTrafficServerSearch();
  assert.match(wrap.innerHTML, /56건 중 상위 50건/);
  assert.match(elements.get('trafficSearchMeta').textContent, /전체 56건 중 일부/);
});

test('R2-6: 우리병원 숨김 상태에서는 서버 카드에도 병원 IP의 차단 단추가 없고 숨긴 건수를 알려 준다', async () => {
  const labels = [{ key: 'ip:192.0.2.60', label: 'clinic_ignore', memo: '병원', updated_at: NOW() }];
  const searchRows = [{ session_id: 'sC', ip: '192.0.2.60', city: 'Asan', country: 'KR', device_fp: '', vid: '', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: 'clinic_ignore', memo: '병원', shared_fp: false, total_matches: 1 }];
  const { api, elements } = loadFullTrafficModule({ events: [], labels, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('192.0.2.60');
  await api.runTrafficServerSearch();
  assert.doesNotMatch(wrap.innerHTML, /data-ban-ip="192\.0\.2\.60"/);
  assert.match(wrap.innerHTML, /우리병원\(제외\) 기록 1건이 숨겨져 있습니다/);
});

test('R2-7: 기기 흔적·메모에 역슬래시·따옴표가 있어도 onclick은 고정 처리기뿐이고 data 속성에서 원래 값이 그대로 복원된다', async () => {
  const evilFp = 'fp_ev\\"\'x<b>';
  const evilMemo = 'm\\"\'y<i>';
  const events = [0, 1, 2].map(n => ev(70 + n, 'sEv' + n, '192.0.2.70', { detail: { site: 'homepage', device_fp: evilFp, vid: 'v_e', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(n) }));
  const labels = [{ key: 'ip:192.0.2.70', label: 'competitor', memo: evilMemo, updated_at: NOW() }];
  const { ctx, api, elements } = loadFullTrafficModule({ events, labels });
  await api.renderTraffic({ innerHTML: '' });
  const tb = tbodiesOf(elements.get('trafficTablesWrap').innerHTML);
  const onclicks = Array.from(tb.matchAll(/onclick="([^"]*)"/g)).map(x => x[1]);
  assert.ok(onclicks.length >= 6);
  onclicks.forEach(o => assert.match(o, /^traffic(Ban|StrongBan|Label|Memo|CopyIps|ExcludeMyIp)Btn\(this\)$|^copyTrafficClarityId\(this\.dataset\.clarityCopy,this\)$/));
  const m = tb.match(/data-ban-ip="([^"]*)" data-ban-fp="([^"]*)" data-ban-memo="([^"]*)"/);
  assert.ok(m, '차단 단추가 있어야 함');
  const got = [];
  ctx.banVisitorPermanently = (ip, fp, memo) => got.push([ip, fp, memo]);
  api.trafficBanBtn({ dataset: { banIp: attrUnescape(m[1]), banFp: attrUnescape(m[2]), banMemo: attrUnescape(m[3]) } });
  assert.deepEqual(got, [['192.0.2.70', '', evilMemo]]);
});

test('R2-8: 매니저 해제 호출은 차단되고, 원장 삭제가 막히거나 실패하면 이유를 알려 준다', async () => {
  const labels = [{ key: 'ip:192.0.2.80', label: 'banned', memo: '원장', updated_at: NOW() }];
  const hMgr = loadFullTrafficModule({ role: 'manager', events: [], labels, deleteResult: { data: [], error: null } });
  await hMgr.api.setVisitorLabel('ip:192.0.2.80', '');
  assert.equal(hMgr.deletes.length, 0);
  const h = loadFullTrafficModule({ role: 'owner', events: [], labels, deleteResult: { data: [], error: null } });
  await h.api.renderTraffic({ innerHTML: '' });
  await h.api.setVisitorLabel('ip:192.0.2.80', '');
  assert.match(h.alerts.join('|'), /해제 권한이 없거나|다른 화면에서 상태가 이미 바뀌었습니다/);
  const h2 = loadFullTrafficModule({ role: 'owner', events: [], deleteResult: { data: null, error: { message: 'rls boom' } } });
  await h2.api.renderTraffic({ innerHTML: '' });
  await h2.api.setVisitorLabel('ip:192.0.2.80', '');
  assert.match(h2.alerts.join('|'), /해제 실패: rls boom/);
});

test('R2-9: 정확히 같은 IP 행은 부분 일치 행보다 먼저 나오고, 공유 기기가 아니어도 대상 IP가 미상이면 모든 단추를 막는다', async () => {
  const events = [
    ...Array.from({ length: 55 }, (_, i) => ev(200 + i, 'sP' + i, '192.0.2.100', { detail: { site: 'homepage', vid: 'v_p' + i, path: '/' }, created_at: new Date(Date.now() - i * 60000).toISOString() })),
    ev(300, 'sExact', '192.0.2.1', { detail: { site: 'homepage', vid: 'v_x', path: '/' }, created_at: dayAgo(3) })
  ];
  const { api, elements } = loadFullTrafficModule({ events });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('192.0.2.1');
  const recent = wrap.innerHTML.slice(wrap.innerHTML.indexOf('최근 방문자 IP'));
  const firstIp = recent.match(/data-ban-ip="([^"]*)"/)[1];
  assert.equal(firstIp, '192.0.2.1');
  // 공유 아닌 기기 흔적 + 검색 ID의 IP 미상 → 기기 흔적 단추(IP 없음)
  const longterm = [ltRow({ cluster_key: 'fp:fp_solo0002', primary_key: 'fp:fp_solo0002', device_fp: 'fp_solo0002', ips: ['192.0.2.91', '192.0.2.92'], clarity_ids: ['cidZ'], clarity_ip_map: {}, shared_fp: false })];
  const h = loadFullTrafficModule({ events: [], longterm });
  await h.api.renderTraffic({ innerHTML: '' });
  h.api.onTrafficSearchInput('cidZ');
  const tb = tbodiesOf(h.elements.get('trafficTablesWrap').innerHTML);
  assert.deepEqual(banArgs(tb), []);
  assert.doesNotMatch(tb, /trafficLabelBtn|trafficMemoBtn/);
  assert.match(tb, /IP 미상/);
});


/* ───── Sol 3차 결함 재현 시험 (B1 같은 세션·IP 안 ID↔기기 흔적 혼입 · B2 장기 행 타 기록 IP 차용 · B3 공유 확인 전 기기 차단 · B4 정확 IP 검색 · B5 세션 단위 집계 · 공유 기기 딱지 판정 통일) ───── */
const sectionOf = (html, from, to) => html.slice(html.indexOf(from), to ? html.indexOf(to) : undefined);

test('R3-B1: 같은 세션·같은 IP에서 기기 흔적 없는 A와 fp_B가 있는 B는 한 줄로 합쳐지지 않고, A를 검색해도 fp_B가 어디에도 나오지 않는다', async () => {
  const events = [
    ev(1, 'sNF', '192.0.2.200', { detail: { site: 'homepage', clarity_id: 'cidNoFp', path: '/' } }),
    ev(2, 'sNF', '192.0.2.200', { detail: { site: 'homepage', clarity_id: 'cidWithFp', device_fp: 'fp_nofp_b01', path: '/' } })
  ];
  const labels = [{ key: 'fp:fp_nofp_b01', label: 'banned', memo: 'B 기기', updated_at: NOW() }];
  const searchRows = [{ session_id: 'sNF', ip: '192.0.2.200', city: 'Seoul', country: 'KR', device_fp: '', vid: '', clarity_ids: ['cidNoFp'], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: false, total_matches: 1 }];
  const { api, elements } = loadFullTrafficModule({ events, labels, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('cidNoFp');
  await api.runTrafficServerSearch();
  assert.doesNotMatch(wrap.innerHTML, /fp_nofp_b01/);
  assert.doesNotMatch(wrap.innerHTML, /cidWithFp/);
  banArgs(tbodiesOf(wrap.innerHTML)).forEach(([ip, fp]) => { assert.equal(ip, '192.0.2.200'); assert.equal(fp, ''); });
});

test('R3-B2: 장기 행의 ID→IP가 미상이면 최근 기록의 같은 ID(다른 기기·.11)에서 IP를 빌려 오지 않고 장기 행 단추를 모두 막는다', async () => {
  const longterm = [ltRow({ cluster_key: 'fp:fp_lt0001', primary_key: 'ip:192.0.2.60', device_fp: 'fp_lt0001', ips: ['192.0.2.60'], clarity_ids: ['cidA'], clarity_ip_map: { cidA: [] }, shared_fp: false })];
  const events = [0, 1, 2].map(n => ev(90 + n, 'sOt' + n, '192.0.2.11', { detail: { site: 'homepage', device_fp: 'fp_other01', vid: 'v_ot', clarity_id: 'cidA', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(n) }));
  const { api, elements } = loadFullTrafficModule({ events, longterm });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('cidA');
  const lt = sectionOf(wrap.innerHTML, '장기·주기 정찰', '단기 의심 IP');
  assert.match(lt, /IP 미상/);
  assert.doesNotMatch(lt, /data-ban-ip=|data-lbl-key=/);
});

test('R3-B3: 90일 밖 기록 때문에 공유 여부를 모르는 기기라도 화면을 연 직후부터 모든 표의 차단 단추는 IP 전용이다', async () => {
  const events = [0, 1, 2].map(n => ev(100 + n, 'sSh' + n, '192.0.2.71', { detail: { site: 'homepage', device_fp: 'fp_sh0001', vid: 'v_sh', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(n) }));
  const { api, elements } = loadFullTrafficModule({ events });
  await api.renderTraffic({ innerHTML: '' });
  const html = elements.get('trafficTablesWrap').innerHTML;
  const args = banArgs(tbodiesOf(html));
  assert.ok(args.length >= 2, '의심·최근 표에 IP 차단 단추');
  args.forEach(([ip, fp]) => { assert.equal(ip, '192.0.2.71'); assert.equal(fp, ''); });
  assert.doesNotMatch(html, /data-ban-fp="fp_/);
});

test('R3-B4: 완전한 IP(192.0.2.1)를 검색하면 부분 일치(.11·.12) 행·단추·복사 목록이 모두 빠지고 정확히 같은 IP만 남는다', async () => {
  const d = (fp) => ({ site: 'homepage', device_fp: fp, vid: 'v_c', path: '/price.php' });
  const events = [
    ev(110, 'sC0', '192.0.2.1', { detail: d('fp_cl0001'), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(0) }),
    ev(111, 'sC1', '192.0.2.11', { detail: d('fp_cl0001'), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(1) }),
    ev(112, 'sC2', '192.0.2.11', { detail: d('fp_cl0001'), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(2) }),
    ev(113, 'sC3', '192.0.2.11', { detail: d('fp_cl0001'), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(3) }),
    ...[0, 1, 2].map(n => ev(120 + n, 'sD' + n, '192.0.2.12', { detail: { site: 'homepage', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(n) }))
  ];
  const longterm = [ltRow({ cluster_key: 'ip:192.0.2.11', primary_key: 'ip:192.0.2.11', device_fp: '', ips: ['192.0.2.11'] })];
  const labels = [{ key: 'ip:192.0.2.11', label: 'banned', memo: 'x', updated_at: NOW() }, { key: 'ip:192.0.2.1', label: 'banned', memo: 'y', updated_at: NOW() }];
  const { api, elements } = loadFullTrafficModule({ events, longterm, labels });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('192.0.2.1');
  const html = wrap.innerHTML;
  const tb = tbodiesOf(html);
  const args = banArgs(tb);
  assert.ok(args.length >= 1);
  args.forEach(([ip]) => assert.equal(ip, '192.0.2.1'));
  assert.doesNotMatch(html, /data-lbl-key="ip:192\.0\.2\.(11|12)"/);
  assert.doesNotMatch(html, /192\.0\.2\.12/);
  const csv = (html.match(/data-ips-csv="([^"]*)"/) || [, ''])[1];
  assert.doesNotMatch(csv, /192\.0\.2\.1[12]/);
  const bannedSec = sectionOf(html, '영구 차단 목록', '장기·주기 정찰');
  assert.match(bannedSec, /\(1\/2건/);
  assert.doesNotMatch(bannedSec, /192\.0\.2\.11/);
});

test('R3-B5: 한 광고 세션이 IP를 바꿔도 상담 접수·평균 체류는 세션당 한 번, 다른 IP의 0초 조각이 광고 단기이탈로 번지지 않고 IP별 줄은 그대로 둘이다', async () => {
  const base = { ad: 'homepage', click_ids: { n_media: 'x' }, detail: { site: 'homepage', path: '/' } };
  const events = [
    ev(130, 'sSplit', '192.0.2.81', Object.assign({}, base, { event_type: 'lead_submit', stay_sec: 22 })),
    ev(131, 'sSplit', '192.0.2.82', Object.assign({}, base, { event_type: 'lead_submit', stay_sec: 0 }))
  ];
  const { api, elements } = loadFullTrafficModule({ events });
  const m = { innerHTML: '' };
  await api.renderTraffic(m);
  const wrap = elements.get('trafficTablesWrap');
  assert.match(m.innerHTML, /상담 접수 \/ 카톡 클릭<\/div><div class="big" style="color:var\(--ok\)">1<span[^>]*> \/ 0</);
  assert.match(m.innerHTML, /평균 체류 \/ 스크롤 50%\+<\/div><div class="big">22<span/);
  assert.doesNotMatch(tbodiesOf(wrap.innerHTML), /광고 단기이탈/);
  const recent = sectionOf(wrap.innerHTML, '최근 방문자 IP');
  assert.match(recent, /data-ban-ip="192\.0\.2\.81"/);
  assert.match(recent, /data-ban-ip="192\.0\.2\.82"/);
});

test('R3-N1: 공유 기기에 걸린 병원 딱지는 최근 표·서버 표 모두 같은 기준(숨기지 않음)이고, 공유 기기에 걸린 차단은 두 표 모두 「영구 차단됨」으로 보인다', async () => {
  const d = (vid) => ({ site: 'homepage', device_fp: 'fp_shc01', vid, path: '/' });
  const events = [
    ev(140, 'sX1', '192.0.2.90', { detail: d('vX') }),
    ev(141, 'sX2', '192.0.2.91', { detail: d('vY') })
  ];
  const labels = [{ key: 'fp:fp_shc01', label: 'clinic_ignore', memo: '병원 기기', updated_at: NOW() }];
  const searchRows = [{ session_id: 'sX1', ip: '192.0.2.90', city: 'Seoul', country: 'KR', device_fp: 'fp_shc01', vid: 'vX', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: true, total_matches: 1 }];
  const { api, elements } = loadFullTrafficModule({ events, labels, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.match(sectionOf(wrap.innerHTML, '최근 방문자 IP'), /192\.0\.2\.90[\s\S]*192\.0\.2\.91|192\.0\.2\.91[\s\S]*192\.0\.2\.90/);
  api.onTrafficSearchInput('192.0.2.90');
  await api.runTrafficServerSearch();
  assert.doesNotMatch(wrap.innerHTML, /우리병원\(제외\) 기록/);
  assert.match(sectionOf(wrap.innerHTML, '서버 전체 직접 검색', '영구 차단 목록'), /192\.0\.2\.90/);
});


/* ───── Sol 4차 결함 재현 시험 (R4-01 정확 ID · R4-02 직접 차단 IP · R4-03 기기 차단 해제·표시 우선순위 · R4-04 공유 기기 병원 딱지·상단 숫자 동기화 · R4-05 IPv6) ───── */
test('R4-01: 정확한 ID abc123을 검색하면 앞부분만 같은 abc1234의 IP(.46)가 표·단추·복사 목록·서버 카드 어디에도 들어가지 않는다', async () => {
  const mk = (id0, ip, cid) => [0, 1, 2].map(n => ev(id0 + n, 's' + id0 + n, ip, { detail: { site: 'homepage', clarity_id: cid, path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(n) }));
  const events = [...mk(300, '192.0.2.45', 'abc123'), ...mk(310, '192.0.2.46', 'abc1234')];
  const row = (ip, cid) => ({ session_id: 's' + ip, ip, city: 'Seoul', country: 'KR', device_fp: '', vid: '', clarity_ids: [cid], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: false, total_matches: 2 });
  const searchRows = [row('192.0.2.45', 'abc123'), row('192.0.2.46', 'abc1234')];
  const { api, elements } = loadFullTrafficModule({ events, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('abc123');
  await api.runTrafficServerSearch();
  const html = wrap.innerHTML;
  const tb = tbodiesOf(html);
  assert.ok(banArgs(tb).length >= 2);
  banArgs(tb).forEach(([ip]) => assert.equal(ip, '192.0.2.45'));
  assert.doesNotMatch(tb, /192\.0\.2\.46|abc1234/);
  const csv = (html.match(/data-ips-csv="([^"]*)"/) || [, ''])[1];
  assert.equal(csv, '192.0.2.45');
  // 앞부분만 입력하면(정확 일치 없음) 두 방문자 모두 부분 일치로 보인다
  api.onTrafficSearchInput('abc12');
  assert.match(tbodiesOf(wrap.innerHTML), /192\.0\.2\.46/);
});

test('R4-02: 방문 기록 없이 직접 차단한 IP를 그 주소로 검색해도 영구 차단 목록에 남고 해제 단추가 유지된다', async () => {
  const labels = [
    { key: 'ip:192.0.2.45', label: 'banned', memo: '직접 입력', updated_at: NOW() },
    { key: 'ip:192.0.2.99', label: 'banned', memo: 'x', updated_at: NOW() },
    { key: 'fp:fp_other_ban', label: 'banned', memo: 'y', updated_at: NOW() }
  ];
  const { api, elements } = loadFullTrafficModule({ events: [], labels });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('192.0.2.45');
  const banned = sectionOf(wrap.innerHTML, '영구 차단 목록', '장기·주기 정찰');
  assert.match(banned, /\(1\/3건/);
  assert.match(banned, /data-lbl-key="ip:192\.0\.2\.45" data-lbl-val="">차단 해제</);
  assert.doesNotMatch(banned, /192\.0\.2\.99|fp_other_ban/);
});

test('R4-03/R7-04: 옛 기기 키(fp:)로만 차단된 행은 더 이상 차단됨으로 보이지 않고(IP 전용), 차단 목록에서 「옛 기기 기록」으로 해제해 정리할 수 있다. IP 병원제외+기기 차단은 병원 보호', async () => {
  const labels = [{ key: 'fp:fp_ban_only', label: 'banned', memo: '기기', updated_at: NOW() }];
  const longterm = [ltRow({ cluster_key: 'fp:fp_ban_only', primary_key: 'ip:192.0.2.77', device_fp: 'fp_ban_only', ips: ['192.0.2.77'], label: 'banned', memo: '기기' })];
  const { api, elements } = loadFullTrafficModule({ events: [], labels, longterm });
  await api.renderTraffic({ innerHTML: '' });
  const wrapHtml = elements.get('trafficTablesWrap').innerHTML;
  const lt = sectionOf(wrapHtml, '장기·주기 정찰', '단기 의심 IP');
  assert.doesNotMatch(lt, /data-lbl-key="fp:fp_ban_only" data-lbl-val="">해제</);
  assert.doesNotMatch(lt, /영구 차단됨/);
  assert.match(lt, /data-ban-ip="192\.0\.2\.77"/);
  const banned = sectionOf(wrapHtml, '영구 차단 목록', '장기·주기 정찰');
  assert.match(banned, /옛 기기 기록/);
  assert.match(banned, /data-lbl-expected="banned" data-lbl-key="fp:fp_ban_only" data-lbl-val="">차단 해제</);
  // IP가 병원제외면 기기가 영구차단이어도 병원 보호가 먼저(홈페이지 서버·ban-check와 같음) → 병원 기록으로 숨고 서버 카드도 병원 기록으로 안내
  const d = { site: 'homepage', device_fp: 'fp_cbx01', vid: 'vc', path: '/' };
  const events = [ev(320, 'sCx', '192.0.2.78', { detail: d })];
  const labels2 = [{ key: 'ip:192.0.2.78', label: 'clinic_ignore', memo: '병원', updated_at: NOW() }, { key: 'fp:fp_cbx01', label: 'banned', memo: '기기 차단', updated_at: NOW() }];
  const searchRows = [{ session_id: 'sCx', ip: '192.0.2.78', city: 'Seoul', country: 'KR', device_fp: 'fp_cbx01', vid: 'vc', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: 'clinic_ignore', memo: '병원', shared_fp: false, total_matches: 1 }];
  const own = loadFullTrafficModule({ events, labels: labels2, searchRows });
  await own.api.renderTraffic({ innerHTML: '' });
  const w1 = own.elements.get('trafficTablesWrap');
  assert.doesNotMatch(sectionOf(w1.innerHTML, '최근 방문자 IP'), /192\.0\.2\.78/);
  own.api.onTrafficSearchInput('192.0.2.78');
  await own.api.runTrafficServerSearch();
  assert.match(w1.innerHTML, /우리병원\(제외\) 기록 1건이 숨겨져 있습니다/);
  // 병원이 아닌 IP 딱지(경쟁)+옛 기기 차단: 차단은 IP 전용이라 경쟁 딱지만 보이고 차단됨/원장 차단 항목으로 보이지 않는다
  const labels3 = [{ key: 'ip:192.0.2.78', label: 'competitor', memo: '경쟁', updated_at: NOW() }, { key: 'fp:fp_cbx01', label: 'banned', memo: '기기 차단', updated_at: NOW() }];
  const o2 = loadFullTrafficModule({ events, labels: labels3 });
  await o2.api.renderTraffic({ innerHTML: '' });
  const rec2 = sectionOf(o2.elements.get('trafficTablesWrap').innerHTML, '최근 방문자 IP');
  assert.match(rec2, /192\.0\.2\.78/);
  assert.match(rec2, /경쟁치과 추정/);
  assert.doesNotMatch(rec2, /영구 차단됨/);
  const mgr = loadFullTrafficModule({ role: 'manager', events, labels: labels3 });
  const mgrM = { innerHTML: '' };
  await mgr.api.renderTraffic(mgrM);
  assert.match(mgrM.innerHTML, /원장 전용 화면입니다\./);
  assert.doesNotMatch(mgrM.innerHTML + mgr.elements.get('trafficTablesWrap').innerHTML, /192\.0\.2\.78|원장 차단 항목/);
});

test('R4-04: 서버 검색으로 처음 공유 기기임을 알게 되면 상단 숫자·병원 숨김 건수·채널 요약도 같이 다시 계산된다(공유 기기의 병원 딱지는 무시)', async () => {
  const d = { site: 'homepage', device_fp: 'fp_k01', vid: 'vK', path: '/' };
  const events = [ev(330, 'sK', '192.0.2.91', { detail: d })];
  const labels = [{ key: 'fp:fp_k01', label: 'clinic_ignore', memo: '병원 기기', updated_at: NOW() }];
  const searchRows = [{ session_id: 'sK', ip: '192.0.2.91', city: 'Seoul', country: 'KR', device_fp: 'fp_k01', vid: 'vK', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: true, total_matches: 1 }];
  const { api, elements } = loadFullTrafficModule({ events, labels, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const kpi = elements.get('trafficKpiRow'), btn = elements.get('trafficHideClinicBtn'), wrap = elements.get('trafficTablesWrap');
  assert.match(kpi.innerHTML, /방문 세션<\/div><div class="big">0</);
  assert.match(btn.textContent, /\(1\)/);
  api.onTrafficSearchInput('fp_k01');
  await api.runTrafficServerSearch();
  assert.match(kpi.innerHTML, /방문 세션<\/div><div class="big">1</);
  assert.doesNotMatch(btn.textContent, /\(1\)/);
  assert.match(wrap.innerHTML, /<td><b>공식 홈<\/b><\/td><td>1명<\/td>/);
});

test('R4-05: IP 정규화 — IPv4 포함 IPv6·풀어 쓴 IPv6·접두어를 서버·화면이 같게 판별하고 부분 입력은 부분 일치로 둔다', async () => {
  const h = loadTrafficHelpers();
  assert.equal(h.trafficNormalizeIp('192.0.2.1'), '192.0.2.1');
  assert.equal(h.trafficNormalizeIp('192.0.2'), '');
  assert.equal(h.trafficNormalizeIp('::ffff:192.0.2.10'), '192.0.2.10');
  assert.equal(h.trafficNormalizeIp('2001:0db8:0001:0000:0000:0000:0000:0001'), '2001:db8:1::1');
  assert.equal(h.trafficNormalizeIp('2001:DB8:1::1'), '2001:db8:1::1');
  assert.equal(h.trafficNormalizeIp('2001:db8:1'), '');
  assert.equal(h.trafficNormalizeIp('1.2.3.4/24'), '');
  assert.equal(h.trafficNormalizeIp('01.2.3.4'), '');
  assert.equal(h.trafficNormalizeIp('1::2::3'), '');
  assert.equal(h.trafficIsExactIpQuery('::ffff:192.0.2.10'), true);
  assert.equal(h.trafficIsExactIpQuery('2001:db8:1'), false);
  const d = { site: 'homepage', path: '/price.php' };
  const events = ['::ffff:192.0.2.10', '::ffff:192.0.2.100', '2001:db8:1::1'].map((ip, i) => ev(340 + i, 's6' + i, ip, { detail: d }));
  const { api, elements } = loadFullTrafficModule({ events });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('::ffff:192.0.2.10');
  let recent = sectionOf(wrap.innerHTML, '최근 방문자 IP');
  assert.match(recent, /data-ban-ip="192\.0\.2\.10"/);
  assert.doesNotMatch(recent, /192\.0\.2\.100/);
  api.onTrafficSearchInput('2001:0db8:0001:0000:0000:0000:0000:0001');
  recent = sectionOf(wrap.innerHTML, '최근 방문자 IP');
  assert.match(recent, /data-ban-ip="2001:db8:1::1"/);
  api.onTrafficSearchInput('2001:db8:1');
  recent = sectionOf(wrap.innerHTML, '최근 방문자 IP');
  assert.match(recent, /2001:db8:1::1/);
  // 앞부분만 입력(부분 일치)이고 서버 확인 전이므로 단추는 잠겨 있고, 서버 확인이 끝나면 풀린다
  assert.doesNotMatch(recent, /data-ban-ip=/);
  assert.match(recent, /서버 검색 확인 중/);
  await api.runTrafficServerSearch();
  recent = sectionOf(wrap.innerHTML, '최근 방문자 IP');
  assert.match(recent, /data-ban-ip="2001:db8:1::1"/);
});


/* ───── Sol 5차 결함 재현 시험 (B1 정확 ID 숨김 전 판정·확인 중 잠금 · B2 기기 차단 메모 키 · B3 늦은 공유 기기 판정 · B4 IPv6 표기 통일 · B5 기존 DB 함수 보존) ───── */
const evS = (id0, ip, cid, n) => [0, 1].map(k => ev(id0 + k, 's' + id0 + k, ip, { detail: { site: 'homepage', clarity_id: cid, path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(k) }));
const srvRow = (ip, cid, extra) => Object.assign({ session_id: 'sSrv' + ip, ip, city: 'Seoul', country: 'KR', device_fp: '', vid: '', clarity_ids: [cid], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: false, total_matches: 1 }, extra || {});

for (const hideExact of [false, true]) {
  test('R5-B1: 정확한 ID(abc123)가 옛 서버 기록(.45)에만 있어도 확인 전에는 abc1234(.46)의 단추·복사·해제가 잠기고, 확인 뒤에는 어느 표·복사·차단 목록에도 .46이 없다' + (hideExact ? ' (정확 일치 행이 병원 숨김)' : ''), async () => {
    const events = evS(500, '192.0.2.46', 'abc1234');
    const labels = [{ key: 'ip:192.0.2.46', label: 'banned', memo: 'abc1234 메모', updated_at: NOW() }];
    if (hideExact) labels.push({ key: 'ip:192.0.2.45', label: 'clinic_ignore', memo: '병원', updated_at: NOW() });
    const searchRows = [srvRow('192.0.2.45', 'abc123', { label: hideExact ? 'clinic_ignore' : '' })];
    const { api, elements } = loadFullTrafficModule({ events, labels, searchRows });
    await api.renderTraffic({ innerHTML: '' });
    const wrap = elements.get('trafficTablesWrap');
    api.onTrafficSearchInput('abc123');
    // 서버 응답 전
    let html = wrap.innerHTML;
    let tb = tbodiesOf(html);
    assert.match(tb, /192\.0\.2\.46/);
    assert.doesNotMatch(tb, /data-ban-ip=|data-lbl-key="ip:192\.0\.2\.46"|trafficMemoBtn|trafficBanBtn/);
    assert.match(html, /서버 검색 확인 중/);
    assert.equal((html.match(/data-ips-csv="([^"]*)"/) || [, 'x'])[1], '');
    assert.doesNotMatch(sectionOf(html, '영구 차단 목록', '장기·주기 정찰'), /차단 해제<\/button>/);
    // 서버 응답 뒤
    await api.runTrafficServerSearch();
    html = wrap.innerHTML;
    tb = tbodiesOf(html);
    assert.doesNotMatch(tb, /192\.0\.2\.46|abc1234/);
    assert.equal((html.match(/data-ips-csv="([^"]*)"/) || [, 'x'])[1], '');
    assert.doesNotMatch(sectionOf(html, '영구 차단 목록', '장기·주기 정찰'), /192\.0\.2\.46/);
    if (!hideExact) assert.match(tb, /192\.0\.2\.45/);
  });
}

test('R5-B2: 기기 키(fp:)로만 차단된 행의 「메모」는 그 기기 키의 메모만 고치고, 새 IP 영구 차단을 만들지 않는다', async () => {
  const events = [0, 1].map(k => ev(520 + k, 'sF' + k, '192.0.2.83', { detail: { site: 'homepage', device_fp: 'fp_ban_only', vid: 'vF', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(k) }));
  const labels = [{ key: 'fp:fp_ban_only', label: 'banned', memo: '기기', updated_at: NOW() }];
  const h = loadFullTrafficModule({ events, labels, promptValue: '새 메모' });
  await h.api.renderTraffic({ innerHTML: '' });
  const watch = sectionOf(h.elements.get('trafficTablesWrap').innerHTML, '단기 의심 IP', '채널별 요약');
  // R7-04: 옛 기기 차단은 IP 전용 전환 뒤 의심 표에서 적용되지 않으므로 메모 단추는 만들지 않는다(차단 목록의 정리 해제만)
  assert.doesNotMatch(watch, /data-lbl-key="fp:fp_ban_only" data-lbl-val="banned"/);
  await h.api.trafficMemoBtn({ dataset: { lblKey: 'fp:fp_ban_only', lblVal: 'banned', lblMemo: '기기' } });
  // 차단 메모는 DB에서 지금도 차단인 그 행(key·label=banned 조건)만 update 하고, upsert(새 차단 생성)는 하지 않는다
  assert.equal(h.upserts.length, 0);
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].vals.memo, '새 메모');
  assert.equal(JSON.stringify(h.updates[0].conds), JSON.stringify([['key', 'fp:fp_ban_only'], ['label', 'banned']]));
  assert.equal(h.confirms.length, 0);
  // 저장돼 있지 않은 키로 「차단 상태 메모 수정」이 들어와도 새 차단을 만들지 않는다
  await h.api.editVisitorMemo('ip:192.0.2.83', 'banned', '기기');
  assert.equal(h.upserts.length, 0);
  assert.equal(h.updates.length, 1);
  assert.equal(h.prompts.length, 1);
});

test('R5-B3: 공유 기기 판정이 서버 검색에서 처음 확인되면 의심 표·고정 IP 복사·장기 딱지가 같이 복구되고, IP 병원제외+기기 차단은 의심 표에서도 차단됨으로 보인다', async () => {
  const d = { site: 'homepage', device_fp: 'fp_k5', vid: 'vK5', path: '/price.php' };
  const events = [0, 1].map(k => ev(540 + k, 'sK' + k, '192.0.2.91', { detail: d, country: 'US', click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(k) }));
  const labels = [{ key: 'fp:fp_k5', label: 'clinic_ignore', memo: '병원 기기', updated_at: NOW() }];
  const longterm = [ltRow({ cluster_key: 'fp:fp_k5', primary_key: 'ip:192.0.2.91', device_fp: 'fp_k5', ips: ['192.0.2.91'], label: 'clinic_ignore', memo: '병원 기기', shared_fp: false })];
  const searchRows = [{ session_id: 'sK0', ip: '192.0.2.91', city: 'Seoul', country: 'US', device_fp: 'fp_k5', vid: 'vK5', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: true, total_matches: 1 }];
  const { api, elements } = loadFullTrafficModule({ events, labels, longterm, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  assert.doesNotMatch(sectionOf(wrap.innerHTML, '단기 의심 IP', '채널별 요약'), /192\.0\.2\.91/);
  api.onTrafficSearchInput('192.0.2.91');
  await api.runTrafficServerSearch();
  const html = wrap.innerHTML;
  assert.match(sectionOf(html, '단기 의심 IP', '채널별 요약'), /192\.0\.2\.91/);
  assert.equal((html.match(/data-ips-csv="([^"]*)"/) || [, 'x'])[1], '192.0.2.91');
  const lt = sectionOf(html, '장기·주기 정찰', '단기 의심 IP');
  assert.match(lt, /192\.0\.2\.91/);
  assert.doesNotMatch(lt, /우리병원\(제외\)/);
  // R7-04: 차단은 IP 전용 — IP 딱지가 병원이 아니면(경쟁) 옛 기기 영구 차단은 적용되지 않아 경쟁 딱지로만 보이고, IP가 병원제외면 병원 보호가 먼저라 의심 표에서 빠진다
  const d2 = { site: 'homepage', device_fp: 'fp_k6', vid: 'vK6', path: '/price.php' };
  const ev2 = [0, 1].map(k => ev(560 + k, 'sJ' + k, '192.0.2.92', { detail: d2, country: 'US', click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(k) }));
  const comp = loadFullTrafficModule({ events: ev2, labels: [{ key: 'ip:192.0.2.92', label: 'competitor', memo: '경쟁', updated_at: NOW() }, { key: 'fp:fp_k6', label: 'banned', memo: '기기 차단', updated_at: NOW() }] });
  await comp.api.renderTraffic({ innerHTML: '' });
  const watch2 = sectionOf(comp.elements.get('trafficTablesWrap').innerHTML, '단기 의심 IP', '채널별 요약');
  assert.match(watch2, /192\.0\.2\.92/);
  assert.match(watch2, /경쟁치과 추정/);
  assert.doesNotMatch(watch2, /영구 차단됨/);
  const clin = loadFullTrafficModule({ events: ev2, labels: [{ key: 'ip:192.0.2.92', label: 'clinic_ignore', memo: '병원', updated_at: NOW() }, { key: 'fp:fp_k6', label: 'banned', memo: '기기 차단', updated_at: NOW() }] });
  await clin.api.renderTraffic({ innerHTML: '' });
  assert.doesNotMatch(sectionOf(clin.elements.get('trafficTablesWrap').innerHTML, '단기 의심 IP', '채널별 요약'), /192\.0\.2\.92/);
});

test('R5-B4: IPv6는 풀어 쓴 표기로 직접 차단해도 축약 표기(실제 접속 주소 모양)로 저장되고, 옛 표기 차단 키도 화면·검색·해제에서 같은 주소로 인식된다', async () => {
  const h = loadFullTrafficModule({ events: [] });
  await h.api.renderTraffic({ innerHTML: '' });
  h.elements.get('manualBanIp').value = '2001:0DB8:0001:0000:0000:0000:0000:0001';
  h.elements.get('manualBanMemo').value = '직접';
  await h.api.banManualIp();
  assert.equal(h.inserts.length, 1);
  assert.equal(h.upserts.length, 0);
  assert.equal(h.inserts[0][0].key, 'ip:2001:db8:1::1');
  assert.equal(h.inserts[0][0].label, 'banned');
  h.elements.get('manualBanIp').value = 'not-an-ip';
  await h.api.banManualIp();
  assert.equal(h.inserts.length, 1);
  assert.match(h.alerts.join('|'), /올바른 IPv4 또는 IPv6/);
  // 옛 표기로 저장된 차단 키
  const legacyKey = 'ip:2001:0db8:0001:0000:0000:0000:0000:0001';
  const events = [ev(580, 'sV6', '2001:db8:1::1', { detail: { site: 'homepage', path: '/' } })];
  const labels = [{ key: legacyKey, label: 'banned', memo: '옛 표기', updated_at: NOW() }];
  const g = loadFullTrafficModule({ events, labels });
  await g.api.renderTraffic({ innerHTML: '' });
  const wrap = g.elements.get('trafficTablesWrap');
  assert.match(sectionOf(wrap.innerHTML, '최근 방문자 IP'), /영구 차단됨/);
  g.api.onTrafficSearchInput('2001:db8:1::1');
  const banned = sectionOf(wrap.innerHTML, '영구 차단 목록', '장기·주기 정찰');
  assert.match(banned, /2001:0db8:0001/);
  await g.api.setVisitorLabel('ip:2001:db8:1::1', '');
  assert.ok(g.deletes.includes(legacyKey), '옛 표기 키도 함께 지워야 함: ' + JSON.stringify(g.deletes));
});

test('R5-B5: 허브는 확장판 get_longterm_scouts_v2만 부르고 기존 get_longterm_scouts는 부르지 않는다(DB를 먼저 바꿔도 구 허브 동작 불변)', async () => {
  const h = loadFullTrafficModule({ events: [] });
  await h.api.renderTraffic({ innerHTML: '' });
  assert.ok(h.rpcCalls.includes('get_longterm_scouts_v2'));
  assert.ok(!h.rpcCalls.includes('get_longterm_scouts'));
});

test('R6: IPv6 /64 망은 풀어 쓴 기준(직원허브·ban-list와 같음), IPv4 포함형·앞 4덩어리 0은 빈 값', () => {
  const h = loadTrafficHelpers();
  assert.equal(h.trafficNet6Of('2001:db8:1::1'), '2001:db8:1:0');
  assert.equal(h.trafficNet6Of('2001:0DB8:0001:0000:0000:0000:0000:0001'), '2001:db8:1:0');
  assert.equal(h.trafficNet6Of('2001:e60:a577:4945:1:2:3:4'), '2001:e60:a577:4945');
  assert.equal(h.trafficNet6Of('::ffff:192.0.2.10'), '');
  assert.equal(h.trafficNet6Of('::1'), '');
  assert.equal(h.trafficNet6Of('192.0.2.1'), '');
  assert.equal(h.trafficNormalizeNet6('2001:0db8:0001:0000'), '2001:db8:1:0');
  assert.equal(h.trafficNormalizeNet6('2001:db8:1::'), '2001:db8:1:0');
});

test('R6: 장기 행의 IP 일부만 병원제외면 그 행을 병원으로 숨기지 않고, 모든 IP가 병원제외일 때만 숨긴다', async () => {
  const labels = [{ key: 'ip:192.0.2.181', label: 'clinic_ignore', memo: '병원', updated_at: NOW() }, { key: 'ip:192.0.2.183', label: 'clinic_ignore', memo: '병원', updated_at: NOW() }, { key: 'ip:192.0.2.184', label: 'clinic_ignore', memo: '병원', updated_at: NOW() }];
  const longterm = [
    ltRow({ cluster_key: 'ip:a', primary_key: 'ip:192.0.2.181', device_fp: '', ips: ['192.0.2.181', '192.0.2.182'], label: '' }),
    ltRow({ cluster_key: 'ip:b', primary_key: 'ip:192.0.2.183', device_fp: '', ips: ['192.0.2.183', '192.0.2.184'], label: 'clinic_ignore' })
  ];
  const { api, elements } = loadFullTrafficModule({ events: [], labels, longterm });
  await api.renderTraffic({ innerHTML: '' });
  const lt = sectionOf(elements.get('trafficTablesWrap').innerHTML, '장기·주기 정찰', '단기 의심 IP');
  assert.match(lt, /192\.0\.2\.182/);
  assert.doesNotMatch(lt, /192\.0\.2\.183/);
});


/* ───── Sol 6차 결함 재현 시험 (R6-01 병원 보호 우선 · R6-02 혼합 표기 IPv6 · R6-03 열린 탭 차단 메모 · R6-05 딱지 조회 실패) ───── */
test('R6-01: 병원 IPv6 망(net6)에 속한 IP는 차단 목록에 있어도 병원 보호가 먼저라 화면에서 병원 기록으로 숨고, IPv4 내장 IPv6는 IPv4와 같은 주소로 본다', async () => {
  const d = { site: 'homepage', path: '/price.php' };
  const events = [0, 1].map(k => ev(600 + k, 'sN' + k, '2001:db8:1:0::12', { detail: d, country: 'US', click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(k) }));
  const labels = [{ key: 'net6:2001:db8:1:0', label: 'clinic_ignore', memo: '병원 망', updated_at: NOW() }, { key: 'ip:2001:db8:1::12', label: 'banned', memo: '차단 목록에도 있음', updated_at: NOW() }];
  const h = loadFullTrafficModule({ events, labels });
  await h.api.renderTraffic({ innerHTML: '' });
  const html = h.elements.get('trafficTablesWrap').innerHTML;
  assert.doesNotMatch(sectionOf(html, '단기 의심 IP', '채널별 요약'), /2001:db8:1::12/);
  assert.doesNotMatch(sectionOf(html, '최근 방문자 IP'), /2001:db8:1::12/);
  // 같은 주소: ::ffff:192.0.2.10 ↔ 192.0.2.10
  const e2 = [ev(610, 'sM1', '::ffff:192.0.2.10', { detail: d }), ev(611, 'sM2', '192.0.2.10', { detail: d, created_at: dayAgo(1) })];
  const g = loadFullTrafficModule({ events: e2, labels: [{ key: 'ip:192.0.2.10', label: 'banned', memo: 'x', updated_at: NOW() }] });
  await g.api.renderTraffic({ innerHTML: '' });
  const rec = sectionOf(g.elements.get('trafficTablesWrap').innerHTML, '최근 방문자 IP');
  assert.equal((rec.match(/data-ban-ip=|원장 차단 항목|영구 차단됨/g) || []).length > 0, true);
  assert.doesNotMatch(rec, /::ffff:/);
});

test('R6-02: 같은 IPv6가 풀어 쓴 표기와 축약 표기로 섞여 들어와도 한 주소로 세어 단추가 막히지 않고 2일 관측이 인정된다', async () => {
  const d = { site: 'homepage', device_fp: 'fp_x0000001', vid: 'vx', clarity_id: 'cidMix', path: '/price.php' };
  const events = [
    ev(620, 'sX1', '2001:0DB8:0009:0000:0000:0000:0000:0001', { detail: d, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(0) }),
    ev(621, 'sX2', '2001:db8:9::1', { detail: d, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(1) })
  ];
  const longterm = [ltRow({ cluster_key: 'fp:fp_x0000001', primary_key: 'ip:2001:0DB8:0009:0000:0000:0000:0000:0001', device_fp: 'fp_x0000001', ips: ['2001:0DB8:0009:0000:0000:0000:0000:0001', '2001:db8:9::1'], clarity_ids: ['cidMix'], clarity_ip_map: { cidMix: ['2001:0DB8:0009:0000:0000:0000:0000:0001', '2001:db8:9::1'] } })];
  const { api, elements } = loadFullTrafficModule({ events, longterm });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('2001:db8:9::1');
  const html = wrap.innerHTML;
  const tb = tbodiesOf(html);
  assert.doesNotMatch(tb, /IP 2개/);
  assert.match(tb, /data-ban-ip="2001:db8:9::1"/);
  assert.equal((html.match(/data-ips-csv="([^"]*)"/) || [, 'x'])[1], '2001:db8:9::1');
});

test('R6-03: 다른 탭에서 이미 해제된 기기 차단은 메모 저장으로 되살아나지 않고, 이미 해제됐다고 알린다', async () => {
  const events = [0, 1].map(k => ev(640 + k, 'sF' + k, '192.0.2.84', { detail: { site: 'homepage', device_fp: 'fp_ban_only', vid: 'vF', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(k) }));
  const labels = [{ key: 'fp:fp_ban_only', label: 'banned', memo: '기기', updated_at: NOW() }];
  const h = loadFullTrafficModule({ events, labels, promptValue: '새 메모', updateResult: { data: [], error: null } });
  await h.api.renderTraffic({ innerHTML: '' });
  await h.api.editVisitorMemo('fp:fp_ban_only', 'banned', '기기');
  assert.equal(h.upserts.length, 0);
  assert.equal(h.updates.length, 1);
  assert.match(h.alerts.join('|'), /이미 해제된 차단 항목/);
  // setVisitorLabel 로는 영구 차단을 만들 수 없다
  await h.api.setVisitorLabel('ip:192.0.2.84', 'banned', 'x');
  assert.equal(h.upserts.length, 0);
});

test('R6-05: 딱지 조회만 실패하면 오류를 알리고 차단 중인 서버 검색 행은 차단됨으로 두며 모든 차단·딱지·복사 조작을 잠근다', async () => {
  const events = [0, 1].map(k => ev(660 + k, 'sL' + k, '192.0.2.85', { detail: { site: 'homepage', vid: 'vL', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(k) }));
  const searchRows = [{ session_id: 'sL0', ip: '192.0.2.85', city: 'Seoul', country: 'KR', device_fp: '', vid: 'vL', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: 'banned', memo: '차단', shared_fp: false, total_matches: 1 }];
  const { api, elements } = loadFullTrafficModule({ events, labelsError: { message: 'labels down' }, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  api.onTrafficSearchInput('192.0.2.85');
  await api.runTrafficServerSearch();
  const html = wrap.innerHTML;
  assert.match(html, /딱지·차단 목록을 불러오지 못했습니다: labels down/);
  assert.match(sectionOf(html, '서버 전체 직접 검색', '영구 차단 목록'), /영구 차단됨/);
  assert.doesNotMatch(html, /data-ban-ip=|trafficLabelBtn|trafficMemoBtn|manualBanIp/);
  assert.equal((html.match(/data-ips-csv="([^"]*)"/) || [, 'x'])[1], '');
  assert.match(html, /딱지 조회 실패 — 새로고침 후 조작/);
});


/* ───── Sol 7차 결함 재현 시험 (R7-01 쿠키 꼬리 · R7-02 다른 딱지 덮어쓰기·삭제 · R7-03 /64 · R7-04 IP 전용·공인 IP · R7-05 목록 일부만 읽음) ───── */
test('R7-01: 구형 추적기가 쿠키 꼬리(^·%5E·|)까지 저장한 Clarity ID도 앞부분 하나로 묶여 보이고, 공유 기기로 오분류되지 않으며 앞부분으로 검색된다', async () => {
  const d = cid => ({ site: 'homepage', device_fp: 'fp_r7001', vid: 'vR7', clarity_id: cid, path: '/price.php' });
  const events = [
    ev(700, 'sR1', '192.0.2.210', { detail: d('4ldqae^2^g23^0^1234'), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(0) }),
    ev(701, 'sR2', '192.0.2.210', { detail: d('4ldqae%5E2%5Eg24%5E0%5E9999'), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(1) }),
    ev(702, 'sR3', '192.0.2.210', { detail: d('4ldqae|2|x'), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(2) }),
    ev(703, 'sR4', '192.0.2.210', { detail: d('4ldqae'), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(3) })
  ];
  const longterm = [ltRow({ cluster_key: 'fp:fp_r7001', primary_key: 'ip:192.0.2.210', device_fp: 'fp_r7001', ips: ['192.0.2.210'], clarity_ids: ['4ldqae^2^g23^0^1234', '4ldqae'], clarity_ip_map: { '4ldqae^2^g23^0^1234': ['192.0.2.210'], '4ldqae': ['192.0.2.210'] } })];
  const searchRows = [{ session_id: 'sR1', ip: '192.0.2.210', city: 'Seoul', country: 'KR', device_fp: 'fp_r7001', vid: 'vR7', clarity_ids: ['4ldqae^2^g23^0^1234', '4ldqae%5E2%5Eg24'], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: '', memo: '', shared_fp: false, total_matches: 1 }];
  const { api, elements } = loadFullTrafficModule({ events, longterm, searchRows });
  await api.renderTraffic({ innerHTML: '' });
  const wrap = elements.get('trafficTablesWrap');
  let html = wrap.innerHTML;
  assert.match(html, /Clarity: 4ldqae/);
  assert.doesNotMatch(html, /\^2\^g2|%5E2|4ldqae\|2/);
  assert.doesNotMatch(html, /공유 기기/);
  api.onTrafficSearchInput('4ldqae');
  await api.runTrafficServerSearch();
  html = wrap.innerHTML;
  assert.match(html, /서버 전체 직접 검색/);
  assert.doesNotMatch(html, /\^2\^g2|%5E2/);
  assert.equal((html.match(/Clarity: 4ldqae\b/g) || []).length > 0, true);
  // 정제 규칙 단위 확인
  const h = loadTrafficHelpers();
  assert.equal(h.trafficNormalizeClarityId('4ldqae%5E2%5Eg23%5E0%5E1234'), '4ldqae');
  assert.equal(h.trafficNormalizeClarityId('4ldqae%5e2'), '4ldqae');
  assert.equal(h.trafficNormalizeClarityId('  9xy12z|2|abc '), '9xy12z');
  assert.equal(h.trafficNormalizeClarityId('^2'), '');
  assert.equal(h.trafficNormalizeClarityId('%E0%A4%A%5E2'), '%E0%A4%A');
  assert.equal(h.trafficNormalizeClarityId(null), '');
  const tgt = h.trafficResolveRowActionTarget(['192.0.2.210'], ['4ldqae^2^g23', '4ldqae'], { '4ldqae^2^g23': ['192.0.2.210'], '4ldqae': ['192.0.2.210'] }, 'fp_r7001', false, '4ldqae');
  assert.equal(tgt.canLabel, true);
  assert.equal(tgt.ip, '192.0.2.210');
});

test('R7-02: 병원 보호 IP·IPv6 망은 직접 차단으로 덮이지 않고(저장 직전 실시간 확인 포함), 다른 탭에서 방금 붙은 병원 보호도 존중한다', async () => {
  const labels = [{ key: 'ip:192.0.2.50', label: 'clinic_ignore', memo: '병원', updated_at: NOW() }, { key: 'net6:2001:db8:77:1/64', label: 'clinic_ignore', memo: '병원 망', updated_at: NOW() }];
  const h = loadFullTrafficModule({ events: [], labels });
  await h.api.renderTraffic({ innerHTML: '' });
  for (const ip of ['192.0.2.50', '2001:db8:77:1::5']) {
    h.elements.get('manualBanIp').value = ip;
    h.elements.get('manualBanMemo').value = '직접';
    await h.api.banManualIp();
  }
  assert.equal(h.inserts.length, 0);
  assert.equal(h.updates.length, 0);
  assert.equal(h.upserts.length, 0);
  assert.equal(h.confirms.length, 0);
  assert.equal(h.live.filter(x => x.label === 'clinic_ignore').length, 2);
  assert.equal(h.alerts.filter(a => /병원 보호/.test(a)).length, 2);
  // 화면이 열려 있는 동안 다른 탭이 병원 보호를 붙인 IP(화면은 아직 모름)
  const g = loadFullTrafficModule({ events: [] });
  await g.api.renderTraffic({ innerHTML: '' });
  g.live.push({ key: 'ip:192.0.2.51', label: 'clinic_ignore', memo: '방금 병원', updated_at: NOW() });
  g.elements.get('manualBanIp').value = '192.0.2.51';
  await g.api.banManualIp();
  assert.equal(g.inserts.length, 0);
  assert.equal(g.live.find(x => x.key === 'ip:192.0.2.51').label, 'clinic_ignore');
  // 확인창이 열려 있는 동안 병원 보호가 붙은 경우(확인창 뒤 재확인)
  const c = loadFullTrafficModule({ events: [] });
  await c.api.renderTraffic({ innerHTML: '' });
  c.ctx.confirm = (...a) => { c.confirms.push(a); c.live.push({ key: 'ip:192.0.2.52', label: 'clinic_ignore', memo: '확인창 중 병원', updated_at: NOW() }); return true; };
  c.elements.get('manualBanIp').value = '192.0.2.52';
  await c.api.banManualIp();
  assert.equal(c.confirms.length, 1);
  assert.equal(c.inserts.length, 0);
  assert.equal(c.live.find(x => x.key === 'ip:192.0.2.52').label, 'clinic_ignore');
});

test('신규: 영구차단 버튼은 메모 입력창(prompt)으로 메모를 저장하고, 취소 시 중단한다', async () => {
  const h = loadFullTrafficModule({ events: [], promptValue: 'OO 퇴사자 의심' });
  await h.api.renderTraffic({ innerHTML: '' });
  await h.api.banVisitorPermanently('198.51.100.77', '', '기본 사유');
  assert.equal(h.prompts.length, 1);
  assert.equal(h.inserts.length, 1);
  assert.equal(h.live.find(x => x.key === 'ip:198.51.100.77').memo, 'OO 퇴사자 의심');

  const hCancel = loadFullTrafficModule({ events: [], promptValue: null });
  await hCancel.api.renderTraffic({ innerHTML: '' });
  await hCancel.api.banVisitorPermanently('198.51.100.78', '', '기본 사유');
  assert.equal(hCancel.prompts.length, 1);
  assert.equal(hCancel.inserts.length, 0);
});

test('R7-02: 축약 IPv6 차단을 해제해도 같은 주소로 풀어 쓴 병원 보호 키는 지워지지 않는다', async () => {
  const labels = [{ key: 'ip:2001:db8:9::1', label: 'banned', memo: '차단', updated_at: NOW() }, { key: 'ip:2001:0db8:0009:0000:0000:0000:0000:0001', label: 'clinic_ignore', memo: '병원', updated_at: NOW() }];
  const h = loadFullTrafficModule({ events: [], labels });
  await h.api.renderTraffic({ innerHTML: '' });
  await h.api.setVisitorLabel('ip:2001:db8:9::1', '', undefined, 'banned');
  assert.equal(h.live.length, 1);
  assert.equal(h.live[0].key, 'ip:2001:0db8:0009:0000:0000:0000:0000:0001');
  assert.equal(h.live[0].label, 'clinic_ignore');
  assert.deepEqual(h.deleteConds.map(d => d.conds.filter(c => c[0] === 'label').map(c => c[1])), [['banned']]);
});

test('R7-02: 감시 메모를 열어 둔 동안 다른 탭이 차단한 IP는 오래된 메모·딱지 저장으로 차단이 풀리지 않는다', async () => {
  const labels = [{ key: 'ip:192.0.2.60', label: 'watch', memo: '옛', updated_at: NOW() }];
  const h = loadFullTrafficModule({ events: [], labels, promptValue: '오래된 새 메모' });
  await h.api.renderTraffic({ innerHTML: '' });
  h.live[0].label = 'banned'; // 다른 탭이 차단함
  h.live[0].memo = '원장 차단';
  await h.api.editVisitorMemo('ip:192.0.2.60', 'watch', '옛');
  assert.equal(h.live[0].label, 'banned');
  assert.equal(h.live[0].memo, '원장 차단');
  assert.equal(h.upserts.length, 0);
  assert.match(h.alerts.join('|'), /상태가 이미 바뀌었습니다/);
  // 딱지 바꾸기(경쟁 등)도 현재 차단을 덮지 않고 「먼저 차단 해제」를 안내
  h.alerts.length = 0;
  await h.api.setVisitorLabel('ip:192.0.2.60', 'competitor', '', 'watch');
  assert.equal(h.live[0].label, 'banned');
  assert.match(h.alerts.join('|'), /먼저 「차단 해제」/);
  // 딱지 없던 화면이 저장하는 순간 다른 탭이 이미 딱지를 붙였다면 덮어쓰지 않고 중단
  const g = loadFullTrafficModule({ events: [] });
  await g.api.renderTraffic({ innerHTML: '' });
  g.live.push({ key: 'ip:192.0.2.61', label: 'clinic_ignore', memo: '방금 병원', updated_at: NOW() });
  await g.api.setVisitorLabel('ip:192.0.2.61', 'competitor', '', '');
  assert.equal(g.inserts.length, 0);
  assert.equal(g.live.find(x => x.key === 'ip:192.0.2.61').label, 'clinic_ignore');
  // 화면이 competitor로 알고 있던 IP에 다른 탭이 병원 보호를 붙였다면 경쟁 지정이 병원 보호를 덮지 않음
  const k = loadFullTrafficModule({ events: [], labels: [{ key: 'ip:192.0.2.62', label: 'watch', memo: '', updated_at: NOW() }] });
  await k.api.renderTraffic({ innerHTML: '' });
  k.live.push({ key: 'ip:2001:0db8:0001:0000:0000:0000:0000:0062', label: 'clinic_ignore', memo: '방금 병원', updated_at: NOW() });
  await k.api.setVisitorLabel('ip:192.0.2.62', 'competitor', '', 'watch');
  assert.equal(k.live.find(x => x.key === 'ip:192.0.2.62').label, 'competitor');
});

test('R7-03: /64가 붙은 병원 IPv6 망 키도 허브가 인식해 병원 숨김이 되고, 서버·DB 규칙과 같은 입력을 같게 해석한다', async () => {
  const h = loadTrafficHelpers();
  assert.equal(h.trafficNormalizeNet6('2001:e60:a577:4945/64'), '2001:e60:a577:4945');
  assert.equal(h.trafficNormalizeNet6('2001:e60:a577:4945::/64'), '2001:e60:a577:4945');
  assert.equal(h.trafficNormalizeNet6('2001:0E60:A577:4945/64'), '2001:e60:a577:4945');
  assert.equal(h.trafficNormalizeNet6('2001:e60:a577:4945'), '2001:e60:a577:4945');
  assert.equal(h.trafficNormalizeNet6('2001:e60:a577:4945/48'), '');
  assert.equal(h.trafficNormalizeNet6('0:0:0:0/64'), '');
  assert.equal(h.trafficNormalizeNet6('::/64'), '');
  const d = { site: 'homepage', path: '/price.php' };
  const events = [0, 1].map(k => ev(720 + k, 'sN6' + k, '2001:e60:a577:4945::12', { detail: d, country: 'KR', created_at: dayAgo(k) }));
  const labels = [{ key: 'net6:2001:e60:a577:4945/64', label: 'clinic_ignore', memo: '병원 망', updated_at: NOW() }];
  const g = loadFullTrafficModule({ events, labels });
  await g.api.renderTraffic({ innerHTML: '' });
  assert.doesNotMatch(sectionOf(g.elements.get('trafficTablesWrap').innerHTML, '최근 방문자 IP'), /2001:e60:a577:4945::12/);
  // 홈페이지 서버 목록(/api/ban-list)·브라우저 조회(/api/ban-check)와 같은 해석인지 교차 확인(랜딩 worktree가 있을 때)
  const bl = 'Z:/09_claude-output/_tmp/clarity_landing_20261216/functions/api/ban-list.js';
  if (fs.existsSync(bl)) {
    const mod = await import(require('node:url').pathToFileURL(bl).href);
    for (const s of ['2001:e60:a577:4945/64', '2001:e60:a577:4945::/64', '2001:0E60:A577:4945', '2001:e60:a577:4945::', '2001:db8:1::', '2001:e60:a577:4945/48', 'abc']) {
      assert.equal(h.trafficNormalizeNet6(s) || null, mod.normalizeNet6(s) || null, s);
    }
    for (const ip of ['10.0.0.1', '127.0.0.1', '192.168.0.1', '100.64.1.1', '203.0.113.9', '::1', 'fe80::1', 'fc00::1', 'ff02::1', '2001:db8::1', '::ffff:10.0.0.1', '::ffff:203.0.113.9']) {
      assert.equal(h.trafficIsNonPublicIp(ip), mod.isNonPublicIp(ip), ip);
    }
  }
});

test('R7-04: 사설·내부망 IP는 직접 차단할 수 없고, 차단 목록 안내는 IP 전용·병원 보호 우선이며 옛 기기 기록은 미적용으로 표시한다', async () => {
  const labels = [{ key: 'fp:fp_old', label: 'banned', memo: '옛 기기', updated_at: NOW() }];
  const h = loadFullTrafficModule({ events: [], labels });
  await h.api.renderTraffic({ innerHTML: '' });
  for (const ip of ['127.0.0.1', '192.168.1.1', '10.0.0.5']) {
    h.elements.get('manualBanIp').value = ip;
    await h.api.banManualIp();
  }
  assert.equal(h.inserts.length, 0);
  assert.equal(h.confirms.length, 0);
  assert.equal((h.alerts.join('|').match(/공인이 아닌/g) || []).length, 3);
  const html = h.elements.get('trafficTablesWrap').innerHTML;
  const banned = sectionOf(html, '영구 차단 목록', '장기·주기 정찰');
  assert.match(banned, /공인 IP 기준/);
  assert.match(banned, /병원 제외된 IP·IPv6 망은 항상 보호|우리병원 제외된 IP·IPv6 망은 항상 보호/);
  assert.match(banned, /옛 기기 기록/);
  assert.match(banned, /fp_old/);
});

function manyLabels(n, extra) {
  const rows = Array.from({ length: n }, (_, i) => ({ key: 'ip:198.51.' + Math.floor(i / 250) + '.' + (i % 250 + 1), label: 'competitor', memo: '', updated_at: NOW() }));
  return rows.concat(extra || []);
}

test('R7-05: 딱지가 1,001행이어도 끝까지 읽어 뒤쪽 차단 행이 정상 표시되고 조작은 잠기지 않는다', async () => {
  const labels = manyLabels(1000, [{ key: 'ip:203.0.113.77', label: 'banned', memo: '뒤쪽 차단', updated_at: NOW() }]);
  assert.equal(labels.length, 1001);
  const m = { innerHTML: '' };
  const h = loadFullTrafficModule({ events: [], labels });
  await h.api.renderTraffic(m);
  const html = h.elements.get('trafficTablesWrap').innerHTML;
  assert.doesNotMatch(html, /딱지·차단 목록을 불러오지 못했습니다/);
  assert.match(sectionOf(html, '영구 차단 목록', '장기·주기 정찰'), /203\.0\.113\.77/);
  assert.match(m.innerHTML, /trafficExcludeMyIpBtn/);
  h.elements.get('manualBanIp').value = '203.0.113.78';
  await h.api.banManualIp();
  assert.equal(h.inserts.length, 1);
});

for (const [name, extra, wantMsg] of [
  ['2페이지 조회 실패', { labelsPageFail: 1000 }, /page boom/],
  ['서버가 range를 무시하고 같은 목록을 반복', { ignoreRange: true }, /일부만 수신/],
  ['전체 건수보다 적게 수신', { countOverride: 1001 }, /일부만 수신/]
]) {
  test('R7-05: 딱지 목록을 일부만 읽으면(' + name + ') 오류 안내를 띄우고 서버 검색 차단 배지는 유지하며 모든 차단·딱지·메모·복사·내 IP 조작을 잠근다', async () => {
    const n = name === '전체 건수보다 적게 수신' ? 1000 : 1001;
    const labels = manyLabels(n === 1001 ? 1000 : 1000, n === 1001 ? [{ key: 'ip:192.0.2.85', label: 'banned', memo: '차단', updated_at: NOW() }] : []);
    const events = [0, 1].map(k => ev(740 + k, 'sP' + k, '192.0.2.85', { detail: { site: 'homepage', vid: 'vP', path: '/price.php' }, click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(k) }));
    const searchRows = [{ session_id: 'sP0', ip: '192.0.2.85', city: 'Seoul', country: 'KR', device_fp: '', vid: 'vP', clarity_ids: [], site_ko: '공식 홈', path: '/', visit_count: 1, stay_sec: 1, first_seen: NOW(), last_seen: NOW(), label: 'banned', memo: '차단', shared_fp: false, total_matches: 1 }];
    const m = { innerHTML: '' };
    const h = loadFullTrafficModule(Object.assign({ events, labels, searchRows }, extra));
    await h.api.renderTraffic(m);
    h.api.onTrafficSearchInput('192.0.2.85');
    await h.api.runTrafficServerSearch();
    const html = h.elements.get('trafficTablesWrap').innerHTML;
    assert.match(html, /딱지·차단 목록을 불러오지 못했습니다/);
    assert.match(html, wantMsg);
    assert.match(sectionOf(html, '서버 전체 직접 검색', '영구 차단 목록'), /영구 차단됨/);
    assert.doesNotMatch(html, /data-ban-ip=|trafficLabelBtn|trafficMemoBtn|manualBanIp/);
    assert.equal((html.match(/data-ips-csv=\"([^\"]*)\"/) || [, 'x'])[1], '');
    assert.match(html, /딱지 조회 실패 — 새로고침 후 조작/);
    assert.doesNotMatch(m.innerHTML, /trafficExcludeMyIpBtn/);
    // 함수를 직접 불러도(오래된 화면·콘솔) 차단·딱지·메모·병원 제외는 잠겨 있다
    h.elements.set('manualBanIp', Object.assign(h.elements.get('manualBanIp') || {}, { value: '203.0.113.99' }));
    await h.api.banVisitorPermanently('203.0.113.99', '', '직접');
    await h.api.setVisitorLabel('ip:203.0.113.98', 'competitor', '', '');
    await h.api.editVisitorMemo('ip:203.0.113.98', 'watch', '');
    assert.equal(h.inserts.length, 0);
    assert.equal(h.updates.length, 0);
    assert.equal(h.upserts.length, 0);
    assert.equal(h.deletes.length, 0);
    assert.ok(h.alerts.length >= 3);
  });
}

test('Opus1-O1: Clarity ID가 __proto__·constructor 같은 특수 글자여도 관제 탭이 멈추지 않는다', async () => {
  const d = cid => ({ site: 'homepage', device_fp: 'fp_proto01', vid: 'vPr', clarity_id: cid, path: '/price.php' });
  const events = ['__proto__', 'constructor', 'toString'].map((cid, i) => ev(760 + i, 'sPr' + i, '192.0.2.215', { detail: d(cid), click_ids: { n_media: 'x' }, stay_sec: 2, created_at: dayAgo(i) }));
  const ltMap = JSON.parse('{"__proto__":["192.0.2.215"],"constructor":["192.0.2.215"],"toString":["192.0.2.215"]}');
  const longterm = [ltRow({ cluster_key: 'fp:fp_proto01', primary_key: 'ip:192.0.2.215', device_fp: 'fp_proto01', ips: ['192.0.2.215'], clarity_ids: ['__proto__', 'constructor', 'toString'], clarity_ip_map: ltMap })];
  const { api, elements } = loadFullTrafficModule({ events, longterm });
  await api.renderTraffic({ innerHTML: '' });
  const html = elements.get('trafficTablesWrap').innerHTML;
  assert.match(html, /192\.0\.2\.215/);
  assert.match(html, /Clarity: __proto__/);
  api.onTrafficSearchInput('constructor');
  assert.match(elements.get('trafficTablesWrap').innerHTML, /192\.0\.2\.215/);
  const h = loadTrafficHelpers();
  assert.doesNotThrow(() => h.trafficResolveRowActionTarget(['192.0.2.215'], ['__proto__', 'constructor'], ltMap, 'fp_proto01', false, 'constructor'));
});

test('신규: 가안 4탭 워크스페이스, 상단 경고 띠 점프, 버튼 그룹·빈 화면·오류 화면 상태', async () => {
  const h = loadFullTrafficModule({
    labels: [{ key: 'ip:203.0.113.55', label: 'banned', memo: '자동BAN', updated_at: dayAgo(0) }],
  });
  h.ctx.jevJsArg = s => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  h.ctx.SETTINGS = {
    'visitor_watch.ban_archive': JSON.stringify({
      items: [{ ip: '203.0.113.55', false_ban_alert: true, false_ban_patient_prob: 0.82, false_ban_risk_score: 2.1 }],
    }),
  };
  h.ctx.banFindSnapshotForIp = (ip, settings) => {
    const items = JSON.parse((settings && settings['visitor_watch.ban_archive']) || '{}').items || [];
    return items.find(x => x.ip === ip) || null;
  };
  const m = { innerHTML: '' };
  await h.api.renderTraffic(m);
  assert.match(m.innerHTML, /class="tr-card"/);
  assert.match(m.innerHTML, /class="tr-btn-group"/);
  assert.match(m.innerHTML, /id="trafficSubTabs"/);
  assert.match(m.innerHTML, /data-tr-active="suspect"/);
  assert.match(h.elements.get('trafficAlertSlot').innerHTML, /id="trafficFalseBanBanner"/);
  assert.match(h.elements.get('trafficAlertSlot').innerHTML, /동네환자 오차단 확인 1건/);
  assert.match(h.elements.get('trafficSubTabs').innerHTML, /🚨 의심 감시/);
  assert.match(h.elements.get('trafficSubTabs').innerHTML, /🚫 차단·복구함/);
  assert.match(h.elements.get('trafficSubTabs').innerHTML, /📅 날짜·방문통계/);
  assert.match(h.elements.get('trafficSubTabs').innerHTML, /⚙️ 감시·통계 설정/);
  assert.match(h.elements.get('trafficTablesWrap').innerHTML, /class="tr-mkfeed-slot" data-tr-sec="cal"/);
  assert.match(h.elements.get('trafficTablesWrap').innerHTML, /id="mkFeedAnchorCard"/);

  // 상단 경고 띠 클릭 -> 차단·복구함 / 동네환자 가능 필터로 이동
  h.api.trafficJumpToFalseBanWarn();
  assert.equal(h.api.getSubTab(), 'ban');
  assert.equal(h.api.getBanFilter(), 'warn');
  assert.match(h.elements.get('trafficTablesWrap').innerHTML, /203\.0\.113\.55/);

  // 경고 0건일 때 빈 화면(Empty State) 확인
  h.ctx.banFindSnapshotForIp = () => ({ ip: '203.0.113.55', false_ban_alert: false });
  await h.api.renderTraffic(m);
  assert.equal(h.elements.get('trafficAlertSlot').innerHTML, '');
  assert.match(h.elements.get('trafficTablesWrap').innerHTML, /class="tr-empty-state"/);
  assert.match(h.elements.get('trafficTablesWrap').innerHTML, /남은 동네환자 오차단 경고가 없습니다/);

  // 딱지 조회 오류 시 오류 화면(Error State) + 새로고침 복구 버튼 확인
  const errMod = loadFullTrafficModule({ labelsError: { message: 'boom' } });
  await errMod.api.renderTraffic({ innerHTML: '' });
  const errHtml = errMod.elements.get('trafficTablesWrap').innerHTML;
  assert.match(errHtml, /class="tr-error-state"/);
  assert.match(errHtml, /🔄 다시 불러오기/);
});

test('신규: 미차단 IP 일반 메모(memo) 저장·삭제·의심목록 비오염·차단 시 메모 상속·IP 메모 DB 탭', async () => {
  const labels = [
    { key: 'ip:198.51.100.10', label: 'memo', memo: '아산 문의 확인 필요', updated_at: dayAgo(0) },
    { key: 'ip:198.51.100.11', label: 'watch', memo: '재접속 주시', updated_at: dayAgo(1) },
    { key: 'ip:198.51.100.12', label: 'banned', memo: '퇴사자 의심', updated_at: dayAgo(2) },
    { key: 'ip:198.51.100.13', label: 'auto_ban_exempt', memo: '동네 환자 복구', updated_at: dayAgo(3) },
  ];
  const events = [
    ev(901, 'sMemo1', '198.51.100.10', { detail: { site: 'homepage', device_fp: 'fp_m1', vid: 'v_m1', path: '/' }, stay_sec: 12, created_at: dayAgo(0) }),
    ev(902, 'sMemo2', '198.51.100.20', { detail: { site: 'homepage', device_fp: 'fp_m2', vid: 'v_m2', path: '/' }, stay_sec: 10, created_at: dayAgo(0) }),
  ];
  const h = loadFullTrafficModule({ events, labels });
  h.ctx.jevJsArg = s => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const m = { innerHTML: '' };
  await h.api.renderTraffic(m);

  // 1) 5개 탭에 IP 메모 DB 포함 + 일반 메모 IP는 의심 IP 목록/수(watchlistNow)에 강제 편입되지 않음
  const tabsHtml = h.elements.get('trafficSubTabs').innerHTML;
  assert.match(tabsHtml, /📝 IP 메모 DB/);
  assert.match(tabsHtml, /data-tr-tab="memo"/);
  const wrapHtml = h.elements.get('trafficTablesWrap').innerHTML;
  assert.doesNotMatch(
    sectionOf(wrapHtml, '단기 의심 IP·기기 감시반', '채널별 요약'),
    /198\.51\.100\.10/
  );
  // (trafficMemoDbCardHtml은 jev-visitor-watch.test.js에서 전체 슬라이스로 검증하고, 여기선 hr.html 통합 배선 확인)
  assert.match(hr, /id="trafficMemoDbCard" data-tr-sec="memo"/);
  assert.match(hr, /typeof trafficMemoDbCardHtml==='function'\?trafficMemoDbCardHtml\(/);

  // 2) 새 미차단 IP에 editVisitorMemo 호출 -> watch가 아니라 memo로 저장됨
  h.ctx.prompt = () => '전화 문의 예정 환자';
  await h.api.editVisitorMemo('ip:198.51.100.20', '', '');
  assert.ok(h.inserts.flat().some(r => r && r.key === 'ip:198.51.100.20' && r.label === 'memo' && r.memo === '전화 문의 예정 환자'));

  // 3) 기존 memo 행을 빈 문자열로 수정 -> 삭제 처리
  h.ctx.prompt = () => '';
  await h.api.editVisitorMemo('ip:198.51.100.10', 'memo', '아산 문의 확인 필요');
  assert.ok(h.deletes.includes('ip:198.51.100.10'));

  // 4) 기존 memo가 있는 IP를 banVisitorPermanently로 차단하면 기존 메모가 prompt 기본값으로 전달됨
  const h2 = loadFullTrafficModule({ events, labels });
  let promptDefault = null;
  h2.ctx.prompt = (_msg, def) => { promptDefault = def; return null; };
  await h2.api.renderTraffic({ innerHTML: '' });
  await h2.api.banVisitorPermanently('198.51.100.10', '', '');
  assert.equal(promptDefault, '아산 문의 확인 필요');

  // 5) lblErr 시 IP 메모 DB 입력창·조작 버튼 숨김
  const errMod = loadFullTrafficModule({ labelsError: { message: 'db down' }, labels });
  await errMod.api.renderTraffic({ innerHTML: '' });
  const errWrap = errMod.elements.get('trafficTablesWrap').innerHTML;
  assert.doesNotMatch(errWrap, /id="manualMemoIp"/);
});

test('신규: 원장 화면에 📖 용어·사용설명서 버튼 노출 및 비원장 차단 유지', async () => {
  const h = loadFullTrafficModule({ role: 'owner' });
  const m = { innerHTML: '' };
  await h.api.renderTraffic(m);
  assert.match(m.innerHTML, /id="trafficGuideBtn"/);
  assert.match(m.innerHTML, /📖 용어·사용설명서/);
  assert.match(m.innerHTML, /openTrafficGuideModal\(\)/);
  assert.match(m.innerHTML, /id="trafficUsageGuideBtn"/);
  assert.match(m.innerHTML, /📖 방문자관제 사용법/);
  assert.match(m.innerHTML, /openTrafficUsageGuideModal\(\)/);

  const mgr = loadFullTrafficModule({ role: 'manager' });
  const mm = { innerHTML: '' };
  await mgr.api.renderTraffic(mm);
  assert.doesNotMatch(mm.innerHTML, /trafficGuideBtn|openTrafficGuideModal|trafficUsageGuideBtn|openTrafficUsageGuideModal/);
});
