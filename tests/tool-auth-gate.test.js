const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

const LOCKED_TOOLS = [
  '직원뽑기.html',
  '보철프로토콜_진단기.html',
  '치료계획.html',
  '치료계획.min.html',
  '뉴스.html',
  'AI지표.html',
  '설명덱_제작기.html',
  '사주.html',
  'contract-preview.html',
  'make-og.html',
  'docs/marketing-expenses-macrodroid-guide.html',
  'tests/manual/ai-assistants-preview.html',
  'tests/manual/hub-texts-preview.html'
];

const REMOVED_NAMES = ['은쑥', '소연', '수연', '영애', '은영', '수란', '보영', '지훈', '동광', '지윤', '혜민', '진주', '주옥', '메림'];

test('모든 비로그인 공개 도구 HTML에 tool-auth 잠금과 사전 숨김 스타일이 포함된다', () => {
  for (const rel of LOCKED_TOOLS) {
    const html = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(html, /id="tool-auth-hide"/, `${rel}에 tool-auth-hide 스타일이 있어야 한다`);
    assert.match(html, /html:not\(\.tool-authed\) body > \*:not\(#toolAuthGate\)\{display:none!important;\}/, `${rel}에 비로그인 본문 숨김 규칙이 있어야 한다`);
    assert.match(html, /<script src="(?:\.\.\/)*tool-auth\.js"/, `${rel}에 tool-auth.js가 포함되어야 한다`);
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/, `${rel}에 noindex 메타가 유지되어야 한다`);
  }
});

test('직원뽑기.html에서 하드코딩된 직원 이름 14명과 BOSS 변수가 완전히 삭제되었다', () => {
  const html = fs.readFileSync(path.join(root, '직원뽑기.html'), 'utf8');
  assert.doesNotMatch(html, /var\s+DEFAULT\s*=/, 'DEFAULT 배열이 남아있으면 안 된다');
  assert.doesNotMatch(html, /var\s+BOSS\s*=/, 'BOSS 하드코딩이 남아있으면 안 된다');
  for (const name of REMOVED_NAMES) {
    assert.ok(!html.includes(name), `직원뽑기.html에 하드코딩 이름 '${name}'이 남아있으면 안 된다`);
  }
  assert.match(html, /재직 명단 불러오기/, 'Supabase 재직 명단 불러오기 버튼이 있어야 한다');
});

function runGateHarness({ protocol = 'https:', session = null, profile = null, profileError = null, parentHubSb = false, allowFile = false }) {
  const code = fs.readFileSync(path.join(root, 'tool-auth.js'), 'utf8');
  const elements = new Map();
  const listeners = new Map();
  const rootClasses = new Set();
  let resized = 0;

  function makeEl(tag, id) {
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      id: id || '',
      style: {},
      className: '',
      textContent: '',
      value: '',
      disabled: false,
      children: [],
      parentNode: null,
      _attrs: {},
      _listeners: {},
      setAttribute(k, v) { this._attrs[k] = v; },
      getAttribute(k) { return this._attrs[k] || null; },
      appendChild(c) { c.parentNode = this; this.children.push(c); if (c.id) elements.set(c.id, c); return c; },
      insertBefore(c) { c.parentNode = this; this.children.unshift(c); if (c.id) elements.set(c.id, c); return c; },
      removeChild(c) { this.children = this.children.filter(x => x !== c); if (c.id) elements.delete(c.id); c.parentNode = null; },
      addEventListener(t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn); },
      focus() {},
      set innerHTML(v) {
        this._innerHTML = v;
        if (this.id === 'toolAuthGate') {
          for (const cid of ['taTitle', 'taSub', 'taLoading', 'taForm', 'taEmail', 'taPw', 'taBtn', 'taBlocked', 'taRetryBtn', 'taLogoutBtn', 'taHubLink', 'taMsg']) {
            if (!elements.has(cid)) elements.set(cid, makeEl('div', cid));
          }
        }
      },
      get innerHTML() { return this._innerHTML || ''; }
    };
    if (id) elements.set(id, el);
    return el;
  }

  const head = makeEl('head');
  const body = makeEl('body');
  const docEl = {
    classList: {
      add(c) { rootClasses.add(c); },
      remove(c) { rootClasses.delete(c); },
      contains(c) { return rootClasses.has(c); }
    }
  };

  const doc = {
    readyState: 'complete',
    documentElement: docEl,
    head,
    body,
    currentScript: { getAttribute: () => null },
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => elements.get(id) || null,
    addEventListener(t, fn) { (listeners.get(t) || listeners.set(t, []).get(t)).push(fn); }
  };

  const fakeSb = {
    auth: {
      onAuthStateChange() {},
      getSession: async () => ({ data: { session } }),
      signInWithPassword: async () => ({ data: { session }, error: null }),
      signOut: async () => {}
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: profile, error: profileError })
        })
      })
    })
  };

  const win = {
    document: doc,
    location: { protocol },
    __TOOL_AUTH_ALLOW_FILE__: allowFile,
    supabase: { createClient: () => fakeSb },
    Event: function (t) { this.type = t; },
    dispatchEvent(e) { if (e && e.type === 'resize') resized++; },
    setTimeout,
    clearTimeout
  };
  win.window = win;
  win.parent = parentHubSb ? { hubSb: fakeSb } : win;

  const ctx = vm.createContext(win);
  vm.runInContext(code, ctx);
  return new Promise(resolve => setTimeout(() => resolve({ win, rootClasses, elements, resized }), 20));
}

test('tool-auth.js: 비회원은 차단되고 로그인 게이트가 표시된다', async () => {
  const res = await runGateHarness({ session: null });
  assert.equal(res.rootClasses.has('tool-authed'), false);
  assert.equal(res.win.ClinicAuth.isAuthed(), false);
  assert.ok(res.elements.get('toolAuthGate'), '게이트가 마운트되어야 한다');
  assert.equal(res.elements.get('taForm').style.display, '');
});

test('tool-auth.js: 승인된 직원 세션이 있으면 자동 통과된다', async () => {
  const res = await runGateHarness({
    session: { user: { id: 'u1', email: 'a@b.c' } },
    profile: { user_id: 'u1', name: '직원A', role: 'staff', approved: true, active: true, account_access_status: '활성' }
  });
  assert.equal(res.rootClasses.has('tool-authed'), true);
  assert.equal(res.win.ClinicAuth.isAuthed(), true);
  assert.equal(res.elements.get('toolAuthGate'), undefined);
});

test('tool-auth.js: 미승인 계정(approved!==true 또는 프로필 없음)은 차단된다', async () => {
  const r1 = await runGateHarness({ session: { user: { id: 'u2' } }, profile: null });
  assert.equal(r1.rootClasses.has('tool-authed'), false);
  assert.equal(r1.elements.get('taBlocked').style.display, '');

  const r2 = await runGateHarness({
    session: { user: { id: 'u3' } },
    profile: { user_id: 'u3', role: 'staff', approved: false }
  });
  assert.equal(r2.rootClasses.has('tool-authed'), false);
  assert.equal(r2.elements.get('taBlocked').style.display, '');
});

test('tool-auth.js: 비활성/차단/대리(deputy) 계정은 차단된다', async () => {
  for (const profile of [
    { user_id: 'u4', role: 'staff', approved: true, active: false },
    { user_id: 'u5', role: 'staff', approved: true, active: true, account_access_status: '차단' },
    { user_id: 'u6', role: 'deputy', approved: true, active: true }
  ]) {
    const res = await runGateHarness({ session: { user: { id: profile.user_id } }, profile });
    assert.equal(res.rootClasses.has('tool-authed'), false, JSON.stringify(profile));
    assert.equal(res.elements.get('taBlocked').style.display, '');
  }
});

test('tool-auth.js: 허브 iframe 내 window.parent.hubSb 세션을 재사용해 자동 통과된다', async () => {
  const res = await runGateHarness({
    parentHubSb: true,
    session: { user: { id: 'u7' } },
    profile: { user_id: 'u7', role: 'owner', approved: true, active: true }
  });
  assert.equal(res.rootClasses.has('tool-authed'), true);
});
