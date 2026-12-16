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
    create table public.landing_events(id bigserial primary key,ip text,country text,city text,session_id text,ad text,event_type text not null,detail jsonb,created_at timestamptz not null default now());
    create table public.visitor_ip_labels(key text primary key,label text not null,memo text not null default '',updated_at timestamptz not null default now());
    insert into public.profiles(user_id,role) values('${OWNER}','owner'),('${MGR}','manager'),('${STAFF}','staff');
  `);
  // 2일 이상 떨어진 2세션: page_view엔 clarity_id 없고 clarity_link에만 있음 + clarity 없는 다른 방문자 2세션
  await db.exec(`
    insert into public.landing_events(ip,country,city,session_id,ad,event_type,detail,created_at) values
     ('119.204.91.196','KR','Sejong','sA','homepage','page_view','{"device_fp":"fp_aaaa1111","path":"/price.php","site":"homepage"}',now()-interval '20 days'),
     ('119.204.91.196','KR','Sejong','sA','homepage','clarity_link','{"device_fp":"fp_aaaa1111","clarity_id":"old4ld","site":"homepage"}',now()-interval '20 days'),
     ('119.204.91.196','KR','Sejong','sB','homepage','page_view','{"device_fp":"fp_aaaa1111","path":"/","site":"homepage"}',now()-interval '10 days'),
     ('1.2.3.4','KR','Busan','sC','implant','page_view','{"device_fp":"fp_bbbb2222","path":"/"}',now()-interval '9 days'),
     ('1.2.3.4','KR','Busan','sD','implant','page_view','{"device_fp":"fp_bbbb2222","path":"/"}',now()-interval '3 days');
  `);
  const sql=fs.readFileSync('db/traffic_longterm_clarity_20261216.sql','utf8');
  const rb=fs.readFileSync('db/traffic_longterm_clarity_20261216_rollback.sql','utf8');
  await db.exec(sql);
  const priv=async r=>(await q(`select has_function_privilege('${r}','public.get_longterm_scouts(integer)','execute') ok`))[0].ok;
  assert.equal(await priv('anon'),false,'anon 실행 불가');
  assert.equal(await priv('authenticated'),true);
  assert.equal(await priv('service_role'),true);
  await assert.rejects(as(STAFF,'select * from public.get_longterm_scouts(90)'),/owner_only/);
  for(const uid of [OWNER,MGR]){
    const rows=await as(uid,'select * from public.get_longterm_scouts(90) order by cluster_key');
    assert.equal(rows.length,2);
    const a=rows.find(r=>r.device_fp==='fp_aaaa1111'),b=rows.find(r=>r.device_fp==='fp_bbbb2222');
    assert.deepEqual(a.clarity_ids,['old4ld']);assert.equal(a.city,'Sejong');assert.equal(a.country,'KR');assert.equal(a.session_count,2);
    assert.deepEqual(b.clarity_ids,[]);
    assert.equal(Object.keys(a).length,22);
  }
  // 기간 밖(7일)에서는 sA 사라짐
  assert.equal((await as(OWNER,'select * from public.get_longterm_scouts(7)')).length,0);
  await db.exec(rb);
  assert.equal(await priv('anon'),false);assert.equal(await priv('authenticated'),true);assert.equal(await priv('service_role'),true);
  await assert.rejects(as(STAFF,'select * from public.get_longterm_scouts(90)'),/owner_only/);
  const rows=await as(MGR,'select * from public.get_longterm_scouts(90)');
  assert.equal(Object.keys(rows[0]).length,21);assert.ok(!('clarity_ids' in rows[0]));assert.equal(rows.length,2);
  console.log('PGLITE_TRAFFIC_LONGTERM_CLARITY_PASS: migrate/acl/owner-manager-only/clarity_ids/rollback-21cols');
}finally{await db.close();}
