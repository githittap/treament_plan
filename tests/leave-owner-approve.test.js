/* 원장도 연차를 바로 승인 — 운영 함수의 승인 부분과 같은 글을 가진 시험 함수에 실제 변경 SQL을 적용해 확인 */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const pkg=process.env.PGLITE_PACKAGE_ROOT||'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
test('DB: 원장이 승인하면 대표원장 기록·연차 사용 1번, 실장 승인은 예전과 같고 직원은 거절, 되돌리기 가능',{skip:!fs.existsSync(path.join(pkg,'dist/index.js'))},async()=>{
  const {PGlite}=await import(pathToFileURL(path.join(pkg,'dist/index.js')).href),db=new PGlite();
  try{
    await db.exec(`create schema auth;create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
     create table profiles(user_id uuid,name text);insert into profiles values(auth.uid(),'처리자');
     create function my_role() returns text language sql as $$select current_setting('t.role',true)$$;create function leave_manager_can_approve() returns boolean language sql as $$select false$$;
     create table leave_requests(id bigint,status text,chief_by text,chief_at timestamptz,owner_by text,owner_at timestamptz);create table leave_ledger(ref bigint,kind text);
     insert into leave_requests(id,status) select i,'대기' from generate_series(1,5) i;
     create function process_leave_request(p_id bigint,p_action text) returns void language plpgsql as $f$
declare r public.leave_requests%rowtype; role_name text:=public.my_role();
begin select * into r from public.leave_requests where id=p_id;
      if (role_name<>'chief' and not public.leave_manager_can_approve()) or r.status not in ('대기','1차승인') then raise exception 'chief approval is not allowed'; end if;
      update public.leave_requests as lr set status='승인',chief_by=(select p.name from public.profiles as p where p.user_id=auth.uid()),chief_at=now() where lr.id=p_id and lr.status in ('대기','1차승인');
      if not exists(select 1 from public.leave_ledger as ll where ll.ref=p_id and ll.kind='사용') then insert into public.leave_ledger values(p_id,'사용'); end if;
end $f$;
     create function process_leave_change(p_id bigint,p_action text) returns void language plpgsql as $f$
declare role_name text:=public.my_role(); begin if (p_action='approve' and role_name<>'chief' and not public.leave_manager_can_approve()) then raise exception 'chief approval or lead rejection required'; end if; end $f$;`);
    const run=async(role,id,fn='process_leave_request')=>{await db.query("select set_config('t.role',$1,false)",[role]);return db.query(`select ${fn}(${id},'approve')`);};
    await assert.rejects(run('owner',1),/not allowed/);await assert.rejects(run('owner',1,'process_leave_change'),/required/);
    const sql=read('db/leave_owner_approve_20261207.sql'),back=read('db/leave_owner_approve_20261207_rollback.sql');await db.exec(sql);await db.exec(sql);
    await run('owner',1);await run('chief',2);await run('owner',9,'process_leave_change');
    for(const role of ['staff','manager','deputy']){await assert.rejects(run(role,3),/not allowed/);await assert.rejects(run(role,3,'process_leave_change'),/required/);}
    await assert.rejects(run('owner',1),/not allowed/,'두 번 승인 안 됨');
    const rows=(await db.query('select id,status,chief_by,owner_by,owner_at is not null oa from leave_requests where id<3 order by id')).rows;
    assert.deepEqual(rows.map(r=>[r.status,r.chief_by,r.owner_by,r.oa]),[['승인',null,'처리자',true],['승인','처리자',null,false]]);
    assert.equal((await db.query('select * from leave_ledger')).rows.length,2);
    await db.exec(back);await db.exec(back);await assert.rejects(run('owner',4),/not allowed/);await run('chief',4);await assert.rejects(run('owner',4,'process_leave_change'),/required/);
  }finally{await db.close();}
});
test('화면: 원장에게 연차·변경 요청 승인 단추가 있다',()=>{
  const hr=read('hr.html');assert.match(hr,/ME\.role==='chief'\|\|ME\.role==='owner'\|\|\(ME\.role==='manager'[^?]*\?`<button class="mini stamp" onclick="leaveAct/);assert.match(hr,/\['owner','chief','manager'\]\.includes\(ME\.role\)\?` <button class="mini stamp" onclick="processLeaveChange/);
});
