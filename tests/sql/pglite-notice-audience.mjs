// 공지 「보는 사람」(db/notice_audience_20261201.sql) 시험 — 누가 보나 · 읽기 정책 · 알림 받는 사람 · 되돌리기
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(path.join(process.env.PGLITE_PACKAGE_ROOT,'dist/index.js')).href);
const db=new PGlite(),q=(sql,p)=>db.query(sql,p).then(r=>r.rows);
const read=file=>fs.readFileSync(file,'utf8');
const id=n=>'00000000-0000-0000-0000-00000000000'+n;
try{
 await db.exec(`create schema auth; create role authenticated; create role anon; create role service_role;
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
  create table public.profiles(user_id uuid primary key,name text,role text,job_group text,dept text,active boolean default true,approved boolean default true,account_access_status text default '활성');
  create table public.notices(id bigint generated always as identity primary key,title text not null,body text,author_id uuid,audience text[] default null);
  alter table public.notices enable row level security;
  create policy notices_select_authenticated on public.notices for select to authenticated using (true);
  grant select on public.notices to authenticated;
  create table public.push_events(id bigint generated always as identity primary key,event_key text unique,recipient_id uuid,event_type text,payload jsonb);
  create function public.enqueue_push_event(p_event_key text,p_recipient_id uuid,p_event_type text,p_payload jsonb) returns bigint language sql as $$insert into public.push_events(event_key,recipient_id,event_type,payload) values(p_event_key,p_recipient_id,p_event_type,p_payload) on conflict(event_key) do nothing returning id$$;
  create function public.p7_notify_recipients(p_kind text,p_users uuid[],p_actor uuid) returns table(user_id uuid) language sql as $$select unnest(p_users)$$;
  create function public.queue_notice_push_event() returns trigger language plpgsql as $f$begin return new; end$f$;
  create trigger queue_notice_push_event after insert on public.notices for each row execute function public.queue_notice_push_event();
  insert into public.profiles(user_id,name,role,job_group,dept) values
   ('${id(1)}','원장','owner',null,null),('${id(2)}','실장','chief',null,null),('${id(3)}','매니저','manager',null,null),
   ('${id(4)}','데스크A','staff','desk',null),('${id(5)}','데스크B','staff',null,'데스크'),('${id(6)}','진료실','staff','clinical_consult','진료실');`);
 const mig=read('db/notice_audience_20261201.sql');
 await db.exec(mig);await db.exec(mig); // 두 번 돌려도 안전
 const sees=async(aud,u)=>(await q('select public.notice_audience_for_user($1,$2) v',[aud,id(u)]))[0].v;
 assert.deepEqual(await Promise.all([1,2,3,4,5,6].map(u=>sees(null,u))),[true,true,true,true,true,true],'비어 있으면 전 직원');
 assert.deepEqual(await Promise.all([1,2,3,4,5,6].map(u=>sees([],u))),[true,true,true,true,true,true]);
 assert.deepEqual(await Promise.all([1,2,3,4,5,6].map(u=>sees(['all'],u))),[true,true,true,true,true,true]);
 assert.deepEqual(await Promise.all([1,2,3,4,5,6].map(u=>sees(['chief','manager'],u))),[true,true,true,false,false,false],'실장·매니저만(원장은 늘)');
 assert.deepEqual(await Promise.all([1,2,3,4,5,6].map(u=>sees(['desk'],u))),[true,false,false,true,true,false],'데스크(직무·부서 둘 다)');
 assert.deepEqual(await Promise.all([1,2,3,4,5,6].map(u=>sees(['staff'],u))),[true,false,false,true,true,true],'일반 직원 전부');
 // 알림: 보는 사람에게만(작성자=원장 제외)
 await q(`insert into public.notices(title,author_id,audience) values('실장·매니저용','${id(1)}','{chief,manager}')`);
 await q(`insert into public.notices(title,author_id) values('전 직원용','${id(1)}')`);
 const rec=async t=>(await q(`select recipient_id::text r from public.push_events e join public.notices n on e.event_key like 'notice:'||n.id||':%' where n.title=$1 order by 1`,[t])).map(x=>x.r);
 assert.deepEqual(await rec('실장·매니저용'),[id(2),id(3)]);
 assert.deepEqual(await rec('전 직원용'),[id(2),id(3),id(4),id(5),id(6)]);
 // 읽기 정책: 진료실 직원에겐 실장·매니저용 공지가 안 보임, 작성자는 늘 봄
 const list=async u=>{await db.exec(`set app.uid='${id(u)}'; set role authenticated;`);try{return (await q('select title from public.notices order by id')).map(r=>r.title);}finally{await db.exec('reset role;');}};
 assert.deepEqual(await list(6),['전 직원용']);
 assert.deepEqual(await list(3),['실장·매니저용','전 직원용']);
 await q(`insert into public.notices(title,author_id,audience) values('매니저가 쓴 데스크용','${id(3)}','{desk}')`);
 assert.ok((await list(3)).includes('매니저가 쓴 데스크용'),'작성자는 자기 공지를 봄');
 // 되돌리기: 다시 모두에게 · 칸은 남음
 await db.exec(read('db/notice_audience_20261201_rollback.sql'));
 assert.deepEqual(await list(6),['실장·매니저용','전 직원용','매니저가 쓴 데스크용']);
 assert.equal((await q("select count(*)::int n from information_schema.columns where table_name='notices' and column_name='audience'"))[0].n,1);
 console.log('PGLITE_NOTICE_AUDIENCE_PASS: who-sees, desk by job/dept, push recipients, select policy, author sees own, rollback');
}catch(error){console.error('PGLITE_NOTICE_AUDIENCE_FAIL',error.message,error.stack);process.exitCode=1;}finally{await db.close();}
