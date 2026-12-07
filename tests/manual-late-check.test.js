/* 수기 출퇴근 지각 체크 — 체크 안 하면 지각 0분, 승인되면 지문 자동 지각 대신 씀 */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'..','hr.html'),'utf8'),day='2026-10-02';
function make(row){
  const nodes={},calls=[],el=()=>({value:'',checked:false,textContent:'',innerHTML:'',disabled:false,style:{},focus(){},removeAttribute(){},querySelector:()=>null});
  const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:row||null,error:null})};
  const c={$:id=>nodes[id]||(nodes[id]=el()),ME:{id:'me',role:'staff'},today:()=>day,esc:String,confirm:()=>true,matchMedia:()=>({matches:false}),setTimeout(){},render(){},sb:{from:()=>q,rpc:async(n,p)=>{calls.push(p);return {error:null};}}};
  vm.createContext(c);vm.runInContext(html.slice(html.indexOf('let MANUAL_DETAIL_OPEN'),html.indexOf('// 기존 submit_manual_attendance_v2 RPC 계약')),c);
  c.manualAttendanceFormHtml([]);c.$('#manualWorkDate').value=day;
  return {c,calls,$:c.$,load:()=>c.loadManualAttendanceDate(day)};
}
test('하루 입력: 체크 안 하면 0분, 체크하고 분이 없으면 저장 안 함, 분을 적으면 그 값',async()=>{
  const h=make();await h.load();assert.equal(h.$('#manualLateCheck').checked,false);assert.equal(h.$('#manualLate').style.display,'none');
  h.$('#manualLate').value='15';await h.c.submitManualAttendance();assert.equal(h.calls[0].p_late_min,0);
  h.$('#manualLateCheck').checked=true;h.$('#manualLate').value='';await h.c.submitManualAttendance();assert.equal(h.calls.length,1);assert.match(h.$('#manualAttMsg').textContent,/지각한 분/);
  h.$('#manualLate').value='7';await h.c.submitManualAttendance();assert.equal(h.calls[1].p_late_min,7);
});
test('저장된 지각은 체크된 채로 열리고, 체크를 풀면 저장 안 한 변경으로 알아본다',async()=>{
  const h=make({user_id:'me',work_date:day,late_min:7});await h.load();assert.equal(h.$('#manualLateCheck').checked,true);assert.equal(h.$('#manualLate').value,'7');assert.equal(h.$('#manualLate').style.display,'');
  assert.equal(h.c.manualAttendanceHasUnsavedChanges(),false);h.$('#manualLateCheck').checked=false;h.c.syncManualLate(true);assert.equal(h.c.manualAttendanceHasUnsavedChanges(),true);
});
test('한 주 입력: 체크에 따라 지각 분이 정해진다',()=>{
  const c={hubT:(k,d)=>d,overtimeDraftMinutes:()=>0,overtimeReasonMissing:()=>false};vm.createContext(c);const i=html.indexOf('function manualWeekPayload(');vm.runInContext(html.slice(i,html.indexOf('async function saveManualWeekRows',i)),c);
  const p=o=>c.manualWeekPayload({date:day,clockIn:'10:00',clockOut:'18:00',...o});
  assert.equal(p({late:'9',lateOn:false}).p_late_min,0);assert.equal(p({late:'9',lateOn:true}).p_late_min,9);assert.equal(c.manualWeekValidate(p({late:'9',lateOn:true})),'');assert.match(c.manualWeekValidate(p({late:'0',lateOn:true})),/지각한 분/);
});
test('승인된 수기만 지문 자동 지각을 바꾸고, 대기·반려는 그대로 둔다',()=>{
  const c={};vm.createContext(c);const i=html.indexOf('function attApprovedLate(');vm.runInContext(html.slice(i,html.indexOf('/* 하루 계산 하나',i)),c);
  const r=(id,status,late_min)=>({id,user_id:'me',work_date:day,status,late_min}),f=(...rows)=>c.attApprovedLate(rows,'me',day);
  assert.equal(f(r(1,'원장확정',0)),0);assert.equal(f(r(1,'실장승인',5)),5);assert.equal(f(r(1,'대기',0)),null);assert.equal(f(r(1,'반려',0)),null);assert.equal(f(),null);assert.equal(f(r(1,'원장확정',0),r(2,'대기',3)),null);assert.equal(c.attApprovedLate([r(1,'원장확정',0)],'other',day),null);
});
test('월 요약은 승인된 「지각 아님」을 반영한다',()=>{
  const i=html.indexOf('function attMonthlyModel('),src=html.slice(i,html.indexOf('async function fetchAttMonthlyData',i)),one=n=>{const k=html.indexOf('function '+n+'(');return html.slice(k,html.indexOf('\n}',k)+2);};
  const c={timeToMin:s=>{const m=String(s||'').match(/^(\d+):(\d+)/);return m?m[1]*60+ +m[2]:null;},attBreakMinutes:()=>0,attendanceMonthBounds:()=>({start:'2026-10-01',next:'2026-11-01'}),applyAttendanceResolutions:r=>r,payslipAttendanceRows:r=>r,aggregateAttendanceForPayslip:()=>({workedDays:1,overtimeMinutes:0,holidayMinutes:0,totalWorkMinutes:0})};
  vm.createContext(c);vm.runInContext([one('attApprovedEarly'),one('attApprovedLate'),src].join('\n'),c);
  const run=status=>c.attMonthlyModel({month:'2026-10',rows:[{user_id:'me',work_date:day,source:'fp',clock_in:'10:20',clock_out:'18:30',late_min:20}],manualRows:[{id:1,user_id:'me',work_date:day,status,late_min:0}],employees:[{user_id:'me',name:'직원'}]}).employees[0].summary;
  assert.equal(run('원장확정').lateCount,0);assert.equal(run('대기').lateMinutes,20);
});
