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
  // (D) 같은 세션 안에서 IP가 바뀜(Wi-Fi↔LTE): sSw 안에 .31(cidSwA)·.32(cidSwB), 다른 세션 sSw2 는 .31
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.31','KR','Seoul','sSw','homepage',1,5,'page_view','{"device_fp":"fp_sw000001","vid":"vS","clarity_id":"cidSwA","path":"/","site":"homepage"}',now()-interval '6 days'),
    ('192.0.2.32','KR','Busan','sSw','homepage',1,6,'page_view','{"device_fp":"fp_sw000001","vid":"vS","clarity_id":"cidSwB","path":"/","site":"homepage"}',now()-interval '6 days'+interval '1 minute'),
    ('192.0.2.31','KR','Seoul','sSw2','homepage',1,5,'page_view','{"device_fp":"fp_sw000001","vid":"vS","clarity_id":"cidSwA","path":"/","site":"homepage"}',now()-interval '2 days');`);
  // (E) 같은 세션 안에 방문자 ID 2개(v1·v2) — 두 함수 모두 공유 기기로 판정해야 함
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('198.51.100.50','KR','Seoul','sV','implant',1,2,'page_view','{"device_fp":"fp_vv000001","vid":"v1","path":"/"}',now()-interval '8 days'),
    ('198.51.100.50','KR','Seoul','sV','implant',1,3,'page_view','{"device_fp":"fp_vv000001","vid":"v2","path":"/"}',now()-interval '8 days'+interval '1 minute'),
    ('198.51.100.50','KR','Seoul','sV2','implant',1,2,'page_view','{"device_fp":"fp_vv000001","vid":"v1","path":"/"}',now()-interval '1 days');`);
  // B5: 운영에 이미 있는 21열 get_longterm_scouts 를 먼저 설치하고(세션 중 IP가 .30→.32로 바뀐 자료 포함), 마이그레이션 전후로 결과·권한이 100% 같은지 본다
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.230','KR','Seoul','sB5a','homepage',1,5,'page_view','{\"device_fp\":\"fp_b5000001\",\"vid\":\"vB5\",\"path\":\"/\",\"site\":\"homepage\"}',now()-interval '5 days'),
    ('192.0.2.232','KR','Seoul','sB5a','homepage',1,5,'page_view','{\"device_fp\":\"fp_b5000001\",\"vid\":\"vB5\",\"path\":\"/\",\"site\":\"homepage\"}',now()-interval '5 days'+interval '1 minute'),
    ('192.0.2.232','KR','Seoul','sB5b','homepage',1,5,'page_view','{\"device_fp\":\"fp_b5000001\",\"vid\":\"vB5\",\"path\":\"/\",\"site\":\"homepage\"}',now()-interval '1 days');`);
  await db.exec(fs.readFileSync('tests/sql/legacy_get_longterm_scouts_21.sql','utf8'));
  const legacySnap=async()=>JSON.stringify(await as(OWNER,'select * from public.get_longterm_scouts(90)'));
  const legacyAcl=async()=>(await q("select proacl::text a from pg_proc where proname='get_longterm_scouts'"))[0].a;
  const legacyBefore=await legacySnap(),legacyAclBefore=await legacyAcl();
  const legacyBeforeRows=JSON.parse(legacyBefore);
  assert.equal(Object.keys(legacyBeforeRows[0]).length,21);
  const sql=fs.readFileSync('db/traffic_longterm_clarity_20261216.sql','utf8');
  const rb=fs.readFileSync('db/traffic_longterm_clarity_20261216_rollback.sql','utf8');
  await db.exec(sql);
  assert.equal(await legacySnap(),legacyBefore,'B5: 기존 get_longterm_scouts 결과가 마이그레이션 전후로 같아야 함');
  assert.equal(await legacyAcl(),legacyAclBefore,'B5: 기존 함수 권한 불변');
  const b5Legacy=legacyBeforeRows.find(r=>r.device_fp==='fp_b5000001');
  assert.deepEqual(b5Legacy.ips,['192.0.2.232']);
  const priv=async(r,fn)=>(await q(`select has_function_privilege('${r}','${fn}','execute') ok`))[0].ok;
  const LT='public.get_longterm_scouts_v2(integer)',SR='public.search_traffic_by_query(text,integer)';
  for(const fn of [LT,SR]){
    assert.equal(await priv('anon',fn),false,'anon 실행 불가 '+fn);
    assert.equal(await priv('authenticated',fn),true);
    assert.equal(await priv('service_role',fn),true);
  }
  for(const fn of ['public.traffic_norm_ip(text)','public.traffic_net6_of_ip(text)','public.traffic_norm_net6(text)','public.traffic_norm_clarity_id(text)']){
    assert.equal(await priv('anon',fn),false);assert.equal(await priv('authenticated',fn),false,'도우미는 일반 로그인 역할도 직접 실행 불가 '+fn);
  }
  await assert.rejects(as(STAFF,'select * from public.get_longterm_scouts_v2(90)'),/owner_only/);
  await assert.rejects(as(STAFF,"select * from public.search_traffic_by_query('id11',365)"),/owner_only/);
  for(const uid of [OWNER,MGR]){
    const rows=await as(uid,'select * from public.get_longterm_scouts_v2(90)');
    assert.equal(rows.length,6);
    assert.equal(Object.keys(rows[0]).length,24);
    const a=rows.find(r=>r.device_fp==='fp_aaaa1111'),b=rows.find(r=>r.device_fp==='fp_bbbb2222'),c=rows.find(r=>r.device_fp==='fp_cccc3333');
    const sw=rows.find(r=>r.device_fp==='fp_sw000001'),vv=rows.find(r=>r.device_fp==='fp_vv000001');
    // 세션 중 IP 변경: 두 IP 모두 보존, 공유 기기, ID별 IP 분리
    // B5: v2 는 세션 안에서 바뀐 IP(.30→.32)도 모두 담지만, 기존 함수는 그대로(.32만)
    const b5=rows.find(r=>r.device_fp==='fp_b5000001');assert.deepEqual(b5.ips,['192.0.2.230','192.0.2.232']);
    assert.deepEqual(sw.ips,['192.0.2.31','192.0.2.32']);assert.equal(sw.shared_fp,true);
    assert.deepEqual(sw.clarity_ip_map,{cidSwA:['192.0.2.31'],cidSwB:['192.0.2.32']});
    // 같은 세션 안 방문자 2명: 장기 함수도 공유 기기
    assert.equal(vv.shared_fp,true);
    assert.deepEqual(a.ips,['192.0.2.11','192.0.2.22']);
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
  // 세션 중 IP 변경: 검색한 ID·IP가 실제 관측된 IP만 반환(max(ip)로 다른 IP를 섞지 않음)
  r=await as(OWNER,"select * from public.search_traffic_by_query('cidSwA',365)");
  assert.equal(r.length,2);r.forEach(x=>{assert.equal(x.ip,'192.0.2.31');assert.deepEqual(x.clarity_ids,['cidSwA']);assert.equal(x.shared_fp,true);});
  r=await as(OWNER,"select * from public.search_traffic_by_query('192.0.2.32',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'192.0.2.32');assert.deepEqual(r[0].clarity_ids,['cidSwB']);
  r=await as(OWNER,"select * from public.search_traffic_by_query('cidSwB',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'192.0.2.32');
  // 같은 세션 안 방문자 2명: 검색 함수도 공유 기기(장기 함수와 일치)
  r=await as(OWNER,"select * from public.search_traffic_by_query('198.51.100.50',365)");
  assert.equal(r.length,2);r.forEach(x=>assert.equal(x.shared_fp,true));
  // 정확한 IP가 부분 일치 55건에 밀리지 않음 + 전체 일치 수 표시
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at)
    select '192.0.2.100','KR','Seoul','sP'||g,'implant',1,1,'page_view','{"path":"/"}'::jsonb,now()-(g||' minutes')::interval from generate_series(1,55) g;
    insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.1','KR','Seoul','sE1','implant',1,1,'page_view','{"path":"/"}',now()-interval '30 days');`);
  // 완전한 IP를 입력하면 정확 일치만(부분 일치 .100·.11 등 미포함)
  r=await as(OWNER,"select * from public.search_traffic_by_query('192.0.2.1',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'192.0.2.1');assert.equal(r[0].total_matches,1);
  // 앞부분만 입력하면 부분 일치 50건 + 전체 건수
  r=await as(OWNER,"select * from public.search_traffic_by_query('192.0.2',365)");
  assert.equal(r.length,50);assert.ok(r[0].total_matches>=56);
  // Clarity ID 정확 일치가 부분 일치 55건보다 먼저
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at)
    select '198.51.100.201','KR','Seoul','sCE'||g,'implant',1,1,'page_view',('{"clarity_id":"cidE'||g||'","path":"/"}')::jsonb,now()-(g||' minutes')::interval from generate_series(1,55) g;
    insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('198.51.100.202','KR','Seoul','sCE0','implant',1,1,'page_view','{"clarity_id":"cidE","path":"/"}',now()-interval '40 days');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('cidE',365)");
  assert.equal(r.length,1);assert.deepEqual(r[0].clarity_ids,['cidE']);assert.equal(r[0].total_matches,1);   // 정확 일치가 있으면 부분 일치(cidE1~55)는 제외
  r=await as(OWNER,"select * from public.search_traffic_by_query('idE1',365)");
  assert.equal(r.length,11);assert.equal(r[0].total_matches,11);   // 정확 일치가 없으면 부분 일치(cidE1, cidE10~19)
  // 같은 (세션, IP)에서 기기 흔적 없는 A와 fp_B가 있는 B는 합쳐지지 않음
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.200','KR','Seoul','sNF','homepage',1,1,'page_view','{"clarity_id":"cidNoFp","path":"/","site":"homepage"}',now()-interval '3 days'),
    ('192.0.2.200','KR','Seoul','sNF','homepage',1,1,'page_view','{"clarity_id":"cidWithFp","device_fp":"fp_nofp_b01","path":"/","site":"homepage"}',now()-interval '3 days');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('cidNoFp',365)");
  assert.equal(r.length,1);assert.equal(r[0].device_fp,'');assert.deepEqual(r[0].clarity_ids,['cidNoFp']);assert.equal(r[0].shared_fp,false);
  r=await as(OWNER,"select * from public.search_traffic_by_query('cidWithFp',365)");
  assert.equal(r.length,1);assert.equal(r[0].device_fp,'fp_nofp_b01');assert.deepEqual(r[0].clarity_ids,['cidWithFp']);
  // R4-01: 정확한 ID(abc123)는 앞부분만 같은 ID(abc1234)를 끌어오지 않음, 앞부분만 입력하면 둘 다
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.45','KR','Seoul','sA1','implant',1,1,'page_view','{"clarity_id":"abc123","path":"/"}',now()-interval '2 days'),
    ('192.0.2.46','KR','Seoul','sA2','implant',1,1,'page_view','{"clarity_id":"abc1234","path":"/"}',now()-interval '2 days');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('abc123',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'192.0.2.45');assert.equal(r[0].total_matches,1);
  r=await as(OWNER,"select * from public.search_traffic_by_query('abc12',365)");
  assert.equal(r.length,2);
  // R4-03/R6-01: IP가 병원제외면 기기가 영구차단이어도 병원 보호가 먼저(홈페이지 서버·ban-check와 같은 우선순위), 공유 기기의 병원 딱지는 장기 행에 번지지 않음
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.150','KR','Seoul','sCB1','implant',1,1,'page_view','{"device_fp":"fp_cb0001","vid":"vcb","path":"/"}',now()-interval '9 days'),
    ('192.0.2.150','KR','Seoul','sCB2','implant',1,1,'page_view','{"device_fp":"fp_cb0001","vid":"vcb","path":"/"}',now()-interval '3 days'),
    ('192.0.2.160','KR','Seoul','sSC1','implant',1,1,'page_view','{"device_fp":"fp_sc0001","vid":"vsA","path":"/"}',now()-interval '9 days'),
    ('192.0.2.161','KR','Seoul','sSC2','implant',1,1,'page_view','{"device_fp":"fp_sc0001","vid":"vsB","path":"/"}',now()-interval '3 days');
    insert into public.visitor_ip_labels(key,label,memo) values
    ('ip:192.0.2.150','clinic_ignore','병원 IP'),('fp:fp_cb0001','banned','기기 차단'),('fp:fp_sc0001','clinic_ignore','공유 기기 병원 딱지');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('192.0.2.150',365)");
  assert.equal(r.length,2);r.forEach(x=>{assert.equal(x.label,'clinic_ignore');assert.equal(x.memo,'병원 IP');});
  let lt=await as(OWNER,'select * from public.get_longterm_scouts_v2(90)');
  assert.equal(lt.find(x=>x.device_fp==='fp_cb0001').label,'clinic_ignore');
  assert.equal(lt.find(x=>x.device_fp==='fp_sc0001').label,'');
  // R4-05: IPv6 — IPv4가 든 완전 주소는 정확 일치, 풀어 쓴 주소도 같은 주소, 앞부분 입력은 부분 일치
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('::ffff:192.0.2.10','KR','Seoul','s6a','implant',1,1,'page_view','{"path":"/"}',now()-interval '2 days'),
    ('::ffff:192.0.2.100','KR','Seoul','s6b','implant',1,1,'page_view','{"path":"/"}',now()-interval '2 days'),
    ('2001:db8:1::1','KR','Seoul','s6c','implant',1,1,'page_view','{"path":"/"}',now()-interval '2 days');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('::ffff:192.0.2.10',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'192.0.2.10'); // IPv4 내장 IPv6는 IPv4로 통일
  r=await as(OWNER,"select * from public.search_traffic_by_query('2001:0db8:0001:0000:0000:0000:0000:0001',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'2001:db8:1::1');
  r=await as(OWNER,"select * from public.search_traffic_by_query('2001:db8:1',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'2001:db8:1::1');
  // B4: 옛 표기(풀어 쓴 IPv6)로 저장된 차단 키도 축약형 방문 기록에 banned 로 붙는다(실제 ban-check 와 같은 기준)
  await db.exec(`insert into public.visitor_ip_labels(key,label,memo) values('ip:2001:0db8:0001:0000:0000:0000:0000:0001','banned','옛 표기 차단');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('2001:db8:1::1',365)");
  assert.equal(r.length,1);assert.equal(r[0].label,'banned');assert.equal(r[0].memo,'옛 표기 차단');
  lt=await as(OWNER,'select * from public.get_longterm_scouts_v2(90)');
  assert.equal(lt.find(x=>x.ips.includes('2001:db8:1::1')).label,'banned');
  // 묶음 안 IP 중 하나라도 영구 차단이면 banned (첫 IP 가 병원제외여도)
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.171','KR','Seoul','sM1','implant',1,1,'page_view','{\"device_fp\":\"fp_m0000001\",\"vid\":\"vm\",\"path\":\"/\"}',now()-interval '6 days'),
    ('192.0.2.172','KR','Seoul','sM1','implant',1,1,'page_view','{\"device_fp\":\"fp_m0000001\",\"vid\":\"vm\",\"path\":\"/\"}',now()-interval '6 days'+interval '1 minute'),
    ('192.0.2.172','KR','Seoul','sM2','implant',1,1,'page_view','{\"device_fp\":\"fp_m0000001\",\"vid\":\"vm\",\"path\":\"/\"}',now()-interval '1 days');
    insert into public.visitor_ip_labels(key,label,memo) values('ip:192.0.2.171','clinic_ignore','병원'),('ip:192.0.2.172','banned','둘째 IP 차단');`);
  lt=await as(OWNER,'select * from public.get_longterm_scouts_v2(90)');
  assert.equal(lt.find(x=>x.device_fp==='fp_m0000001').label,'banned');
  // 묶음 안 IP 일부만 병원제외면 병원으로 숨기지 않고(label 빈 값), 모든 IP가 병원제외일 때만 clinic_ignore
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.181','KR','Seoul','sP1','implant',1,1,'page_view','{\"device_fp\":\"fp_p0000001\",\"vid\":\"vp\",\"path\":\"/\"}',now()-interval '6 days'),
    ('192.0.2.182','KR','Seoul','sP2','implant',1,1,'page_view','{\"device_fp\":\"fp_p0000001\",\"vid\":\"vp\",\"path\":\"/\"}',now()-interval '2 days'),
    ('192.0.2.183','KR','Seoul','sQ1','implant',1,1,'page_view','{\"device_fp\":\"fp_q0000001\",\"vid\":\"vq\",\"path\":\"/\"}',now()-interval '6 days'),
    ('192.0.2.184','KR','Seoul','sQ2','implant',1,1,'page_view','{\"device_fp\":\"fp_q0000001\",\"vid\":\"vq\",\"path\":\"/\"}',now()-interval '2 days');
    insert into public.visitor_ip_labels(key,label,memo) values('ip:192.0.2.181','clinic_ignore','병원 일부'),('ip:192.0.2.183','clinic_ignore','병원'),('ip:192.0.2.184','clinic_ignore','병원');`);
  lt=await as(OWNER,'select * from public.get_longterm_scouts_v2(90)');
  assert.equal(lt.find(x=>x.device_fp==='fp_p0000001').label,'');
  assert.equal(lt.find(x=>x.device_fp==='fp_q0000001').label,'clinic_ignore');
  // R6-01: 병원 IPv6 망(net6) 안의 IP가 영구 차단 목록에도 있으면 병원 보호가 이긴다 / 비병원 IP 딱지(감시)+기기 차단은 banned
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('2001:e60:a577:4945::12','KR','Seoul','sN1','implant',1,1,'page_view','{\"vid\":\"vn\",\"path\":\"/\"}',now()-interval '6 days'),
    ('2001:e60:a577:4945::12','KR','Seoul','sN2','implant',1,1,'page_view','{\"vid\":\"vn\",\"path\":\"/\"}',now()-interval '2 days'),
    ('192.0.2.191','KR','Seoul','sW1','implant',1,1,'page_view','{\"device_fp\":\"fp_w0000001\",\"vid\":\"vw\",\"path\":\"/\"}',now()-interval '6 days'),
    ('192.0.2.191','KR','Seoul','sW2','implant',1,1,'page_view','{\"device_fp\":\"fp_w0000001\",\"vid\":\"vw\",\"path\":\"/\"}',now()-interval '2 days');
    insert into public.visitor_ip_labels(key,label,memo) values('net6:2001:e60:a577:4945','clinic_ignore','병원 망'),('ip:2001:e60:a577:4945::12','banned','차단 목록에도 있음'),('ip:192.0.2.191','competitor','경쟁'),('fp:fp_w0000001','banned','기기 차단');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('2001:e60:a577:4945::12',365)");
  assert.equal(r.length,2);r.forEach(x=>{assert.equal(x.label,'clinic_ignore');assert.equal(x.memo,'병원 망');});
  lt=await as(OWNER,'select * from public.get_longterm_scouts_v2(90)');
  assert.equal(lt.find(x=>x.ips.includes('2001:e60:a577:4945::12')).label,'clinic_ignore');
  assert.equal(lt.find(x=>x.device_fp==='fp_w0000001').label,'competitor'); // R7-04: 옛 기기(fp:) 차단은 적용하지 않음(IP 전용) → IP 딱지(경쟁)만 보임
  // R6-01: IPv4 내장 IPv6(::ffff:a.b.c.d)는 IPv4와 같은 주소
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('::ffff:192.0.2.195','KR','Seoul','sF1','implant',1,1,'page_view','{\"path\":\"/\"}',now()-interval '3 days'),
    ('192.0.2.195','KR','Seoul','sF1','implant',1,1,'page_view','{\"path\":\"/\"}',now()-interval '3 days');
    insert into public.visitor_ip_labels(key,label,memo) values('ip:::ffff:192.0.2.195','banned','매핑 표기 차단');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('192.0.2.195',365)");
  assert.equal(r.length,1);assert.equal(r[0].ip,'192.0.2.195');assert.equal(r[0].label,'banned');
  r=await as(OWNER,"select * from public.search_traffic_by_query('::ffff:192.0.2.195',365)");
  assert.equal(r.length,1);
  // R6-02: 같은 세션·방문자·Clarity ID에 풀어 쓴 IPv6와 축약 IPv6가 섞여도 한 주소로 묶인다(기기 흔적 있는 경우/없는 경우)
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('2001:0DB8:0009:0000:0000:0000:0000:0001','KR','Seoul','sX1','implant',1,1,'page_view','{\"device_fp\":\"fp_x0000001\",\"vid\":\"vx\",\"clarity_id\":\"cidMix\",\"path\":\"/\"}',now()-interval '5 days'),
    ('2001:db8:9::1','KR','Seoul','sX1','implant',1,1,'page_view','{\"device_fp\":\"fp_x0000001\",\"vid\":\"vx\",\"clarity_id\":\"cidMix\",\"path\":\"/\"}',now()-interval '5 days'+interval '1 minute'),
    ('2001:db8:9::1','KR','Seoul','sX2','implant',1,1,'page_view','{\"device_fp\":\"fp_x0000001\",\"vid\":\"vx\",\"clarity_id\":\"cidMix\",\"path\":\"/\"}',now()-interval '1 days'),
    ('2001:0DB8:000A:0000:0000:0000:0000:0001','KR','Seoul','sY1','implant',1,1,'page_view','{\"vid\":\"vy\",\"clarity_id\":\"cidMix2\",\"path\":\"/\"}',now()-interval '5 days'),
    ('2001:db8:a::1','KR','Seoul','sY2','implant',1,1,'page_view','{\"vid\":\"vy\",\"clarity_id\":\"cidMix2\",\"path\":\"/\"}',now()-interval '1 days');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('cidMix',365)");
  assert.equal(r.length,2);r.forEach(x=>assert.equal(x.ip,'2001:db8:9::1'));
  lt=await as(OWNER,'select * from public.get_longterm_scouts_v2(90)');
  const mix=lt.find(x=>x.device_fp==='fp_x0000001');
  assert.deepEqual(mix.ips,['2001:db8:9::1']);assert.deepEqual(mix.clarity_ip_map,{cidMix:['2001:db8:9::1']});
  const mix2=lt.filter(x=>x.clarity_ids.includes('cidMix2'));
  assert.equal(mix2.length,1);assert.deepEqual(mix2[0].ips,['2001:db8:a::1']);assert.equal(mix2[0].session_count,2);
  // R7-01: 옛 추적기가 쿠키 꼬리(^·%5E·|)까지 저장한 Clarity ID도 읽을 때 앞부분 ID 하나로 정리 → 공유 기기 오분류 없음·정확 일치 검색 정상
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('192.0.2.210','KR','Seoul','sR1','homepage',1,1,'page_view','{\"device_fp\":\"fp_r7000001\",\"vid\":\"vr7\",\"clarity_id\":\"4ldqae^2^g23^0^1234\",\"path\":\"/\",\"site\":\"homepage\"}',now()-interval '6 days'),
    ('192.0.2.210','KR','Seoul','sR2','homepage',1,1,'page_view','{\"device_fp\":\"fp_r7000001\",\"vid\":\"vr7\",\"clarity_id\":\"4ldqae%5E2%5Eg24%5E0%5E9999\",\"path\":\"/\",\"site\":\"homepage\"}',now()-interval '3 days'),
    ('192.0.2.210','KR','Seoul','sR3','homepage',1,1,'page_view','{\"device_fp\":\"fp_r7000001\",\"vid\":\"vr7\",\"clarity_id\":\"4ldqae|2|x\",\"path\":\"/\",\"site\":\"homepage\"}',now()-interval '2 days'),
    ('192.0.2.210','KR','Seoul','sR4','homepage',1,1,'page_view','{\"device_fp\":\"fp_r7000001\",\"vid\":\"vr7\",\"clarity_id\":\"4ldqae\",\"path\":\"/\",\"site\":\"homepage\"}',now()-interval '1 days');`);
  lt=await as(OWNER,'select * from public.get_longterm_scouts_v2(90)');
  const r7=lt.find(x=>x.device_fp==='fp_r7000001');
  assert.deepEqual(r7.clarity_ids,['4ldqae']);assert.deepEqual(r7.clarity_ip_map,{'4ldqae':['192.0.2.210']});assert.equal(r7.shared_fp,false);
  r=await as(OWNER,"select * from public.search_traffic_by_query('4ldqae',365)");
  assert.equal(r.length,4);r.forEach(x=>assert.deepEqual(x.clarity_ids,['4ldqae']));assert.equal(r[0].total_matches,4);
  r=await as(OWNER,"select * from public.search_traffic_by_query('g23',365)");assert.equal(r.length,0); // 쿠키 꼬리는 더 이상 검색에 걸리지 않음
  assert.equal((await q("select public.traffic_norm_clarity_id('4ldqae%5E2%5Eg23') v"))[0].v,'4ldqae');
  assert.equal((await q("select public.traffic_norm_clarity_id('  9xy12z|2|abc ') v"))[0].v,'9xy12z');
  assert.equal((await q("select public.traffic_norm_clarity_id('^2') v"))[0].v,'');
  // R7-03: /64 접미사가 붙은 병원 IPv6 망 보호 키도 병원 보호로 인식(/48 등 다른 접미사는 무시)
  await db.exec(`insert into public.landing_events(ip,country,city,session_id,ad,visit_count,stay_sec,event_type,detail,created_at) values
    ('2001:db8:77:1::5','KR','Seoul','s64a','implant',1,1,'page_view','{\"vid\":\"v64\",\"path\":\"/\"}',now()-interval '4 days'),
    ('2001:db8:77:1::5','KR','Seoul','s64b','implant',1,1,'page_view','{\"vid\":\"v64\",\"path\":\"/\"}',now()-interval '1 days'),
    ('2001:db8:78:1::5','KR','Seoul','s48a','implant',1,1,'page_view','{\"vid\":\"v48\",\"path\":\"/\"}',now()-interval '4 days'),
    ('2001:db8:78:1::5','KR','Seoul','s48b','implant',1,1,'page_view','{\"vid\":\"v48\",\"path\":\"/\"}',now()-interval '1 days');
    insert into public.visitor_ip_labels(key,label,memo) values('net6:2001:db8:77:1/64','clinic_ignore','병원 망 /64'),('net6:2001:db8:78:1/48','clinic_ignore','잘못된 접미사');`);
  r=await as(OWNER,"select * from public.search_traffic_by_query('2001:db8:77:1::5',365)");
  assert.equal(r.length,2);r.forEach(x=>{assert.equal(x.label,'clinic_ignore');assert.equal(x.memo,'병원 망 /64');});
  r=await as(OWNER,"select * from public.search_traffic_by_query('2001:db8:78:1::5',365)");
  assert.equal(r.length,2);r.forEach(x=>assert.equal(x.label,''));
  lt=await as(OWNER,'select * from public.get_longterm_scouts_v2(90)');
  assert.equal(lt.find(x=>x.ips.includes('2001:db8:77:1::5')).label,'clinic_ignore');
  assert.equal(lt.find(x=>x.ips.includes('2001:db8:78:1::5')).label,'');
  // 롤백
  const legacyMid=await legacySnap();
  await db.exec(rb);
  const exists=async n=>(await q(`select count(*)::int n from pg_proc where proname='${n}'`))[0].n;
  assert.equal(await exists('search_traffic_by_query'),0);
  assert.equal(await exists('get_longterm_scouts_v2'),0);
  assert.equal(await exists('traffic_norm_ip'),0);assert.equal(await exists('traffic_net6_of_ip'),0);assert.equal(await exists('traffic_norm_net6'),0);assert.equal(await exists('traffic_norm_clarity_id'),0);
  assert.equal(await exists('get_longterm_scouts'),1);
  const L0='public.get_longterm_scouts(integer)';
  assert.equal(await priv('anon',L0),false);assert.equal(await priv('authenticated',L0),true);assert.equal(await priv('service_role',L0),true);
  await assert.rejects(as(STAFF,'select * from public.get_longterm_scouts(90)'),/owner_only/);
  const rows=await as(MGR,'select * from public.get_longterm_scouts(90)');
  assert.equal(Object.keys(rows[0]).length,21);assert.ok(!('clarity_ids' in rows[0]));assert.ok(rows.length>=5);
  assert.equal(await legacySnap(),legacyMid,'롤백 뒤에도 기존 함수 결과 불변');
  console.log('PGLITE_TRAFFIC_LONGTERM_CLARITY_PASS: v2-24cols/legacy-21cols-untouched/acl/owner-manager-only/shared_fp/11ids/server-search/ipv6-legacy-ban/rollback');
}finally{await db.close();}
