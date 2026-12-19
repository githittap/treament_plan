const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const hr = fs.readFileSync(path.join(root, 'hr.html'), 'utf8');
const uiCode = fs.readFileSync(path.join(root, 'magicinfo-ui.js'), 'utf8');
const snapPath = path.join(root, 'data', 'magicinfo-snapshot.json');
const snapRaw = fs.readFileSync(snapPath, 'utf8');
const snap = JSON.parse(snapRaw);

function loadUi() {
  const ctx = { Intl, Date, console };
  vm.createContext(ctx);
  vm.runInContext(uiCode, ctx);
  return ctx.MagicInfoUi;
}

const plain = v => JSON.parse(JSON.stringify(v));

test('원장 전용 메뉴 설치는 멱등이며 g-owner에 owner 전용으로 배치된다', () => {
  assert.match(hr, /MagicInfoUi\.render\(m,\{sb,me:ME,isActive:\(\)=>TAB==='magicinfo'&&ME\.role==='owner'\}\)/);
  assert.match(hr, /<script src="magicinfo-ui\.js\?v=\d+"><\/script>/);
  const code = hr.match(/function installMagicinfoTab[\s\S]*?(?=if\(typeof TABS)/)[0];
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const tabs = [];
  const menu = [{ key: 'g-owner', children: ['owner'] }];
  ctx.installMagicinfoTab(tabs, menu);
  ctx.installMagicinfoTab(tabs, menu);
  assert.equal(tabs.length, 1);
  assert.deepEqual(plain(tabs[0]), { key: 'magicinfo', label: '📺 매직인포', roles: ['owner'] });
  assert.deepEqual(plain(menu[0].children), ['owner', 'magicinfo']);
});

test('비원장 역할은 예외 설정이 있어도 메뉴 노출과 데이터 조회가 차단된다', async () => {
  const ui = loadUi();
  const menuBlock = hr.match(/\/\* menu-restructure:test-start \*\/([\s\S]*?)\/\* menu-restructure:test-end \*\//)[1];
  for (const role of ['staff', 'manager', 'chief', 'deputy']) {
    const c = {
      ME: { id: 'u1', role },
      TAB_OVERRIDES: { u1: { magicinfo: true } },
      TAB_ROLES: { magicinfo: [role] },
      TABS: [{ key: 'magicinfo', label: '📺 매직인포', roles: ['owner'] }],
    };
    vm.createContext(c);
    vm.runInContext(menuBlock + ';this.visibleTabKeys=visibleTabKeys;', c);
    assert.equal(c.visibleTabKeys().has('magicinfo'), false, role);

    let fetchCalls = 0;
    const loaded = await ui.load({ me: { role } }, async () => { fetchCalls++; return { ok: true, json: async () => snap }; });
    assert.equal(loaded.data, null);
    assert.equal(loaded.error, 'owner_only');
    assert.equal(fetchCalls, 0);

    const target = { innerHTML: '' };
    await ui.render(target, { me: { role } });
    assert.match(target.innerHTML, /원장 전용입니다/);
  }
});

test('activeEvent는 우선순위를 적용하고 2028 미래 일정을 제외한다', () => {
  const ui = loadUi();
  assert.equal(ui.activeEvent(snap.events, 1, 660).prio, 2);   // 평일 11:00 기본
  assert.equal(ui.activeEvent(snap.events, 1, 800).prio, 6);   // 평일 13:20 점심 덮어쓰기
  assert.equal(ui.activeEvent(snap.events, 1, 1090).prio, 4);  // 평일 18:10 저녁 덮어쓰기
  assert.equal(ui.activeEvent(snap.events, 6, 1050), null);    // 토 17:30 송출 종료
  assert.equal(ui.activeEvent(snap.events, 0, 600).prio, 5);   // 일 10:00 기본
});

test('slotAt 경계·래핑과 calcSim 계산이 정확하다', () => {
  const ui = loadUi();
  assert.equal(ui.slotAt(snap.slots, snap.totalSec, 0).idx, 0);
  assert.equal(ui.slotAt(snap.slots, snap.totalSec, 16).idx, 1);
  assert.equal(ui.slotAt(snap.slots, snap.totalSec, 100).cat, 'mismatch');
  assert.equal(ui.slotAt(snap.slots, snap.totalSec, 236).idx, 0);
  const sim = ui.calcSim(2, 15, 4);
  assert.equal(sim.dioSec, 112);
  assert.equal(sim.banSec, 60);
  assert.equal(sim.tot, 172);
  assert.equal(sim.ratio.toFixed(1), '65.1');
});

test('HTML은 입력을 이스케이프하고 기본 펼침 실험실과 통합 구성을 포함한다', () => {
  const ui = loadUi();
  const evil = JSON.parse(JSON.stringify(snap));
  evil.playlistName = '<script>alert(1)</script>';
  const out = ui.html(evil, { day: 1, minute: 660, sec: 12, labOpen: true });
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(out, /<script>alert/);
  assert.match(out, /가상 비중 실험실/);
  assert.doesNotMatch(out, /mi-lab-body collapsed/);
  assert.match(out, /236초 원형 루프 시계판/);
});

test('공개 코드와 스냅샷에 내부 IP·계정키·HTTP 주소가 없고 이미지 8장이 존재한다', () => {
  for (const text of [uiCode, snapRaw]) {
    for (const pat of ['1.214.217.19', 'MAGICINFO_ID', 'MAGICINFO_PW', 'http://', 'creatorId', 'thumbFilePath']) {
      assert.equal(text.toLowerCase().includes(pat.toLowerCase()), false, `Forbidden leaked string: ${pat}`);
    }
  }
  assert.equal(snap.slots.length, 8);
  for (const slot of snap.slots) {
    const imgPath = path.join(root, slot.img);
    assert.ok(fs.existsSync(imgPath), `Missing image: ${slot.img}`);
    assert.ok(fs.statSync(imgPath).size > 1000, `Empty image: ${slot.img}`);
  }
});
