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
  return {
    id,
    className: '',
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    _focused: false,
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c)
    },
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
  hgbpOpen = false
} = {}) {
  const els = {
    googleReviewAlertMask: null,
    grAlertDialog: makeEl('grAlertDialog'),
    grAlertNote: makeEl('grAlertNote'),
    grAlertMsg: makeEl('grAlertMsg'),
    grAlertAckBtn: makeEl('grAlertAckBtn'),
    hubSearchMask: makeEl('hubSearchMask'),
    saiSlideMask: makeEl('saiSlideMask')
  };
  if (hubSearchOpen) els.hubSearchMask.classList.add('show');
  if (saiSlideOpen) els.saiSlideMask.classList.add('open');

  const docListeners = [];
  const prevBtn = makeEl('prevBtn');
  const doc = {
    activeElement: prevBtn,
    body: {
      appendChild(el) { els[el.id] = el; }
    },
    createElement() { return makeEl(''); },
    getElementById: id => els[id] || null,
    addEventListener: (t, fn, cap) => { docListeners.push({ t, fn, cap: !!cap }); }
  };

  const calls = { rpc: [], sessions: 0, status: [] };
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
        return { data: alertsError ? null : alertsData, error: alertsError };
      }
      if (name === 'google_review_manager_ack') {
        return { data: ackError ? null : { ok: true }, error: ackError };
      }
      throw new Error(`unexpected rpc: ${name}`);
    }
  };

  const ctx = {
    ME: me,
    sb,
    esc,
    hubT,
    document: doc,
    console,
    setTimeout,
    setStatus: s => calls.status.push(s),
    holidayGbpMaskOpen: () => hgbpOpen,
    holidayGbpWaitIntro: async () => true
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  return { ctx, els, calls, docListeners, prevBtn };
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
});
