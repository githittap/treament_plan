import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root=process.cwd(),pkg=process.env.PGLITE_PACKAGE_ROOT;
if(!pkg)throw new Error('PGLITE_PACKAGE_ROOT required');
const {PGlite}=await import(pathToFileURL(path.join(pkg,'dist/index.js')).href);
const db=new PGlite(),q=sql=>db.query(sql).then(r=>r.rows);
const read=file=>fs.readFileSync(path.join(root,file),'utf8');

try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
    create table auth.users(id uuid primary key);
    create table public.profiles(user_id uuid primary key,role text,dept text,active boolean default true,approved boolean default true,account_access_status text default '활성');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.test_uid',true),'')::uuid$$;
    create function public.my_role() returns text language sql stable security definer as $$select role from public.profiles where user_id=auth.uid()$$;
    create function public.employee_hub_access_allowed() returns boolean language sql stable security definer as $$select exists(select 1 from public.profiles where user_id=auth.uid() and active and approved and account_access_status<>'차단')$$;
    grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
    create table public.app_settings(key text primary key,value text not null,label text);
    create table public.hub_ui_texts(key text primary key,value text not null);
    create table public.push_events(id bigint generated always as identity primary key,event_key text unique,recipient_id uuid,event_type text,payload jsonb);
    create function public.p7_notify_recipients(text,uuid[],uuid) returns table(user_id uuid) language sql as $$select unnest($2)$$;
    create function public.enqueue_push_event(text,uuid,text,jsonb) returns bigint language plpgsql as $$declare v bigint;begin insert into public.push_events(event_key,recipient_id,event_type,payload) values($1,$2,$3,$4) on conflict(event_key) do update set event_key=excluded.event_key returning id into v;return v;end$$;
    insert into public.profiles(user_id,role,dept) values('10000000-0000-4000-8000-000000000002','manager','데스크');`);
  await db.exec(read('db/consultation_journal_draft.sql'));
  await db.exec(read('db/consultation_action_followup_draft.sql'));
  await db.exec(read('db/consultation_inbox.sql').replace('create extension if not exists pgcrypto with schema extensions;',()=>"create schema extensions;create function extensions.digest(text,text) returns bytea language sql as $$select decode(md5($1)||md5($1),'hex')$$;"));
  await db.exec(read('db/consultation_access_widen.sql'));
  await db.exec(read('db/consultation_inbox_followup_draft.sql'));
  await db.exec(read('db/consultation_inbox_handled.sql'));
  await db.exec(read('db/recall_list_20261008.sql'));
  await db.exec(`create or replace function public.inbox_handler_user_allowed(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
    select exists(select 1 from public.profiles p where p.user_id=p_user_id and p.active and p.approved and p.account_access_status is distinct from '차단' and p.role in ('manager','chief','owner'));
  $$;
  create or replace function public.inbox_handler_access() returns boolean language sql stable security definer set search_path='' as $$
    select auth.uid() is not null and public.employee_hub_access_allowed() and public.inbox_handler_user_allowed(auth.uid());
  $$;
  create or replace function public.consultation_inbox_assignee_allowed(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
    select public.inbox_handler_user_allowed(p_user_id);
  $$;`);
  await db.exec(read('db/consultation_inbox_dismissed_20261223.sql'));

  // Apply twice for idempotency
  const migration=read('db/consultation_inbox_auto_dismiss_20261223.sql');
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(`create trigger queue_consultation_push_event after insert on public.consultation_inbox for each row execute function public.queue_consultation_push_event();`);

  await db.exec(`set role service_role; select set_config('request.jwt.claim.role','service_role',false);`);
  const ingest=async(src,eid,sender,contact,subj,msg)=>(await q(`select status from public.consultation_inbox_ingest_service('${src}','${eid}',now(),${sender===null?'null':`'${sender}'`},${contact===null?'null':`'${contact}'`},${subj===null?'null':`'${subj}'`},'${msg}')`))[0].status;
  const pushCount=async()=>(await q(`select count(*)::int n from public.push_events`))[0].n;

  // Matched junk -> dismissed & 0 push events
  assert.equal(await ingest('daangn','j1',null,null,null,'업로드 중'),'dismissed');
  assert.equal(await ingest('daangn','j2','아산삼부르네상스더힐',null,null,'(광고) 아파트 가입 조건을 충족했어요'),'dismissed');
  assert.equal(await ingest('kakao','j3',null,null,null,'파트너센터\n채팅 리포트 - 카나나 상담매니저가 최근 7일간 20건의 문의를 해결했어요.'),'dismissed');
  await db.exec('reset role');
  assert.equal(await pushCount(),0,'dismissed junk must send 0 pushes');

  // Conservative hard shields -> MUST stay new
  await db.exec(`set role service_role; select set_config('request.jwt.claim.role','service_role',false);`);
  assert.equal(await ingest('daangn','s1',null,null,null,'업로드 중인데 임플란트 문의 010-1234-5678'),'new');
  assert.equal(await ingest('daangn','s2','홍길동',null,null,'업로드 중'),'new');
  assert.equal(await ingest('daangn','s3',null,null,null,'사업자 정보 보안 안내\n새 공고가 등록되었어요.'),'new');
  assert.equal(await ingest('daangn','s4',null,null,null,'💬 중요 메시지 알림 — 홍길동님이 답변을 기다리고 있어요'),'new');
  assert.equal(await ingest('kakao','s5',null,null,null,'아산정플란트치과의원 - 박철희\n업로드 중'),'new');
  assert.equal(await ingest('kakao','s6',null,null,null,'파트너센터\n최준용 채팅방에 카나나 상담매니저가 답변할 수 없는 문의가 있습니다.'),'new');
  assert.equal(await ingest('homepage','s7',null,null,null,'(광고) 문의입니다'),'new');
  await db.exec('reset role');
  assert.ok(await pushCount()>=7,'all shielded real rows must still enqueue push');

  // Broken JSON fails open to 'new'
  await db.exec(`update public.app_settings set value='not json' where key='inbox.auto_dismiss_rules'`);
  await db.exec(`set role service_role; select set_config('request.jwt.claim.role','service_role',false);`);
  assert.equal(await ingest('daangn','b1',null,null,null,'업로드 중'),'new');
  await db.exec('reset role');

  // Pattern < 3 chars is ignored
  await db.exec(`update public.app_settings set value='[{"source":"daangn","pattern":"중","require_empty_sender":true,"enabled":true}]' where key='inbox.auto_dismiss_rules'`);
  await db.exec(`set role service_role; select set_config('request.jwt.claim.role','service_role',false);`);
  assert.equal(await ingest('daangn','b2',null,null,null,'업로드 중'),'new');
  await db.exec('reset role');

  // Rollback restores 'new'
  await db.exec(read('db/consultation_inbox_auto_dismiss_20261223_rollback.sql'));
  await db.exec(`set role service_role; select set_config('request.jwt.claim.role','service_role',false);`);
  assert.equal(await ingest('daangn','rb1',null,null,null,'업로드 중'),'new');

  console.log('PGLITE_CONSULTATION_INBOX_AUTO_DISMISS_PASS');
}catch(err){
  console.error('PGLITE_CONSULTATION_INBOX_AUTO_DISMISS_FAIL',err.message);
  process.exitCode=1;
}finally{
  await db.close();
}
