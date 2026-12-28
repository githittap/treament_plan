/* 병원 휴진·단축 진료 → 구글 특별 영업시간 연동(T8 9차 B): 화면 순수 함수·글 키 등록·「단축」을 휴일로 세지 않는 계산 + PGlite DB 시험 */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const hr = read('hr.html').replace(/\r\n/g, '\n'), texts = read('hub-texts.js'), payroll = read('payroll-reply.js');
const pkg = process.env.PGLITE_PACKAGE_ROOT || 'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';

const block = hr.match(/\/\* holiday-gbp:test-start \*\/[\s\S]*?\/\* holiday-gbp:test-end \*\//)?.[0];
const ctx = {};
vm.createContext(ctx);
vm.runInContext('function hubT(k,d,v){return v?String(d).replace(/\\{([a-z_]+)\\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):String(d);}' + block +
  ';this.toRow=holidayGbpFormToRow;this.label=holidayGbpLabel;this.kindLabel=holidayGbpKindLabel;this.err=holidayGbpErrText;this.act=holidayGbpActionLabel;this.res=holidayGbpResultLabel;this.saveKey=holidayGbpSaveErrKey;this.sent=holidayGbpSentText;this.live=holidayGbpSyncLive;', ctx);

test('입력 검증: 날짜·사유 필수, 단축은 시각 둘 필수·여는 시각이 더 빨라야 하고 휴진류는 시각을 비움', () => {
  const ok = { date: '2026-12-01', kind: '지정휴일', name: ' 학회 ', open: '09:00', close: '13:00', sync: true };
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.toRow(ok))), { row: { date: '2026-12-01', name: '학회', kind: '지정휴일', open_time: null, close_time: null, sync_gbp: true } });
  assert.equal(ctx.toRow({ ...ok, date: '' }).error, 'err_date');
  assert.equal(ctx.toRow({ ...ok, name: '  ' }).error, 'err_reason');
  const short = { ...ok, kind: '단축' };
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.toRow(short).row)), { date: '2026-12-01', name: '학회', kind: '단축', open_time: '09:00', close_time: '13:00', sync_gbp: true });
  assert.equal(ctx.toRow({ ...short, open: '' }).error, 'err_time');
  assert.equal(ctx.toRow({ ...short, close: '' }).error, 'err_time');
  assert.equal(ctx.toRow({ ...short, open: '13:00', close: '13:00' }).error, 'err_time');
  assert.equal(ctx.toRow({ ...short, open: '14:00', close: '13:00' }).error, 'err_time');
  assert.equal(ctx.toRow({ ...short, open: '09:00:00', close: '13:00:00' }).row.open_time, '09:00', 'DB의 HH:MM:SS도 HH:MM으로');
  assert.equal(ctx.toRow({ ...ok, kind: '공휴일', sync: false }).row.sync_gbp, false);
  assert.equal(ctx.toRow({ ...ok, kind: '엉터리' }).row.kind, '지정휴일', '모르는 종류는 휴진으로(DB 제약 위반 방지)');
});

test('공휴일 진료 방식(365치과): 평소=구글 안 보냄 · 단축=시각+보냄 · 휴진=시각 없음+보냄', () => {
  const base = { date: '2026-12-25', kind: '공휴일', name: '성탄절', open: '10:00', close: '14:00', sync: true };
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.toRow({ ...base, mode: 'normal' }).row)), { date: '2026-12-25', name: '성탄절', kind: '공휴일', open_time: null, close_time: null, sync_gbp: false });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.toRow({ ...base, mode: 'short' }).row)), { date: '2026-12-25', name: '성탄절', kind: '공휴일', open_time: '10:00', close_time: '14:00', sync_gbp: true });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.toRow({ ...base, mode: 'closed' }).row)), { date: '2026-12-25', name: '성탄절', kind: '공휴일', open_time: null, close_time: null, sync_gbp: true });
  assert.equal(ctx.toRow({ ...base, mode: 'short', open: '' }).error, 'err_time');
  assert.equal(ctx.toRow({ ...base, mode: 'short', open: '15:00' }).error, 'err_time');
  assert.equal(ctx.toRow({ ...base, mode: undefined }).row.sync_gbp, false, '모르는 방식은 평소 진료(안 보냄)');
  assert.equal(ctx.label({ name: '성탄절', kind: '공휴일', open_time: '10:00:00', close_time: '14:00:00' }), '성탄절 10:00~14:00');
  assert.equal(ctx.saveKey({ message: 'holiday_public_lead_only' }), 'err_public_lead');
  assert.match(ctx.err('err_gone'), /이미 바뀌었거나 지워진/);
});

test('표시 글: 종류·동작·결과 이름, 캘린더 단축 표시', () => {
  assert.equal(ctx.kindLabel('지정휴일'), '휴진');
  assert.equal(ctx.kindLabel('단축'), '단축 진료');
  assert.equal(ctx.kindLabel('공휴일'), '공휴일');
  assert.equal(ctx.label({ name: '학회', kind: '단축', open_time: '09:00:00', close_time: '13:00:00' }), '학회 09:00~13:00');
  assert.equal(ctx.label({ name: '학회', kind: '지정휴일' }), '학회');
  assert.equal(ctx.label({ name: '추석', kind: '공휴일', open_time: null, close_time: null }), '추석');
  assert.deepEqual(['set', 'clear', 'noop', 'error'].map(ctx.act), ['등록', '삭제', '변경 없음', '오류']);
  assert.deepEqual(['ok', 'failed', 'skipped'].map(ctx.res), ['성공', '실패', '건너뜀']);
  assert.match(ctx.err('err_save', 'boom'), /boom/);
});

test('화면에 쓰는 글은 전부 hub-texts.js에 같은 기본값으로 등록돼 원장이 고칠 수 있다', () => {
  const used = new Map();
  for (const m of hr.matchAll(/hubT\('(hgbp\.[a-z_]+)','((?:[^'\\]|\\.)*)'/g)) used.set(m[1], m[2]);
  const reg = new Map();
  for (const m of texts.matchAll(/add\('(hgbp\.[a-z_]+)',HG,'(?:[^'\\]|\\.)*','((?:[^'\\]|\\.)*)'/g)) reg.set(m[1], m[2]);
  assert.equal(reg.size, 113); // +1 = notice_dismiss_today(2026-12-29) // +3 = remind_dismiss_err·remind_banner_line·remind_banner_close(2026-12-28)
  assert.ok(used.size >= 30);
  for (const [k, d] of used) { assert.ok(reg.has(k), '미등록 키: ' + k); assert.equal(reg.get(k), d, '기본값 불일치: ' + k); }
  // 동작·결과 이름 등 화면 코드에서 간접으로 쓰는 키도 등록돼 있음
  for (const k of ['hgbp.act_set', 'hgbp.act_clear', 'hgbp.act_noop', 'hgbp.act_error', 'hgbp.res_ok', 'hgbp.res_failed', 'hgbp.res_skipped', 'hgbp.err_exists']) assert.ok(reg.has(k), k);
  assert.match(hr, /hubTextDefsHolidayGbp|hgbpBox/);
  assert.match(texts, /hubTextDefsHolidayGbp\(add\);/);
});

test('입력 권한(원장 11-25): 원장·실장·매니저·데스크 — 카드·저장·삭제 모두 canEditClinicHours 가드, 공휴일 행은 원장·실장만', () => {
  assert.match(hr, /async function renderHolidayGbpCard\(box\)\{\n  if\(!box\|\|!canEditClinicHours\(\)\)return;/);
  assert.match(hr, /async function saveHolidayGbp\(\)\{\n  if\(!canEditClinicHours\(\)\|\|HGBP_BUSY\)return;/);
  assert.match(hr, /async function deleteHolidayGbp\(date\)\{\n  if\(!canEditClinicHours\(\)\|\|HGBP_BUSY\)return;/);
  assert.ok(!/hbox\.id='hgbpBox';m\.appendChild\(hbox\)/.test(hr), '캘린더 아래에 입력 칸을 붙이지 않음(원장 11-28 「아래에 넣지말고」)');
  assert.match(hr, /\$\{typeof canEditClinicHours==='function'&&canEditClinicHours\(\)\?`<button class="mini" onclick="openHolidayGbpEditor\(\)">/, '입력 권한자에게만 캘린더 위 단추');
  assert.match(hr, /async function openHolidayGbpEditor\(\)\{\n  if\(!canEditClinicHours\(\)\)return;/);
  assert.match(hr, /const isLead=\(\)=>\['chief','owner'\]\.includes\(ME\.role\);/);
  assert.match(hr, /ME\.department=p\?\.dept\|\|'';ME\.jobGroup=p\?\.job_group\|\|'';/);
  const c = {};
  vm.createContext(c);
  vm.runInContext('var ME={};function isLead(){return ["chief","owner"].includes(ME.role);}' + block + ';this.pub=canEditPublicHolidays;this.can=canEditClinicHours;this.kinds=holidayGbpKindsForMe;this.rowOk=holidayGbpRowEditable;this.rowDel=holidayGbpRowDeletable;this.mode=holidayGbpPublicMode;this.setMe=m=>{ME=m;};', c);
  const can = me => { c.setMe(me); return c.can(); };
  assert.deepEqual([
    can({ role: 'owner' }), can({ role: 'chief' }), can({ role: 'manager' }),
    can({ role: 'staff', jobGroup: 'desk' }), can({ role: 'staff', department: '데스크' }),
    can({ role: 'staff', jobGroup: 'clinical_consult', department: '진료실' }), can({ role: 'deputy', jobGroup: 'desk' }), can({ role: 'staff' })
  ], [true, true, true, true, true, false, false, false]);
  c.setMe({ role: 'manager' });
  assert.deepEqual(Array.from(c.kinds()), ['지정휴일', '단축', '공휴일'], '원장 12-01: 어린이날 같은 공휴일 추가는 실장·매니저 몫');
  assert.equal(c.rowOk({ kind: '공휴일' }), true);
  assert.equal(c.rowDel({ kind: '공휴일' }), true, '매니저도 공휴일 삭제');
  assert.equal(c.rowDel({ kind: '단축' }), true);
  c.setMe({ role: 'staff', jobGroup: 'desk' });
  assert.deepEqual(Array.from(c.kinds()), ['지정휴일', '단축'], '데스크는 공휴일을 새로 넣지 않음');
  assert.equal(c.rowOk({ kind: '공휴일' }), true, '데스크도 공휴일의 진료 방식은 고침');
  assert.equal(c.rowDel({ kind: '공휴일' }), false, '공휴일 삭제는 원장·실장·매니저만');
  assert.deepEqual(['owner', 'chief', 'manager', 'staff'].map(role => { c.setMe({ role, jobGroup: 'desk' }); return c.pub(); }), [true, true, true, false]);
  c.setMe({ role: 'staff', jobGroup: 'clinical_consult' });
  assert.equal(c.rowOk({ kind: '단축' }), false);
  c.setMe({ role: 'chief' });
  assert.deepEqual(Array.from(c.kinds()), ['지정휴일', '단축', '공휴일']);
  assert.equal(c.rowOk({ kind: '공휴일' }), true);
  assert.equal(c.rowDel({ kind: '공휴일' }), true);
  assert.deepEqual([c.mode({ sync_gbp: false }), c.mode({ sync_gbp: true, open_time: '10:00:00', close_time: '14:00:00' }), c.mode({ sync_gbp: true })], ['normal', 'short', 'closed']);
  assert.match(hr, /const kindOpts=\(lockPublic\?\['공휴일'\]:holidayGbpKindsForMe\(\)\)\.map\(/);
  assert.match(hr, /const lockPublic=pub&&!canEditPublicHolidays\(\);/);
  assert.match(hr, /\$\{holidayGbpRowEditable\(h\)\?`<button class="mini" onclick="editHolidayGbp/);
});

test('월말 입력 알림: 매달 마지막 월요일~말일에만, 1건 이상 입력 시 자동 숨김, 0건 달 전 직원 공용 완료(DB RPC), 기본 비차단 상단 띠(끄면 팝업)(원장 12-28)', async () => {
  const src = ['holidayGbpRemindDue', 'holidayGbpNextMonthRange'].map(n => hr.match(new RegExp('function ' + n + '\\(day\\)\\{[\\s\\S]*?\\n\\}'))[0]).join('\n');
  const c = {};
  vm.createContext(c);
  vm.runInContext(src + ';this.due=holidayGbpRemindDue;this.next=holidayGbpNextMonthRange;', c);
  // 2026-11: 마지막 월요일 11-30 · 2026-12: 12-28 · 2027-02: 02-22 · 2026-08: 08-31(말일이 월요일)
  assert.deepEqual(['2026-11-29', '2026-11-30'].map(c.due), [false, true]);
  assert.deepEqual(['2026-12-27', '2026-12-28', '2026-12-31', '2027-01-01'].map(c.due), [false, true, true, false]);
  assert.deepEqual(['2027-02-21', '2027-02-22', '2027-02-28'].map(c.due), [false, true, true]);
  assert.deepEqual(['2026-08-30', '2026-08-31'].map(c.due), [false, true]);
  assert.equal(c.due('엉터리'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(c.next('2026-12-28'))), { month: 1, from: '2027-01-01', to: '2027-02-01' });
  assert.deepEqual(JSON.parse(JSON.stringify(c.next('2026-11-30'))), { month: 12, from: '2026-12-01', to: '2027-01-01' });
  const fn = hr.slice(hr.indexOf('async function maybeShowHolidayGbpReminder'), hr.indexOf('function holidayGbpRemindGo'));
  assert.match(fn, /if\(HGBP_REMIND_SHOWN\|\|!canEditClinicHours\(\)\)return;/);
  assert.match(fn, /hubSettingBoolean\('hgbp\.remind_on',true\)/);
  assert.match(fn, /hubSettingBoolean\('hgbp\.remind_banner_mode',true\)/);
  assert.match(fn, /sb\.from\('app_settings'\)\.select\('value'\)\.eq\('key','hgbp\.remind_done_ym'\)\.maybeSingle\(\)/);
  assert.match(fn, /if\(sharedDone===ym\)return;/);
  assert.match(fn, /if\(sharedFailed\)\{try\{if\(localStorage\.getItem\(skipKey\)==='1'\)return;\}catch\(e\)\{\}\}/);
  assert.match(fn, /if\(typeof count==='number'&&count>=1&&hubSettingBoolean\('hgbp\.remind_skip_entered',true\)\)return;/);
  assert.match(fn, /sb\.rpc\('hgbp_remind_mark_done',\{p_ym:ym\}\)/);
  assert.match(fn, /holidayGbpRemindDismiss\('\$\{esc\(ym\)\}'\)/);
  assert.match(fn, /holidayGbpRemindCloseBanner\(\)/);
  assert.match(fn, /hgbp\.remind_dismiss/);
  assert.match(fn, /hgbp\.remind_banner_line/);
  assert.match(fn, /hgbp\.remind_go/);
  assert.match(fn, /hgbp\.remind_later/);
  assert.match(fn, /mask\.className='mask hgbp-alert'/, '팝업 모드에서는 화면을 가리는 창');
  assert.match(fn, /HGBP_NOTICE_PENDING\|\|holidayGbpMaskOpen\('hgbpNoticeMask'\)/, '팝업 모드에서는 휴진 안내 창을 먼저');
  assert.match(fn, /await holidayGbpWaitIntro\(\)/, '첫 화면(3D)이 닫힌 뒤에 띄움(오래 머물러도 빠뜨리지 않음 · Astra B6)');
  assert.match(fn, /\.or\('kind\.neq\.공휴일,sync_gbp\.eq\.true'\)/, '평소 진료 공휴일은 세지 않음');
  assert.match(fn, /holidayGbpSyncLive\(\)\?hubT\('hgbp\.remind_body'[^\n]*:hubT\('hgbp\.remind_body_off'/, '연동이 꺼져 있으면 구글 반영을 약속하지 않음');
  assert.match(fn, /const remBusy=\(\)=>HGBP_NOTICE_PENDING\|\|holidayGbpMaskOpen\('hgbpNoticeMask'\)\|\|holidayGbpMaskOpen\('hgbpEditMask'\);/, '안내 창·입력 창이 열려 있으면 기다림(Sol 3차 B17)');
  assert.equal((fn.match(/if\(remBusy\(\)\)return;/g) || []).length, 2, '안내 창이 아직 열려 있으면 겹쳐 띄우지 않음(Astra B7) · 건수를 받은 뒤에도 다시 확인(Sol 3차 B17)');
  assert.ok(fn.indexOf('if(remBusy())return;\n    let mask=') > fn.indexOf('count=res.count'), '건수를 받은 뒤 창을 그리기 직전에 확인');
  assert.match(fn, /finally\{HGBP_REMIND_PENDING=false;\}/, '자동 숨김/배너/예외 후에도 대기 플래그 해제');
  assert.match(fn, /const day=holidayGbpSeoulToday\(\);/, '서울 날짜(Astra B5)');
  assert.match(hr, /id="hgbpRemindBanner" role="region" aria-label="월말 휴진·단축 진료 입력 안내"/);
  assert.match(hr, /#hgbpRemindBanner:empty\{display:none\}/);
  assert.match(hr, /#hgbpRemindBanner:not\(:empty\)\{[^}]*margin:10px auto 10px;/);
  assert.match(hr, /holidayGbpClearBannerForDate\(r\.row\);/);
  assert.match(hr, /function holidayGbpPropBlocked\(\)\{return HGBP_NOTICE_PENDING\|\|HGBP_REMIND_PENDING\|\|HGBP_URL_PENDING\|\|holidayGbpMaskOpen\('hgbpNoticeMask'\)\|\|holidayGbpMaskOpen\('hgbpRemindMask'\)\|\|holidayGbpMaskOpen\('hgbpEditMask'\);\}/);
  assert.match(hr, /function holidayGbpRemindGo\(\)\{if\(document\.getElementById\('hgbpRemindMask'\)\)hide\('hgbpRemindMask'\);openHolidayGbpEditor\(\);\}/, '창 안에서 바로 입력(배너 모드에서는 팝업 DOM 없을 수 있음)');
  assert.match(hr, /renderNav\(\);await render\(\);await refreshBadges\(\);[\s\S]{0,200}if\(typeof maybeShowHolidayGbpNotice==='function'\)maybeShowHolidayGbpNotice\(\);[^\n]*\n      if\(typeof maybeShowHolidayGbpReminder==='function'\)maybeShowHolidayGbpReminder\(\);/, '안내 창 먼저(대기 표시를 먼저 세움), 월말 알림은 그 뒤');
  assert.match(texts, /\{key:'hgbp\.remind_on',[^\n]*def:'true',kind:'bool'\}/);
  assert.match(texts, /\{key:'hgbp\.remind_skip_entered',[^\n]*def:'true',kind:'bool'\}/);
  assert.match(texts, /\{key:'hgbp\.remind_banner_mode',[^\n]*def:'true',kind:'bool'\}/);
  assert.match(texts, /add\('hgbp\.remind_dismiss',HG,/);
  const cRem = { calls: { day: '2026-12-28', count: 1, doneYm: null, doneErr: null, rpcErr: null, rpcCalls: [], settings: { 'hgbp.remind_on': true, 'hgbp.remind_skip_entered': true, 'hgbp.remind_banner_mode': true } }, store: {}, hidden: [], shown: [], opened: 0, statuses: [] };
  vm.createContext(cRem);
  const remRun = hr.slice(hr.indexOf('let HGBP_REMIND_SHOWN='), hr.indexOf('/* 구글 특별 영업시간 반영 제안'));
  const remHelpers = hr.slice(hr.indexOf('function holidayGbpRemindDue('), hr.indexOf('let HGBP_REMIND_SHOWN='));
  vm.runInContext(
    `function hubT(k,d,v){return v?String(d).replace(/\\{([a-z_]+)\\}/g,(m,n)=>String(v[n])):String(d);}
     function esc(s){return String(s);}
     function canEditClinicHours(){return true;}
     function canEditPublicHolidays(){return true;}
     function holidayGbpSyncLive(){return true;}
     function hubSettingBoolean(k,d){return calls.settings&&k in calls.settings?calls.settings[k]:d;}
     function holidayGbpSeoulToday(){return calls.day;}
     async function holidayGbpWaitIntro(){return true;}
     function holidayGbpMaskOpen(){return false;}
     function show(id){shown.push(id);}
     function hide(id){hidden.push(id);}
     function setStatus(s){statuses.push(s);}
     function openHolidayGbpEditor(){opened++;}
     var HGBP_NOTICE_PENDING=false;
     var localStorage={getItem:k=>Object.prototype.hasOwnProperty.call(store,k)?store[k]:null,setItem:(k,v)=>{store[k]=String(v);}};
     var sb={
       from:t=>t==='app_settings'
         ?({select:()=>({eq:()=>({maybeSingle:async()=>calls.doneErr?{data:null,error:calls.doneErr}:{data:calls.doneYm?{value:calls.doneYm}:null,error:null}})})})
         :({select:()=>({gte:()=>({lt:()=>({or:async()=>({count:calls.count,error:null})})})})}),
       rpc:async(name,args)=>{calls.rpcCalls.push({name,args});return calls.rpcErr?{data:null,error:calls.rpcErr}:{data:args.p_ym,error:null};}
     };
     var els={hgbpRemindBanner:{id:'hgbpRemindBanner',innerHTML:''},hgbpRemindMsg:{id:'hgbpRemindMsg',textContent:'',hidden:true}};
     var document={getElementById:id=>els[id]||null,querySelectorAll:()=>[],createElement:()=>({className:'',id:'',innerHTML:''}),body:{appendChild:el=>{els[el.id]=el;}}};
     ` + remHelpers + '\n' + remRun + ';this.run=maybeShowHolidayGbpReminder;this.dismiss=holidayGbpRemindDismiss;this.clearFor=holidayGbpClearBannerForDate;this.closeBanner=holidayGbpRemindCloseBanner;this.reset=()=>{HGBP_REMIND_SHOWN=false;HGBP_REMIND_PENDING=false;HGBP_REMIND_YM=null;HGBP_REMIND_BUSY=false;els.hgbpRemindBanner.innerHTML="";els.hgbpRemindMsg={id:"hgbpRemindMsg",textContent:"",hidden:true};delete els.hgbpRemindMask;shown.length=0;hidden.length=0;statuses.length=0;calls.rpcCalls.length=0;};this.pending=()=>HGBP_REMIND_PENDING;this.html=()=>els.hgbpRemindMask?els.hgbpRemindMask.innerHTML:"";this.banner=()=>els.hgbpRemindBanner.innerHTML;this.msg=()=>els.hgbpRemindMsg;',
    cRem
  );
  // 1) 1건 이상 입력 + skip_entered=true → 미노출 & HGBP_REMIND_PENDING=false
  await cRem.run();
  assert.deepEqual(Array.from(cRem.shown), []);
  assert.equal(cRem.banner(), '');
  assert.equal(cRem.pending(), false);
  // 2) 배너 모드(기본 true) + 0건 → 상단 띠 렌더링, 모달 안 뜸, HGBP_REMIND_PENDING=false
  cRem.reset(); cRem.calls.count = 0;
  await cRem.run();
  assert.deepEqual(Array.from(cRem.shown), []);
  assert.match(cRem.banner(), /1월 휴진·단축 진료 입력 — 지금 0건/);
  assert.match(cRem.banner(), /holidayGbpRemindDismiss\('2027-01'\)/);
  assert.equal(cRem.pending(), false);
  // 2b) 다음 달 일정 저장 → 새로고침 없이 배너 즉시 사라짐 (평소 진료 공휴일은 유지)
  cRem.clearFor({ date: '2027-01-01', kind: '공휴일', sync_gbp: false });
  assert.notEqual(cRem.banner(), '', '평소 진료 공휴일은 배너 유지');
  cRem.clearFor({ date: '2027-01-15', kind: '지정휴일', sync_gbp: true });
  assert.equal(cRem.banner(), '', '다음 달 휴진 저장 시 배너 즉시 사라짐');
  // 2c) 공용 완료 RPC 실패 시 배너 유지 + 에러 안내 (성공한 척 금지)
  cRem.reset(); cRem.calls.count = 0; cRem.calls.rpcErr = { message: 'not_allowed' };
  await cRem.run();
  await cRem.dismiss('2027-01');
  assert.equal(cRem.calls.rpcCalls.length, 1);
  assert.equal(cRem.calls.rpcCalls[0].name, 'hgbp_remind_mark_done');
  assert.notEqual(cRem.banner(), '', 'RPC 실패 시 배너 유지');
  assert.equal(cRem.store['hgbp_remind_skip_2027-01'], undefined, 'RPC 실패 시 localStorage 미기록');
  assert.equal(cRem.msg().hidden, false);
  assert.match(cRem.msg().textContent, /not_allowed/);
  // 2d) 공용 완료 RPC 성공 시 localStorage 동기화 + 배너 닫힘 + 다른 기기(app_settings)에서도 숨김
  cRem.calls.rpcErr = null;
  await cRem.dismiss('2027-01');
  assert.equal(cRem.store['hgbp_remind_skip_2027-01'], '1');
  assert.equal(cRem.banner(), '');
  assert.deepEqual(Array.from(cRem.hidden), [], '배너 모드(팝업 DOM 없음)에서는 hide()를 부르지 않음');
  cRem.reset(); cRem.calls.doneYm = '2027-01'; delete cRem.store['hgbp_remind_skip_2027-01'];
  await cRem.run();
  assert.equal(cRem.banner(), '', '다른 기기에서도 app_settings로 즉시 숨김');
  // 2e) DB 조회 오류 시 localStorage 폴백 동작
  cRem.reset(); cRem.calls.doneYm = null; cRem.calls.doneErr = { message: 'offline' }; cRem.store['hgbp_remind_skip_2027-01'] = '1';
  await cRem.run();
  assert.equal(cRem.banner(), '', 'DB 오류 시 localStorage 폴백 숨김');
  // 2f) DB 정상(행 없음=clear_done)이면 기존 localStorage가 있어도 다시 노출
  cRem.reset(); cRem.calls.doneErr = null; cRem.calls.doneYm = null; cRem.store['hgbp_remind_skip_2027-01'] = '1';
  await cRem.run();
  assert.match(cRem.banner(), /1월 휴진·단축 진료 입력/);
  // 3) 팝업 모드(remind_banner_mode=false) + 1건 이상 + skip_entered=false → 기존 모달 유지
  cRem.reset(); cRem.calls.count = 1; cRem.calls.settings['hgbp.remind_banner_mode'] = false; cRem.calls.settings['hgbp.remind_skip_entered'] = false;
  await cRem.run();
  assert.deepEqual(Array.from(cRem.shown), ['hgbpRemindMask']);
  assert.doesNotMatch(cRem.html(), /holidayGbpRemindDismiss/);
  // 4) 다음 달(2027-01-25, 대상 2027-02)로 넘어가면 월 키가 달라져 자동 재활성화
  cRem.reset(); cRem.calls.count = 0; cRem.calls.day = '2027-01-25'; cRem.calls.doneYm = '2027-01'; cRem.calls.settings['hgbp.remind_banner_mode'] = true; cRem.calls.settings['hgbp.remind_skip_entered'] = true;
  await cRem.run();
  assert.match(cRem.banner(), /holidayGbpRemindDismiss\('2027-02'\)/);
});

test('수정·삭제가 0행이면 「저장됨」이 아니라 다시 불러오고 알림(Sol 사후 B5)', () => {
  const save = hr.slice(hr.indexOf('async function saveHolidayGbp'), hr.indexOf('async function deleteHolidayGbp'));
  assert.match(save, /\.update\(r\.row\)\.eq\('date',editDate\)\.select\('date'\)/);
  assert.match(save, /if\(editDate&&!\(data&&data\.length\)\)\{[^\n]*holidayGbpErrText\('err_gone'\)/);
  const del = hr.slice(hr.indexOf('async function deleteHolidayGbp'), hr.indexOf('async function deleteHolidayGbp') + 1200);
  assert.match(del, /\.delete\(\)\.eq\('date',date\)\.select\('date'\)/);
  assert.match(del, /if\(!\(data&&data\.length\)\)\{[^\n]*holidayGbpErrText\('err_gone'\)/);
});

test('Sol 2차 고침: 보낼 값 표시 · 공휴일 체크칸 숨김 · 취소 중 저장 · 근태 업로드 날짜 순서 · 카드 이동', () => {
  assert.equal(ctx.sent({ closed: true }), '보낼 값: 휴무');
  assert.equal(ctx.sent({ open_time: '10:00', close_time: '14:00:00' }), '보낼 값: 10:00~14:00');
  assert.equal(ctx.sent({ openTime: { hours: 9, minutes: 30 }, closeTime: { hours: 13 } }), '보낼 값: 09:30~13:00');
  assert.equal(ctx.sent('{"closed":true}'), '보낼 값: 휴무');
  assert.equal(ctx.sent(null), '');
  assert.equal(ctx.sent({ x: 1 }), '{"x":1}');
  assert.match(hr, /\.hgbp-form \[hidden\]\{display:none!important\}/);
  assert.match(hr, /select\('id,holiday_date,action,sent_value,result,error,created_at'\)/);
  const save = hr.slice(hr.indexOf('async function saveHolidayGbp'), hr.indexOf('async function deleteHolidayGbp'));
  assert.match(save, /const form=document\.querySelector\('#hgbpCard \.hgbp-form'\);if\(!form\|\|String\(HGBP_GEN\)!==form\.dataset\.gen\)return;/, '새 폼이 그려지기 전엔 저장 안 함(Sol 3차 B1)');
  assert.match(save, /const gen=HGBP_GEN,editDate=form\.dataset\.edit\|\|null;/, '고칠 날짜는 화면에 보이는 폼에서');
  assert.match(save, /const ok=!error&&\(!editDate\|\|!!\(data&&data\.length\)\);/, '성공 여부를 먼저 정함(0행은 실패)');
  assert.match(save, /if\(gen!==HGBP_GEN\)\{holidayGbpLateResult\(ok,editDate\|\|r\.row\.date,error\);return;\}/, '늦게 온 응답은 새 편집 폼을 건드리지 않고 결과만 알림');
  const late = hr.match(/function holidayGbpLateResult\(ok,date,error\)\{[\s\S]*?\n\}/)[0];
  const c2 = { calls: [], msg: { textContent: '' } };
  vm.createContext(c2);
  vm.runInContext('function hubT(k,d,v){return v?String(d).replace(/\\{([a-z_]+)\\}/g,(m,n)=>String(v[n])):String(d);}' + block + ';function setStatus(s){calls.push(s);}function $(){return msg;}' + late + ';this.late=holidayGbpLateResult;', c2);
  c2.late(false, '2027-01-01', null);
  assert.deepEqual(Array.from(c2.calls), ['error']);
  assert.match(c2.msg.textContent, /^2027-01-01 · 이미 바뀌었거나 지워진/);
  c2.late(true, '2027-01-02', null);
  assert.equal(c2.calls[1], 'saved');
  assert.match(hr, /<div class="hgbp-form" data-edit="\$\{ed\?esc\(ed\.date\):''\}" data-gen="\$\{gen\}">/);
  assert.match(hr, /const gen=\+\+HGBP_GEN;\{const b0=box\.querySelector&&box\.querySelector\('#hgbpSaveBtn'\);if\(b0\)b0\.disabled=true;\}/);
  assert.match(hr, /if\(box\.isConnected===false\|\|gen!==HGBP_GEN\)return;/);
  const del = hr.slice(hr.indexOf('async function deleteHolidayGbp'), hr.indexOf('async function deleteHolidayGbp') + 1500);
  assert.match(del, /const gen=HGBP_GEN;[^\n]*\n  if\(gen!==HGBP_GEN\)\{holidayGbpLateResult\(!error&&!!\(data&&data\.length\),date,error\);return;\}/);
  assert.match(hr, /function leaveEditError\(error\)\{const message=String\(error\?\.message\|\|''\);if\(message\.includes\('leave_days_stale'\)\)return hubT\('hgbp\.err_leave_days_stale'/, '승인 연차 「날짜 바꾸기」도 안내(Sol 4차 B3)');
  assert.match(hr, /String\(error\.message\|\|''\)\.includes\('leave_days_stale'\)\?hubT\('hgbp\.err_leave_days_stale'/, '연차 일수 재계산 안내');
  assert.match(save, /if\(editDate&&!\(data&&data\.length\)\)/);
  assert.ok(!/if\(HGBP_EDIT&&!\(data/.test(save), '응답 판정에 바뀔 수 있는 HGBP_EDIT를 쓰지 않음');
  assert.match(hr, /is_holiday:holi\.has\(r\.ds\)\};\}\)\.sort\(\(a,b\)=>a\.work_date<b\.work_date\?-1:a\.work_date>b\.work_date\?1:0\);/);
  assert.match(hr, /HGBP_EDIT=null;setStatus\('saved'\);render\(\);renderHolidayGbpCard\(\$\('#hgbpBox'\)\);/, '저장 뒤 창 안의 목록도 다시 그림');
  const fixc = read('db/holiday_fix_20261125c.sql');
  assert.match(fixc, /where y\.d is not null order by y\.d\n  loop\n    perform pg_advisory_xact_lock/);
  assert.match(texts, /\{key:'gbp\.sync_live',[^\n]*미리보기/);
});

test('연동 주기 문구: 매일이 아니라 승인할 때(원장 11-25 「매일 아님」 → 12-05 「휴진 입력되면 제안 → 승인하면 돈다」 · 매월 1일 자동은 끔)', () => {
  const sec = texts.slice(texts.indexOf('function hubTextDefsHolidayGbp'), texts.indexOf('function hubTextDefs()'));
  assert.ok(!/매일/.test(sec), 'hgbp 글에 「매일」이 남지 않음');
  assert.ok(!/매월 1일/.test(sec), '월초 자동 반영을 약속하는 글이 남지 않음(12-05 끔)');
  assert.match(sec, /승인하면/);
  assert.ok(!/매일/.test(hr.slice(hr.indexOf('async function renderHolidayGbpCard'), hr.indexOf('function moreHolidayGbp'))));
  assert.ok(!/매일 1회|매일 `gbp_special_hours_due/.test(read('docs/gbp-special-hours-contract.md')));
});

test('「단축」은 쉬는 날이 아님: 연차 일수·휴일근무 표시·노무사 회신 공휴일 집합에서 뺀다', () => {
  assert.match(hr, /async function computeLeaveDays[\s\S]*?holiSet=new Set\(\(await sb\.from\('holidays'\)\.select\('date,kind'\)\)\.data\?\.filter\(h=>h\.kind!=='단축'\)/);
  assert.match(hr, /const holi=new Set\(\(await sb\.from\('holidays'\)\.select\('date,kind'\)\)\.data\?\.filter\(h=>h\.kind!=='단축'\)/);
  assert.match(payroll, /select\('date,name,kind'\)\.gte\('date',start\)\.lt\('date',next\)/);
  assert.match(payroll, /\(results\[3\]\.data\|\|\[\]\)\.filter\(r=>r\.kind!=='단축'\)\.map\(r=>r\.date\)/);
  // 캘린더 날짜 색(빨간 날)은 휴진·공휴일일 때만
  assert.match(hr, /const dCls=info\.holidays\.some\(h=>h\.kind!=='단축'\)\?'hol':/);
  assert.match(hr, /holiday:h\.kind!=='단축'/);
});

test('캐시 방지 버전: 바뀐 payroll-reply.js는 새 쿼리 버전으로, 달력·첫 화면은 새 칸이 없어도 옛 칸으로 다시 읽음', () => {
  const v = hr.match(/<script src="payroll-reply\.js\?v=(\d+)"><\/script>/)?.[1];
  assert.ok(v && Number(v) > 2026101110, 'payroll-reply.js 버전을 올려야 함: ' + v);
  assert.equal((hr.match(/holidayRead\('date,name,kind,open_time,close_time'\)\.then\(r=>r\.error\?holidayRead\('date,name,kind'\):r\)/g) || []).length, 2, '달력·첫 화면 둘 다 새 칸 읽기 실패 시 옛 칸으로 재시도');
  assert.ok(!/sb\.from\('holidays'\)\.select\('date,name,kind,open_time,close_time'\)/.test(hr), '새 칸을 직접 고르는 읽기는 카드(실장·원장)뿐');
});

test('DB 초안: 마이그레이션·롤백·시드가 짝으로 있고 서비스 롤만 기록을 쓴다', () => {
  const sql = read('db/holiday_gbp_sync.sql'), rb = read('db/holiday_gbp_sync_rollback.sql'), seed = read('db/holidays_2027_public_seed.sql');
  assert.match(sql, /grant execute on function public\.gbp_special_hours_log_write\([^)]*\) to service_role;/);
  assert.match(sql, /revoke all on function public\.gbp_special_hours_log_write\([^)]*\) from public, anon, authenticated;/);
  assert.match(sql, /using \(public\.my_role\(\) in \('chief','owner'\)\)/);
  assert.match(sql, /create policy employee_hub_access_gate on public\.gbp_special_hours_sync_log\s+as restrictive for all to authenticated\s+using \(public\.employee_hub_access_allowed\(\)\)/);
  assert.ok(!/_install_employee_hub_access_gate/.test(sql.replace(/--[^\n]*/g, '')), '없어진 도우미 함수에 기대지 않음');
  assert.match(sql, /if fresh then\s+update public\.holidays set sync_gbp=false/);
  assert.match(read('db/holidays_2027_public_seed_rollback.sql'), /sync_gbp=false and updated_by is null/);
  for (const f of ['db/leave_edit_records.sql', 'db/under_year_monthly_leave_20261003.sql']) assert.match(read(f), /h\.date=d::date and h\.kind is distinct from '단축'\)/, f);
  assert.match(sql, /h\.kind is distinct from ''단축''/);
  assert.match(rb, /drop table if exists public\.gbp_special_hours_sync_log/);
  assert.ok(!/insert into public\.holidays[^;]*,true/i.test(seed), '시드는 구글 전송을 켜지 않음');
  assert.equal((seed.match(/\('2027-\d\d-\d\d'/g) || []).length, 24);
});

test('PGlite: 단축 일수 계산·제약·RLS·기록 권한·2027 시드·롤백', { skip: !fs.existsSync(path.join(pkg, 'dist/index.js')) && 'PGLITE_PACKAGE_ROOT 없음' }, () => {
  const log = execFileSync(process.execPath, ['tests/sql/pglite-holiday-gbp-sync.mjs'], { cwd: root, env: { ...process.env, PGLITE_PACKAGE_ROOT: pkg }, encoding: 'utf8', timeout: 120000 });
  assert.match(log, /PGLITE_HOLIDAY_GBP_SYNC_PASS/);
  assert.equal((log.match(/PGLITE_HOLIDAY_GBP_SCENARIO_PASS/g) || []).length, 15, 'B1·B2·B4·E1·F1·F2·F3·F4·F5·F6·G1·H1·I1·I2·I3 시나리오 15개 통과');
});

test('PGlite: 월말 0건 달 전 직원 공용 완료 RPC(4역할+비권한+형식검증+clear_done+롤백)', { skip: !fs.existsSync(path.join(pkg, 'dist/index.js')) && 'PGLITE_PACKAGE_ROOT 없음' }, () => {
  const log = execFileSync(process.execPath, ['tests/sql/pglite-hgbp-remind-done.mjs'], { cwd: root, env: { ...process.env, PGLITE_PACKAGE_ROOT: pkg }, encoding: 'utf8', timeout: 120000 });
  assert.match(log, /PGLITE_HGBP_REMIND_DONE_PASS/);
});

test('구글 반영 제안(원장 12-05 노션 1204-01 · Sol 1차 고침): DB 미리보기 그대로 한 줄 · 지문으로 승인 · 창 순서 · 불러오기 실패 · 설정', () => {
  // 날짜 한 줄: DB가 준 items 그대로(휴진 · 단축 시각 · 지움) · 엉터리 날짜는 빈 글
  const c = {};
  vm.createContext(c);
  vm.runInContext('function hubT(k,d,v){return v?String(d).replace(/\\{([a-z_]+)\\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):String(d);}' + block + ';this.line=holidayGbpPropItemLine;this.perr=holidayGbpPropErrText;', c);
  assert.equal(c.line({ date: '2026-12-25', action: 'set', value: { closed: true }, name: '성탄 휴진' }), '2026년 12월 25일(금) 휴진 — 성탄 휴진');
  assert.equal(c.line({ date: '2026-12-26', action: 'set', value: { open_time: '10:00', close_time: '14:00' }, name: '학회' }), '2026년 12월 26일(토) 단축 진료 10:00~14:00 — 학회');
  assert.equal(c.line({ date: '2026-12-27', action: 'clear', expect: [{ closed: true }] }), '2026년 12월 27일(일) 평소대로 진료(구글 특별 영업시간 지움)');
  assert.notEqual(c.line({ date: '2027-01-01', action: 'set', value: { closed: true }, name: '신정' }), c.line({ date: '2038-01-01', action: 'set', value: { closed: true }, name: '신정' }), '연도가 다르면 다른 줄(Sol 2차 B11)');
  assert.equal(c.line({ date: '엉터리', action: 'set', value: {} }), '');
  assert.equal(c.line(null), '');
  assert.match(c.perr({ message: 'gbp_proposal_gone' }), /이미 다른 사람/);
  assert.match(c.perr({ message: 'gbp_proposal_forbidden' }), /원장·실장·매니저/);
  assert.match(c.perr({ message: 'gbp_proposal_changed' }), /새 내용으로 다시 불러왔습니다/);
  assert.match(c.perr({ message: 'gbp_sync_off' }), /구글 자동 연동 켬/);
  assert.match(c.perr({ message: 'gbp_sync_busy' }), /앞선 구글 반영이 아직 끝나지 않았습니다/);
  assert.match(c.perr({ message: 'boom' }), /처리하지 못했습니다: boom/);
  // 화면은 휴진표를 다시 읽어 계산하지 않음 — 미리보기(gbp_sync_preview)만
  const all = hr.slice(hr.indexOf('function holidayGbpPropBannerHtml'), hr.indexOf('/* ── 온보딩 ── */'));
  assert.ok(!/from\('holidays'\)/.test(all), '제안 창은 holidays 를 직접 읽지 않음(Sol 1차 B3)');
  assert.ok(!/MAX|prop_more/.test(all), '날짜를 10개로 자르지 않음');
  assert.match(all, /sb\.rpc\('gbp_sync_preview'\)/);
  // 저절로 뜨는 창: 입력할 수 있는 사람 · 제안 창 켬 · 연동 켬 · 바꿀 것이 있을 때만 · 첫 화면 뒤 · 안내·월말·?open=hgbp 입력 창 뒤
  const fn = hr.slice(hr.indexOf('async function maybeShowHolidayGbpProposal'), hr.indexOf('async function holidayGbpShowProposal'));
  assert.match(fn, /HGBP_PROP_SHOWN\|\|!canEditClinicHours\(\)/);
  assert.match(fn, /hubSettingBoolean\('gbp\.propose_on',true\)\|\|!holidayGbpSyncLive\(\)/);
  assert.match(fn, /const ready=pv=>!!\(pv&&pv\.items\.length&&!pv\.busy\);/, '바꿀 것이 있고 앞선 반영이 끝났을 때만');
  assert.equal((fn.match(/if\(f\.error\|\|!ready\(f\.pv\)\)return;/g) || []).length, 2, '처음과 띄우기 직전 두 번 확인 — 그사이 처리됐으면 안 띄움(Sol 2차 N4)');
  assert.match(fn, /if\(holidayGbpPropBlocked\(\)\)continue;/, '받는 사이 다른 창이 열렸으면 다시 기다림(Sol 2차 B10)');
  assert.match(fn, /continue;[^\n]*\n      if\(!canEditClinicHours\(\)\|\|!hubSettingBoolean\('gbp\.propose_on',true\)\|\|!holidayGbpSyncLive\(\)\)return;[^\n]*\n      if\(HGBP_PROP_SHOWN\)return;/, '받는 사이 설정을 껐으면 안 띄움(Sol 3차 N6)');
  assert.match(fn, /HGBP_PROP_SHOWN=true;\n      holidayGbpPropRender\(\{pv:f\.pv\}\);return;/);
  assert.match(fn, /await holidayGbpWaitIntro\(\)/);
  assert.match(fn, /holidayGbpPropBlocked\(\)/);
  assert.match(hr, /function holidayGbpPropBlocked\(\)\{return HGBP_NOTICE_PENDING\|\|HGBP_REMIND_PENDING\|\|HGBP_URL_PENDING\|\|holidayGbpMaskOpen\('hgbpNoticeMask'\)\|\|holidayGbpMaskOpen\('hgbpRemindMask'\)\|\|holidayGbpMaskOpen\('hgbpEditMask'\);\}/, '안내·월말·입력 창이 먼저(Sol 1차 B4)');
  // ?open=hgbp: 첫 await 전에 표시를 세우고 끝나면 내림
  const url = hr.slice(hr.indexOf('async function holidayGbpOpenFromUrl'), hr.indexOf('/* 서울 기준 오늘'));
  assert.match(url, /!canEditClinicHours\(\)\)return;\n    HGBP_URL_PENDING=true;\n    if\(!\(await holidayGbpWaitIntro\(\)\)\)return;/);
  assert.match(url, /finally\{HGBP_URL_PENDING=false;\}/);
  assert.match(url, /if\(!holidayGbpMaskOpen\('hgbpEditMask'\)\)await openHolidayGbpEditor\(\);/, '이미 열린 입력 창은 다시 그리지 않음(Sol 4차 B20)');
  assert.match(read('db/gbp_sync_proposals_20261205.sql'), /p\.status = 'running'\)\n     and coalesce\(\(select s\.value from public\.app_settings s where s\.key='gbp\.sync_live'\), 'false'\) = 'true'/, 'alive 는 스위치도 봄(Sol 4차 B21)');
  assert.match(url, /HGBP_NOTICE_PENDING\|\|HGBP_REMIND_PENDING\|\|holidayGbpMaskOpen\('hgbpNoticeMask'\)\|\|holidayGbpMaskOpen\('hgbpRemindMask'\)\);i\+\+\)/, '바로가기는 휴진 안내·월말 알림 뒤(Sol 2차 B10)');
  // 그리기: 화면을 가린 창 · 맨 뒤로 옮김 · 불러오기 실패면 승인 단추 없이 다시 불러오기 · 연동 꺼짐이면 승인 단추 막힘 · 바꿀 것 없으면 정리
  const rd = hr.slice(hr.indexOf('function holidayGbpPropRender'), hr.indexOf('async function holidayGbpPropDecide'));
  assert.match(rd, /mask\.className='mask hgbp-alert'/);
  assert.match(rd, /document\.body\.appendChild\(mask\);/);
  assert.match(rd, /HGBP_PROP_PV=pv\?\{uid:pv\.uid,sig:pv\.sig\}:null;/);
  const errBranch = rd.slice(rd.indexOf('if(st&&st.error){'), rd.indexOf('}else if(!pv){'));
  assert.match(errBranch, /hgbp\.prop_load_err/);
  assert.match(errBranch, /onclick="holidayGbpShowProposal\(\)"/);
  assert.ok(!/holidayGbpPropDecide/.test(errBranch), '불러오기 실패 때 승인 단추 없음');
  assert.match(rd, /onclick="holidayGbpPropDecide\('approve'\)"\$\{live&&!busy\?'':' disabled'\}/);
  assert.match(rd, /onclick="holidayGbpPropDecide\('dismiss'\)"\$\{off\}/, '앞선 반영 중이면 반영 안 함도 막힘');
  assert.match(rd, /busy=!!\(pv&&pv\.busy\),off=busy\?' disabled':''/);
  assert.match(rd, /busy\?`<div class="cal-error"[^`]*hgbp\.prop_busy/);
  assert.match(rd, /live\?hubT\('hgbp\.prop_body'[^\n]*:hubT\('hgbp\.prop_body_off'/, '연동이 꺼져 있으면 구글 반영을 약속하지 않음');
  assert.match(rd, /hgbp\.prop_nothing[\s\S]*?holidayGbpPropDecide\('approve'\)"\$\{off\}>\$\{esc\(hubT\('hgbp\.prop_tidy'/);
  assert.match(rd, /class="hgbp-notice-list hgbp-prop-list"/);
  assert.match(hr, /\.hgbp-prop-list\{max-height:50vh;overflow:auto\}/);
  // 월말 알림은 팝업 모드에서만 대기 표시를 세우고 끝나면 내림(배너 모드는 비차단)
  const rem = hr.slice(hr.indexOf('async function maybeShowHolidayGbpReminder'), hr.indexOf('function holidayGbpRemindGo'));
  assert.match(rem, /if\(!holidayGbpRemindDue\(day\)\)return;\n    const r=holidayGbpNextMonthRange\(day\),ym=r\.from\.slice\(0,7\),skipKey='hgbp_remind_skip_'\+ym;/);
  assert.match(rem, /if\(!bannerMode\)HGBP_REMIND_PENDING=true;/);
  assert.match(rem, /finally\{HGBP_REMIND_PENDING=false;\}/);
  // 승인: 창에 보인 uid·지문으로만 · 반영 안 함은 한 번 더 물음 · 바뀌면 새 내용으로 다시 그림 · 처리하면 단추 잠금 · 입력 창이 열려 있으면 다시 그림
  const dec = hr.slice(hr.indexOf('async function holidayGbpPropDecide'), hr.indexOf('/* ── 온보딩 ── */'));
  assert.match(dec, /sb\.rpc\('gbp_sync_decide',\{p_uid:pv\.uid,p_sig:pv\.sig,p_decision:decision\}\)/);
  assert.match(dec, /decision==='dismiss'&&!confirm\(hubT\('hgbp\.prop_dismiss_confirm'/);
  assert.match(dec, /if\(es\.includes\('gbp_proposal_changed'\)\|\|es\.includes\('gbp_sync_busy'\)\)\{/);
  assert.match(dec, /if\(f\.error\)\{holidayGbpPropRender\(\{error:f\.error\}\);setStatus\('error'\);return;\}/, '다시 받기 실패면 「불러오지 못함」 하나만(Sol 2차 N4)');
  assert.match(dec, /holidayGbpPropErrText\(es\.includes\('gbp_sync_busy'\)&&!f\.pv\.busy\?\{message:'gbp_proposal_changed'\}:error\)/, '앞선 반영이 끝났으면 「바뀜」 안내(Sol 3차 N6)');
  assert.match(dec, /String\(data\)==='done'\?hubT\('hgbp\.prop_done_nothing'/);
  assert.match(dec, /button\[data-prop\]'\)\.forEach\(b=>\{b\.disabled=true;\}\)/);
  assert.match(dec, /holidayGbpMaskOpen\('hgbpEditMask'\)\)\{await renderHolidayGbpCard/);
  // 입력 카드: 대기면 「검토하기」(창을 엶 · 바로 승인하지 않음) · 가장 최근 처리가 승인됨·반영 중·실패면 안내 · 표가 없어도 카드는 그대로
  const card = hr.slice(hr.indexOf('async function renderHolidayGbpCard'), hr.indexOf('function moreHolidayGbp'));
  assert.match(card, /Promise\.resolve\(sb\.from\('gbp_sync_proposals'\)\.select\('uid,status,result_note'\)\.in\('status',\['pending','approved','running','failed','done'\]\)[^\n]*\.catch\(e=>\(\{data:null,error:e\}\)\)/);
  assert.match(card, /\$\{holidayGbpPropBannerHtml\(props\)\}/);
  const c2 = {};
  vm.createContext(c2);
  vm.runInContext('function hubT(k,d,v){return v?String(d).replace(/\\{([a-z_]+)\\}/g,(m,n)=>String(v[n])):String(d);}function esc(s){return String(s);}' + hr.match(/function holidayGbpPropBannerHtml\(props\)\{[\s\S]*?\n\}/)[0] + ';this.banner=holidayGbpPropBannerHtml;', c2);
  assert.equal(c2.banner([]), '');
  assert.equal(c2.banner([{ status: 'done' }]), '', '끝난 제안은 안내 안 함');
  const b = c2.banner([{ status: 'pending' }, { status: 'running' }]);
  assert.match(b, /기다리는 중/);
  assert.match(b, /onclick="holidayGbpShowProposal\(\)">검토하기/);
  assert.ok(!/holidayGbpPropDecide/.test(b), '배너에서 바로 승인하지 않음(창에서 내용을 보고)');
  assert.match(b, /구글에 반영하는 중/);
  assert.match(c2.banner([{ status: 'approved' }]), /최대 10분/);
  assert.match(c2.banner([{ status: 'failed', result_note: '시간 초과' }, { status: 'done' }]), /실패했습니다: 시간 초과/);
  assert.equal(c2.banner([{ status: 'done' }, { status: 'failed', result_note: 'x' }]), '', '실패 뒤에 성공했으면 안내 안 함');
  // 시작 순서: 안내 → 월말 → ?open=hgbp → 제안
  assert.match(hr, /holidayGbpOpenFromUrl\(\);[^\n]*\n      if\(typeof maybeShowHolidayGbpProposal==='function'\)maybeShowHolidayGbpProposal\(\);/);
  // 설정: 제안 창 켬(기본) · 승인하는 사람(기본 원장·실장·매니저) — DB 기본값과 같음
  assert.match(texts, /\{key:'gbp\.propose_on',[^\n]*def:'true',kind:'bool'\}/);
  assert.match(texts, /\{key:'gbp\.approvers',[^\n]*def:'owner,chief,manager',kind:'enum'/);
  const sql = read('db/gbp_sync_proposals_20261205.sql');
  assert.match(sql, /\('gbp\.propose_on','true'\), \('gbp\.approvers','owner,chief,manager'\)/);
  assert.match(sql, /'owner,chief,manager'\), ' ', ''\), ','\)/, 'DB 기본 승인자도 같음');
  assert.match(sql, /if not p_ok then[^\n]*\n\s*ds := array\(select d from unnest\(ds\) d where d >= \(now\(\) at time zone 'Asia\/Seoul'\)::date order by d\);[\s\S]*?insert into public\.gbp_sync_proposals\(status, dates\) values \('pending', ds\)/, '실패한 날짜는 대기 제안으로 되돌림');
  for (const fnName of ['gbp_sync_next()', 'gbp_sync_finish(uuid, boolean, text)', 'gbp_sync_alive(uuid)']) {
    assert.match(sql, new RegExp('revoke all on function public\\.' + fnName.replace(/[()]/g, '\\$&') + ' from public, anon, authenticated;'), fnName + ' 직원 실행 불가');
    assert.match(sql, new RegExp('grant execute on function public\\.' + fnName.replace(/[()]/g, '\\$&') + ' to service_role;'), fnName + ' T2(service_role)만');
  }
  for (const fnName of ['gbp_sync_preview()', 'gbp_sync_decide(uuid, text, text)']) {
    assert.match(sql, new RegExp('revoke all on function public\\.' + fnName.replace(/[()]/g, '\\$&') + ' from public, anon;'), fnName + ' 익명 불가');
    assert.match(sql, new RegExp('grant execute on function public\\.' + fnName.replace(/[()]/g, '\\$&') + ' to authenticated;'), fnName + ' 로그인한 사람(함수 안에서 승인자 확인)');
  }
  // 되돌리기 짝: 새 함수 모두 지움 · 기존 롤백은 제안 표가 있으면 거절 · 복원은 제안을 만들지 않음
  const rb = read('db/gbp_sync_proposals_20261205_rollback.sql');
  for (const f of ['gbp_sync_preview()', 'gbp_sync_busy()', 'gbp_sync_decide(uuid, text, text)', 'gbp_sync_items(date[])', 'gbp_sync_key(jsonb)', 'gbp_sync_value(jsonb)', 'gbp_sync_next()', 'gbp_sync_finish(uuid, boolean, text)', 'gbp_sync_finish(bigint, boolean, text)', 'gbp_sync_alive(uuid)', 'gbp_sync_norm(jsonb)']) assert.ok(rb.includes('drop function if exists public.' + f + ';'), f);
  assert.match(rb, /begin;\n\ndo \$guard\$[\s\S]*?status = 'running'\) then\n\s*raise exception 'gbp_proposal_running'/, '반영 중 작업이 있으면 롤백 거절(Sol 3차 B14)');
  assert.ok(!/gbp\.sync_live/.test(rb.replace(/^--.*$/gm, '')), '제안 롤백은 스위치를 건드리지 않음');
  assert.match(sql, /revoke all on function public\.gbp_sync_norm\(jsonb\) from public, anon, authenticated;/);
  assert.match(sql, /where p\.started_at is not null and it->>'date' = d::text and it->>'action' = 'set'/, 'T2가 받아 간 제안의 set 도 지움 근거(Sol 3차 B13)');
  assert.match(sql, /revoke all on function public\.gbp_sync_busy\(\) from public, anon, authenticated;/);
  assert.match(read('db/holiday_gbp_sync_rollback.sql'), /to_regclass\('public\.gbp_sync_proposals'\) is not null then\s+raise exception 'gbp_proposals_rollback_first'/);
  assert.match(read('db/holiday_gbp_sync_restore.sql'), /begin;\nselect set_config\('hub\.gbp_propose_skip', 'on', true\);/);
});

test('B1·B2 오류 코드는 화면 글로 바뀐다(저장·삭제 둘 다)', () => {
  assert.equal(ctx.saveKey({ message: 'holiday_conflicts_leave', code: 'P0001' }), 'err_leave_conflict');
  assert.equal(ctx.saveKey({ message: 'holiday_month_closed' }), 'err_month_closed');
  assert.equal(ctx.saveKey({ code: '23505', message: 'duplicate key' }), 'err_exists');
  assert.equal(ctx.saveKey({ message: 'boom' }), 'err_save');
  assert.equal(ctx.saveKey(null), 'err_save');
  assert.match(ctx.err('err_leave_conflict'), /날짜 바꾸기/);
  assert.match(ctx.err('err_month_closed'), /확정/);
  assert.match(hr, /msg\.textContent=holidayGbpErrText\(holidayGbpSaveErrKey\(error\),error\.message\)/);
  const del = hr.match(/async function deleteHolidayGbp[\s\S]*?\n\}/)[0];
  assert.match(del, /holidayGbpSaveErrKey\(error\)/, '삭제가 막혀도 사유가 보임');
  const sql = read('db/holiday_gbp_sync.sql');
  assert.match(sql, /raise exception 'holiday_conflicts_leave'/);
  assert.match(sql, /raise exception 'holiday_month_closed'/);
  assert.match(sql, /create trigger holidays_guard_status_change after insert or update or delete on public\.holidays/);
});

test('B3 구글 자동 반영을 약속하지 않음: gbp.sync_live 꺼짐이 기본, 꺼짐이면 「아직 연결 전」·「보낼 대상으로 표시」', () => {
  assert.equal(ctx.live(), false, '설정 함수가 없거나 값이 없으면 꺼짐');
  assert.match(texts, /\{key:'gbp\.sync_live',[^\n]*def:'false',kind:'bool'\}/);
  assert.match(hr, /const live=holidayGbpSyncLive\(\);/);
  assert.match(hr, /live\?`<div class="hint">\$\{esc\(hubT\('hgbp\.notice_on'/);
  assert.match(texts, /add\('hgbp\.notice_off',HG,'[^']*','구글 자동 반영은 아직 연결 전입니다 — 지금은 기록만 됩니다\./);
  assert.match(texts, /add\('hgbp\.f_sync_off',HG,'[^']*','구글에 보낼 대상으로 표시'\)/);
  assert.match(hr, /live\?hubT\('hgbp\.f_sync','[^']*'\):hubT\('hgbp\.f_sync_off'/);
  assert.ok(!/자동으로 반영됩니다/.test(hr + texts), '자동 반영 단정 문구 없음');
  // 켜지면(설정 true) 켜짐으로 읽힘
  const c2 = {}; vm.createContext(c2);
  vm.runInContext("function hubSettingBoolean(k,d){return k==='gbp.sync_live'?true:d;}" + block + ';this.live=holidayGbpSyncLive;', c2);
  assert.equal(c2.live(), true);
  const doc = read('docs/gbp-special-hours-contract.md');
  assert.match(doc, /gbp\.sync_live/);
  assert.match(doc, /\*\*첫 가동 순서[^\n]*/);
  assert.match(doc, /스위치가 꺼져 있는 동안에는 `set`·`clear`를 절대 하지 않음/);
});

test('B4 롤백은 백업 표를 먼저 만들고 복원 SQL이 짝으로 있음', () => {
  const rb = read('db/holiday_gbp_sync_rollback.sql'), rs = read('db/holiday_gbp_sync_restore.sql');
  assert.ok(rb.indexOf('holidays_gbp_backup_20261123') < rb.indexOf('drop table if exists public.gbp_special_hours_sync_log'), '백업이 삭제보다 먼저');
  assert.match(rb, /gbp_special_hours_sync_log_backup_20261123/);
  assert.ok(!/drop table[^;]*backup_20261123/.test(rb), '백업 표는 지우지 않음');
  assert.match(rs, /holidays_gbp_backup_20261123/);
  assert.match(read('docs/gbp-special-hours-contract.md'), /holiday_gbp_sync_restore\.sql/);
});

test('B5 목록 「더 보기」: 60줄 상한을 넘는 일정도 끝까지 열 수 있음', () => {
  assert.match(hr, /\.limit\(HGBP_LIMIT\+1\)/, '한 줄 더 읽어 뒤가 있는지 확인');
  assert.match(hr, /const hasMore=rows\.length>HGBP_LIMIT;if\(hasMore\)rows=rows\.slice\(0,HGBP_LIMIT\);/);
  assert.match(hr, /function moreHolidayGbp\(\)\{HGBP_LIMIT\+=HGBP_PAGE;/);
  assert.match(hr, /onclick="moreHolidayGbp\(\)"/);
  assert.ok(!/\.limit\(60\)/.test(hr.slice(hr.indexOf('async function renderHolidayGbpCard'), hr.indexOf('function moreHolidayGbp'))));
});

test('휴진·단축 진료 안내 창: N일 전~그날 · 원장 기본 제외(hgbp.notice_roles) · 공용 PC 안전 키 오늘 하루 보지 않기 · 연쇄 무충돌', () => {
  const c = {};
  vm.createContext(c);
  vm.runInContext('function hubT(k,d,v){return v?String(d).replace(/\\{([a-z_]+)\\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):String(d);}' + block + ';this.range=holidayGbpNoticeRange;this.rows=holidayGbpNoticeRows;this.line=holidayGbpNoticeLine;this.roles=holidayGbpNoticeRoles;this.roleOk=holidayGbpNoticeRoleAllowed;this.fp=holidayGbpNoticeFingerprint;this.skipKey=holidayGbpNoticeDismissKey;', c);
  const j = x => JSON.parse(JSON.stringify(x));
  assert.deepEqual(j(c.range('2026-11-28', 3)), { from: '2026-11-28', to: '2026-12-01' }, '달 넘김');
  assert.deepEqual(j(c.range('2026-12-30', 3)), { from: '2026-12-30', to: '2027-01-02' }, '해 넘김');
  assert.deepEqual(j(c.range('2026-11-28', 0)), { from: '2026-11-28', to: '2026-11-28' }, '0이면 그날만');
  assert.deepEqual(j(c.range('2026-11-28', 99)).to, '2026-12-28', '최대 30일');
  assert.deepEqual(j(c.range('2026-11-28', 'x')).to, '2026-11-28');
  assert.equal(c.range('엉터리', 3), null);
  const rows = j(c.rows([
    { date: '2026-12-01', kind: '공휴일', name: '평소', sync_gbp: false },
    { date: '2026-11-30', kind: '단축', name: '학회', open_time: '10:00:00', close_time: '14:00:00', sync_gbp: true },
    { date: '2026-11-29', kind: '지정휴일', name: '워크숍', sync_gbp: false },
    { date: '2026-12-01', kind: '공휴일', name: '휴진 공휴일', sync_gbp: true },
    null, { date: 'x', kind: '지정휴일' }
  ]));
  assert.deepEqual(rows.map(r => r.name), ['워크숍', '학회', '휴진 공휴일'], '날짜순 · 평소 진료 공휴일 뺌 · 구글 안 보내는 휴진도 안내');
  assert.equal(c.line(rows[0], '2026-11-28'), '내일 · 11월 29일(일) 휴진 — 워크숍');
  assert.equal(c.line(rows[1], '2026-11-28'), '2일 뒤 · 11월 30일(월) 단축 진료 10:00~14:00 — 학회');
  assert.equal(c.line(rows[2], '2026-12-01'), '오늘 · 12월 1일(화) 휴진 — 휴진 공휴일');
  assert.equal(c.line({ date: '2026-12-25', kind: '공휴일', name: '성탄절', open_time: '10:00', close_time: '13:00', sync_gbp: true }, '2026-12-25'), '오늘 · 12월 25일(금) 단축 진료 10:00~13:00 — 성탄절');
  // 역할 설정: 기본은 원장 제외(staff,manager,chief), 설정에 owner 포함 시 허용
  assert.deepEqual(j(c.roles('')), ['staff', 'manager', 'chief']);
  assert.deepEqual(j(c.roles('invalid')), ['staff', 'manager', 'chief']);
  assert.equal(c.roleOk('owner', ''), false);
  assert.equal(c.roleOk('staff', ''), true);
  assert.equal(c.roleOk('manager', ''), true);
  assert.equal(c.roleOk('chief', ''), true);
  assert.equal(c.roleOk('owner', 'staff,manager,chief,owner'), true);
  assert.equal(c.roleOk('staff', 'owner'), false);
  assert.equal(c.roleOk('', 'staff,manager,chief,owner'), false);
  // 공용 PC 안전 키: ME.id + 서울 오늘 + 일정 지문(date|kind|open|close|name)
  const k1 = c.skipKey('user-a', '2026-12-29', rows);
  const kReordered = c.skipKey('user-a', '2026-12-29', [...rows].reverse().concat([{ date: '2026-12-30', kind: '공휴일', name: '평소', sync_gbp: false }]));
  assert.equal(k1, kReordered, '정렬·무시 공휴일 변경에는 지문 불변');
  assert.notEqual(k1, c.skipKey('user-b', '2026-12-29', rows), '계정 전환 시 키 달라짐');
  assert.notEqual(k1, c.skipKey('user-a', '2026-12-30', rows), '날짜 변경 시 키 달라짐');
  const changedTime = rows.map((r, i) => i === 1 ? { ...r, close_time: '15:00:00' } : r);
  const changedName = rows.map((r, i) => i === 0 ? { ...r, name: '워크숍 변경' } : r);
  const changedKind = rows.map((r, i) => i === 0 ? { ...r, kind: '단축' } : r);
  assert.notEqual(k1, c.skipKey('user-a', '2026-12-29', changedTime), '시간 변경 시 재노출');
  assert.notEqual(k1, c.skipKey('user-a', '2026-12-29', changedName), '사유 변경 시 재노출');
  assert.notEqual(k1, c.skipKey('user-a', '2026-12-29', changedKind), '종류 변경 시 재노출');
  assert.equal(c.skipKey('', '2026-12-29', rows), '');
  const fn = hr.slice(hr.indexOf('async function maybeShowHolidayGbpNotice'), hr.indexOf('/* 월말 휴진·단축 입력 알림'));
  assert.match(fn, /hubSettingBoolean\('hgbp\.notice_on',true\)/);
  assert.match(fn, /hubSettingChecked\('hgbp\.notice_days',3\)/);
  assert.match(fn, /hubSetting\('hgbp\.notice_roles',HGBP_NOTICE_DEFAULT_ROLES\)/);
  assert.match(fn, /holidayGbpNoticeRoleAllowed\(/);
  assert.match(fn, /holidayGbpNoticeDismissKey\(/);
  assert.match(fn, /localStorage\.getItem\(skipKey\)/);
  assert.match(fn, /id="hgbpNoticeSkipTodayBtn"/);
  assert.match(hr, /function holidayGbpNoticeDismissToday\(\)/);
  assert.match(fn, /mask\.className='mask hgbp-alert'/);
  assert.match(fn, /finally\{HGBP_NOTICE_PENDING=false;\}/);
  assert.match(hr, /\.mask\.hgbp-alert\{background:rgba\(12,22,32,\.94\)\}/, '닫아야 허브가 보임');
  assert.match(texts, /\{key:'hgbp\.notice_on',[^\n]*def:'true',kind:'bool'\}/);
  assert.match(texts, /\{key:'hgbp\.notice_days',[^\n]*def:'3',kind:'int',min:0,max:30,unit:'일'\}/);
  assert.match(texts, /\{key:'hgbp\.notice_roles',[^\n]*def:'staff,manager,chief',kind:'rolelist'\}/);
  assert.match(texts, /add\('hgbp\.notice_dismiss_today',[^\n]*'오늘 하루 보지 않기'\)/);
  assert.match(texts, /add\('hgbp\.notice_hint',[^\n]*오늘 하루 보지 않기/);
  assert.doesNotMatch(texts, /이 창은 그날이 지날 때까지 허브에 들어올 때마다 다시 뜹니다\./);
});

test('바로가기 ?open=hgbp(원장 12-01 B33): 입력 권한자면 휴진·단축 창을 열고 구글 반영 기록으로 내려감', () => {
  const fn = hr.slice(hr.indexOf('async function holidayGbpOpenFromUrl'), hr.indexOf('function holidayGbpMaskOpen('));
  assert.match(fn, /get\('open'\)!=='hgbp'\|\|!canEditClinicHours\(\)\)return;/);
  assert.match(fn, /await openHolidayGbpEditor\(\);/);
  assert.match(fn, /getElementById\('hgbpLogTitle'\)/);
  assert.match(hr, /<h3 id="hgbpLogTitle">\$\{esc\(hubT\('hgbp\.log_title','구글 반영 기록'\)\)\}<\/h3>/);
  assert.match(hr, /maybeShowHolidayGbpReminder\(\);[^\n]*\n      if\(typeof holidayGbpOpenFromUrl==='function'\)holidayGbpOpenFromUrl\(\);/);
});

test('Astra 12-01 재검증 고침: 서울 날짜 · 첫 화면 오래 머물러도 안내 · 안내 창 열린 채면 월말 창 안 겹침 · 롤백 스위치·복원 전 재되돌림 거절', () => {
  const sd = hr.match(/function holidayGbpSeoulToday\(\)\{[^\n]*\}/)[0];
  const c = {}; vm.createContext(c);
  vm.runInContext('function today(){return "x";}' + sd + ';this.f=holidayGbpSeoulToday;', c);
  assert.match(c.f(), /^\d{4}-\d{2}-\d{2}$/);
  const wi = hr.match(/async function holidayGbpWaitIntro\(\)\{[^\n]*\}/)[0];
  assert.match(wi, /i<43200/);
  assert.ok(!/i<600&&document\.getElementById\('hubIntro'\)/.test(hr), '10분 뒤 포기하던 대기 없앰');
  const notice = hr.slice(hr.indexOf('async function maybeShowHolidayGbpNotice'), hr.indexOf('/* 월말 휴진·단축 입력 알림'));
  assert.match(notice, /const day=holidayGbpSeoulToday\(\),rg=/);
  for (const f of ['db/holiday_fix_20261125d_rollback.sql', 'db/holidays_2027_public_seed_rollback.sql', 'db/holiday_public_manager_20261201_rollback.sql'])
    assert.match(read(f), /update public\.app_settings set value='false' where key='gbp\.sync_live'/, f + ' 스위치 끔(Astra B2)');
  assert.match(read('db/holiday_gbp_sync_rollback.sql'), /raise exception 'holiday_gbp_restore_pending'/);
  assert.match(read('db/holiday_gbp_sync_restore.sql'), /insert into public\.holidays_gbp_restore_marks_20261123 default values;/);
  assert.match(read('docs/gbp-special-hours-contract.md'), /holiday_public_manager_20261201\.sql/);
});
