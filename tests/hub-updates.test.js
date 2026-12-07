/* 업데이트 내역: 원장·매니저만 */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{pathToFileURL}=require('node:url');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8'),js=read('hub-updates.js'),texts=read('hub-texts.js');
function make(role,rows=[],store={}){
  const nodes={};for(const id of ['hubUpdatesBtn','hubUpdatesTitle','hubUpdatesBody','hubUpdatesMask'])nodes[id]={hidden:true,innerHTML:'',textContent:'',cls:new Set(),classList:{add(c){nodes[id].cls.add(c);},toggle(c,on){on?nodes[id].cls.add(c):nodes[id].cls.delete(c);}}};
  const c={nodes,queries:0,updates:[],Intl,Date,document:{getElementById:id=>nodes[id]},localStorage:{getItem:k=>store[k],setItem:(k,v)=>{store[k]=v;}},prompt:(q,d)=>q==='제목'?'새 제목':d,alert(){}};
  const sb={from(){c.queries++;let lo=0,hi=1e9,patch=null;const q={select:()=>q,order:()=>q,limit:n=>{hi=n-1;return q;},range:(a,b)=>{lo=a;hi=b;return q;},update:p=>{patch=p;return q;},eq:(k,id)=>{c.updates.push([id,patch]);return q;},then:r=>r({data:patch?[{id:1}]:[...rows].sort((a,b)=>b.id-a.id).slice(lo,hi+1),error:null})};return q;}};
  vm.createContext(c);vm.runInContext(js,c);return {c,nodes,start:()=>c.HubUpdates.start({sb,me:{id:'u',role}})};
}
const row=(id,o={})=>({id,released_at:'2026-12-07T06:00:00Z',kind:'새 기능',area:'출퇴근',title:'제목'+id,body:'',hidden:false,...o});
test('원장·매니저만 단추가 보이고 다른 역할은 조회도 안 한다',async()=>{
  for(const role of ['owner','manager']){const x=make(role,[row(1)]);await x.start();assert.equal(x.nodes.hubUpdatesBtn.hidden,false);}
  for(const role of ['chief','staff','deputy']){const x=make(role,[row(1)]);await x.start();await x.c.HubUpdates.open();assert.equal(x.nodes.hubUpdatesBtn.hidden,true);assert.equal(x.c.queries,0);}
});
test('안 본 글이 있으면 점이 켜지고 열면 꺼진다',async()=>{
  const store={},x=make('manager',[row(1),row(2)],store);await x.start();assert.ok(x.nodes.hubUpdatesBtn.cls.has('hu-dot'));
  await x.c.HubUpdates.open();assert.ok(!x.nodes.hubUpdatesBtn.cls.has('hu-dot'));assert.match(x.nodes.hubUpdatesBody.innerHTML,/안 본 것/);
  const y=make('manager',[row(1),row(2)],store);await y.start();assert.ok(!y.nodes.hubUpdatesBtn.cls.has('hu-dot'));
});
test('고치기·숨기기는 원장에게만 있고 글자는 안전하게 나온다',async()=>{
  const bad=[row(1,{title:'<img onerror=1>'})],m=make('manager',bad);await m.start();await m.c.HubUpdates.open();
  assert.ok(!m.nodes.hubUpdatesBody.innerHTML.includes('<img'));assert.doesNotMatch(m.nodes.hubUpdatesBody.innerHTML,/HubUpdates\.edit/);await m.c.HubUpdates.toggle(1);assert.equal(m.c.updates.length,0);
  const o=make('owner',[row(1)]);await o.start();await o.c.HubUpdates.open();await o.c.HubUpdates.edit(1);assert.equal(o.c.updates[0][1].title,'새 제목');assert.match(o.nodes.hubUpdatesBody.innerHTML,/새 제목/);
});
test('30건씩 더 보기',async()=>{
  const x=make('owner',Array.from({length:35},(_,i)=>row(i+1)));await x.start();await x.c.HubUpdates.open();assert.match(x.nodes.hubUpdatesBody.innerHTML,/HubUpdates\.more/);
  await x.c.HubUpdates.more();assert.equal((x.nodes.hubUpdatesBody.innerHTML.match(/<article/g)||[]).length,35);assert.doesNotMatch(x.nodes.hubUpdatesBody.innerHTML,/HubUpdates\.more/);
});
test('화면 글은 전부 허브 설정에서 고칠 수 있다',()=>{for(const m of js.matchAll(/T\('(updates\.[a-z_]+)','([^']*)'/g))assert.ok(texts.includes("add('"+m[1]+"'")&&texts.includes("'"+m[2]+"'"),m[1]);});
const pkg=process.env.PGLITE_PACKAGE_ROOT||'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
test('DB: 원장·매니저만 읽고 원장만 고치며 아무도 직접 넣거나 지우지 못한다',{skip:!fs.existsSync(path.join(pkg,'dist/index.js'))},async()=>{
  const {PGlite}=await import(pathToFileURL(path.join(pkg,'dist/index.js')).href),db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
      create function my_role() returns text language sql stable as $$select current_setting('t.role',true)$$;
      create function employee_hub_access_allowed() returns boolean language sql stable as $$select current_setting('t.ok',true)='1'$$;`);
    await db.exec(read('db/hub_updates_20261207.sql'));await db.exec(read('db/hub_updates_20261207.sql'));
    await db.exec("set role service_role;insert into hub_updates(kind,title) values('새 기능','a');insert into hub_updates(kind,title,hidden) values('고침','b',true);reset role;");
    const as=async(role,ok,sql)=>{await db.exec(`reset role;select set_config('t.role','${role}',false),set_config('t.ok','${ok}',false);set role authenticated;`);try{return await db.query(sql);}finally{await db.exec('reset role');}};
    const n=async(role,ok=1)=>(await as(role,ok,'select * from hub_updates')).rows.length;
    assert.deepEqual([await n('owner'),await n('manager'),await n('chief'),await n('staff'),await n('deputy'),await n('owner',0)],[2,1,0,0,0,0]);
    assert.equal((await as('owner',1,"update hub_updates set title='c' where id=1 returning id")).rows.length,1);
    assert.equal((await as('manager',1,"update hub_updates set title='d' where id=1 returning id")).rows.length,0);
    for(const sql of ["insert into hub_updates(kind,title) values('고침','x')",'delete from hub_updates',"update hub_updates set kind='고침'"])await assert.rejects(as('owner',1,sql),/permission denied/);
    await db.exec('set role anon');await assert.rejects(db.query('select * from hub_updates'),/permission denied/);
  }finally{await db.close();}
});
