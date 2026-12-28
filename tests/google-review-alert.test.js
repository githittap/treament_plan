// 구글 리뷰 확인 필요 팝업(hr.html) 단위 시험
// 검증 항목:
//   - 권한 분기: manager/chief/owner(approved===true)만 허용, staff/deputy/unapproved/비로그인 차단
//   - 비로그인 401 가드: getSession 토큰 없으면 RPC 호출 0건
//   - 렌더 검증: 별점·한글 유형·단축 코드·임시 스니펫(없을 때 대체 문구)·읽기 전용 AI 초안·필수 안내 문구·단일 "현장 확인함" 버튼
//   - 답글 수정/게시 UI 0건(textarea·게시/수정 버튼 부재)
//   - XSS 이스케이프(<script>, img onerror, 속성 따옴표)
//   - 확인 처리 흐름: google_review_manager_ack(id, note) 호출 -> 다음 대기 건 전환 -> 마지막 건 후 닫기, 실패 시 유지+메모 보존
//   - Escape 계층: hubSearchMask.show / saiSlideMask.open 시 양보, 단독 노출 시 팝업만 닫고 stopImmediatePropagation 호출(ack 미호출)
//   - 인라인 JS 구문 검사(node --check) 및 hr.html BOM 없음·CRLF 보존
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const os = require('node:os');

const ROOT = path.join(__dirname, '..');
const hrBuf = fs.readFileSync(path.join(ROOT, 'hr.html'));
const hrRaw = hrBuf.toString('utf8');
const hr = hrRaw.replace(/\r\n/g, '\n');

const between = (src, start, end) => {
  const i = src.indexOf(start);
  const j = src.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, `경계 누락: ${start} .. ${end}`);
  return src.slice(i + start.length, j);
};

const block = between(hr, '/* google-review-alert:test-start */', '/* google-review-alert:test-end */');

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const hubT = (_k, d, v) => v
  ? String(d).replace(/\{([a-z_]+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m)
  : String(d);

function makeEl(id) {
  const classes = new Set();
  const attrs = {};
  return {
    id,
    className: '',
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    _focused: false,
    _attrs: attrs,
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c)
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
    focus() { this._focused = true; },
    appendChild() {}
  };
}

function makeHarness({
  me = { id: 'u-mgr', role: 'manager', approved: true },
  token = 'tok-valid',
  sessionError = null,
  alertsData = [],
  alertsError = null,
  ackError = null,
  hubSearchOpen = false,
  saiSlideOpen = false,
  hgbpOpen = false,
  visibilityState = 'visible',
  startTime = 1700000000000
} = {}) {
  const els = {
    googleReviewAlertMask: null,
    grAlertDialog: makeEl('grAlertDialog'),
    grAlertCount: makeEl('grAlertCount'),
    grAlertNote: makeEl('grAlertNote'),
    grAlertMsg: makeEl('grAlertMsg'),
    grAlertAckBtn: makeEl('grAlertAckBtn'),
    grAlertBadgeBtn: makeEl('grAlertBadgeBtn'),
    hubSearchMask: makeEl('hubSearchMask'),
    saiSlideMask: makeEl('saiSlideMask')
  };
  els.grAlertBadgeBtn.hidden = true;
  if (hubSearchOpen) els.hubSearchMask.classList.add('show');
  if (saiSlideOpen) els.saiSlideMask.classList.add('open');

  const docListeners = [];
  const winListeners = [];
  const intervals = [];
  let nextIntervalId = 1;
  let nowMs = startTime;
  const FakeDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : [nowMs])); }
    static now() { return nowMs; }
  };

  const prevBtn = makeEl('prevBtn');
  const doc = {
    activeElement: prevBtn,
    visibilityState,
    body: {
      appendChild(el) { els[el.id] = el; }
    },
    createElement() { return makeEl(''); },
    getElementById: id => els[id] || null,
    addEventListener: (t, fn, cap) => { docListeners.push({ t, fn, cap: !!cap }); },
    removeEventListener: (t, fn, cap) => {
      const idx = docListeners.findIndex(l => l.t === t && l.fn === fn && l.cap === !!cap);
      if (idx >= 0) docListeners.splice(idx, 1);
    }
  };
  const win = {
    addEventListener: (t, fn, cap) => { winListeners.push({ t, fn, cap: !!cap }); },
    removeEventListener: (t, fn, cap) => {
      const idx = winListeners.findIndex(l => l.t === t && l.fn === fn && l.cap === !!cap);
      if (idx >= 0) winListeners.splice(idx, 1);
    }
  };

  const state = { alertsData: alertsData.slice(), alertsError, ackError };
  const calls = { rpc: [], sessions: 0, status: [], clearedIntervals: [] };
  const sb = {
    auth: {
      async getSession() {
        calls.sessions++;
        if (sessionError) return { data: null, error: sessionError };
        return { data: { session: token ? { access_token: token } : null }, error: null };
      }
    },
    async rpc(name, params) {
      calls.rpc.push({ name, params });
      if (name === 'google_review_pending_alerts') {
        return { data: state.alertsError ? null : state.alertsData.slice(), error: state.alertsError };
      }
      if (name === 'google_review_manager_ack') {
        return { data: state.ackError ? null : { ok: true }, error: state.ackError };
      }
      throw new Error(`unexpected rpc: ${name}`);
    }
  };

  const ctx = {
    ME: me,
    sb,
    esc,
    hubT,
    Date: FakeDate,
    document: doc,
    window: win,
    console,
    setTimeout,
    setInterval: (fn, ms) => {
      const id = nextIntervalId++;
      intervals.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearInterval: id => {
      calls.clearedIntervals.push(id);
      const it = intervals.find(x => x.id === id);
      if (it) it.cleared = true;
    },
    setStatus: s => calls.status.push(s),
    holidayGbpMaskOpen: () => hgbpOpen,
    holidayGbpWaitIntro: async () => true
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  return {
    ctx,
    els,
    calls,
    docListeners,
    winListeners,
    intervals,
    doc,
    state,
    prevBtn,
    advanceTime: ms => { nowMs += ms; }
  };
}

const SAMPLE_1 = {
  id: '00000000-0000-4000-8000-000000000001',
  short_code: 'R1229A',
  star_rating: 2,
  review_type: 'type5_complaint',
  is_complaint: true,
  detected_language: 'ko',
  temp_review_snippet: '대기 시간이 너무 길었습니다.',
  draft_reply_text: '불편을 드려 죄송합니다. 확인 후 안내드리겠습니다.'
};
const SAMPLE_2 = {
  id: '00000000-0000-4000-8000-000000000002',
  short_code: 'R1229B',
  star_rating: 1,
  review_type: 'edited',
  is_complaint: true,
  detected_language: 'ru',
  temp_review_snippet: null,
  draft_reply_text: 'Приносим извинения.'
};

test('hr.html BOM 없음 · CRLF 보존 · 인라인 스크립트 node --check 통과', () => {
  assert.ok(!(hrBuf[0] === 0xEF && hrBuf[1] === 0xBB && hrBuf[2] === 0xBF), 'BOM 금지');
  const crlf = (hrRaw.match(/\r\n/g) || []).length;
  const bareLf = (hrRaw.match(/(?<!\r)\n/g) || []).length;
  assert.ok(crlf > 15000, `CRLF 유지 예상: ${crlf}`);
  assert.equal(bareLf, 0, `단독 LF 0개 예상: ${bareLf}`);

  const scriptMatches = [...hr.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  const inlineScripts = scriptMatches.filter(m => !/src=/.test(m[0].slice(0, 60))).map(m => m[1]);
  assert.ok(inlineScripts.length >= 1);
  const tmpFile = path.join(os.tmpdir(), `hr-inline-check-${process.pid}.js`);
  try {
    inlineScripts.forEach((code, idx) => {
      fs.writeFileSync(tmpFile, code, 'utf8');
      execFileSync(process.execPath, ['--check', tmpFile], { stdio: 'pipe' });
      assert.ok(idx >= 0);
    });
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('권한 분기: manager/chief/owner(승인)만 허용, staff/deputy/미승인/비로그인 차단', async () => {
  for (const role of ['manager', 'chief', 'owner']) {
    const h = makeHarness({ me: { id: 'u1', role, approved: true }, alertsData: [] });
    assert.equal(h.ctx.canViewGoogleReviewAlerts(), true, role);
    await h.ctx.maybeShowGoogleReviewAlerts();
    assert.equal(h.calls.rpc.length, 1, `${role} 조회 1회`);
    assert.equal(h.calls.rpc[0].name, 'google_review_pending_alerts');
  }

  for (const me of [
    { id: 'u1', role: 'staff', approved: true },
    { id: 'u1', role: 'deputy', approved: true },
    { id: 'u1', role: 'manager', approved: false },
    { id: '', role: 'owner', approved: true },
    null
  ]) {
    const h = makeHarness({ me, alertsData: [SAMPLE_1] });
    assert.equal(h.ctx.canViewGoogleReviewAlerts(), false);
    await h.ctx.maybeShowGoogleReviewAlerts();
    assert.equal(h.calls.rpc.length, 0, '비권한 RPC 호출 0건');
  }
});

test('비로그인 401 가드: 세션 토큰 없으면 RPC 호출 0건', async () => {
  const h1 = makeHarness({ token: '', alertsData: [SAMPLE_1] });
  await h1.ctx.maybeShowGoogleReviewAlerts();
  assert.equal(h1.calls.rpc.length, 0);

  const h2 = makeHarness({ sessionError: { message: 'expired' }, alertsData: [SAMPLE_1] });
  await h2.ctx.maybeShowGoogleReviewAlerts();
  assert.equal(h2.calls.rpc.length, 0);
});

test('렌더 검증: 필수 안내·단일 버튼·읽기 전용 초안·대체 문구·XSS 이스케이프', () => {
  const h = makeHarness();
  const html1 = h.ctx.googleReviewAlertHtml(SAMPLE_1, 1, 2);
  assert.match(html1, /★★☆☆☆ 2점/);
  assert.match(html1, /불만 리뷰/);
  assert.match(html1, /코드 R1229A/);
  assert.match(html1, /\(1\/2\)/);
  assert.match(html1, /대기 시간이 너무 길었습니다\./);
  assert.match(html1, /불편을 드려 죄송합니다\. 확인 후 안내드리겠습니다\./);
  assert.match(html1, /최종 답글 게시 권한은 원장 전용입니다\. 현장 상황 파악 후 확인 버튼을 눌러 주세요\./);
  assert.match(html1, /현장 확인함/);
  assert.equal((html1.match(/<button\b/g) || []).length, 2, '닫기(✕) + 현장 확인함 버튼만 존재');
  assert.doesNotMatch(html1, /<textarea\b/i, '답글 수정 textarea 금지');
  assert.doesNotMatch(html1, /게시하기|답글\s*수정|답글\s*저장/, '게시/수정 버튼 문구 금지');

  const html2 = h.ctx.googleReviewAlertHtml(SAMPLE_2, 2, 2);
  assert.match(html2, /수정된 리뷰/);
  assert.match(html2, /불만 감지/);
  assert.match(html2, /외국어 · 러시아어/);
  assert.match(html2, /임시 보관된 리뷰 본문이 없습니다/);

  const xssHtml = h.ctx.googleReviewAlertHtml({
    ...SAMPLE_1,
    short_code: '"><script>alert(1)</script>',
    temp_review_snippet: '<img src=x onerror="evil()">',
    draft_reply_text: '<b>bad</b>'
  }, 1, 1);
  assert.doesNotMatch(xssHtml, /<script>|<img src=x|<b>bad<\/b>/);
  assert.match(xssHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(xssHtml, /&lt;img src=x onerror=&quot;evil\(\)&quot;&gt;/);
  assert.match(xssHtml, /&lt;b&gt;bad&lt;\/b&gt;/);
});

test('확인함 클릭 흐름: 오류 시 유지·메모 보존 -> 성공 시 다음 건 전환 -> 모두 완료 후 닫기', async () => {
  const h = makeHarness({ alertsData: [SAMPLE_1, SAMPLE_2], ackError: { message: 'db_down' } });
  await h.ctx.maybeShowGoogleReviewAlerts();
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), true);
  assert.match(h.els.googleReviewAlertMask.innerHTML, /R1229A/);

  // 1) 실패 케이스
  h.els.grAlertNote.value = '원장 보고 완료';
  await h.ctx.googleReviewAlertAck();
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), true, '오류 시 창 유지');
  assert.equal(h.els.grAlertNote.value, '원장 보고 완료', '오류 시 메모 보존');
  assert.match(h.els.grAlertMsg.textContent, /확인 처리하지 못했습니다/);

  // 2) 성공 -> 2번 건 전환
  h.ctx.sb.rpc = async (name, params) => {
    h.calls.rpc.push({ name, params });
    return { data: { ok: true }, error: null };
  };
  await h.ctx.googleReviewAlertAck();
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.rpc.at(-1))), {
    name: 'google_review_manager_ack',
    params: { p_id: SAMPLE_1.id, p_note: '원장 보고 완료' }
  });
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), true);
  assert.match(h.els.googleReviewAlertMask.innerHTML, /R1229B/);

  // 3) 마지막 건 확인 -> 닫기 + 포커스 복귀
  h.els.grAlertNote.value = '   ';
  await h.ctx.googleReviewAlertAck();
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.rpc.at(-1))), {
    name: 'google_review_manager_ack',
    params: { p_id: SAMPLE_2.id, p_note: null }
  });
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), false);
  assert.equal(h.prevBtn._focused, true);
});

test('Escape 계층: hubSearch/saiSlideMask 열림 시 양보, 단독 노출 시 캡처 단계 전파 차단 및 ack 미호출', async () => {
  // hubSearch 열림 시 양보
  const h1 = makeHarness({ alertsData: [SAMPLE_1], hubSearchOpen: true });
  await h1.ctx.maybeShowGoogleReviewAlerts();
  const keyEntry1 = h1.docListeners.find(l => l.t === 'keydown');
  assert.equal(keyEntry1.cap, true, 'capture phase 등록');
  let stopped1 = false;
  keyEntry1.fn({ key: 'Escape', preventDefault() {}, stopPropagation() { stopped1 = true; }, stopImmediatePropagation() { stopped1 = true; } });
  assert.equal(stopped1, false);
  assert.equal(h1.els.googleReviewAlertMask.classList.contains('show'), true);

  // saiSlideMask 열림 시 양보
  const h2 = makeHarness({ alertsData: [SAMPLE_1], saiSlideOpen: true });
  await h2.ctx.maybeShowGoogleReviewAlerts();
  const keyEntry2 = h2.docListeners.find(l => l.t === 'keydown');
  let stopped2 = false;
  keyEntry2.fn({ key: 'Escape', preventDefault() {}, stopPropagation() { stopped2 = true; }, stopImmediatePropagation() { stopped2 = true; } });
  assert.equal(stopped2, false);
  assert.equal(h2.els.googleReviewAlertMask.classList.contains('show'), true);

  // 단독 노출 시 팝업만 닫고 즉시 전파 차단(정플비서 서랍 유지)
  const h3 = makeHarness({ alertsData: [SAMPLE_1] });
  await h3.ctx.maybeShowGoogleReviewAlerts();
  const keyEntry3 = h3.docListeners.find(l => l.t === 'keydown');
  let immStopped = false, prevented = false;
  keyEntry3.fn({
    key: 'Escape',
    preventDefault() { prevented = true; },
    stopPropagation() {},
    stopImmediatePropagation() { immStopped = true; }
  });
  assert.equal(prevented, true);
  assert.equal(immStopped, true);
  assert.equal(h3.els.googleReviewAlertMask.classList.contains('show'), false);
  assert.equal(h3.calls.rpc.filter(c => c.name === 'google_review_manager_ack').length, 0, 'Escape는 ack 미호출');
  assert.equal(h3.els.grAlertBadgeBtn.hidden, false, 'Escape 닫기 후에도 상단 배지 유지');
});

test('비모달 팝업 + 상단 배지: 닫은 뒤에도 배지 유지 -> 배지 클릭 재열기 -> 전체 확인 후 배지 숨김', async () => {
  // CSS 및 마크업 검증: 비모달 래퍼(pointer-events:none)·모달(pointer-events:auto)·모바일 배지 규칙
  assert.match(hr, /\.gr-alert-mask\{[^}]*pointer-events:none/);
  assert.match(hr, /\.gr-alert-modal\{[^}]*pointer-events:auto/);
  assert.match(hr, /body\.hub2 #app > header \.me > #grAlertBadgeBtn:not\(\[hidden\]\)/);
  assert.match(hr, /id="grAlertBadgeBtn"/);

  const h = makeHarness({ alertsData: [SAMPLE_1, SAMPLE_2] });
  await h.ctx.maybeShowGoogleReviewAlerts();

  assert.equal(h.els.googleReviewAlertMask.className, 'gr-alert-mask', '차단형 hgbp-alert 배경 제거');
  assert.match(h.els.googleReviewAlertMask.innerHTML, /aria-modal="false"/);
  assert.equal(h.els.grAlertBadgeBtn.hidden, false);
  assert.equal(h.els.grAlertBadgeBtn.classList.contains('is-open'), true);
  assert.match(h.els.grAlertBadgeBtn.innerHTML, /리뷰 확인 2건/);

  // 팝업 닫기 -> 배지는 닫힘 상태(.is-pending)로 유지
  h.ctx.closeGoogleReviewAlert();
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), false);
  assert.equal(h.els.grAlertBadgeBtn.hidden, false);
  assert.equal(h.els.grAlertBadgeBtn.classList.contains('is-pending'), true);
  assert.equal(h.els.grAlertBadgeBtn.getAttribute('aria-expanded'), 'false');

  // 배지 클릭 -> 팝업 다시 열림
  h.ctx.openGoogleReviewAlerts();
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), true);
  assert.equal(h.els.grAlertBadgeBtn.classList.contains('is-open'), true);
  assert.equal(h.els.grAlertBadgeBtn.getAttribute('aria-expanded'), 'true');

  // 2건 모두 확인 -> 배지 숨김
  await h.ctx.googleReviewAlertAck();
  assert.equal(h.els.grAlertBadgeBtn.hidden, false);
  assert.match(h.els.grAlertBadgeBtn.innerHTML, /리뷰 확인 1건/);
  await h.ctx.googleReviewAlertAck();
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), false);
  assert.equal(h.els.grAlertBadgeBtn.hidden, true);
});

test('실시간 재조회: 5분 주기 폴링·숨김 탭 스킵·탭 복귀 스로틀·닫힌 건 재팝업 방지·신규 건 자동 열림·메모 보존·타인 확인 동기화·종료 정리', async () => {
  const SAMPLE_3 = {
    ...SAMPLE_1,
    id: '00000000-0000-4000-8000-000000000003',
    short_code: 'R1229C'
  };

  const flush = async () => {
    for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r));
  };

  // 1) 초기 0건이어도 5분 폴링 + visibilitychange/focus 리스너 등록
  const h = makeHarness({ alertsData: [] });
  await h.ctx.maybeShowGoogleReviewAlerts();
  assert.equal(h.calls.rpc.length, 1);
  assert.equal(h.intervals.length, 1);
  assert.equal(h.intervals[0].ms, 300000, '5분 주기 폴링');
  const visListener = h.docListeners.find(l => l.t === 'visibilitychange');
  const focusListener = h.winListeners.find(l => l.t === 'focus');
  assert.ok(visListener && focusListener, 'visibilitychange + focus 바인딩');

  // 2) 숨김 탭에서는 5분 폴링 스킵
  h.doc.visibilityState = 'hidden';
  h.intervals[0].fn();
  await flush();
  assert.equal(h.calls.rpc.length, 1, '숨김 탭 폴링 호출 0건');

  // 3) 탭 복귀 15초 미만 스로틀 -> 스킵
  h.doc.visibilityState = 'visible';
  h.advanceTime(5000);
  visListener.fn();
  await flush();
  assert.equal(h.calls.rpc.length, 1, '15초 미만 탭 복귀 스로틀');

  // 4) 15초 이상 지난 뒤 탭 복귀 -> 새 리뷰 도착 시 자동 팝업 + 배지 표시
  h.state.alertsData = [SAMPLE_1];
  h.advanceTime(20000);
  visListener.fn();
  await flush();
  assert.equal(h.calls.rpc.length, 2);
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), true);
  assert.equal(h.els.grAlertBadgeBtn.hidden, false);

  // 5) 팝업 열려 있고 메모 작성 중 5분 폴링으로 2번 건 추가 -> 메모 보존 & 카운트만 갱신
  h.els.grAlertNote.value = '작성 중 메모';
  h.state.alertsData = [SAMPLE_1, SAMPLE_2];
  h.intervals[0].fn();
  await flush();
  assert.equal(h.calls.rpc.length, 3);
  assert.equal(h.els.grAlertNote.value, '작성 중 메모', '폴링 중 작성 메모 보존');
  assert.equal(h.els.grAlertCount.textContent, '(1/2)');
  assert.match(h.els.grAlertBadgeBtn.innerHTML, /리뷰 확인 2건/);

  // 6) 닫은 뒤 같은 건으로 focus 복귀 -> 팝업 재오픈 안 함, 배지만 유지
  h.ctx.closeGoogleReviewAlert();
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), false);
  h.advanceTime(20000);
  focusListener.fn();
  await flush();
  assert.equal(h.calls.rpc.length, 4);
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), false, '닫은 건 재팝업 금지');
  assert.equal(h.els.grAlertBadgeBtn.hidden, false);

  // 7) 새 리뷰(SAMPLE_3) 추가되어 폴링 -> 신규 건 있으므로 자동 오픈
  h.state.alertsData = [SAMPLE_1, SAMPLE_2, SAMPLE_3];
  h.intervals[0].fn();
  await flush();
  assert.equal(h.calls.rpc.length, 5);
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), true, '신규 리뷰 도착 시 자동 팝업');
  assert.match(h.els.grAlertBadgeBtn.innerHTML, /리뷰 확인 3건/);

  // 8) 타 관리자가 전부 확인 처리 -> 서버 0건 반환 시 팝업 자동 닫기 + 배지 숨김
  h.state.alertsData = [];
  h.intervals[0].fn();
  await flush();
  assert.equal(h.calls.rpc.length, 6);
  assert.equal(h.els.googleReviewAlertMask.classList.contains('show'), false);
  assert.equal(h.els.grAlertBadgeBtn.hidden, true);

  // 9) 로그아웃 정리(stopGoogleReviewAlertSync) -> 타이머·이벤트 리스너 모두 해제
  h.ctx.stopGoogleReviewAlertSync();
  assert.equal(h.intervals[0].cleared, true);
  assert.deepEqual(h.calls.clearedIntervals, [h.intervals[0].id]);
  assert.equal(h.docListeners.some(l => l.t === 'visibilitychange'), false, 'visibilitychange 리스너 해제');
  assert.equal(h.winListeners.some(l => l.t === 'focus'), false, 'focus 리스너 해제');
});

test('경쟁 조건·포커스 안전·오류 재시도·배지 백그라운드 동기화·인트로 차단', async () => {
  const flush = async () => {
    for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));
  };

  // 1) visibilitychange + focus 연속 발화 -> getSession 대기 중에도 RPC 1회만 호출(중복 차단)
  const h1 = makeHarness({ alertsData: [] });
  await h1.ctx.maybeShowGoogleReviewAlerts();
  h1.advanceTime(20000);
  const rpcBefore = h1.calls.rpc.length;
  const pVis = h1.ctx.refreshGoogleReviewAlerts({ reason: 'visibility' });
  const pFoc = h1.ctx.refreshGoogleReviewAlerts({ reason: 'focus' });
  await Promise.all([pVis, pFoc]);
  assert.equal(h1.calls.rpc.length - rpcBefore, 1, 'visibilitychange+focus 연속 발화 중복 RPC 차단');

  // 2) 폴링 RPC 응답 대기 중 현장 확인함 완료 -> 뒤늦게 도착한 stale 폴링이 이미 확인한 리뷰를 재오픈하지 않음
  const h2 = makeHarness({ alertsData: [SAMPLE_1] });
  await h2.ctx.maybeShowGoogleReviewAlerts();
  let releasePoll;
  const origRpc = h2.ctx.sb.rpc;
  h2.ctx.sb.rpc = async (name, params) => {
    h2.calls.rpc.push({ name, params });
    if (name === 'google_review_pending_alerts') {
      await new Promise(r => { releasePoll = r; });
      return { data: [SAMPLE_1], error: null };
    }
    if (name === 'google_review_manager_ack') {
      return { data: { ok: true }, error: null };
    }
    return origRpc(name, params);
  };
  const inflightPoll = h2.ctx.refreshGoogleReviewAlerts({ reason: 'poll' });
  await flush();
  assert.equal(typeof releasePoll, 'function', '폴링 RPC 진행 중');
  await h2.ctx.googleReviewAlertAck();
  assert.equal(h2.els.googleReviewAlertMask.classList.contains('show'), false, '확인 직후 닫힘');
  assert.equal(h2.els.grAlertBadgeBtn.hidden, true, '확인 직후 배지 숨김');
  releasePoll();
  await inflightPoll;
  assert.equal(h2.els.googleReviewAlertMask.classList.contains('show'), false, 'stale 폴링 도착 후에도 재오픈 금지');
  assert.equal(h2.els.grAlertBadgeBtn.hidden, true, 'stale 폴링 도착 후에도 배지 숨김 유지');

  // 3) 입력창 포커스 중 백그라운드 폴링 -> 팝업 열리되 포커스 탈취 금지, 타인 확인으로 닫혀도 포커스 유지
  const h3 = makeHarness({ alertsData: [] });
  await h3.ctx.maybeShowGoogleReviewAlerts();
  const typingInput = makeEl('typingInput');
  typingInput.tagName = 'INPUT';
  h3.doc.activeElement = typingInput;
  h3.els.grAlertDialog._focused = false;
  h3.state.alertsData = [SAMPLE_1];
  await h3.ctx.refreshGoogleReviewAlerts({ reason: 'poll' });
  assert.equal(h3.els.googleReviewAlertMask.classList.contains('show'), true, '팝업 노출');
  assert.equal(h3.els.grAlertDialog._focused, false, '입력 중 포커스 탈취 금지');

  // 4) 일시적 RPC 오류 시 LAST_FETCH_AT 미갱신 -> 15초 내 focus 복귀에서도 즉시 재시도 가능
  const h4 = makeHarness({ alertsData: [] });
  await h4.ctx.maybeShowGoogleReviewAlerts();
  h4.advanceTime(20000);
  h4.state.alertsError = { message: 'network_blip' };
  const errRes = await h4.ctx.refreshGoogleReviewAlerts({ reason: 'visibility' });
  assert.equal(errRes, false);
  const callsAfterErr = h4.calls.rpc.length;
  h4.state.alertsError = null;
  h4.state.alertsData = [SAMPLE_1];
  h4.advanceTime(2000); // 15초 미만이지만 직전 실패였으므로 재시도 허용
  const retryRes = await h4.ctx.refreshGoogleReviewAlerts({ reason: 'focus' });
  assert.equal(retryRes, true);
  assert.equal(h4.calls.rpc.length, callsAfterErr + 1, '오류 직후 focus 즉시 재시도');

  // 5) 닫아 둔 배지 클릭 시 즉시 열림 + 서버 백그라운드 재조회(타인 이미 확인 시 자동 닫힘·배지 숨김)
  const h5 = makeHarness({ alertsData: [SAMPLE_1] });
  await h5.ctx.maybeShowGoogleReviewAlerts();
  h5.ctx.closeGoogleReviewAlert();
  h5.state.alertsData = []; // 타 관리자가 이미 확인 처리
  h5.ctx.openGoogleReviewAlerts();
  assert.equal(h5.els.googleReviewAlertMask.classList.contains('show'), true, '배지 클릭 직후 즉시 열림');
  await flush();
  assert.equal(h5.els.googleReviewAlertMask.classList.contains('show'), false, '서버 동기화 후 이미 확인된 건 자동 닫힘');
  assert.equal(h5.els.grAlertBadgeBtn.hidden, true, '서버 동기화 후 배지 자동 숨김');

  // 6) #hubIntro 재열림 시 백그라운드 재조회 차단
  const h6 = makeHarness({ alertsData: [] });
  await h6.ctx.maybeShowGoogleReviewAlerts();
  h6.els.hubIntro = makeEl('hubIntro');
  assert.equal(h6.ctx.googleReviewAlertBlocked(), true, 'hubIntro 노출 중 차단');
  const callsBeforeIntro = h6.calls.rpc.length;
  await h6.ctx.refreshGoogleReviewAlerts({ reason: 'poll' });
  assert.equal(h6.calls.rpc.length, callsBeforeIntro, 'hubIntro 중 폴링 스킵');
});
