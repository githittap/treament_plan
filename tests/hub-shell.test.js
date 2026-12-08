const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');

const hr = fs.readFileSync(path.join(__dirname, '..', 'hr.html'), 'utf8').replace(/\r\n/g, '\n');
const between = (start, end) => hr.slice(hr.indexOf(start), hr.indexOf(end));
const shell = fs.readFileSync(path.join(__dirname, '..', 'hub-shell.js'), 'utf8');

test('미저장 근무표는 공표하지 않고 저장 후 버튼을 다시 그린다', async () => {
  const button = {};
  const reason = {};
  const bar = {};
  let writes = 0;
  let renders = 0;
  const context = {
    sb: { from: () => ({ upsert: async () => { writes++; return {}; } }) },
    ME: { name: '시험 사용자' }, SCHEDULE_STATUS_OVERRIDES: {},
    document: {
      getElementById: id => ({ schedPendingBar: bar, schedPublishReason: reason })[id],
      querySelectorAll: () => [button]
    },
    hubT: (_key, value, vars) => value.replace('{n}', vars?.n ?? ''),
    setStatus() {}, setShift: async () => true, render() { renders++; }
  };
  const api = vm.runInNewContext(between('let SCHEDULE_PENDING=', 'function scheduleMobileRoleDays') +
    between('async function publishSched(', 'async function copyPrevWeek(') +
    `SCHEDULE_PENDING.demo={ws:'2026-12-07'}; ({updateSchedulePendingBar, publishSched, saveSchedulePending})`, context);
  api.updateSchedulePendingBar();
  assert.equal(button.disabled, true);
  assert.equal(reason.hidden, false);
  await api.publishSched('2026-12-07');
  assert.equal(writes, 0);
  await api.saveSchedulePending();
  assert.equal(renders, 1);
  assert.equal(button.disabled, false);
  assert.equal(reason.hidden, true);
  await api.publishSched('2026-12-07');
  assert.equal(writes, 1);
});

test('이전 저장 성공 타이머가 새 저장 실패 문구를 덮지 않는다', () => {
  const callbacks = [];
  const el = { classList: new Set() };
  el.classList.remove = el.classList.delete;
  const setStatus = vm.runInNewContext(between('function setStatus(', 'function show(') + 'setStatus', {
    $: () => el, hubT: (_key, value) => value,
    setTimeout: fn => callbacks.push(fn), clearTimeout: id => { callbacks[id - 1] = () => {}; }
  });
  setStatus('saved');
  setStatus('error');
  callbacks.forEach(fn => fn());
  assert.match(el.textContent, /저장 안됨/);
  assert.equal(el.classList.has('err'), true);
});

function navigation(role, dept, off = false, overrides = {}) {
  const element = () => ({
    classList: new Set(), setAttribute() {}, querySelector() { return null; },
    addEventListener() {}, append() {}, after() {}, innerHTML: ''
  });
  const app = element(), header = element(), account = element(), body = element();
  app.classList.toggle = () => {};
  app.classList.contains = key => app.classList.has(key);
  app.querySelector = () => header;
  header.querySelector = () => account;
  const elements = [];
  const context = vm.createContext({
    document: { body, getElementById: () => app, createElement: () => {
      const node = element();
      elements.push(node);
      return node;
    } },
    ME: { id: 'demo', role, department: dept, confidAccess: role === 'owner' },
    TAB_ROLES: {}, TAB_OVERRIDES: { demo: overrides }, BADGE: { notice: 2 }, TAB: 'home',
    hubT: (_key, fallback) => fallback,
    hubText: (key, fallback) => key === 'tab.notice' ? '📢 병원 공지 ✨' : fallback,
    esc: value => String(value).replace(/[<&]/g, ch => ch === '<' ? '&lt;' : '&amp;')
  });
  const setup = hr.match(/const TABS=\[[\s\S]*?\n\];/)[0] + hr.match(/const MENU=\[[\s\S]*?\n\];/)[0] +
    between('/* menu-restructure:test-start */', '/* menu-restructure:test-end */') +
    between('/* inbox-first:test-start */', '/* inbox-first:test-end */');
  const visible = vm.runInContext(setup + (off ? shell.replace('const HUB_SHELL_ON=true;', 'const HUB_SHELL_ON=false;') : shell) +
    'applyInboxFirst(); HubShell.renderNav(visibleTabKeys()); Array.from(visibleTabKeys());', context);
  return { body, elements, visible };
}

test('화면 스위치를 끄면 메뉴나 body.hub2를 추가하지 않는다', () => {
  const { body, elements } = navigation('staff', '진료실', true);
  assert.equal(body.classList.has('hub2'), false);
  assert.equal(elements.length, 0);
});

const navKeys = html => [...html.matchAll(/data-hub2-tab="([^"]+)"/g)].map(match => match[1]);
for (const [label, role, dept, inboxFirst] of [
  ['직원', 'staff', '진료실', false], ['데스크', 'staff', '데스크', true],
  ['실장', 'chief', '진료실', true], ['원장', 'owner', 'Dr.', false],
  ['대리', 'deputy', '', false]
]) {
  test(label + ' 메뉴는 기존 권한과 일치하고 문의함 순서를 따른다', () => {
    const { body, elements: [sidebar, dock], visible } = navigation(role, dept);
    const keys = navKeys(sidebar.innerHTML);
    assert.equal(body.classList.has('hub2'), true);
    assert.deepEqual(keys.toSorted(), Array.from(visible).sort());
    assert.equal(keys[0] === 'inbox', inboxFirst);
    assert.deepEqual(navKeys(dock.innerHTML), ['home', 'sched', 'onbo'].filter(key => visible.includes(key)));
    assert.match(dock.innerHTML, /data-hub2-menu/);
    if (visible.includes('notice')) {
      assert.match(sidebar.innerHTML, /<span>병원 공지 ✨<\/span><span class="hub2-count">2<\/span>/);
    }
  });
}

test('개인 숨김을 따라 하단 탭을 빼고 비어 있는 묶음 제목은 그리지 않는다', () => {
  const { elements: [sidebar, dock] } = navigation('staff', '진료실', false, {
    att: false, sched: false, calendar: false, onbo: false
  });
  assert.doesNotMatch(sidebar.innerHTML, /<p>근무<\/p>/);
  assert.deepEqual(navKeys(dock.innerHTML), ['home']);
});

test('치료계획 원본과 기존 머리띠 단추를 보존한다', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '치료계획.html'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '9982122642b58bc41723a1a41cb5126ebd1897dc5469a87de2c574ca6839743e');
  assert.match(hr, /<button type="button" class="hbtn" id="treatBtn" data-hubk="tools.header_treat" onclick="openToolFromHeader\('treatment_plan'\)" hidden>🦷 치료계획<\/button>/);
});

test('홈 출퇴근은 기존 한 주 저장을 재사용하고 실패 뒤에도 입력값을 보존한다', async () => {
  const clockIn = {}, clockOut = {}, submit = {}, status = { classList: { toggle() {} } };
  const form = {
    querySelector: () => submit,
    elements: { namedItem: name => name === 'clockIn' ? clockIn : clockOut },
    addEventListener: (_type, listener) => { form.submit = listener; }
  };
  const card = { querySelector: selector => ({
    form, '[role="status"]': status, '[data-other-date]': { addEventListener() {} }
  })[selector] };
  let failure = true;
  const calls = [], statuses = [];
  const ctx = {
    ME: { id: 'demo', approved: true }, visibleTabKeys: () => new Set(['att']),
    document: { createElement: () => card },
    sb: { from: name => {
      const query = { maybeSingle: async () => ({
        data: name === 'attendance' ? null : { clock_in: '08:52:00', clock_out: '18:30:00', manual_note: '기존 비고' },
        error: null
      }) };
      for (const key of ['select', 'eq', 'order', 'limit']) query[key] = () => query;
      return query;
    } },
    today: () => '2026-12-08', esc: String, icon: () => '', hubT: (_key, fallback) => fallback,
    text: (key, vars) => vars?.msg ? key + ': ' + vars.msg : key,
    manualWeekPayload: row => row, manualWeekValidate: () => '',
    saveManualWeekRows: async ([{ args }]) => {
      calls.push(args);
      return [failure ? { status: 'error', error: '시험 실패' } : { status: 'saved' }];
    },
    setStatus: value => statuses.push(value), main: { prepend() {} }
  };
  vm.runInNewContext(shell.slice(shell.indexOf('  async function attendanceFor('), shell.indexOf('  function home(')) +
    'attendanceCard(main);', ctx);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(clockIn.value, '08:52');
  assert.equal(clockOut.value, '18:30');
  clockOut.value = '18:40';
  await form.submit({ preventDefault() {} });
  assert.equal(clockOut.value, '18:40');
  assert.equal(submit.textContent, 'retry');
  assert.match(status.textContent, /시험 실패/);
  assert.equal(statuses.at(-1), 'error');
  failure = false;
  await form.submit({ preventDefault() {} });
  assert.equal(status.textContent, 'saved');
  assert.equal(statuses.at(-1), 'saved');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].clockOut, '18:40');
  assert.equal(calls[1].note, '기존 비고');
});
