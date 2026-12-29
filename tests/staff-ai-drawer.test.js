// 직원 허브 AI 도우미 2차 — staff-ai-drawer.js 순수 로직 + Cloudflare Worker(core.mjs) + 공개 저장소 보안 점검
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const drawerSrc = fs.readFileSync(path.join(ROOT, 'staff-ai-drawer.js'), 'utf8');
const hrSrc = fs.readFileSync(path.join(ROOT, 'hr.html'), 'utf8');
const workerCorePath = path.join(ROOT, 'workers/staff-ai-proxy/src/core.mjs');

function loadDrawerPure() {
  const m = drawerSrc.match(/\/\* staff-ai:test-start \*\/([\s\S]*?)\/\* staff-ai:test-end \*\//);
  assert.ok(m, 'staff-ai:test-start/end 블록이 없습니다.');
  const ctx = { URL };
  vm.createContext(ctx);
  vm.runInContext(
    `${m[1]}
    this.api = {
      saiEsc, saiSafeUrl, saiSafeProxyUrl, saiMaskPii, saiIsLabBoardQuery, saiIsOrthoBoardQuery, saiIsProsthoQuery,
      saiIsSensitiveQuery, saiResolveDept, saiCanAdmin, saiCanEditNotes, saiCanUse, saiIsOwner,
      saiNoteScopeMeta, saiValidateNoteDraft, saiBuildNoteId, saiSearchChunks, saiSearchSlides,
      saiMapLedgerRows, saiMapOrthoRows, saiBuildReminderText, saiPromptsForDept, saiBadgeMeta, saiResolveUiLabels
    };`,
    ctx
  );
  return ctx.api;
}

test('hr.html에 AI 도우미 2차 서랍(정플비서) 진입점·스크립트·init이 정확히 연결되고 기존 AI 도우미 탭은 유지된다', () => {
  assert.match(hrSrc, /id="staffAiBtn"[^>]*>🤖 정플비서<\/button>/);
  assert.match(hrSrc, /<script src="staff-ai-drawer\.js\?v=2026123001"><\/script>/);
  assert.match(hrSrc, /StaffAiDrawer\.init\(\{sb,me:ME,settings:SETTINGS/);
  assert.match(hrSrc, /\{key:'ai',\s*label:'🤖 AI 도우미',roles:\['staff','manager','chief','owner'\]\}/);
});

test('정플비서 이름 통일: 기본 마크업·폴백·ui.fab_label·aria-label 반영', () => {
  const a = loadDrawerPure();
  assert.match(drawerSrc, /id="saiFab" aria-label="정플비서 열기">🤖 정플비서<\/button>/);
  assert.match(drawerSrc, /id="saiDrawer" role="dialog" aria-label="직원 허브 정플비서"/);
  assert.match(drawerSrc, /<span id="saiDrawerTitle">정플비서<\/span>/);
  assert.match(drawerSrc, /els\.fab\.textContent = labels\.fabLabel/);
  assert.match(drawerSrc, /els\.fab\.setAttribute\('aria-label', labels\.fabAriaLabel\)/);
  assert.match(drawerSrc, /els\.drawer\.setAttribute\('aria-label', labels\.drawerAriaLabel\)/);
  assert.match(drawerSrc, /hdrBtn\.textContent = labels\.fabLabel/);

  assert.deepEqual({ ...a.saiResolveUiLabels({}) }, {
    title: '정플비서',
    fabLabel: '🤖 정플비서',
    fabAriaLabel: '정플비서 열기',
    drawerAriaLabel: '직원 허브 정플비서',
  });
  assert.deepEqual({ ...a.saiResolveUiLabels({ drawer_title: '  ', fab_label: '' }) }, {
    title: '정플비서',
    fabLabel: '🤖 정플비서',
    fabAriaLabel: '정플비서 열기',
    drawerAriaLabel: '직원 허브 정플비서',
  });
  assert.deepEqual({ ...a.saiResolveUiLabels({ drawer_title: '매뉴얼 비서', fab_label: '✨ 매뉴얼 비서' }) }, {
    title: '매뉴얼 비서',
    fabLabel: '✨ 매뉴얼 비서',
    fabAriaLabel: '매뉴얼 비서 열기',
    drawerAriaLabel: '직원 허브 매뉴얼 비서',
  });
});

test('공개 저장소 변경 파일 전체에 내부 사설 IP·전화번호·비밀키·서비스롤 키가 없다', () => {
  const files = [
    'staff-ai-drawer.js',
    'workers/staff-ai-proxy/wrangler.toml',
    'workers/staff-ai-proxy/src/core.mjs',
    'workers/staff-ai-proxy/src/index.js',
    'db/staff_ai_assistant_v2_20261224.sql',
    'db/staff_ai_assistant_v2_20261224_rollback.sql',
    'db/staff_ai_notion_note_audit_20261230.sql',
    'db/staff_ai_notion_note_audit_20261230_rollback.sql',
    'tests/staff-ai-drawer.test.js',
    'tests/sql/pglite-staff-ai-v2.mjs',
  ];
  const privateIpRe = /\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/;
  const phoneRe = /010-\d{3,4}-\d{4}/;
  const apiKeyRe = /sk-[a-zA-Z0-9]{20,}/;
  for (const rel of files) {
    const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    // 테스트 파일의 합성 검증 문자열(예제)만 제외하고 실제 내부 IP·키 노출 여부를 전수 검사한다.
    const isTest = rel.startsWith('tests/');
    assert.doesNotMatch(raw, privateIpRe, `${rel}에 사설 IP 패턴 포함`);
    assert.doesNotMatch(raw, apiKeyRe, `${rel}에 API 키 의심 문자열 포함`);
    if (!isTest) {
      assert.doesNotMatch(raw, phoneRe, `${rel}에 개인 연락처 포함`);
      assert.doesNotMatch(raw.replace(/\/\/.*$/gm, ''), /SERVICE_ROLE_KEY/, `${rel}에 서비스 롤 키 참조 포함`);
    }
  }
});

test('staff-ai-drawer 순수 로직: 권한·부서·프록시URL·보드라우팅·빈결과·PII마스킹·검색·리마인드', () => {
  const a = loadDrawerPure();

  // 권한 분리
  assert.equal(a.saiCanUse({ approved: true, role: 'staff' }), true);
  assert.equal(a.saiCanUse({ approved: true, role: 'deputy' }), false);
  assert.equal(a.saiCanUse({ approved: false, role: 'owner' }), false);
  assert.equal(a.saiCanAdmin({ approved: true, role: 'staff' }), false);
  assert.equal(a.saiCanAdmin({ approved: true, role: 'chief' }), true);
  assert.equal(a.saiCanAdmin({ approved: true, role: 'manager' }), false);
  assert.equal(a.saiCanAdmin({ approved: true, role: 'owner' }), true);
  assert.equal(a.saiCanEditNotes({ approved: true, role: 'owner' }), true);
  assert.equal(a.saiCanEditNotes({ approved: true, role: 'chief' }), true);
  assert.equal(a.saiCanEditNotes({ approved: true, role: 'manager' }), true);
  assert.equal(a.saiCanEditNotes({ approved: true, role: 'staff' }), false);
  assert.equal(a.saiCanEditNotes({ approved: true, role: 'deputy' }), false);
  assert.equal(a.saiCanEditNotes({ approved: false, role: 'manager' }), false);
  assert.equal(a.saiIsOwner({ approved: true, role: 'chief' }), false);
  assert.equal(a.saiIsOwner({ approved: true, role: 'owner' }), true);

  // 지식노트 편집 UI 유효성·공개범위·ID 헬퍼 + 마크업·감사 테이블 연결
  assert.equal(a.saiNoteScopeMeta('public_all').label, '전직원');
  assert.equal(a.saiNoteScopeMeta('unknown_scope').key, 'owner_only_private');
  assert.equal(a.saiBuildNoteId('abc-123'), 'notion_note:abc-123');
  assert.equal(a.saiBuildNoteId('notion_note:abc-123'), 'notion_note:abc-123');
  assert.equal(a.saiValidateNoteDraft({ title: '  ' }).ok, false);
  assert.equal(a.saiValidateNoteDraft({ title: '부서노트', visibility_scope: 'dept_only', allowed_depts: [] }).ok, false);
  const vOk = a.saiValidateNoteDraft({
    title: '임플란트 주의사항', dept: '진료실', visibility_scope: 'dept_only',
    allowed_depts: ['진료실', '진료실', '없는부서'], published: true,
    keywords: '임플란트, 소독, 임플란트', checklist: '준비1\n\n준비2\n'
  });
  assert.equal(vOk.ok, true);
  assert.deepEqual([...vOk.value.allowed_depts], ['진료실']);
  assert.deepEqual([...vOk.value.keywords], ['임플란트', '소독']);
  assert.deepEqual([...vOk.value.checklist], ['준비1', '준비2']);
  assert.match(drawerSrc, /data-sai-tab="notes"/);
  assert.match(drawerSrc, /staff_ai_chunks_audit/);
  assert.match(drawerSrc, /openNote:\s*openNote/);

  // 부서 자동 매핑
  assert.equal(a.saiResolveDept({ role: 'owner' }), '원장·실장');
  assert.equal(a.saiResolveDept({ role: 'staff', jobGroup: 'desk' }), '데스크');
  assert.equal(a.saiResolveDept({ role: 'staff', jobGroup: 'lab' }), '기공실');
  assert.equal(a.saiResolveDept({ role: 'staff', jobGroup: 'sterilization_admin' }), '상담·운영');
  assert.equal(a.saiResolveDept({ role: 'staff', department: '진료실' }), '진료실');

  // 보드/프로토콜/민감질의 라우팅
  assert.equal(a.saiIsLabBoardQuery('기공차트 장착 대기 목록 보여줘'), true);
  assert.equal(a.saiIsLabBoardQuery('어제 보철 왔어?'), true);
  assert.equal(a.saiIsOrthoBoardQuery('교정보드 진행 현황 조회해줘'), true);
  assert.equal(a.saiIsOrthoBoardQuery('슈어스마일 배송 일정 알려줘'), true);
  assert.equal(a.saiIsProsthoQuery('크라운이 안 맞아요'), true);
  assert.equal(a.saiIsSensitiveQuery('차트번호 12345 진료 메모 확인'), true);
  assert.equal(a.saiIsSensitiveQuery('차트\u200B번호 12345 진료 메모 확인'), true);
  assert.equal(a.saiIsLabBoardQuery('기공\u200B차트 목록'), true);
  assert.equal(a.saiIsOrthoBoardQuery('다음\u200B내원 일정'), true);
  assert.equal(a.saiIsLabBoardQuery('임플란트 준비물 알려줘'), false);

  // PII 마스킹 + 유니코드 공백 정규화 + 안전 URL + 프록시 URL 제한(병원 소유 호스트만 허용)
  const masked = a.saiMaskPii('예제환자님 홍길동\u00A0님 홍길동\u200B님 원장님 관리자님 환자 안내문을 준비 환자: 김철수 환자:\u00A0박영희 연락처 010' + '-1234-5678, 주민 900101-1234567, 차트번호 12345, 2026-12-24, a@b.com');
  assert.doesNotMatch(masked, /예제환자|홍길동|김철수|박영희|1234-5678|900101-1234567|12345|2026-12-24|a@b\.com/);
  assert.match(masked, /원장님/);
  assert.match(masked, /관리자님/);
  assert.match(masked, /환자 안내문을 준비/);
  assert.match(masked, /환자: \[이름\]/);
  assert.match(masked, /\[이름\]님/);
  assert.match(masked, /\[연락처\]/);
  assert.match(masked, /\[주민번호\]/);
  assert.match(masked, /\[번호\]/);
  assert.match(masked, /\[날짜\]/);
  assert.match(masked, /\[이메일\]/);
  assert.equal(a.saiSafeUrl('javascript:alert(1)'), '');
  assert.equal(a.saiSafeUrl('https://jung-plant.com/hr.html'), 'https://jung-plant.com/hr.html');
  assert.equal(a.saiSafeProxyUrl('https://staff-ai.jung-plant.com'), 'https://staff-ai.jung-plant.com');
  assert.equal(a.saiSafeProxyUrl('https://ai.jung-plant.com'), 'https://ai.jung-plant.com');
  assert.equal(a.saiSafeProxyUrl('https://asan-staff-ai-proxy.example.workers.dev'), '');
  assert.equal(a.saiSafeProxyUrl('https://evil.workers.dev'), '');
  assert.equal(a.saiSafeProxyUrl('https://evil.example'), '');
  assert.equal(a.saiSafeProxyUrl('https://user:pass@staff-ai.jung-plant.com'), '');
  assert.equal(a.saiSafeProxyUrl('https://staff-ai.jung-plant.com:8443'), '');
  assert.equal(a.saiSafeProxyUrl('https://staff-ai.jung-plant.com/other'), '');

  // 최신 수정 매뉴얼 검색 우선 반영
  const hits = a.saiSearchChunks([
    { id: 'old', source_kind: 'seed_manual', dept: '진료실', title: '멸균 절차', summary: '기본 멸균', body: '오토클레이브', updated_at: '2026-12-01T00:00:00Z' },
    { id: 'new', source_kind: 'manual_deck', dept: '진료실', title: '멸균 절차', summary: '수정 멸균', body: '오토클레이브 134도', updated_at: '2026-12-24T01:00:00Z' },
  ], '멸균 절차', '진료실', 2);
  assert.equal(hits[0].item.id, 'new');

  // 실시간 보드 행 매핑 (0건·복합 조건 AND 불일치 시 무관한 행 노출 금지)
  const labRows = [
    { kind: 'chart', work_date: '2026-12-24', data: { name: '샘플A', tooth: '26', kind: '임플크라운', maker: '김기공', ca: { c: false, a: false }, memo: '장착 대기' } },
    { kind: 'chart', work_date: '2026-12-23', data: { name: '샘플B', tooth: '16', kind: '자연치크라운', maker: '김기공', ca: { c: true, a: true } } },
  ];
  const lab = a.saiMapLedgerRows(labRows, '기공차트 대기');
  assert.equal(lab.length, 1);
  assert.equal(lab[0].status, '장착 대기');
  assert.equal(a.saiMapLedgerRows(labRows, '기공차트 샘플B 대기').length, 0);
  assert.equal(a.saiMapLedgerRows(labRows, '기공차트 리메이크').length, 0);
  assert.equal(a.saiMapLedgerRows([labRows[1]], '기공차트 대기').length, 0);
  assert.equal(a.saiMapLedgerRows(labRows, '기공차트 없는환자').length, 0);

  const orthoRows = [
    { patient_name: '샘플C', stage_key: 'stage09', ship_requested_at: '2026-12-10', ship_status: '배송중', next_due: '2026-12-30', archived: false },
    { patient_name: '숨김환자', stage_key: 'stage11', archived: true },
  ];
  const ortho = a.saiMapOrthoRows(orthoRows, '교정보드');
  assert.equal(ortho.length, 1);
  assert.equal(ortho[0].step, '9 배송중');
  assert.equal(a.saiMapOrthoRows(orthoRows, '교정보드 없는환자').length, 0);
  assert.equal(a.saiMapOrthoRows(orthoRows, '교정보드 없는환자 배송중').length, 0);

  // payload.id가 DB 행 ID를 덮어쓰지 않고 보철프로토콜 포함 4분류 및 Realtime DELETE 비구독 확인
  assert.match(drawerSrc, /Object\.assign\(\{\},\s*row\.payload,\s*\{\s*id:\s*row\.id\s*\}\)/);
  assert.match(drawerSrc, /SAI_QUIZ_CATS = \['진료실', '데스크', '기공실', '보철프로토콜'\]/);
  assert.doesNotMatch(drawerSrc, /postgres_changes',\s*\{\s*event:\s*'\*'/);

  // 리마인드 & 배지
  assert.match(a.saiBuildReminderText('supplement', 2, 3, {}), /이하/);
  assert.match(a.saiBuildReminderText('supplement', 7, 3, {}), /상위 5건/);
  assert.match(a.saiBadgeMeta('manual', {}).label, /우리 병원 매뉴얼/);
  assert.match(a.saiBadgeMeta('supplement', {}).label, /보충/);
  assert.match(a.saiBadgeMeta('missing', {}).label, /미기재/);
});

test('Cloudflare Worker core.mjs: ES256/RS256 JWKS·strict 강제·SSRF 핀·보드 차단·gap honesty', async () => {
  const core = await import(pathToFileURL(workerCorePath).href);
  const issuer = 'https://texevhsxttfoqkrucfzl.supabase.co/auth/v1';
  const subUuid = '11111111-1111-4111-8111-111111111111';
  const b64u = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);

  // ES256 키쌍 생성 및 JWT 서명
  const ecPair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecJwk = { ...ecPair.publicKey.export({ format: 'jwk' }), kid: 'ec-1', alg: 'ES256', use: 'sig' };
  const signEc = (header, payload, key = ecPair.privateKey) => {
    const input = `${b64u(header)}.${b64u(payload)}`;
    const sig = crypto.sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return `${input}.${sig}`;
  };

  // RS256 키쌍 생성 및 JWT 서명
  const rsaPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const rsaJwk = { ...rsaPair.publicKey.export({ format: 'jwk' }), kid: 'rsa-1', alg: 'RS256', use: 'sig' };
  const signRsa = (header, payload, key = rsaPair.privateKey) => {
    const input = `${b64u(header)}.${b64u(payload)}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(input), key).toString('base64url');
    return `${input}.${sig}`;
  };

  const jwks = { keys: [ecJwk, rsaJwk] };

  const validEc = signEc({ alg: 'ES256', kid: 'ec-1', typ: 'JWT' }, { iss: issuer, aud: 'authenticated', sub: subUuid, exp: now + 3600 });
  assert.equal((await core.verifySupabaseJwtWithJwks(validEc, jwks, { expectedIssuer: issuer, nowSec: now })).ok, true);

  const validRsa = signRsa({ alg: 'RS256', kid: 'rsa-1', typ: 'JWT' }, { iss: issuer, aud: 'authenticated', sub: subUuid, exp: now + 3600 });
  assert.equal((await core.verifySupabaseJwtWithJwks(validRsa, jwks, { expectedIssuer: issuer, nowSec: now })).ok, true);

  // kid 누락: 복수 키 환경 차단 / 단일 키 허용
  const noKidEc = signEc({ alg: 'ES256', typ: 'JWT' }, { iss: issuer, aud: 'authenticated', sub: subUuid, exp: now + 3600 });
  assert.equal((await core.verifySupabaseJwtWithJwks(noKidEc, jwks, { expectedIssuer: issuer, nowSec: now })).error, 'jwt_missing_kid');
  assert.equal((await core.verifySupabaseJwtWithJwks(noKidEc, { keys: [ecJwk] }, { expectedIssuer: issuer, nowSec: now })).ok, true);

  // 비-UUID sub 차단, alg/kty 불일치 차단, 만료/HS256/iss/변조 차단
  const badSub = signEc({ alg: 'ES256', kid: 'ec-1' }, { iss: issuer, aud: 'authenticated', sub: 'not-a-uuid', exp: now + 3600 });
  assert.equal((await core.verifySupabaseJwtWithJwks(badSub, jwks, { expectedIssuer: issuer, nowSec: now })).error, 'jwt_bad_sub');

  const ktyMismatch = signEc({ alg: 'ES256', kid: 'rsa-1' }, { iss: issuer, aud: 'authenticated', sub: subUuid, exp: now + 3600 });
  assert.equal((await core.verifySupabaseJwtWithJwks(ktyMismatch, jwks, { expectedIssuer: issuer, nowSec: now })).error, 'jwt_jwk_alg_mismatch');

  const expJwt = signEc({ alg: 'ES256', kid: 'ec-1' }, { iss: issuer, aud: 'authenticated', sub: subUuid, exp: now - 10 });
  assert.equal((await core.verifySupabaseJwtWithJwks(expJwt, jwks, { expectedIssuer: issuer, nowSec: now })).error, 'jwt_expired');

  const hsJwt = signEc({ alg: 'HS256', kid: 'ec-1' }, { iss: issuer, aud: 'authenticated', sub: subUuid, exp: now + 3600 });
  assert.equal((await core.verifySupabaseJwtWithJwks(hsJwt, jwks, { expectedIssuer: issuer, nowSec: now })).error, 'jwt_alg_not_allowed');

  const badIssJwt = signEc({ alg: 'ES256', kid: 'ec-1' }, { iss: 'https://evil.example', aud: 'authenticated', sub: subUuid, exp: now + 3600 });
  assert.equal((await core.verifySupabaseJwtWithJwks(badIssJwt, jwks, { expectedIssuer: issuer, nowSec: now })).error, 'jwt_bad_issuer');

  const tampered = validEc.slice(0, -4) + 'AAAA';
  assert.equal((await core.verifySupabaseJwtWithJwks(tampered, jwks, { expectedIssuer: issuer, nowSec: now })).ok, false);

  // 보드/환자 질의 서버측 차단(폭 없는 공백 포함) + 클라이언트 본문 미신뢰(ID만 추출) + PII 마스킹(유니코드 공백 포함)
  assert.equal(core.validateChatPayload({ query: '기공차트 샘플 목록 보여줘' }).error, 'board_query_blocked');
  assert.equal(core.validateChatPayload({ query: '기공\u200B차트 샘플 목록 보여줘' }).error, 'board_query_blocked');
  assert.equal(core.validateChatPayload({ query: '다음\u200B내원 일정 알려줘' }).error, 'board_query_blocked');
  assert.equal(core.validateChatPayload({ query: '슈어스마일 배송 상태 알려줘' }).error, 'board_query_blocked');
  assert.equal(core.validateChatPayload({ query: '차트번호 12345 조회' }).error, 'board_query_blocked');
  assert.equal(core.maskPii('홍길동\u00A0님 홍길동\u200B님 환자:\u00A0김철수'), '[이름]님 [이름]님 환자: [이름]');
  assert.equal(core.isValidManualDeckRow({ id: `manual_deck:${subUuid}`, source_kind: 'manual_deck', source_id: subUuid }), true);
  assert.equal(core.isValidManualDeckRow({ id: 'forged-id', source_kind: 'manual_deck', source_id: subUuid }), false);
  assert.equal(core.isValidManualDeckRow({ id: 'manual_deck:not-a-uuid', source_kind: 'manual_deck', source_id: 'not-a-uuid' }), false);

  const okPay = core.validateChatPayload({
    query: '멸균 절차 문의 010' + '-1234-5678 예제님 원장님 환자 안내문을 환자: 김철수',
    dept: '임의 부서 홍길동',
    mode: 'supplement',
    manualHits: [{ id: 'seed:clinic-001', body: '위조 본문' }],
  });
  assert.equal(okPay.ok, true);
  assert.doesNotMatch(okPay.value.query, /1234-5678|예제|김철수/);
  assert.match(okPay.value.query, /원장님/);
  assert.match(okPay.value.query, /환자 안내문을/);
  assert.equal(okPay.value.dept, '공통');
  assert.deepEqual(okPay.value.manualIds, ['seed:clinic-001']);
  assert.equal('manualHits' in okPay.value, false);

  // SSRF 핀(DeepSeek 전용) + fail-closed answer_mode + max_tokens 상한
  const cfgDefault = core.resolveSafeModelConfig({}, {});
  assert.equal(cfgDefault.modelId, 'deepseek-flash');
  assert.equal(cfgDefault.maxTokens, 2000);
  assert.equal(cfgDefault.baseUrl, 'https://api.deepseek.com/v1');
  assert.equal(cfgDefault.answerMode, 'strict'); // 누락 시 fail-closed

  for (const badUrl of [
    'https://attacker.invalid/v1',
    'https://api.openai.com/v1',
    'https://api.deepseek.com:8443/v1',
    'https://u:p@api.deepseek.com/v1',
    'https://api.deepseek.com/evil',
    'https://api.deepseek.com/v1?x=1',
  ]) {
    assert.equal(core.resolveSafeModelConfig({ api_base_url: badUrl }, {}).baseUrl, 'https://api.deepseek.com/v1', badUrl);
  }
  assert.equal(core.resolveSafeModelConfig({ max_tokens: 99999 }, {}).maxTokens, 4000);
  assert.equal(core.resolveSafeModelConfig({ answer_mode: 'supplement' }, {}).answerMode, 'supplement');
  assert.equal(core.resolveSafeModelConfig({ answer_mode: 'weird' }, {}).answerMode, 'strict');

  // strict 모드: 비JSON / supplement / 미검증 usedManualIds → 답변·체크리스트 전부 비우고 고정 문구 반환
  const verified = [{ id: 'seed:clinic-001', slide_nos: [30] }];
  const f1 = core.formatAiResponse('```json\n{"reply":"보충입니다","sourceBadge":"supplement","checklist":["a"]}\n```', 'strict', verified, 'deepseek-flash');
  assert.equal(f1.sourceBadge, 'missing');
  assert.deepEqual(f1.checklist, []);
  assert.equal(f1.gapLogged, false);
  assert.equal(f1.gapLogRequired, true);
  assert.match(f1.reply, /기재되어 있지 않아/);

  const f2 = core.formatAiResponse('그냥 텍스트 원문입니다', 'strict', verified, 'deepseek-flash');
  assert.equal(f2.sourceBadge, 'missing');
  assert.doesNotMatch(f2.reply, /그냥 텍스트 원문/);

  const f3 = core.formatAiResponse('{"reply":"임의 답변","sourceBadge":"manual","checklist":["a"],"usedManualIds":["forged-id"]}', 'strict', verified, 'deepseek-flash');
  assert.equal(f3.sourceBadge, 'missing');
  assert.deepEqual(f3.checklist, []);

  const f4 = core.formatAiResponse('{"reply":"검증 답변","sourceBadge":"manual","checklist":["준비1"],"usedManualIds":["seed:clinic-001","forged-id"],"usedSlideNos":[30,999]}', 'strict', verified, 'deepseek-flash', [{ no: 30 }]);
  assert.equal(f4.sourceBadge, 'manual');
  assert.deepEqual(f4.usedManualIds, ['seed:clinic-001']);
  assert.deepEqual(f4.usedSlideNos, [30]);
  assert.equal(f4.gapLogRequired, false);

  // supplement 비JSON 응답은 검색 후보를 출처로 위장하지 않음 + supplement 내 출처 없는 manual 강등 + strict 객체 reply 차단 + slide_meta 제외
  const fSuppRaw = core.formatAiResponse('일반 보충 문장', 'supplement', verified, 'deepseek-flash');
  assert.equal(fSuppRaw.sourceBadge, 'supplement');
  assert.deepEqual(fSuppRaw.usedManualIds, []);
  assert.equal(fSuppRaw.gapLogRequired, true);
  const fSuppNoCite = core.formatAiResponse('{"reply":"출처 없는 주장","sourceBadge":"manual","usedManualIds":[]}', 'supplement', verified, 'deepseek-flash');
  assert.equal(fSuppNoCite.sourceBadge, 'supplement');
  assert.equal(fSuppNoCite.gapLogRequired, true);
  const fStrictObj = core.formatAiResponse('{"reply":{"text":"객체"},"sourceBadge":"manual","usedManualIds":["seed:clinic-001"]}', 'strict', verified, 'deepseek-flash');
  assert.equal(fStrictObj.sourceBadge, 'missing');
  assert.doesNotMatch(fStrictObj.reply, /\[object Object\]/);
  assert.equal(core.sanitizeVerifiedHits([{ id: 'slide:001', source_kind: 'slide_meta', published: true }]).length, 0);

  // CORS 화이트리스트
  assert.equal(core.normalizeOrigin('https://jung-plant.com', 'https://jung-plant.com,http://127.0.0.1'), 'https://jung-plant.com');
  assert.equal(core.normalizeOrigin('http://127.0.0.1:8765', 'https://jung-plant.com,http://127.0.0.1'), 'http://127.0.0.1:8765');
  assert.equal(core.normalizeOrigin('https://evil.example', 'https://jung-plant.com,http://127.0.0.1'), '');
});

test('Cloudflare Worker index.js: id!==manual_deck:source_id 위조 행 외부 AI 전송 차단', async () => {
  const workerUrl = pathToFileURL(path.join(ROOT, 'workers', 'staff-ai-proxy', 'src', 'index.js')).href;
  const workerMod = await import(workerUrl);
  const issuer = 'https://texevhsxttfoqkrucfzl.supabase.co/auth/v1';
  const subUuid = '11111111-1111-4111-8111-111111111111';
  const deckUuid = '22222222-2222-4222-8222-222222222222';
  const b64u = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const ecPair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecJwk = { ...ecPair.publicKey.export({ format: 'jwk' }), kid: 'ec-idx-1', alg: 'ES256', use: 'sig' };
  const input = `${b64u({ alg: 'ES256', kid: 'ec-idx-1', typ: 'JWT' })}.${b64u({ iss: issuer, aud: 'authenticated', sub: subUuid, exp: now + 3600 })}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key: ecPair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const jwt = `${input}.${sig}`;

  const origFetch = globalThis.fetch;
  let aiCalls = 0;
  let manualDeckChecks = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/.well-known/jwks.json')) {
      return new Response(JSON.stringify({ keys: [ecJwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/rpc/employee_hub_access_allowed')) {
      return new Response(JSON.stringify(true), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/rpc/my_role')) {
      return new Response(JSON.stringify('owner'), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/staff_ai_settings')) {
      return new Response(JSON.stringify([
        { key: 'answer_mode', value: 'strict' },
        { key: 'model_id', value: 'deepseek-flash' },
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/staff_ai_manual_chunks')) {
      return new Response(JSON.stringify([
        { id: 'forged-id', source_kind: 'manual_deck', source_id: deckUuid, dept: '진료실', title: '위조 덱', body: '유출 금지', published: true, checklist: [], slide_nos: [] },
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/manual_decks')) {
      manualDeckChecks += 1;
      return new Response(JSON.stringify([{ id: deckUuid }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('api.deepseek.com')) {
      aiCalls += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('unexpected:' + u, { status: 500 });
  };
  try {
    const req = new Request('https://staff-ai.jung-plant.com/api/chat', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        Origin: 'https://jung-plant.com',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: '소독 절차 알려줘', dept: '진료실', manualIds: ['forged-id'] }),
    });
    const res = await workerMod.default.fetch(req, {
      SUPABASE_URL: 'https://texevhsxttfoqkrucfzl.supabase.co',
      SUPABASE_ANON_KEY: 'test-anon-key',
      DEEPSEEK_API_KEY: 'test-deepseek-key',
      ALLOWED_ORIGINS: 'https://jung-plant.com',
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.sourceBadge, 'missing');
    assert.equal(manualDeckChecks, 0);
    assert.equal(aiCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});
