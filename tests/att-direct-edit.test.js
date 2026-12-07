/* 원장·실장·매니저가 직원 하루 출퇴근을 직접 수정 */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{pathToFileURL}=require('node:url');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8').replace(/\r\n/g,'\n'),html=read('hr.html');
const i=html.indexOf('let EMP_ATT_EDIT='),src=html.slice(i,html.indexOf('function empAttHtml(',i));
function make(role='manager',error=null){
  const nodes={},calls=[],c={nodes,calls,Intl,Date,ME:{id:'me',role},window:{scrollY:7,scrollTo(){}},$:s=>nodes[s]||(nodes[s]={value:'',hidden:true}),esc:s=>String(s??''),hubT:(k,d,v)=>String(d).replace(/\{msg\}/,v?.msg),attMonthlyAllowed:()=>['owner','chief','manager'].includes(role),show:id=>calls.push('show '+id),hide:id=>calls.push('hide '+id),setStatus(){},render:async()=>calls.push('render'),sb:{rpc:async(f,a)=>{calls.push([f,a]);return {error};}}};
  vm.createContext(c);vm.runInContext(src,c);vm.runInContext("EMP_ATT_ROWS={rows:[{date:'2026-11-03',in:'09:50',out:'18:40',late:10,early:0,ot:0}],user:'a',name:'가',final:false}",c);return c;
}
test('화면: 관리자만(본인 기록 포함), 확정 달·미래 날짜는 수정 단추 없음',()=>{
  for(const r of ['owner','chief','manager'])assert.equal(make(r).empAttCanEdit('2026-11-03'),true);
  assert.equal(make('staff').empAttCanEdit('2026-11-03'),false);
  const c=make();assert.equal(c.empAttCanEdit('2999-01-01'),false);vm.runInContext('EMP_ATT_ROWS.final=true',c);assert.equal(c.empAttCanEdit('2026-11-03'),false);
  vm.runInContext("EMP_ATT_ROWS.final=false;EMP_ATT_ROWS.user='me'",c);assert.equal(c.empAttCanEdit('2026-11-03'),true);
});
test('화면: 지금 값이 채워지고 저장하면 DB를 부르고, 틀린 시각·실패는 알린다',async()=>{
  const c=make();c.openEmpAttEdit('2026-11-03');assert.match(c.nodes['#empAttEditBody'].innerHTML,/empAttEditIn" type="time" value="09:50"/);
  const set=(a,b)=>{c.$('#empAttEditIn').value=a;c.$('#empAttEditOut').value=b;};
  set('18:00','09:00');assert.equal(await c.saveEmpAttEdit(),false);assert.equal(c.nodes['#empAttEditMsg'].hidden,false);assert.ok(!c.calls.some(Array.isArray));
  set('09:30','18:40');c.$('#empAttEditOt').value='20';assert.equal(await c.saveEmpAttEdit(),true);
  const a=c.calls.find(Array.isArray)[1];assert.deepEqual([a.p_user,a.p_date,a.p_in,a.p_out,a.p_late,a.p_ot],['a','2026-11-03','09:30','18:40',0,20]);assert.ok(c.calls.includes('render'));
  const f=make('chief',{message:'막힘'});f.openEmpAttEdit('2026-11-03');f.$('#empAttEditIn').value='09:00';assert.equal(await f.saveEmpAttEdit(),false);assert.match(f.nodes['#empAttEditMsg'].textContent,/막힘/);
});
const pkg=process.env.PGLITE_PACKAGE_ROOT||'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
test('DB: 지문 원본은 남고 보정·확정 수기·기록이 남으며 권한 밖은 거절',{skip:!fs.existsSync(path.join(pkg,'dist/index.js'))},async()=>{
  const {PGlite}=await import(pathToFileURL(path.join(pkg,'dist/index.js')).href),db=new PGlite(),U=n=>`00000000-0000-0000-0000-00000000000${n}`;
  try{
    await db.exec(`create role anon;create role authenticated;create schema auth;
     create function auth.uid() returns uuid language sql stable as $$select current_setting('t.uid')::uuid$$;
     create table profiles(user_id uuid,name text,role text);insert into profiles values('${U(1)}','원장','owner'),('${U(2)}','매니저','manager'),('${U(3)}','직원','staff');
     create function my_role() returns text language sql stable as $$select role from public.profiles where user_id=auth.uid()$$;
     create table att_months(month text,status text);create function att_month_is_final(m text) returns boolean language sql as $$select exists(select 1 from public.att_months where month=m and status='확정')$$;
     create table attendance(id bigint generated always as identity,user_id uuid,work_date date,clock_in time,clock_out time,source text,late_min int,early_min int,overtime_min int,memo text);
     create table attendance_manual_entries(id bigint generated always as identity,user_id uuid,work_date date,clock_in time,clock_out time,late_min int,early_min int,overtime_raw_text text,overtime_min int,clockout_overtime_raw_text text,clockout_overtime_min int,reason text,supersedes_id bigint,status text,half_day text default '없음',overtime_plan_reason text,overtime_actual_work text,chief_by text,chief_at timestamptz,owner_by text,owner_at timestamptz);
     create table manual_attendance_status_history(entry_id bigint,from_status text,to_status text,actor_id uuid,actor_name text,reason text);
     create table attendance_issues(id bigint generated always as identity,user_id uuid,work_date date,type text,reason text,rule_label text,status text default '대기',chief_by text,chief_at timestamptz,owner_by text,owner_at timestamptz);
     create table attendance_issue_resolutions(id bigint generated always as identity,issue_id bigint unique,user_id uuid,work_date date,clock_in time,clock_out time,late_min int,early_min int,overtime_min int,approved_by uuid,approved_at timestamptz default now());
     create table attendance_edit_log(action text constraint attendance_edit_log_action_check check(action='recalc'),detail jsonb);
     create function att_edit_log_write(p_action text,p_user uuid,p_date date,p_month text,p_detail jsonb) returns void language sql as $$insert into public.attendance_edit_log values(p_action,p_detail)$$;
     insert into attendance(user_id,work_date,clock_in,clock_out,source,late_min,early_min,overtime_min) values('${U(3)}','2026-11-03','09:50','18:40','fp',10,0,0);
     insert into attendance_manual_entries(user_id,work_date,status,half_day) values('${U(3)}','2026-11-03','대기','오전 반차');`);
    const sql=read('db/att_direct_edit_20261207.sql');await db.exec(sql);await db.exec(sql);
    const run=async(me,u,d,a='09:30',b='18:40',late=0)=>{await db.query("select set_config('t.uid',$1,false)",[U(me)]);return db.query('select att_direct_edit($1,$2,$3,$4,$5,0,20,null)',[U(u),d,a,b,late]);};
    const q=async s=>(await db.query(s)).rows;
    await run(2,3,'2026-11-03');
    assert.deepEqual((await q('select clock_in,source from attendance'))[0],{clock_in:'09:50:00',source:'fp'});
    assert.deepEqual((await q('select clock_in,late_min,overtime_min from attendance_issue_resolutions')),[{clock_in:'09:30:00',late_min:0,overtime_min:20}]);
    assert.deepEqual((await q('select status,half_day from attendance_manual_entries order by id')),[{status:'대체',half_day:'오전 반차'},{status:'원장확정',half_day:'오전 반차'}]);
    await run(1,3,'2026-11-03','09:40');assert.equal((await q("select * from attendance_issue_resolutions where clock_in='09:40'")).length,1);assert.equal((await q('select * from attendance_issues')).length,1);
    await run(1,3,'2026-11-04');await run(1,3,'2026-11-04','09:00');assert.deepEqual(await q("select clock_in,source from attendance where work_date='2026-11-04'"),[{clock_in:'09:00:00',source:'manual'}]);
    const log=await q('select detail from attendance_edit_log');assert.equal(log.length,4);assert.equal(log[0].detail.before.attendance.clock_in,'09:50:00');
    await assert.rejects(run(3,3,'2026-11-03'),/원장·실장·매니저만/);await run(2,2,'2026-11-05');assert.equal((await q("select * from attendance where work_date='2026-11-05'")).length,1);await assert.rejects(run(1,1,'2026-11-03'),/직원을 찾지/);await assert.rejects(run(2,1,'2026-11-03'),/직원을 찾지/);
    await assert.rejects(run(2,3,'2999-01-01'),/오늘까지/);await assert.rejects(run(2,3,'2026-11-03',null,null),/시각을 넣어/);await assert.rejects(run(2,3,'2026-11-03','18:00','09:00'),/늦어야/);await assert.rejects(run(2,3,'2026-11-03','09:00','18:00',-1),/1440/);
    await db.exec("insert into att_months values('2026-11','확정')");await assert.rejects(run(1,3,'2026-11-03'),/확정된 달/);
    await db.exec(read('db/att_direct_edit_20261207_rollback.sql'));await assert.rejects(run(1,3,'2026-12-01'),/does not exist/);
  }finally{await db.close();}
});
