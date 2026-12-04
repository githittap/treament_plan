// 2026-12-04 수기 출퇴근 승인 — 원장·실장·매니저 같은 권한(원장 2차 지시): db/manual_attendance_approvers_20261204.sql + manual_attendance_equal_approvers_20261204.sql
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const packageRoot=process.env.PGLITE_PACKAGE_ROOT;if(!packageRoot)process.exit(0);
const {PGlite}=await import(pathToFileURL(path.join(packageRoot,'dist/index.js')).href);const db=new PGlite();const q=s=>db.query(s).then(r=>r.rows);
const manager='55555555-5555-5555-5555-555555555555',chief='11111111-1111-1111-1111-111111111111',staff='22222222-2222-2222-2222-222222222222',owner='33333333-3333-3333-3333-333333333333',other='44444444-4444-4444-4444-444444444444';
try{
  await db.exec(`create role anon; create role authenticated; create schema auth;
  create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.test_uid',true),'')::uuid $$;
  create table public.profiles(user_id uuid primary key,name text,active boolean default true,approved boolean default true,account_access_status text default '활성',role text);
  create or replace function public.my_role() returns text language sql stable as $$ select coalesce((select role from public.profiles where user_id=auth.uid()),'') $$;
  create or replace function public.employee_hub_access_allowed() returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.profiles p where p.user_id=auth.uid() and p.active and p.approved and p.account_access_status='활성')$$;
  create table public.attendance(user_id uuid,work_date date,clock_in time,clock_out time,source text,late_min int default 0,early_min int default 0,overtime_min int default 0,memo text,primary key(user_id,work_date));
  create table public.attendance_issues(id bigint generated always as identity primary key,user_id uuid,work_date date,type text check(type in ('시업누락','종업누락','정정')),reason text,rule_label text,status text default '대기' check(status in ('대기','실장승인','원장확정','반려')),chief_by text,chief_at timestamptz,owner_by text,owner_at timestamptz,created_at timestamptz default now());
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated; grant select on public.profiles to authenticated;
  grant select,insert,update on public.attendance,public.attendance_issues to authenticated;
  create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id bigint generated always as identity primary key,bucket_id text,name text,owner text,owner_id text,version text,metadata jsonb default '{}'::jsonb,user_metadata jsonb default '{}'::jsonb);grant usage on schema storage to authenticated;grant select,insert,delete on storage.objects to authenticated;alter table storage.objects enable row level security;
  create policy attendance_issues_select_test on public.attendance_issues for select to authenticated using (user_id=auth.uid() or public.my_role() in ('chief','owner'));
  insert into public.profiles(user_id,name,active,approved,role) values('${chief}','합성실장',true,true,'chief'),('${staff}','합성직원',true,true,'staff'),('${owner}','합성원장',true,true,'owner'),('${other}','합성다른직원',true,true,'staff'),('${manager}','합성매니저',true,true,'manager');
  insert into public.attendance values('${staff}','2026-09-22','09:00','18:00','fp',0,0,0,'원본');
  insert into public.attendance_issues(user_id,work_date,type,reason,rule_label) values('${staff}','2026-09-22','시업누락','지문 단일 인식(자동 감지)','자동');`+fs.readFileSync('db/attendance_issue_resolution_release.sql','utf8'));
  await db.exec(fs.readFileSync('db/attendance_issue_evidence.sql','utf8'));
  await db.exec(fs.readFileSync('db/manual_attendance_approvers_20261204.sql','utf8'));
  await db.exec(fs.readFileSync('db/manual_attendance_equal_approvers_20261204.sql','utf8'));
  await db.exec(fs.readFileSync('db/manual_attendance_fp_oneclick_20261204.sql','utf8'));
  await db.exec(`insert into public.attendance values('${staff}','2026-10-14','09:00','18:00','fp',0,0,0,'지문')`);
  await q('set role authenticated');
  const as=uid=>q(`select set_config('app.test_uid','${uid}',false)`);
  const submit=async(uid,date)=>{await as(uid);return (await q(`select id from public.submit_manual_attendance('${date}','09:00','18:00',0,0,'',0,'시험 입력',true)`))[0].id;};
  const review=async(uid,id,action)=>{await as(uid);return (await q(`select status from public.review_manual_attendance(${id},'${action}')`))[0].status;};
  const fails=async(uid,id,action,re)=>{let e='';try{await review(uid,id,action)}catch(x){e=String(x)}assert.match(e,re);};
  // 1) 세 명 누구든 승인 한 번 → 원장확정(지문 없는 날은 수기 근태로 들어감)
  const a=await submit(staff,'2026-10-05');assert.equal(await review(manager,a,'approve'),'원장확정');
  await as(owner);assert.equal((await q(`select source from public.attendance where user_id='${staff}' and work_date='2026-10-05'`))[0].source,'manual');
  const b=await submit(staff,'2026-10-06');assert.equal(await review(chief,b,'approve'),'원장확정');
  const b2=await submit(staff,'2026-10-07');assert.equal(await review(owner,b2,'approve'),'원장확정');
  await fails(manager,a,'approve',/immutable/);
  // 2) 반려도 세 명 같음
  const c=await submit(staff,'2026-10-08');assert.equal(await review(manager,c,'reject'),'반려');
  // 3) 자기 건은 셋 다 못 함 — 다른 사람이 처리
  const e=await submit(manager,'2026-10-09');await fails(manager,e,'approve',/cannot review own/);await fails(manager,e,'reject',/cannot review own/);assert.equal(await review(chief,e,'approve'),'원장확정');
  const f=await submit(chief,'2026-10-12');await fails(chief,f,'approve',/cannot review own/);assert.equal(await review(manager,f,'approve'),'원장확정');
  // 4) 직원은 승인 못 함
  const g=await submit(other,'2026-10-13');await fails(staff,g,'approve',/not allowed/);
  // 5) 지문 기록이 있고 인식오류 승인이 없는 날: 실장승인에서 멈춤 · 다시 승인하면 이유를 알림 · 지문 기록은 그대로
  const h=await submit(staff,'2026-10-14');assert.equal(await review(manager,h,'approve'),'원장확정');
  await as(owner);assert.equal((await q(`select source from public.attendance where user_id='${staff}' and work_date='2026-10-14'`))[0].source,'fp','지문 원본은 그대로');
  assert.deepEqual((await q(`select i.rule_label,i.status,i.type,r.clock_in::text from public.attendance_issues i join public.attendance_issue_resolutions r on r.issue_id=i.id where i.user_id='${staff}' and i.work_date='2026-10-14'`)),[{rule_label:'지문인식오류',status:'원장확정',type:'정정',clock_in:'09:00:00'}],'소명을 만들어 승인 + 인정 근태');
  // 6) 열린 자동 소명이 이미 있으면 새로 만들지 않고 그것을 승인
  await db.exec(`reset role; insert into public.attendance values('${staff}','2026-10-15','09:30','18:00','fp',30,0,0,'지문'); insert into public.attendance_issues(user_id,work_date,type,reason,rule_label) values('${staff}','2026-10-15','시업누락','자동 감지','자동'); set role authenticated;`);
  const k=await submit(staff,'2026-10-15');assert.equal(await review(chief,k,'approve'),'원장확정');
  await as(owner);assert.deepEqual((await q(`select count(*)::int n, min(status) s, min(rule_label) l from public.attendance_issues where user_id='${staff}' and work_date='2026-10-15'`))[0],{n:1,s:'원장확정',l:'지문인식오류'});
  console.log('pglite manual-attendance-equal-approvers 20261204 ok');
}finally{await db.close();}
