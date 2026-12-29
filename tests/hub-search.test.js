// 직원허브 상단 통합 검색창 + Ctrl+K 점프(2026-12-29) 단위 시험
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const hrRaw = fs.readFileSync(path.join(ROOT, 'hr.html'), 'utf8');
const hr = hrRaw.replace(/\r\n/g, '\n');
const drawer = fs.readFileSync(path.join(ROOT, 'staff-ai-drawer.js'), 'utf8');

const between = (src, start, end) => {
  const i = src.indexOf(start);
  const j = src.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, `경계 누락: ${start} .. ${end}`);
  return src.slice(i + start.length, j);
};

const tabsSource = hr.match(/const TABS=\[([\s\S]*?)\n\];/)[1];
const menuSource = hr.match(/const MENU=\[([\s\S]*?)\n\];/)[1];
const menuBlock = between(hr, '/* menu-restructure:test-start */', '/* menu-restructure:test-end */');
const workDocsBlock = between(hr, '/* work-documents:test-start */', '/* work-documents:test-end */');
const toolsBlock = between(hr, '/* hub-tools:test-start */', '/* hub-tools:test-end */');
const searchBlock = between(hr, '/* hub-search:test-start */', '/* hub-search:test-end */');

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const plain = v => JSON.parse(JSON.stringify(v));

function makeEl(id, extra = {}) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  return Object.assign({
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    style: { display: '' },
    dataset: {},
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
      contains: c => classes.has(c)
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: k => attrs[k],
    addEventListener: (t, fn, cap) => { (listeners[t] = listeners[t] || []).push({ fn, cap: !!cap }); },
    querySelectorAll: () => [],
    focus() { this._focused = true; },
    select() { this._selected = true; },
    scrollIntoView() {},
    _listeners: listeners,
    _attrs: attrs
  }, extra);
}

function makeHarness({
  role = 'staff',
  id = 'u1',
  approved = true,
  dept = '데스크',
  jobGroup = '',
  confidAccess = false,
  settings = {},
  tabRoles = {},
  tabOverrides = {},
  mdeckDecks = null,
  notionNotes = null,
  dbDecks = [],
  dbNotes = [],
  dbError = null,
  customWorkDocs = null,
  bonusLeaveOk = true,
  popupOk = true,
  initialTab = 'home',
  payView = 'ledger',
  staffAiMode = 'open',
  saiInitiallyOpen = false,
  saiChatPaneActive = true
} = {}) {
  const els = {
    app: makeEl('app', { style: { display: '' } }),
    gate: makeEl('gate', { style: { display: 'none' } }),
    pendingGate: makeEl('pendingGate', { style: { display: 'none' } }),
    hubSearchMask: makeEl('hubSearchMask'),
    hubSearchBtn: makeEl('hubSearchBtn'),
    hubSearchKbd: makeEl('hubSearchKbd'),
    hubSearchInput: makeEl('hubSearchInput'),
    hubSearchClear: makeEl('hubSearchClear'),
    hubSearchClose: makeEl('hubSearchClose'),
    hubSearchStatus: makeEl('hubSearchStatus'),
    hubSearchList: makeEl('hubSearchList'),
    saiDrawer: makeEl('saiDrawer'),
    saiPaneChat: makeEl('saiPaneChat'),
    saiChatInput: makeEl('saiChatInput'),
    saiCloseBtn: makeEl('saiCloseBtn'),
    nav: makeEl('nav'),
    nav2: makeEl('nav2')
  };
  if (saiInitiallyOpen) els.saiDrawer.classList.add('open');
  if (saiChatPaneActive) els.saiPaneChat.classList.add('active');
  const docListeners = [];
  const calls = { go: [], openTool: [], mdeckOpen: [], winOpen: [], saiOpen: 0, saiOpenNote: [], saiToggle: 0, dbQueries: 0, dbNotesQueries: 0, renderNav: 0 };
  const winListeners = {};
  const doc = {
    activeElement: els.hubSearchBtn,
    getElementById: k => els[k] || null,
    addEventListener: (t, fn, cap) => { docListeners.push({ t, fn, cap: !!cap }); }
  };
  const win = {
    open: (url, target, feat) => {
      calls.winOpen.push({ url, target, feat });
      return popupOk ? { opener: 'win' } : null;
    },
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); },
    dispatchEvent: evt => { (winListeners[evt.type] || []).forEach(fn => fn(evt)); }
  };
  if (staffAiMode === 'open') {
    win.StaffAiDrawer = {
      open() { calls.saiOpen++; els.saiDrawer.classList.add('open'); els.saiDrawer.setAttribute('aria-hidden', 'false'); },
      openNote(id) { calls.saiOpenNote.push(id); calls.saiOpen++; els.saiDrawer.classList.add('open'); els.saiDrawer.setAttribute('aria-hidden', 'false'); return Promise.resolve(true); },
      getNotes() { return Array.isArray(notionNotes) ? notionNotes : []; },
      toggle() { calls.saiToggle++; els.saiDrawer.classList.toggle('open'); }
    };
  } else if (staffAiMode === 'toggle_only') {
    win.StaffAiDrawer = {
      toggle() { calls.saiToggle++; els.saiDrawer.classList.toggle('open'); }
    };
  } else if (staffAiMode === 'uninit') {
    win.StaffAiDrawer = {
      open() { calls.saiOpen++; },
      toggle() { calls.saiToggle++; }
    };
  }
  const storageMap = new Map();
  const localStorage = {
    getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => { storageMap.set(k, String(v)); },
    removeItem: k => { storageMap.delete(k); }
  };
  const sb = {
    from(table) {
      if (table === 'staff_ai_manual_chunks') calls.dbNotesQueries++;
      else calls.dbQueries++;
      const q = {
        table, cols: '', orders: [], filters: [],
        select(c) { this.cols = c; return this; },
        eq(c, v) { this.filters.push([c, v]); return this; },
        order(col, opt) { this.orders.push({ col, opt }); return this; },
        limit() { return this; },
        then(res, rej) {
          const rows = table === 'staff_ai_manual_chunks' ? dbNotes : dbDecks;
          const out = dbError ? { data: null, error: dbError } : { data: rows, error: null };
          return Promise.resolve(out).then(res, rej);
        }
      };
      return q;
    }
  };
  const ctx = {
    URL,
    esc,
    document: doc,
    window: win,
    localStorage,
    navigator: { platform: 'Win32' },
    sb,
    ME: { id, role, approved, department: dept, dept, job_group: jobGroup, confidAccess },
    PROFILES: [{ user_id: id, role, approved, dept, job_group: jobGroup }],
    TAB_ROLES: tabRoles,
    TAB_OVERRIDES: tabOverrides,
    BADGE: {},
    TAB: initialTab,
    PAY_VIEW: payView,
    WORK_DOC_QUERY: '',
    WORK_DOC_GUIDE_OPEN: false,
    $: sel => els[String(sel).replace(/^#/, '')] || null,
    hubSetting: (k, d) => (Object.prototype.hasOwnProperty.call(settings, k) ? settings[k] : d),
    hubSettingBoolean: (k, d) => (Object.prototype.hasOwnProperty.call(settings, k) ? Boolean(settings[k]) : d),
    hubText: (_k, d, v) => (v ? String(d).replace(/\{([a-z_]+)\}/g, (_, n) => (Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : `{${n}}`)) : String(d)),
    bonusCanLeave: () => bonusLeaveOk,
    render() {},
    alert() {}
  };
  vm.createContext(ctx);
  vm.runInContext(
    `const TABS=[${tabsSource}\n];
     const MENU=[${menuSource}\n];
     ${menuBlock}
     ${workDocsBlock}
     ${toolsBlock}
     ${searchBlock}
     function go(k){ if(TAB==='pay'&&PAY_VIEW==='bonus'&&!bonusCanLeave())return; TAB=k; __calls.go.push(k); }
     function workDocumentItems(){ return __customWorkDocs || workDocuments; }
     const __origOpenToolFromHeader = openToolFromHeader;
     openToolFromHeader = function(code){ __calls.openTool.push(code); return __origOpenToolFromHeader(code); };
     const __origMdeckOpen = mdeckOpen;
     mdeckOpen = function(mode, id){ __calls.mdeckOpen.push({mode,id}); return __origMdeckOpen(mode, id); };
     const __origRenderNav = renderNav;
     renderNav = function(){ __calls.renderNav++; return __origRenderNav(); };
     if(${JSON.stringify(mdeckDecks !== null)}) MDECK.decks = ${JSON.stringify(mdeckDecks)};
     if(${JSON.stringify(notionNotes !== null)}) HUB_SEARCH.notes = ${JSON.stringify(notionNotes)};
     this.api = {
       HUB_SEARCH, TABS, MENU, TOOL_CARDS, MDECK,
       visibleTabKeys, toolsVisibleCards, toolCanSee,
       hubSearchCanUseStaffAi, hubSearchSafeUrl, hubSearchBuildItems, hubSearchFilterItems,
       hubSearchRenderHtml, hubSearchExecute, hubSearchEnsureDecks, hubSearchEnsureNotes,
       hubSearchRecentStorageKey, hubSearchLoadRecent, hubSearchSaveRecent, hubSearchRecordRecent,
       hubSearchGlobalKeydown, openHubSearch, closeHubSearch, hubSearchActivate,
       getState: () => ({ TAB, TOOLS_OPEN, WORK_DOC_QUERY, WORK_DOC_GUIDE_OPEN, mdeckActive: MDECK.active, mdeckMode: MDECK.mode, mdeckId: MDECK.id })
     };`,
    Object.assign(ctx, { __calls: calls, __customWorkDocs: customWorkDocs })
  );
  return { ctx, api: ctx.api, els, calls, docListeners, storageMap };
}

test('hr.html 파일 무결성·CRLF·BOM 0·staff-ai-drawer.js 버전·z-index 계층', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'hr.html'));
  assert.notEqual(buf[0], 0xef, 'BOM 금지');
  assert.equal((hrRaw.match(/[^\r]\n/g) || []).length, 0, 'LF 단독 줄바꿈 금지(CRLF 보존)');
  assert.match(hr, /<script src="staff-ai-drawer\.js\?v=2026123001"><\/script>/);
  assert.match(hr, /id="hubSearchBtn"/);
  assert.match(hr, /id="hubSearchMask"/);

  const fabZ = Number(drawer.match(/\.sai-fab\{[^}]*z-index:(\d+)/)[1]);
  const backdropZ = Number(drawer.match(/\.sai-backdrop\{[^}]*z-index:(\d+)/)[1]);
  const drawerZ = Number(drawer.match(/\.sai-drawer\{[^}]*z-index:(\d+)/)[1]);
  const saiModalZ = Number(drawer.match(/\.sai-modal-mask\{[^}]*z-index:(\d+)/)[1]);
  const searchZ = Number(hr.match(/\.hub-search-mask\{[^}]*z-index:(\d+)/)[1]);
  const pendingZ = Number(hr.match(/id="pendingGate"[^>]*z-index:(\d+)/)[1]);
  const gateZ = Number(hr.match(/\.gate\{[^}]*z-index:(\d+)/)[1]);

  assert.ok(fabZ < backdropZ && backdropZ < drawerZ && drawerZ < saiModalZ, 'staff-ai 계층 보존');
  assert.ok(saiModalZ < searchZ && searchZ < pendingZ && pendingZ < gateZ,
    `검색 모달 z-index(${searchZ})는 staff-ai 모달(${saiModalZ}) 위, pendingGate(${pendingZ})/gate(${gateZ}) 아래여야 함`);
  assert.match(hr, /body\.hub2 #app > header \.me > #hubSearchBtn:not\(\[hidden\]\)/, 'hub-shell.css 모바일 숨김 규칙 오버라이드 필수');
  assert.match(hr, /@media screen and \(max-width:640px\)\{[\s\S]*?\.hub-search-label,\.hub-search-kbd,\.hub-search-foot\{display:none\}[\s\S]*?\.hub-search-input\{font-size:16px\}/);
});

test('역할별 권한 필터링: 비권한 탭·도구·타부서 업무자료·비공개 매뉴얼 누출 0건', () => {
  const sampleDecks = [
    { id: UUID_1, title: '접수 응대 가이드', category: '데스크', published: true },
    { id: UUID_2, title: '원장 내부 초안', category: '행정', published: false },
    { id: 'not-a-uuid', title: '잘못된 덱', category: '데스크', published: true }
  ];

  // staff(데스크): owner/traffic/pay/aicost/actlog/confid/consult, progress_board, 진료 매뉴얼, 비공개 덱, 잘못된 UUID 0건
  const staff = makeHarness({
    role: 'staff', dept: '데스크', mdeckDecks: sampleDecks,
    tabOverrides: { u1: { traffic: true, owner: true, actlog: true } }
  });
  const sItems = plain(staff.api.hubSearchBuildItems());
  const sTabKeys = sItems.filter(x => x.kind === 'tab').map(x => x.key);
  for (const forbidden of ['owner', 'traffic', 'pay', 'aicost', 'actlog', 'confid', 'consult']) {
    assert.equal(sTabKeys.includes(forbidden), false, `staff에게 ${forbidden} 탭 누출`);
  }
  const sTools = sItems.filter(x => x.kind === 'tool').map(x => x.code);
  assert.equal(sTools.includes('manual_deck'), true, 'manual_deck 포함');
  assert.equal(sTools.includes('progress_board'), false, '원장 전용 도구 누출');
  const sDocs = sItems.filter(x => x.kind === 'workdoc').map(x => x.title);
  assert.equal(sDocs.includes('진료 매뉴얼'), false, '데스크 직원에게 진료 매뉴얼 누출');
  assert.equal(sDocs.includes('필요물품 요청·구매현황'), true);
  const sDecks = sItems.filter(x => x.kind === 'manual_deck').map(x => x.id);
  assert.deepEqual(sDecks, [UUID_1], '공개·정상 UUID 덱만 노출');

  // staff(진료실): 진료 매뉴얼 노출
  const clinicStaff = makeHarness({ role: 'staff', dept: '진료실', mdeckDecks: sampleDecks });
  assert.equal(clinicStaff.api.hubSearchBuildItems().some(x => x.kind === 'workdoc' && x.title === '진료 매뉴얼'), true);

  // manager(마케팅비 on): aicost는 '📣 마케팅비'로 보이고 'AI비용' 검색어로 누출되지 않음
  const mgr = makeHarness({
    role: 'manager', dept: '상담', mdeckDecks: sampleDecks,
    settings: { 'marketing.manager_view_enabled': true, 'tools.who.saju': 'owner' }
  });
  const mItems = mgr.api.hubSearchBuildItems();
  assert.equal(mItems.some(x => x.kind === 'tab' && x.key === 'traffic'), false, '매니저에게 traffic 누출');
  assert.equal(mItems.some(x => x.kind === 'tab' && x.key === 'aicost' && x.title === '📣 마케팅비'), true);
  assert.equal(mgr.api.hubSearchFilterItems(mItems, 'AI비용').length, 0, '매니저에게 원장 전용 AI비용 라벨 누출 금지');
  assert.equal(mItems.some(x => x.kind === 'tool' && x.code === 'saju'), false, 'owner 설정 도구 매니저 노출 금지');
  assert.equal(mItems.some(x => x.kind === 'manual_deck' && x.id === UUID_2), false, '비공개 덱 매니저 노출 금지');

  // manager(마케팅비 off): aicost도 g-owner도 노출 0건
  const mgrOff = makeHarness({
    role: 'manager', dept: '상담', mdeckDecks: sampleDecks,
    settings: { 'marketing.manager_view_enabled': false }
  });
  assert.equal(mgrOff.api.hubSearchBuildItems().some(x => x.kind === 'tab' && (x.key === 'aicost' || x.key === 'traffic')), false);

  // owner: owner 전용 탭·도구·비공개 덱 모두 노출
  const owner = makeHarness({ role: 'owner', dept: 'Dr.', confidAccess: true, mdeckDecks: sampleDecks });
  const oItems = owner.api.hubSearchBuildItems();
  for (const key of ['owner', 'traffic', 'pay', 'aicost', 'actlog', 'confid']) {
    assert.equal(oItems.some(x => x.kind === 'tab' && x.key === key), true, `owner ${key} 누락`);
  }
  assert.equal(oItems.some(x => x.kind === 'tool' && x.code === 'progress_board'), true);
  assert.deepEqual(plain(oItems).filter(x => x.kind === 'manual_deck').map(x => x.id), [UUID_1, UUID_2]);

  // deputy: 근로계약서 1건만, 도구/업무자료/매뉴얼 0건
  const deputy = makeHarness({ role: 'deputy', dept: '', mdeckDecks: sampleDecks });
  const dItems = plain(deputy.api.hubSearchBuildItems());
  assert.deepEqual(dItems.map(x => [x.kind, x.key]), [['tab', 'contract']]);

  // 미승인 계정: 결과 0건 + 열기 차단
  const unapproved = makeHarness({ role: 'owner', approved: false, mdeckDecks: sampleDecks });
  assert.deepEqual(plain(unapproved.api.hubSearchBuildItems()), []);
  assert.equal(unapproved.api.openHubSearch(), false);
});

test('검색 매칭(빈 검색어·다중 토큰·한/영 대소문자)·XSS 이스케이프', () => {
  const h = makeHarness({
    role: 'owner',
    dept: '진료실',
    mdeckDecks: [{ id: UUID_1, title: '<img src=x onerror=alert(1)>', category: '<b>데스크</b>', published: true }]
  });
  const items = h.api.hubSearchBuildItems();
  assert.equal(h.api.hubSearchFilterItems(items, '').length, items.length);
  assert.ok(h.api.hubSearchFilterItems(items, 'ORTHO').some(x => x.kind === 'tool' && x.code === 'ortho'));
  assert.ok(h.api.hubSearchFilterItems(items, '진료 매뉴얼').some(x => x.kind === 'workdoc' && x.title === '진료 매뉴얼'));
  assert.ok(h.api.hubSearchFilterItems(items, '업무 매뉴얼').some(x => x.kind === 'tool' && x.code === 'manual_deck'));

  const html = h.api.hubSearchRenderHtml(h.api.hubSearchFilterItems(items, 'onerror'), 0, '<script>alert(1)</script>');
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;b&gt;데스크&lt;\/b&gt;/);
  assert.doesNotMatch(html, /onclick=/, '인라인 onclick 문자열 조립 금지');

  const emptyHtml = h.api.hubSearchRenderHtml([], 0, '<script>x</script>');
  assert.doesNotMatch(emptyHtml, /<script>/);
  assert.match(emptyHtml, /&lt;script&gt;x&lt;\/script&gt;/);
});

test('점프 실행 시 권한 재검증(fail-closed)·비-HTTP URL 및 비-UUID 차단·bonusCanLeave 가드', () => {
  const unsafeDocs = [
    { icon: '⚠', category: '테스트', title: 'JS링크', description: '차단', depts: [], manual: false, url: 'javascript:alert(1)' },
    { icon: '⚠', category: '테스트', title: 'DATA링크', description: '차단', depts: [], manual: false, url: 'data:text/html,hi' },
    { icon: '📄', category: '정상', title: '정상링크', description: '열림', depts: [], manual: false, url: 'https://example.com/doc' },
    { icon: '📄', category: '무주소', title: '검색이동', description: '이동', depts: [], manual: false, url: '' }
  ];
  const staff = makeHarness({
    role: 'staff', dept: '데스크', customWorkDocs: unsafeDocs,
    mdeckDecks: [{ id: UUID_1, title: '접수 덱', category: '데스크', published: true }, { id: UUID_2, title: '비공개 덱', category: '데스크', published: false }]
  });
  assert.equal(staff.api.hubSearchExecute({ kind: 'tab', key: 'owner' }), false);
  assert.equal(staff.api.hubSearchExecute({ kind: 'tab', key: 'traffic' }), false);
  assert.equal(staff.api.hubSearchExecute({ kind: 'tool', code: 'progress_board' }), false);
  assert.equal(staff.api.hubSearchExecute({ kind: 'manual_deck', id: 'bad-id' }), false);
  assert.equal(staff.api.hubSearchExecute({ kind: 'manual_deck', id: UUID_2 }), false);
  assert.equal(staff.api.hubSearchSafeUrl('javascript:alert(1)'), '');
  assert.equal(staff.api.hubSearchSafeUrl('https://user:pass@evil.com/'), '');
  assert.equal(staff.api.hubSearchSafeUrl('https://example.com/doc'), 'https://example.com/doc');

  const sItems = staff.api.hubSearchBuildItems();
  assert.equal(staff.api.hubSearchExecute(sItems.find(x => x.title === 'JS링크')), false);
  assert.equal(staff.api.hubSearchExecute(sItems.find(x => x.title === 'DATA링크')), false);
  assert.equal(staff.calls.winOpen.length, 0);

  assert.equal(staff.api.hubSearchExecute(sItems.find(x => x.title === '정상링크')), true);
  assert.equal(staff.calls.winOpen.length, 1);
  assert.equal(staff.calls.winOpen[0].url, 'https://example.com/doc');

  assert.equal(staff.api.hubSearchExecute(sItems.find(x => x.title === '검색이동')), true);
  assert.equal(staff.api.getState().TAB, 'workdocs');
  assert.equal(staff.api.getState().WORK_DOC_QUERY, '검색이동');

  // 정상 manual_deck 점프
  assert.equal(staff.api.hubSearchExecute({ kind: 'manual_deck', id: UUID_1 }), true);
  assert.equal(staff.api.getState().TAB, 'tools');
  assert.equal(staff.api.getState().TOOLS_OPEN, 'manual_deck');
  assert.equal(staff.api.getState().mdeckActive, true);
  assert.equal(staff.api.getState().mdeckMode, 'view');
  assert.equal(staff.api.getState().mdeckId, UUID_1);
  assert.equal(staff.calls.mdeckOpen.at(-1).id, UUID_1);

  // bonusCanLeave() false 시 점프 차단
  const bonus = makeHarness({ role: 'owner', initialTab: 'pay', payView: 'bonus', bonusLeaveOk: false, mdeckDecks: [{ id: UUID_1, title: '덱', category: '행정', published: true }] });
  assert.equal(bonus.api.hubSearchExecute({ kind: 'tool', code: 'ortho' }), false);
  assert.equal(bonus.api.hubSearchExecute({ kind: 'manual_deck', id: UUID_1 }), false);
  assert.equal(bonus.api.getState().TAB, 'pay');
});

test('manual_decks 최초 1회 읽기 전용 조회·MDECK 재사용·deputy 미조회·stale 응답 차단', async () => {
  // 1) 이미 로드된 MDECK.decks 재사용 -> DB 조회 0회
  const reused = makeHarness({ role: 'staff', mdeckDecks: [{ id: UUID_1, title: '캐시 덱', category: '데스크', published: true }] });
  await reused.api.hubSearchEnsureDecks();
  assert.equal(reused.calls.dbQueries, 0);

  // 2) 미로드 시 최초 1회만 조회
  const fresh = makeHarness({ role: 'staff', dbDecks: [{ id: UUID_1, title: '조회 덱', category: '데스크', published: true }] });
  await fresh.api.hubSearchEnsureDecks();
  await fresh.api.hubSearchEnsureDecks();
  assert.equal(fresh.calls.dbQueries, 1);
  assert.equal(fresh.api.hubSearchBuildItems().some(x => x.kind === 'manual_deck' && x.id === UUID_1), true);

  // 3) deputy는 manual_decks 조회 자체를 하지 않음
  const deputy = makeHarness({ role: 'deputy', dbDecks: [{ id: UUID_1, title: '비밀 덱', category: '행정', published: true }] });
  await deputy.api.hubSearchEnsureDecks();
  assert.equal(deputy.calls.dbQueries, 0);

  // 4) 늦게 도착한 이전 사용자(stale) 응답 무시
  let resolveSlow;
  const slowPromise = new Promise(r => { resolveSlow = r; });
  const stale = makeHarness({ role: 'staff' });
  stale.ctx.sb.from = () => ({
    select() { return this; },
    order() { return this; },
    then(res, rej) { return slowPromise.then(res, rej); }
  });
  const pendingLoad = stale.api.hubSearchEnsureDecks();
  stale.ctx.ME.id = 'u-other';
  resolveSlow({ data: [{ id: UUID_2, title: '이전 사용자 덱', category: '행정', published: true }], error: null });
  await pendingLoad;
  assert.equal(stale.api.HUB_SEARCH.decks, null, '사용자 전환 후 stale 응답은 버려야 함');
});

test('Ctrl+K / Cmd+K / IME 무시 / Escape stopImmediatePropagation(정플비서 무충돌)', () => {
  const h = makeHarness({ role: 'staff', mdeckDecks: [{ id: UUID_1, title: '접수', category: '데스크', published: true }] });
  assert.ok(h.docListeners.some(l => l.t === 'keydown' && l.cap === true), 'capture phase keydown 등록 필수');

  const mkEvent = (key, extra = {}) => {
    const flags = { prevented: false, stopped: false, stoppedImmediate: false };
    return Object.assign({
      key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0,
      target: h.els.hubSearchInput,
      preventDefault() { flags.prevented = true; },
      stopPropagation() { flags.stopped = true; },
      stopImmediatePropagation() { flags.stoppedImmediate = true; },
      _flags: flags
    }, extra);
  };

  // IME 조합 중 Ctrl+K 무시
  const imeEvt = mkEvent('k', { ctrlKey: true, isComposing: true });
  h.api.hubSearchGlobalKeydown(imeEvt);
  assert.equal(h.api.HUB_SEARCH.open, false);

  // 검색 닫힌 상태에서 Escape는 그대로 통과(정플비서가 받아 닫을 수 있음)
  const passEsc = mkEvent('Escape');
  h.api.hubSearchGlobalKeydown(passEsc);
  assert.equal(passEsc._flags.stoppedImmediate, false);

  // Ctrl+K 열기
  const openEvt = mkEvent('k', { ctrlKey: true });
  h.api.hubSearchGlobalKeydown(openEvt);
  assert.equal(h.api.HUB_SEARCH.open, true);
  assert.equal(openEvt._flags.prevented, true);
  assert.equal(h.els.hubSearchInput._focused, true);

  // 방향키 이동
  const total = h.api.HUB_SEARCH.results.length;
  h.api.hubSearchGlobalKeydown(mkEvent('ArrowDown'));
  assert.equal(h.api.HUB_SEARCH.active, 1 % total);
  h.api.hubSearchGlobalKeydown(mkEvent('ArrowUp'));
  assert.equal(h.api.HUB_SEARCH.active, 0);
  h.api.hubSearchGlobalKeydown(mkEvent('ArrowUp'));
  assert.equal(h.api.HUB_SEARCH.active, total - 1);

  // 검색 열린 상태에서 Escape: 검색만 닫고 stopPropagation + stopImmediatePropagation
  const escEvt = mkEvent('Escape');
  h.api.hubSearchGlobalKeydown(escEvt);
  assert.equal(h.api.HUB_SEARCH.open, false);
  assert.equal(escEvt._flags.prevented, true);
  assert.equal(escEvt._flags.stopped, true);
  assert.equal(escEvt._flags.stoppedImmediate, true);
  assert.equal(h.els.hubSearchBtn._focused, true, '닫기 시 트리거 버튼으로 포커스 복귀');

  // Cmd+K도 동작
  h.api.hubSearchGlobalKeydown(mkEvent('K', { metaKey: true }));
  assert.equal(h.api.HUB_SEARCH.open, true);
  // Enter로 첫 결과 점프 후 닫힘
  h.api.hubSearchGlobalKeydown(mkEvent('Enter'));
  assert.equal(h.api.HUB_SEARCH.open, false);
  assert.ok(h.calls.go.length === 1);
});

test('최근 연 항목 3개 상단 고정·중복 제거·사용자 격리·비권한 키 차단', () => {
  const h = makeHarness({ role: 'owner', id: 'u-owner', mdeckDecks: [{ id: UUID_1, title: '접수 응대', category: '데스크', published: true }] });
  // 4건 점프 → 최근 3건만 MRU 순서로 저장됨
  assert.equal(h.api.hubSearchExecute({ kind: 'tab', key: 'traffic' }), true);
  assert.equal(h.api.hubSearchExecute({ kind: 'tool', code: 'progress_board' }), true);
  assert.equal(h.api.hubSearchExecute({ kind: 'tab', key: 'sched' }), true);
  assert.equal(h.api.hubSearchExecute({ kind: 'manual_deck', id: UUID_1 }), true);
  assert.deepEqual(plain(h.api.hubSearchLoadRecent(h.ctx.ME)), [
    `mdeck:${UUID_1}`,
    'tab:sched',
    'tool:progress_board'
  ]);

  // 빈 검색어: 최근 연 항목 (3)이 맨 위에 고정되고 아래 그룹에 중복 노출되지 않음
  const items = h.api.hubSearchBuildItems();
  const filteredEmpty = plain(h.api.hubSearchFilterItems(items, ''));
  assert.equal(filteredEmpty.length, items.length, '전체 항목 수 유지(중복 없음)');
  assert.deepEqual(filteredEmpty.slice(0, 3).map(x => [x.kind, x.key || x.code || x.id, x._recent]), [
    ['manual_deck', UUID_1, true],
    ['tab', 'sched', true],
    ['tool', 'progress_board', true]
  ]);
  assert.equal(filteredEmpty.slice(3).some(x => x._recent), false);
  const emptyHtml = h.api.hubSearchRenderHtml(filteredEmpty, 0, '');
  assert.match(emptyHtml, /최근 연 항목 \(3\)/);
  assert.equal((emptyHtml.match(/id="hubSearchOpt-/g) || []).length, filteredEmpty.length, 'option id 중복 없음');

  // 검색어 입력 시에는 최근 연 항목 묶음 대신 일반 검색 정렬 사용
  const filteredQuery = plain(h.api.hubSearchFilterItems(items, '근무표'));
  assert.equal(filteredQuery.some(x => x._recent), false);

  // 사용자 격리 + 권한 없는 키가 localStorage에 주입돼도 0건 누출
  const staff = makeHarness({ role: 'staff', id: 'u-staff', dept: '데스크', mdeckDecks: [{ id: UUID_1, title: '접수 응대', category: '데스크', published: true }] });
  assert.deepEqual(plain(staff.api.hubSearchLoadRecent(staff.ctx.ME)), []);
  staff.storageMap.set('jp_hub_search_recent_v1:u-staff', JSON.stringify(['tab:traffic', 'tool:progress_board', 'tab:sched']));
  const sFiltered = plain(staff.api.hubSearchFilterItems(staff.api.hubSearchBuildItems(), ''));
  assert.deepEqual(sFiltered.filter(x => x._recent).map(x => x.key), ['sched'], '비권한 최근 키 자동 제외');
  assert.equal(sFiltered.some(x => x.key === 'traffic' || x.code === 'progress_board'), false);
});

test('🤖 정플비서 바로열기: 키워드 매칭·열림 보장(재실행 시 닫힘 방지)·포커스 이동·권한 가드(fail-closed)', () => {
  const h = makeHarness({ role: 'staff', dept: '데스크' });
  const items = h.api.hubSearchBuildItems();
  const sai = items.find(x => x.kind === 'action' && x.id === 'staff_ai');
  assert.ok(sai, 'approved staff는 🤖 정플비서 노출');
  assert.equal(sai.icon, '🤖');
  assert.equal(sai.title, '정플비서');

  for (const kw of ['정플비서', '매뉴얼 AI', '매뉴얼', '질문', 'AI', '비서', '도우미', 'staff ai']) {
    const matched = h.api.hubSearchFilterItems(items, kw);
    assert.ok(matched.some(x => x.kind === 'action' && x.id === 'staff_ai'), `키워드 "${kw}" 매칭 누락`);
  }

  // 모달 열고 '정플비서' 입력 후 Enter → 서랍 열림 + 검색 모달 닫힘 + 입력칸 포커스 + 최근 항목 기록
  assert.equal(h.api.openHubSearch(), true);
  h.els.hubSearchInput.value = '정플비서';
  for (const l of h.els.hubSearchInput._listeners.input || []) l.fn();
  assert.equal(h.api.HUB_SEARCH.results[0].kind, 'action');
  assert.equal(h.api.HUB_SEARCH.results[0].id, 'staff_ai');
  h.api.hubSearchGlobalKeydown({
    key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0,
    target: h.els.hubSearchInput, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}
  });
  assert.equal(h.calls.saiOpen, 1);
  assert.equal(h.calls.saiToggle, 0, 'open() 존재 시 toggle() 미호출');
  assert.equal(h.els.saiDrawer.classList.contains('open'), true);
  assert.equal(h.api.HUB_SEARCH.open, false);
  assert.equal(h.els.saiChatInput._focused, true, '채팅 탭 활성 시 입력칸으로 포커스 이동');
  assert.deepEqual(plain(h.api.hubSearchLoadRecent(h.ctx.ME)), ['action:staff_ai']);

  // 이미 열린 상태에서 재실행해도 닫히지 않고 열린 상태 유지
  assert.equal(h.api.hubSearchExecute({ kind: 'action', id: 'staff_ai' }), true);
  assert.equal(h.calls.saiOpen, 2);
  assert.equal(h.els.saiDrawer.classList.contains('open'), true);

  // 다른 탭(퀴즈/관리) 활성 시 닫기 버튼으로 포커스 이동
  const quizTab = makeHarness({ role: 'staff', saiChatPaneActive: false });
  assert.equal(quizTab.api.hubSearchExecute({ kind: 'action', id: 'staff_ai' }), true);
  assert.equal(quizTab.els.saiChatInput._focused, undefined);
  assert.equal(quizTab.els.saiCloseBtn._focused, true);

  // toggle()만 있는 구판 스크립트: 이미 열려 있으면 toggle()을 부르지 않고 열린 상태 유지
  const toggleOnlyOpen = makeHarness({ role: 'staff', staffAiMode: 'toggle_only', saiInitiallyOpen: true });
  assert.equal(toggleOnlyOpen.api.hubSearchExecute({ kind: 'action', id: 'staff_ai' }), true);
  assert.equal(toggleOnlyOpen.calls.saiToggle, 0);
  assert.equal(toggleOnlyOpen.els.saiDrawer.classList.contains('open'), true);

  const toggleOnlyClosed = makeHarness({ role: 'staff', staffAiMode: 'toggle_only', saiInitiallyOpen: false });
  assert.equal(toggleOnlyClosed.api.hubSearchExecute({ kind: 'action', id: 'staff_ai' }), true);
  assert.equal(toggleOnlyClosed.calls.saiToggle, 1);
  assert.equal(toggleOnlyClosed.els.saiDrawer.classList.contains('open'), true);

  // fail-closed: deputy / pending / unapproved / 미로드 / 미초기화
  for (const badOpts of [
    { role: 'deputy' },
    { role: 'pending' },
    { role: 'staff', approved: false },
    { role: 'staff', staffAiMode: 'none' },
    { role: 'staff', staffAiMode: 'uninit' }
  ]) {
    const b = makeHarness(badOpts);
    assert.equal(b.api.hubSearchExecute({ kind: 'action', id: 'staff_ai' }), false, `차단 실패: ${JSON.stringify(badOpts)}`);
    assert.equal(b.els.saiDrawer.classList.contains('open'), false);
  }
  const dep = makeHarness({ role: 'deputy' });
  assert.equal(dep.api.hubSearchBuildItems().some(x => x.kind === 'action' && x.id === 'staff_ai'), false);
});

test('통합검색 notion_note 연동: 권한 필터·openNote 실행·deputy 미조회·stale 차단·변경 이벤트 무효화', async () => {
  const sampleNotes = [
    { id: 'notion_note:pub-1', source_kind: 'notion_note', dept: '데스크', title: '신환 응대 노션 노트', summary: '접수 인사', keywords: ['응대'], visibility_scope: 'public_all', published: true },
    { id: 'notion_note:priv-1', source_kind: 'notion_note', dept: '인사·규정', title: '원장 메모 노션 노트', summary: '내부', keywords: [], visibility_scope: 'owner_only_private', published: false },
    { id: 'notion_note:bad <img src=x>', source_kind: 'notion_note', dept: '데스크', title: 'XSS ID 차단', summary: '', keywords: [], visibility_scope: 'public_all', published: true },
    { id: 'seed:skip-1', source_kind: 'seed_manual', dept: '공통', title: '시드 제외', summary: '', keywords: [], visibility_scope: 'public_all', published: true }
  ];

  // staff: public_all+published만 노출, priv-1/잘못된 ID/seed_manual 제외, openNote 실행+최근 기록
  const staff = makeHarness({ role: 'staff', dept: '데스크', notionNotes: sampleNotes });
  const sNotes = plain(staff.api.hubSearchBuildItems()).filter(x => x.kind === 'notion_note');
  assert.deepEqual(sNotes.map(x => x.id), ['notion_note:pub-1']);
  assert.ok(staff.api.hubSearchFilterItems(staff.api.hubSearchBuildItems(), '신환 응대').some(x => x.id === 'notion_note:pub-1'));
  assert.equal(staff.api.hubSearchExecute({ kind: 'notion_note', id: 'notion_note:priv-1' }), false);
  assert.equal(staff.api.hubSearchExecute({ kind: 'notion_note', id: 'notion_note:bad <img src=x>' }), false);
  assert.equal(staff.api.hubSearchExecute({ kind: 'notion_note', id: 'notion_note:pub-1' }), true);
  assert.deepEqual(staff.calls.saiOpenNote, ['notion_note:pub-1']);
  assert.equal(staff.els.saiDrawer.classList.contains('open'), true);
  assert.deepEqual(plain(staff.api.hubSearchLoadRecent(staff.ctx.ME)), ['note:notion_note:pub-1']);

  // manager: owner_only_private·초안도 노출 + openNote 허용
  const mgr = makeHarness({ role: 'manager', notionNotes: sampleNotes });
  const mNotes = plain(mgr.api.hubSearchBuildItems()).filter(x => x.kind === 'notion_note');
  assert.deepEqual(mNotes.map(x => x.id), ['notion_note:pub-1', 'notion_note:priv-1']);
  assert.equal(mgr.api.hubSearchExecute({ kind: 'notion_note', id: 'notion_note:priv-1' }), true);

  // deputy: 0건 + DB 조회 자체 안 함
  const dep = makeHarness({ role: 'deputy', dbNotes: sampleNotes });
  await dep.api.hubSearchEnsureNotes();
  assert.equal(dep.calls.dbNotesQueries, 0);
  assert.equal(dep.api.hubSearchBuildItems().some(x => x.kind === 'notion_note'), false);

  // 최초 1회 조회 + staff-ai:notes-changed 이벤트 시 캐시 무효화
  const fresh = makeHarness({ role: 'manager', dbNotes: sampleNotes });
  await fresh.api.hubSearchEnsureNotes();
  await fresh.api.hubSearchEnsureNotes();
  assert.equal(fresh.calls.dbNotesQueries, 1);
  assert.ok(fresh.api.hubSearchBuildItems().some(x => x.id === 'notion_note:priv-1'));
  fresh.ctx.window.dispatchEvent({ type: 'staff-ai:notes-changed' });
  assert.equal(fresh.api.HUB_SEARCH.notesFetched, false);
  assert.equal(fresh.api.HUB_SEARCH.notes, null);
});

test('hub-texts.js 캐시 버전 갱신 및 hubsearch.* 30개 문구 정식 등록·기본값 일치', () => {
  assert.match(hr, /<script src="hub-texts\.js\?v=2026123001"><\/script>/);
  const textsSrc = fs.readFileSync(path.join(ROOT, 'hub-texts.js'), 'utf8');
  const textsBlock = between(textsSrc, '/* hub-texts:test-start */', '/* hub-texts:test-end */');
  const c = {};
  vm.createContext(c);
  vm.runInContext(`${textsBlock};this.api={hubTextDefs,hubTextSetOverrides,hubText};`, c);
  const defs = c.api.hubTextDefs().filter(d => d.key.startsWith('hubsearch.'));
  assert.equal(defs.length, 30, 'hubsearch.* 키 수 = 30');
  const byKey = new Map(defs.map(d => [d.key, d]));
  assert.equal(byKey.size, 30, '중복 키 없음');
  for (const d of defs) {
    assert.equal(d.screen, '🔍 통합 검색');
    assert.ok(d.where && d.def.length > 0, `${d.key} 설명·기본값 필수`);
  }

  // hr.html의 hubT('hubsearch.*') 기본값과 100% 일치
  const hubTRe = /hubT\('(hubsearch\.[a-z_]+)','([^']*)'/g;
  let m, matchedHubT = 0;
  while ((m = hubTRe.exec(hr))) {
    matchedHubT++;
    assert.ok(byKey.has(m[1]), `미등록 키: ${m[1]}`);
    assert.equal(byKey.get(m[1]).def, m[2], `${m[1]} 기본값 불일치`);
  }
  assert.ok(matchedHubT >= 15);

  // hr.html의 정적 data-hubk / data-hubph 기본값과 100% 일치
  const staticChecks = [
    ['hubsearch.btn_label', hr.match(/data-hubk="hubsearch\.btn_label">([^<]+)</)?.[1]],
    ['hubsearch.placeholder', hr.match(/placeholder="([^"]+)" data-hubph="hubsearch\.placeholder"/)?.[1]],
    ['hubsearch.clear', hr.match(/data-hubk="hubsearch\.clear"[^>]*>([^<]+)</)?.[1]],
    ['hubsearch.foot_keys', hr.match(/data-hubk="hubsearch\.foot_keys">([^<]+)</)?.[1]],
    ['hubsearch.foot_scope', hr.match(/data-hubk="hubsearch\.foot_scope">([^<]+)</)?.[1]]
  ];
  for (const [k, val] of staticChecks) {
    assert.ok(byKey.has(k), `정적 키 누락: ${k}`);
    assert.equal(byKey.get(k).def, val, `정적 기본값 불일치: ${k}`);
  }

  // override 값이 실제 검색 HTML 렌더링에 반영됨
  const h = makeHarness({ role: 'staff' });
  h.ctx.hubText = (k, d, v) => (k === 'hubsearch.group_tab' ? '빠른 메뉴' : k === 'hubsearch.group_action' ? 'AI 빠른 실행' : (v ? String(d).replace(/\{([a-z_]+)\}/g, (_, n) => String(v[n] ?? '')) : d));
  const out = h.api.hubSearchRenderHtml(h.api.hubSearchFilterItems(h.api.hubSearchBuildItems(), ''), 0, '');
  assert.match(out, /빠른 메뉴 \(/);
  assert.match(out, /AI 빠른 실행 \(1\)/);
});
