/* 직원별 출퇴근 기록(원장·실장·매니저) */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'..','hr.html'),'utf8'),texts=fs.readFileSync(path.join(__dirname,'..','hub-texts.js'),'utf8');
const i=html.indexOf('let EMP_ATT='),src=html.slice(i,html.indexOf('function attMonthlyCardHtml(',i));
function make(role='owner',tables={}){
  const nodes={'#empAttResult':{innerHTML:''},'#empAttUser':{value:''}},log=[];
  const c={nodes,log,ME:{id:'x',role},PROFILES:[{user_id:'b',name:'나직원',role:'staff'},{user_id:'a',name:'가직원',role:'staff'},{user_id:'o',name:'원장',role:'owner'},{user_id:'z',name:'퇴사',role:'staff',active:false}],Intl,Date,
    $:id=>nodes[id],esc:s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;'),hubT:(k,d,v)=>String(d).replace(/\{([a-z_]+)\}/g,(m,n)=>v&&n in v?v[n]:m),leaveDisplayText:(t,n)=>n?t+' · '+n:t,attMonthlyAllowed:()=>['owner','chief','manager'].includes(c.ME.role),
    attendanceMonthBounds:()=>({start:'2026-11-01',next:'2026-12-01'}),loadAttRuleData:async()=>({}),fetchAttendancePages:f=>f(),
    attMonthlyModel:o=>({employees:[{userId:'a',name:'가직원',summary:{workedDays:1,lateCount:0,lateMinutes:0,earlyCount:0,earlyMinutes:0,overtimeMinutes:30},days:o.rows.map(r=>({date:r.work_date,clockIn:'09:30:00',clockOut:'18:40:00',lateMinutes:0,earlyMinutes:0,overtimeMinutes:30,basis:'승인 보정'}))}]}),
    sb:{from(t){const q={then:r=>Promise.resolve(tables[t]||{data:[],error:null}).then(r)};for(const k of ['select','gte','lt','lte','order','maybeSingle'])q[k]=()=>q;q.eq=(k,v)=>{log.push([t,k,v]);return q;};return q;}}};
  vm.createContext(c);vm.runInContext(src,c);return c;
}
test('원장·실장·매니저만 카드가 보이고 직원은 조회도 안 된다',async()=>{
  for(const r of ['owner','chief','manager'])assert.match(make(r).empAttCardHtml(),/가직원.*나직원/);
  const c=make('staff');assert.equal(c.empAttCardHtml(),'');vm.runInContext("EMP_ATT={user:'a',month:'2026-11'}",c);await c.loadEmpAtt();assert.equal(c.log.length,0);
  assert.doesNotMatch(make().empAttCardHtml(),/퇴사|>원장</);
});
test('날짜별 시각·지문 원본·승인 전 수기·연차가 모두 보이고 글자는 안전하다',async()=>{
  const c=make('manager',{attendance:{data:[{work_date:'2026-11-03',source:'fp',clock_in:'09:50:00',clock_out:'18:40:00'}]},attendance_manual_entries:{data:[{id:1,work_date:'2026-11-04',status:'대기',clock_in:'09:20:00',clock_out:'18:00:00',late_min:0,overtime_min:10,evening_overtime_min:20,reason:'<img>'},{id:2,work_date:'2026-11-05',status:'반려',clock_in:'07:07:00'}]},leave_requests:{data:[{type:'연차',status:'대기',date_from:'2026-11-06',date_to:'2026-11-06'},{type:'반차',status:'반려',date_from:'2026-11-07',date_to:'2026-11-07'}]}});
  vm.runInContext("EMP_ATT={user:'a',month:'2026-11'}",c);await c.loadEmpAtt();const out=c.nodes['#empAttResult'].innerHTML,row=d=>out.match(new RegExp('<tr class="[^"]*"><td>'+d+'.*?</tr>'))[0];
  assert.equal((out.match(/<tr class=/g)||[]).length,30);assert.match(row('11-03'),/09:30.*18:40.*지문 09:50~18:40.*승인 보정/);
  assert.match(row('11-04'),/emp-att-wait.*09:20.*18:00.*<td>30<\/td>.*&lt;img>.*대기/);assert.doesNotMatch(out,/<img|07:07/);
  assert.match(row('11-06'),/연차 \(승인 대기\)/);assert.doesNotMatch(row('11-07'),/반차/);assert.match(out,/수기 승인 대기 1일/);
  assert.ok(['attendance','attendance_manual_entries','attendance_issue_resolutions','leave_requests'].every(t=>c.log.some(x=>x[0]===t&&x[1]==='user_id'&&x[2]==='a')));
});
test('앞·다음 직원으로 넘어가고 조회 실패는 이유를 보인다',async()=>{
  const c=make('owner',{attendance:{data:null,error:{message:'막힘'}}});vm.runInContext("EMP_ATT={user:'a',month:'2026-11'}",c);await c.moveEmpAtt(1);assert.equal(c.nodes['#empAttUser'].value,'b');await c.moveEmpAtt(1);assert.equal(c.nodes['#empAttUser'].value,'a');assert.match(c.nodes['#empAttResult'].innerHTML,/막힘/);
});
test('월 집계는 수기 입력의 지각 값을 DB에서 읽어 온다',()=>{const k=html.indexOf('async function fetchAttMonthlyData');assert.match(html.slice(k,k+2500),/attendance_manual_entries','[^']*\blate_min\b/);});
test('화면 글은 허브 설정에서 고칠 수 있다',()=>{for(const m of src.matchAll(/hubT\('(empatt\.[a-z_]+)','([^']*)'/g))if(!m[1].endsWith('_'))assert.ok(texts.includes("add('"+m[1]+"'")&&texts.includes("'"+m[2]+"'"),m[1]);});
