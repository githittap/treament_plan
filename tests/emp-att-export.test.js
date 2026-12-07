/* 월별 출퇴근 엑셀: 전직원(요약+직원별 탭)·직원 한 명 */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'..','hr.html'),'utf8').replace(/\r\n/g,'\n');
const i=html.indexOf('let EMP_ATT='),src=html.slice(i,html.indexOf('function attMonthlyCardHtml(',i)),j=html.indexOf('function attDiffSheetNames('),names=html.slice(j,html.indexOf('function attDiffExportModel(',j));
const att=[{id:1,user_id:'a',work_date:'2026-11-03',source:'fp',clock_in:'09:30:00',clock_out:'18:40:00'},{id:2,user_id:'a',work_date:'2026-11-04',source:'fp',clock_in:'09:50:00',clock_out:'18:40:00'},{id:3,user_id:'q',work_date:'2026-11-04',source:'fp',clock_in:'09:50:00',clock_out:'18:40:00'}];
const man=[{id:1,user_id:'a',work_date:'2026-11-03',status:'원장확정',clock_in:'09:30:00',clock_out:'18:40:00'},{id:2,user_id:'a',work_date:'2026-11-04',status:'대기',clock_in:'09:30:00',clock_out:'18:40:00'},{id:3,user_id:'a',work_date:'2026-11-05',status:'원장확정',clock_in:'10:00:00',clock_out:'18:00:00'},{id:9,user_id:'a',work_date:'2026-11-03',status:'대체',clock_in:'01:00:00'}];
function make(role='manager',err=null){
  const files=[],eqs=[],alerts=[],data={attendance:att,attendance_manual_entries:man};
  const c={attMonthlyRecorded:p=>p.summary.recordedDays>0,files,eqs,alerts,Intl,Date,ME:{id:'x',role},PROFILES:[{user_id:'a',name:'가직원',role:'staff'},{user_id:'b',name:'나/직원',role:'staff'},{user_id:'q',name:'퇴/사자',role:'staff',active:false},{user_id:'z',name:'기록없는퇴사',role:'staff',active:false},{user_id:'d',name:'부원장',role:'deputy'}],$:()=>null,alert:m=>alerts.push(m),esc:String,hubT:(k,d,v)=>String(d).replace('{msg}',v?.msg),leaveDisplayText:t=>t,attMonthlyAllowed:()=>['owner','chief','manager'].includes(c.ME.role),attendanceMonthBounds:()=>({start:'2026-11-01',next:'2026-12-01'}),loadAttRuleData:async()=>({}),fetchAttendancePages:f=>f(),
    attMonthlyModel:o=>({employees:o.employees.map(p=>({userId:p.user_id,name:p.name,dept:'',summary:{recordedDays:o.rows.filter(r=>r.user_id===p.user_id).length,workedDays:2,lateCount:1,lateMinutes:10,earlyCount:0,earlyMinutes:0,overtimeMinutes:30},days:o.rows.filter(r=>r.user_id===p.user_id).map(r=>({date:r.work_date,clockIn:r.clock_in,clockOut:r.clock_out,lateMinutes:0,earlyMinutes:0,overtimeMinutes:0,basis:'지문'}))}))}),
    XLSX:{utils:{book_new:()=>({n:[],s:{}}),aoa_to_sheet:rows=>({rows}),book_append_sheet:(b,w,n)=>{assert.ok(!b.s[n]&&n.length<=31&&!/[\\/?*[\]:]/.test(n),n);b.n.push(n);b.s[n]=w;}},writeFile:(b,f)=>files.push([f,b])},
    sb:{from(t){let u=null;const q={then:r=>Promise.resolve({data:t==='att_months'?null:(data[t]||[]).filter(x=>!u||x.user_id===u),error:t==='attendance'?err:null}).then(r)};for(const k of ['select','gte','lt','lte','order','maybeSingle'])q[k]=()=>q;q.eq=(k,v)=>{if(k==='user_id'){u=v;eqs.push(v);}return q;};return q;}}};
  vm.createContext(c);vm.runInContext(names+src,c);vm.runInContext("EMP_ATT={user:'',month:'2026-11'}",c);return c;
}
test('전직원: 요약 탭 + 직원마다 탭, 그 달 기록이 있는 사람만(퇴사자 포함, 기록 없는 직원·부원장 제외)',async()=>{
  const c=make();assert.equal(await c.exportEmpAtt(true),true);const [f,b]=c.files[0];assert.equal(f,'출퇴근_2026-11_전직원.xlsx');
  assert.equal(b.n.length,3);assert.equal(b.n[0],'전직원 요약');assert.ok(b.n.includes('가직원')&&b.n.includes('퇴사자'));
  const s=b.s['전직원 요약'].rows,row=s.find(r=>r[0]==='가직원'),col=h=>row[s[0].indexOf(h)];
  assert.deepEqual(['수기 기재(일)','지문과 같음(일)','지문과 다름(일)','지문 없음(일)','승인 대기(일)','지각(분)'].map(col),[3,1,1,1,1,10]);assert.ok(s.every(r=>r.length===s[0].length));
});
test('직원 한 명: 그 직원만 조회하고 수기·지문 차이와 확인 결과가 날짜별로 나온다',async()=>{
  const c=make();assert.equal(await c.exportEmpAtt(false),false);assert.match(c.alerts[0],/고르세요/);
  vm.runInContext("EMP_ATT.user='a'",c);assert.equal(await c.exportEmpAtt(false),true);const [f,b]=c.files[0];assert.equal(f,'출퇴근_2026-11_가직원.xlsx');assert.deepEqual([...b.n],['가직원']);assert.deepEqual([...c.eqs],['a','a','a','a']);
  const r=b.s['가직원'].rows,at=d=>r.find(x=>x[0]===d);assert.equal(r.length,33);assert.ok(r.slice(1).every(x=>x.length===18));
  assert.equal(at('2026-11-03')[10],'같음');assert.deepEqual([at('2026-11-04')[8],at('2026-11-04')[10]],[-20,'다름 · 승인 대기']);assert.equal(at('2026-11-05')[10],'지문 없음');assert.equal(at('2026-11-06')[10],'');
});
test('직원은 못 받고, 조회가 실패하면 파일 대신 이유를 알린다',async()=>{
  const s=make('staff');assert.equal(await s.exportEmpAtt(true),false);assert.equal(s.files.length,0);
  const e=make('owner',{message:'막힘'});assert.equal(await e.exportEmpAtt(true),false);assert.match(e.alerts[0],/막힘/);assert.equal(e.files.length,0);
});
test('월 요약: 그 달에 지문·수기 기록이 있는 직원만 남긴다',()=>{
  const c={};vm.createContext(c);vm.runInContext(html.match(/function attMonthlyRecorded\(.*\n/)[0],c);
  assert.deepEqual([[1,0],[0,2],[0,0]].map(([recordedDays,pendingManualDays])=>c.attMonthlyRecorded({summary:{recordedDays,pendingManualDays}})),[true,true,false]);
  assert.match(html,/model\.employees=model\.employees\.filter\(attMonthlyRecorded\)/);
});
