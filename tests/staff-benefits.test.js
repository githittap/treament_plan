/* 직원별 복지비: 원장·매니저만, 출퇴근과 함께 인쇄, 직원 화면은 미리보기만 */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{pathToFileURL}=require('node:url');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8').replace(/\r\n/g,'\n'),html=read('hr.html');
const i=html.indexOf('let BENEFITS='),src=html.slice(i,html.indexOf('/* 하루 출퇴근 직접 수정(원장·',i));
const rows=[{id:1,user_id:'a',kind:'입사지원금',amount:200000,first_pay:'2026-05-10',last_pay:'2026-09-10',hire_date:'2026-01-26'},{id:2,user_id:'a',kind:'직원복지비',amount:83333,first_pay:'2026-03-10',last_pay:'2027-02-10'},{id:3,user_id:'a',kind:'재계약 장려금',amount:1000000,first_pay:'2027-02-10',last_pay:'2027-02-10'},{id:4,user_id:'b',kind:'직원복지비',amount:25000,first_pay:'2026-11-10',last_pay:'2027-10-10'}];
function make(role='manager'){
  const box={innerHTML:''},c={log:[],box,Intl,Date,Map,Set,ME:{id:'m',role},EMP_ATT:{user:'',month:'2026-11'},PROFILES:[{user_id:'a',name:'<가직원>'},{user_id:'b',name:'나직원'}],empAttPeople:()=>[{id:'a',name:'가직원'}],$:()=>box,show:()=>{},alert:m=>c.log.push(m),esc:s=>String(s??'').replace(/</g,'&lt;'),hubT:(k,d,v)=>v?String(d).replace(/\{([a-z]+)\}/g,(m,n)=>n in v?v[n]:m):d,
    fetchEmpAttExport:async()=>[{userId:'a',name:'<가직원>',summary:{workedDays:1},rows:[{date:'2026-11-02',day:1,in:'09:20',out:'18:40',late:0,early:0,ot:10,off:['연차'],notes:[]}]}],
    sb:{from(t){c.log.push(t);const q={then:r=>Promise.resolve({data:rows,error:null}).then(r)};for(const k of ['select','order'])q[k]=()=>q;return q;}}};
  vm.createContext(c);vm.runInContext(src,c);vm.runInContext("benefitToday=()=>'2026-12-07'",c);return c;
}
test('지급 일정: 횟수·지난 금액·다음 지급일·말일 처리',()=>{
  const c=make(),st=b=>({...c.benefitState(b,'2026-12-07','2026-11')});
  assert.deepEqual(st(rows[0]),{total:5,done:5,doneAmount:1000000,next:'',monthDate:''});
  assert.deepEqual(st(rows[1]),{total:12,done:9,doneAmount:749997,next:'2026-12-10',monthDate:'2026-11-10'});
  assert.deepEqual(st(rows[2]),{total:1,done:0,doneAmount:0,next:'2027-02-10',monthDate:''});
  assert.equal(c.benefitState(rows[1],'2026-12-10','').done,10,'지급일 당일 포함');
  assert.deepEqual([...c.benefitDates({first_pay:'2026-12-31',last_pay:'2027-02-28'})],['2026-12-31','2027-01-31','2027-02-28']);
});
test('원장·매니저만 창이 있고 실장·직원·부원장은 조회도 하지 않는다',async()=>{
  for(const r of ['owner','manager']){const c=make(r);assert.match(c.benefitCardHtml(),/openBenefits/);assert.equal(await c.openBenefits(),true);assert.match(c.box.innerHTML,/&lt;가직원>[\s\S]*9\/12[\s\S]*나직원/);}
  for(const r of ['chief','staff','deputy']){const c=make(r);assert.equal(c.benefitCardHtml(),'');assert.equal(await c.openBenefits(),false);assert.equal(await c.openBenefitPrint('a'),false);assert.equal(await c.saveBenefit(1),false);assert.equal(c.log.length,0);}
});
test('출퇴근과 복지비를 한 장에 인쇄하고, 전 직원 인쇄에는 기록 없는 복지비 대상자도 넣는다',async()=>{
  const c=make();await c.openBenefits();assert.equal(await c.openBenefitPrint(''),true);
  assert.equal(c.box.innerHTML.match(/class="att-monthly-sheet benefit-sheet"/g).length,2);assert.match(c.box.innerHTML,/09:20[\s\S]*18:40/);assert.match(c.box.innerHTML,/이 달 복지비 합계<\/th><th>83,333원/);assert.match(c.box.innerHTML,/이 달의 출퇴근 기록이 없습니다/);
});
test('직원 화면은 시험 표시가 붙은 미리보기뿐이고 직원용 화면에는 연결하지 않는다',async()=>{
  const c=make();await c.openBenefits();c.previewBenefit('a');assert.match(c.box.innerHTML,/시험 화면[\s\S]*12회 중 9회[\s\S]*2026-12-10/);
  assert.equal(html.match(/benefitStaffHtml\(/g).length,2);assert.equal(html.match(/benefitCardHtml\(/g).length,2);
});
const pkg=process.env.PGLITE_PACKAGE_ROOT||'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
test('DB: 원장·매니저만 읽고 쓰며 실장·직원·비로그인은 막힌다',{skip:!fs.existsSync(path.join(pkg,'dist/index.js'))},async()=>{
  const {PGlite}=await import(pathToFileURL(path.join(pkg,'dist/index.js')).href),db=new PGlite(),u='00000000-0000-0000-0000-000000000001';
  try{
    await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated,anon;create function auth.uid() returns uuid language sql as $$select '${u}'::uuid$$;create table profiles(user_id uuid primary key);insert into profiles values('${u}');create function my_role() returns text language sql as $$select current_setting('t.role',true)$$;`);
    const sql=read('db/staff_benefits_20261207.sql');await db.exec(sql);await db.exec(sql);
    const as=async(r,q)=>{await db.exec(`reset role;select set_config('t.role','${r}',false);set role ${r==='anon'?'anon':'authenticated'}`);try{return await db.query(q);}finally{await db.exec('reset role');}};
    const ins=k=>`insert into staff_benefits(user_id,kind,amount,first_pay,last_pay) values('${u}','${k}',1,'2026-01-10','2026-02-10') returning updated_by`;
    assert.equal((await as('manager',ins('가'))).rows[0].updated_by,u);await as('owner',ins('나'));
    for(const r of ['chief','staff','deputy','pending']){assert.equal((await as(r,'select * from staff_benefits')).rows.length,0);await assert.rejects(as(r,ins('다')));assert.equal((await as(r,'update staff_benefits set amount=9 returning id')).rows.length,0);assert.equal((await as(r,'delete from staff_benefits returning id')).rows.length,0);}
    await assert.rejects(as('anon','select * from staff_benefits'));assert.equal((await as('manager','select * from staff_benefits')).rows.length,2);
    await db.exec(read('db/staff_benefits_20261207_rollback.sql'));
  }finally{await db.close();}
});
