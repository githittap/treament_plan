// 2026-12-04 원장: 근무표에서 체크할 때마다 새로고침되어 여러 명 선택이 어려움 → 체크는 모아 두고 「저장하기」로 한 번에 저장.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const hr=fs.readFileSync(path.join(__dirname,'..','hr.html'),'utf8').replace(/\r\n/g,'\n');
const block=hr.slice(hr.indexOf('/* 근무표 여러 명 선택 뒤 한 번에 저장'),hr.indexOf('function scheduleMobileRoleDays'));
function harness(rows,failIds=[]){
  const calls=[],renders=[],ctx={calls,renders,esc:v=>String(v??''),setStatus(){},alert(m){ctx.alerted=m;},render(){renders.push(1);},
    scheduleDayForDate:ds=>new Date(ds+'T00:00:00').getDay(),scheduleWeekForDate:()=>'2026-12-07',
    setShift:async(pid,uid,day,ws,shift)=>{calls.push([pid,day,ws,shift]);return !failIds.includes(pid);}};
  vm.createContext(ctx);vm.runInContext(block.replace('let SCHEDULE_PENDING={},SCHEDULE_MONTH_ROWS=[];','var SCHEDULE_PENDING={},SCHEDULE_MONTH_ROWS=[];')+';this.api={queueScheduleRoleMember,saveSchedulePending,cancelSchedulePending,scheduleOverlayPending,schedulePendingBarHtml,get pending(){return SCHEDULE_PENDING;},set rows(r){SCHEDULE_MONTH_ROWS=r;}};',ctx);
  ctx.api.rows=rows;return ctx;
}
test('체크해도 바로 저장·새로고침하지 않고 모아 둠 → 「저장하기」 한 번에 저장 · 새로고침 1번',async()=>{
  const c=harness([{person_id:'p1',week_start:'2026-12-07',day:1,shift:'off'}]);
  c.api.queueScheduleRoleMember('진료·상담','p1','u1','2026-12-07',true,null);
  c.api.queueScheduleRoleMember('진료·상담','p2','u2','2026-12-07',true,null);
  c.api.queueScheduleRoleMember('야간','p3','u3','2026-12-08',true,null);
  assert.equal(c.calls.length,0,'체크만으로는 저장 안 함');assert.equal(c.renders.length,0,'체크만으로는 새로고침 안 함');
  assert.equal(Object.keys(c.api.pending).length,3);assert.match(c.api.schedulePendingBarHtml(),/저장 안 한 변경 3건/);
  const view=c.api.scheduleOverlayPending([{person_id:'p1',week_start:'2026-12-07',day:1,shift:'off'}]);
  assert.deepEqual(view.map(r=>[r.person_id,r.shift]).sort(),[['p1','work'],['p2','work'],['p3','evening']],'다시 그려도 저장 전 체크가 보임');
  await c.api.saveSchedulePending();
  assert.deepEqual(c.calls.map(x=>[x[0],x[3]]),[['p1','work'],['p2','work'],['p3','evening']]);assert.equal(c.renders.length,1);assert.equal(Object.keys(c.api.pending).length,0);
});
test('같은 칸을 체크했다 풀면 변경 없음 · 일부 실패하면 실패한 것만 남고 알림 · 되돌리기는 모두 버림',async()=>{
  const c=harness([],['p2']);
  c.api.queueScheduleRoleMember('진료·상담','p1','u1','2026-12-07',true,null);c.api.queueScheduleRoleMember('진료·상담','p1','u1','2026-12-07',false,null);
  assert.equal(Object.keys(c.api.pending).length,0);assert.match(c.api.schedulePendingBarHtml(),/ hidden>/);
  c.api.queueScheduleRoleMember('OFF','p1','u1','2026-12-07',true,null);c.api.queueScheduleRoleMember('OFF','p2','u2','2026-12-07',true,null);
  await c.api.saveSchedulePending();assert.deepEqual(Object.values(c.api.pending).map(x=>x.personId),['p2']);assert.match(c.alerted,/1건을 저장하지 못했습니다/);
  c.api.cancelSchedulePending();assert.equal(Object.keys(c.api.pending).length,0);
});
