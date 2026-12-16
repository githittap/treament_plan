import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.env.PGLITE_PACKAGE_ROOT||'Z:/09_claude-output/_tmp/pglite-0.5.8/node_modules/@electric-sql/pglite';
if(!fs.existsSync(path.join(root,'dist/index.js'))){console.log('SKIP: PGlite 없음');process.exit(0);}
const {PGlite}=await import(pathToFileURL(path.join(root,'dist/index.js')).href);
const db=new PGlite();const q=s=>db.query(s).then(r=>r.rows);
const OWNER='00000000-0000-0000-0000-000000000001',MGR='00000000-0000-0000-0000-000000000002',STAFF='00000000-0000-0000-0000-000000000003';
const as=async(uid,sql)=>{await db.exec(`select set_config('app.uid','${uid}',false)`);return q(sql);};
try{
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    create table public.profiles(user_id uuid primary key,role text not null,active boolean not null default true,approved boolean not null default true);
    create table public.landing_events(id bigserial primary key,ip text,country text,city text,session_id text,ad text,visit_count integer,stay_sec integer,event_type text not null,detail jsonb,created_at timestamptz not null default now());
    create table public.visitor_ip_labels(key text primary key,label text not null,memo text not null default '',updated_at timestamptz not null default now());
    insert into public.profiles(user_id,role) values('${OWNER}','owner'),('${MGR}','manager'),('${STAFF}','staff');
  `);
  // (A) 한 기기지문에 방문자 2명(서로 다른 IP·ID) — 공유 기기. fp_aaaa1111
  // sA: IP .11, vid vA, clarity_link old4ld (page_view엔 ID 없음) / sB: IP .22, vid vB, ID newB22 + 같은 세션 안에 ID 2개(newB22, newB23)
  await db.exec(`
    insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
     ('192.0.2.11','KR','Sejong','sA','homepage',1,5,'page_view','{"device_fp":"fp_aaaa1111","vid":"vA","path":"/price.php","site":"homepage"}',now()-interval '20 days'),
     ('192.0.2.11','KR','Sejong','sA','homepage',1,6,'clarity_link','{"device_fp":"fp_aaaa1111","vid":"vA","clarity_id":"old4ld","site":"homepage"}',now()-interval '20 days'),
     ('192.0.2.22','KR','Busan','sB','homepage',1,5,'page_view','{"device_fp":"fp_aaaa1111","vid":"vB","clarity_id":"newB22","path":"/","site":"homepage"}',now()-interval '10 days'),
     ('192.0.2.22','KR','Busan','sB','homepage',1,7,'clarity_link','{"device_fp":"fp_aaaa1111","vid":"vB","clarity_id":"newB23","site":"homepage"}',now()-interval '10 days');
  `);
  // (B) 한 기기지문에 11개 서로 다른 ID(방문자 1명이 ID만 11번 바뀜) fp_bbbb2222 — 10개 제한 없이 전부 나와야 함
  let vals=[];for(let i=1;i<=11;i++){const id='id'+String(i).padStart(2,'0');vals.push(`('203.0.113.9','KR','Daejeon','sM${i}','implant',1,3,'page_view','{"device_fp":"fp_bbbb2222","vid":"vM","clarity_id":"${id}","path":"/"}',now()-interval '${i} days')`);}
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values ${vals.join(',')};`);
  // (C) 일반 방문자: 반복 2세션, ID 없음
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('198.51.100.5','KR','Seoul','sX','implant',1,1,'page_view','{"device_fp":"fp_cccc3333","vid":"vX","path":"/"}',now()-interval '9 days'),
    ('198.51.100.5','KR','Seoul','sY','implant',2,1,'page_view','{"device_fp":"fp_cccc3333","vid":"vX","path":"/"}',now()-interval '3 days');`);
  const sql=fs.readFileSync('db/traffic_longterm_clarity_20261216.sql','utf8');
  const rb=fs.readFileSync('db/traffic_longterm_clarity_20261216_rollback.sql','utf8');
  await db.exec(sql);
  const priv=async(r,fn)=>(await q(`select has_function_privilege('${r}','${fn}','execute') ok`))[0].ok;
  const LT='public.get_longterm_scouts(integer)',SR='public.search_traffic_by_query(text,integer)';
  for(const fn of [LT,SR]){
    assert.equal(await priv('anon',fn),false,'anon 실행 불가 '+fn);
    assert.equal(await priv('authenticated',fn),true);
    assert.equal(await priv('service_role',fn),true);
  }
  await assert.rejects(as(STAFF,'select * from public.get_longterm_scouts(90)'),/owner_only/);
  await assert.rejects(as(STAFF,"select * from public.search_traffic_by_query('id11',365)"),/owner_only/);
  for(const uid of [OWNER,MGR]){
    const rows=await as(uid,'select * from public.get_longterm_scouts(90)');
    assert.equal(rows.length,3);
    assert.equal(Object.keys(rows[0]).length,24);
    const a=rows.find(r=>r.device_fp==='fp_aaaa1111'),b=rows.find(r=>r.device_fp==='fp_bbbb2222'),c=rows.find(r=>r.device_fp==='fp_cccc3333');
    // B1: 공유 기기 표시 + ID별 실제 IP만
    assert.equal(a.shared_fp,true);
    assert.deepEqual(a.clarity_ids,['newB22','newB23','old4ld']);
    assert.deepEqual(a.clarity_ip_map,{old4ld:['192.0.2.11'],newB22:['192.0.2.22'],newB23:['192.0.2.22']});
    // B3: 11개 전부(10개 제한 없음), 한 방문자가 ID만 바뀐 기기도 공유로 표시
    assert.equal(b.clarity_ids.length,11);assert.ok(b.clarity_ids.includes('id11'));assert.equal(b.shared_fp,true);
    // 일반 방문자: 공유 아님·ID 없음
    assert.equal(c.shared_fp,false);assert.deepEqual(c.clarity_ids,[]);assert.deepEqual(c.clarity_ip_map,{});
  }
  // 서버 전체 검색(B3): 11번째 ID, 세션 안 두 번째 ID, IP, 지역, 와일드카드 이스케이프
  let r=await as(OWNER,"select * from public.search_traffic_by_query('id11',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'203.0.113.9');assert.deepEqual(r[0].clarity_ids,['id11']);assert.equal(r[0].shared_fp,true);
  r=await as(MGR,"select * from public.search_traffic_by_query('newB23',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'192.0.2.22');assert.deepEqual(r[0].clarity_ids,['newB22','newB23']);assert.equal(r[0].vid,'vB');assert.equal(r[0].shared_fp,true);
  r=await as(OWNER,"select * from public.search_traffic_by_query('old4ld',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'192.0.2.11');   // IP .22(다른 방문자)는 섞이지 않음
  r=await as(OWNER,"select * from public.search_traffic_by_query('Sejong',365)");assert.equal(r.length,1);
  r=await as(OWNER,"select * from public.search_traffic_by_query('%',365)");assert.equal(r.length,0);       // 와일드카드는 글자로 취급(1글자라 거절)
  r=await as(OWNER,"select * from public.search_traffic_by_query('%%',365)");assert.equal(r.length,0);
  r=await as(OWNER,"select * from public.search_traffic_by_query('id_1',365)");assert.equal(r.length,0);     // _ 는 한 글자 와일드카드가 아님
  r=await as(OWNER,"select * from public.search_traffic_by_query('x',365)");assert.equal(r.length,0);        // 2글자 미만
  r=await as(OWNER,"select * from public.search_traffic_by_query('old4ld',7)");assert.equal(r.length,0);      // 기간 밖
  // 롤백
  await db.exec(rb);
  const exists=async n=>(await q(`select count(*)::int n from pg_proc where proname='${n}'`))[0].n;
  assert.equal(await exists('search_traffic_by_query'),0);
  assert.equal(await exists('get_longterm_scouts'),1);
  assert.equal(await priv('anon',LT),false);assert.equal(await priv('authenticated',LT),true);assert.equal(await priv('service_role',LT),true);
  await assert.rejects(as(STAFF,'select * from public.get_longterm_scouts(90)'),/owner_only/);
  const rows=await as(MGR,'select * from public.get_longterm_scouts(90)');
  assert.equal(Object.keys(rows[0]).length,21);assert.ok(!('clarity_ids' in rows[0]));assert.equal(rows.length,3);
  console.log('PGLITE_TRAFFIC_LONGTERM_CLARITY_PASS: 24cols/acl/owner-manager-only/shared_fp/11ids/server-search/rollback-21cols');
}finally{await db.close();}
