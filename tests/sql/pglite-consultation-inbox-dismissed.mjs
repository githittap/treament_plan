import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root=process.cwd(),pkg=process.env.PGLITE_PACKAGE_ROOT;
if(!pkg)throw new Error('PGLITE_PACKAGE_ROOT required');
const {PGlite}=await import(pathToFileURL(path.join(pkg,'dist/index.js')).href);
const db=new PGlite(),q=sql=>db.query(sql).then(r=>r.rows);
const ids={
  owner:'10000000-0000-4000-8000-000000000001',
  manager:'10000000-0000-4000-8000-000000000002',
  chief:'10000000-0000-4000-8000-000000000003',
  desk:'10000000-0000-4000-8000-000000000004',
  staff:'10000000-0000-4000-8000-000000000005'
};
const as=async who=>{
  await db.exec('reset role');
  await db.exec(`select set_config('app.test_uid','${ids[who]||''}',false);set role ${who==='anon'?'anon':'authenticated'}`);
};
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
    create table public.push_events(id bigint generated always as identity primary key,event_key text unique,recipient_id uuid,event_type text check(event_type in ('consultation_received','suggestion_commented')),payload jsonb,claim_token uuid,claimed_at timestamptz);
    create function public.enqueue_push_event(text,uuid,text,jsonb) returns bigint language plpgsql as $$declare v bigint;begin insert into public.push_events(event_key,recipient_id,event_type,payload) values($1,$2,$3,$4) on conflict(event_key) do update set event_key=excluded.event_key returning id into v;return v;end$$;`);
  for(const [who,id] of Object.entries(ids)){
    await db.exec(`insert into auth.users values('${id}');insert into public.profiles(user_id,role,dept,account_access_status) values('${id}','${who==='desk'?'staff':who}','${who==='desk'?'데스크':'진료실'}','활성');`);
  }
  await db.exec(read('db/consultation_journal_draft.sql'));
  await db.exec(read('db/consultation_action_followup_draft.sql'));
  await db.exec(read('db/consultation_inbox.sql').replace('create extension if not exists pgcrypto with schema extensions;',()=>"create schema extensions;create function extensions.digest(text,text) returns bytea language sql as $$select decode(md5($1)||md5($1),'hex')$$;"));
  await db.exec(read('db/consultation_access_widen.sql'));
  await db.exec(read('db/consultation_inbox_followup_draft.sql'));
  await db.exec(read('db/consultation_inbox_handled.sql'));
  await db.exec(read('db/recall_list_20261008.sql'));
  await db.exec(`create or replace function public.inbox_handler_user_allowed(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
    select exists(select 1 from public.profiles p where p.user_id=p_user_id and p.active and p.approved and p.account_access_status is distinct from '차단' and (p.role in ('manager','chief','owner') or (p.role='staff' and p.dept='데스크')));
  $$;
  create or replace function public.inbox_handler_access() returns boolean language sql stable security definer set search_path='' as $$
    select auth.uid() is not null and public.employee_hub_access_allowed() and public.inbox_handler_user_allowed(auth.uid());
  $$;
  create or replace function public.consultation_inbox_assignee_allowed(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
    select public.inbox_handler_user_allowed(p_user_id);
  $$;`);

  // Apply migration twice (idempotency)
  const migration=read('db/consultation_inbox_dismissed_20261223.sql');
  await db.exec(migration);
  await db.exec(migration);

  // Seed rows
  const recallRow=(await q(`insert into public.consultation_inbox(source,sender_name,message,status,next_contact_on) values('daangn',null,'업로드 중','recall_1',(now() at time zone 'Asia/Seoul')::date + 3) returning id`))[0].id;
  const openRow=(await q(`insert into public.consultation_inbox(source,sender_name,message,status) values('daangn',null,'광고','new') returning id`))[0].id;
  const journalId=(await q(`insert into public.consultation_journals(patient_name,source_sheet,consultation_note,author_id) values('홍길동','원본','상담 내용','${ids.owner}') returning id`))[0].id;
  const convertedRow=(await q(`insert into public.consultation_inbox(source,sender_name,message,status,journal_id) values('homepage','홍길동','진짜 문의','converted','${journalId}') returning id`))[0].id;

  // Non-handler staff cannot dismiss (RLS filters out row so 0 rows updated)
  await as('staff');
  const staffAttempt=await q(`update public.consultation_inbox set status='dismissed' where id='${openRow}' returning id`);
  assert.equal(staffAttempt.length,0,'non-handler staff cannot update to dismissed');

  // Desk handler can dismiss recall row: stamps handled_by/handled_at and clears next_contact_on
  await as('desk');
  const dismissed=(await q(`update public.consultation_inbox set status='dismissed' where id='${recallRow}' returning status,handled_by,handled_at,next_contact_on`))[0];
  assert.equal(dismissed.status,'dismissed');
  assert.equal(dismissed.handled_by,ids.desk);
  assert.ok(dismissed.handled_at);
  assert.equal(dismissed.next_contact_on,null,'dismissed clears next_contact_on');

  // Manager cannot dismiss converted row (journal_id is not null)
  await as('manager');
  await assert.rejects(
    q(`update public.consultation_inbox set status='dismissed' where id='${convertedRow}'`),
    /row-level security/
  );

  // Reopen dismissed -> new clears handled_by/handled_at
  await as('manager');
  const reopened=(await q(`update public.consultation_inbox set status='new' where id='${recallRow}' returning status,handled_by,handled_at`))[0];
  assert.equal(reopened.status,'new');
  assert.equal(reopened.handled_by,null);
  assert.equal(reopened.handled_at,null);

  // Dismiss openRow to verify rollback guard refuses when dismissed rows exist
  await as('owner');
  await q(`update public.consultation_inbox set status='dismissed' where id='${openRow}'`);
  await db.exec('reset role');
  const rollback=read('db/consultation_inbox_dismissed_20261223_rollback.sql');
  await assert.rejects(db.exec(rollback),/rollback refused: dismissed rows exist/);

  // After restoring openRow to new, rollback succeeds cleanly
  await db.exec(`update public.consultation_inbox set status='new' where id='${openRow}'`);
  await db.exec(rollback);
  await assert.rejects(
    q(`update public.consultation_inbox set status='dismissed' where id='${openRow}'`),
    /consultation_inbox_status_check/
  );

  console.log('PGLITE_CONSULTATION_INBOX_DISMISSED_PASS');
}catch(err){
  console.error('PGLITE_CONSULTATION_INBOX_DISMISSED_FAIL',err.message);
  process.exitCode=1;
}finally{
  await db.close();
}
