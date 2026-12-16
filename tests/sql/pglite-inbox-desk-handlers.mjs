import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(path.join(process.env.PGLITE_PACKAGE_ROOT,'dist/index.js')).href);
const db=new PGlite(),q=sql=>db.query(sql).then(r=>r.rows);
const U={owner:'11111111-1111-1111-1111-111111111111',chief:'22222222-2222-2222-2222-222222222222',desk:'33333333-3333-3333-3333-333333333333',named:'44444444-4444-4444-4444-444444444444',plain:'55555555-5555-5555-5555-555555555555',bak:'212cef7e-8aab-4f72-b78d-4dfca59581e0'},inbox='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const as=async id=>db.exec(`reset role;set role authenticated;select set_config('app.uid','${id}',false)`);
try{
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
  insert into auth.users values${Object.values(U).map(u=>`('${u}')`).join(',')};
  create table public.profiles(user_id uuid primary key,name text,role text,dept text,active boolean default true,approved boolean default true,account_access_status text);
  insert into public.profiles(user_id,name,role,dept) values('${U.owner}','원장','owner',null),('${U.chief}','실장','chief',null),('${U.desk}','홍데스크','staff','데스크'),('${U.named}','임은숙','staff','진료실'),('${U.plain}','김직원','staff','진료실'),('${U.bak}','Bakirova Meerim','staff','통역');
  create table public.app_settings(key text primary key,value text,label text);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
  create function public.my_role() returns text language sql stable security definer as $$select role from public.profiles where user_id=auth.uid()$$;
  create function public.employee_hub_access_allowed() returns boolean language sql stable as $$select auth.uid() is not null$$;
  create function public.consultation_inbox_assignee_allowed(uuid) returns boolean language sql stable as $$select true$$;
  create table public.consultation_inbox(id uuid primary key,status text not null constraint consultation_inbox_status_check check(status in ('new','in_progress','closed','converted')),journal_id uuid,assigned_to uuid);
  insert into public.consultation_inbox values('${inbox}','new',null,null);
  alter table public.consultation_inbox enable row level security;create policy inbox_read on public.consultation_inbox for select to authenticated using(true);
  grant usage on schema auth,public to authenticated;grant execute on function auth.uid(),public.my_role(),public.employee_hub_access_allowed() to authenticated;
  grant select,update on public.consultation_inbox to authenticated;grant select on public.app_settings to authenticated;`);
  await db.exec(fs.readFileSync('db/consultation_inbox_followup_draft.sql','utf8'));
  await db.exec(fs.readFileSync('db/inbox_desk_handlers_20261216.sql','utf8'));
  const ids=(await q(`select value from public.app_settings where key='inbox.handler_ids'`))[0].value.split(',');
  assert.ok(ids.includes(U.named)&&ids.includes(U.bak),'이름·고정 id로 명단 채움');
  assert.ok(!ids.includes(U.plain)&&!ids.includes(U.desk),'일반 직원은 명단에 없고, 데스크 부서는 명단 없이 자동');
  for(const [who,okWant] of [['owner',true],['chief',true],['desk',true],['named',true],['bak',true],['plain',false]]){
    await as(U[who]);
    const upd=await q(`update public.consultation_inbox set status='closed' where id='${inbox}' returning id`);
    assert.equal(upd.length>0,okWant,who+' 상태 변경');
    if(okWant){await q(`select public.consultation_inbox_record_reply('${inbox}','처리 메모')`);}
    else{await assert.rejects(q(`select public.consultation_inbox_record_reply('${inbox}','위조')`),/write access required/);}
    assert.equal((await q(`select count(*)::int n from public.consultation_inbox_replies`))[0].n>0,okWant,who+' 처리 메모 읽기');
    await db.exec('reset role');await db.exec(`update public.consultation_inbox set status='new';delete from public.consultation_inbox_replies`);
  }
  await db.exec('reset role;update public.profiles set approved=false where user_id=\''+U.desk+'\'');
  await as(U.desk);assert.equal((await q(`update public.consultation_inbox set status='closed' returning id`)).length,0,'승인 안 된 계정은 불가');
  await db.exec('reset role;update public.profiles set approved=true where user_id=\''+U.desk+'\'');
  await db.exec(fs.readFileSync('db/inbox_desk_handlers_20261216_rollback.sql','utf8'));
  await as(U.desk);assert.equal((await q(`update public.consultation_inbox set status='closed' returning id`)).length,0,'되돌리면 데스크 불가');
  console.log('PGLITE_INBOX_DESK_HANDLERS_PASS');
}finally{await db.close();}
