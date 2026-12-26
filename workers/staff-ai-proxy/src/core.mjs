// 아산정플란트치과 직원 허브 AI 도우미 — Cloudflare Workers 순수 로직(core.mjs)
// Node 단위 테스트와 Cloudflare Workers 양쪽에서 동일하게 동작(외부 의존성 0개, Web Crypto API만 사용).

export const ALLOWED_AI_HOSTS = new Set([
  'api.deepseek.com',
]);

export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_QUERY_CHARS = 1200;
export const MAX_CONTEXT_ITEMS = 6;
export const DEFAULT_MODEL = 'deepseek-flash';
export const DEFAULT_API_BASE_URL = 'https://api.deepseek.com/v1';
export const DEFAULT_MAX_TOKENS = 2000;
export const ALLOWED_JWT_ALGS = new Set(['ES256', 'RS256']);
export const STRICT_MISSING_REPLY = '우리 병원 매뉴얼에 기재되어 있지 않아 원장·실장 확인이 필요합니다.';

const SAFE_ID_RE = /^[A-Za-z0-9:_-]{1,120}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_DEPTS = new Set(['진료실', '데스크', '기공실', '상담·운영', '인사·규정', '원장·실장', '공통']);
const HONORIFIC_EXCLUDES = new Set(['원장', '실장', '팀장', '선생', '직원', '환자', '고객', '보호자', '관리자', '매니저', '대표', '과장', '부장', '간호사', '위생사']);

const BOARD_BLOCK_TERMS = [
  '기공차트', '기공물', '리메이크 장부', '장착 대기', '기공실 현황',
  '기공 현황', '보철 배송', '지르코니아 대기', '기공 납기', '보철 왔', '기공 보드',
  '교정보드', '교정 보드', '교정 케이스', '교정케이스', '슈어스마일',
  '인비절라인', '투명교정', '교정 배송', '교정 환자', '다음 내원',
  '차트번호', '차트 번호', '주민번호', '주민 번호', '환자 연락처',
  '진료 메모', '히든메모', '히든 메모', '처방 내역', '수납 내역',
];

export function normalizeOrigin(origin, allowedListRaw) {
  if (!origin) return '';
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return '';
  }
  const allowed = String(allowedListRaw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const rule of allowed) {
    if (origin === rule) return origin;
    if (rule === 'http://127.0.0.1' && parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1') {
      return origin;
    }
    if (rule === 'http://localhost' && parsed.protocol === 'http:' && parsed.hostname === 'localhost') {
      return origin;
    }
  }
  return '';
}

export function isValidManualDeckRow(m) {
  if (!m || m.source_kind !== 'manual_deck') return false;
  const sourceId = String(m.source_id || '');
  return UUID_RE.test(sourceId) && String(m.id || '') === `manual_deck:${sourceId}`;
}

export function maskPii(text) {
  return String(text || '')
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]+/g, '')
    .replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ')
    .replace(/\d{6}\s*-?\s*[1-4]\d{6}/g, '[주민번호]')
    .replace(/01[016789][-\s]?\d{3,4}[-\s]?\d{4}/g, '[연락처]')
    .replace(/0\d{1,2}[-\s]\d{3,4}[-\s]\d{4}/g, '[전화번호]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[이메일]')
    .replace(/(차트\s*(?:번호)?\s*[:#]?\s*|#)\d{3,}/g, '$1[번호]')
    .replace(/\b(?:19|20)\d{2}[./-]\d{1,2}[./-]\d{1,2}\b/g, '[날짜]')
    .replace(/(환자|성함|이름)\s*[:：=]\s*[가-힣]{2,4}/g, '$1: [이름]')
    .replace(/([가-힣]{2,4})\s*님/g, (m, word) => (HONORIFIC_EXCLUDES.has(word) ? m : '[이름]님'))
    .trim();
}

export function looksLikeBoardOrPatientQuery(query) {
  const raw = String(query || '').toLowerCase();
  const qSpace = raw.replace(/[\s\u00A0\u1680\u2000-\u200D\u2028\u2029\u202F\u205F\u2060\u3000\uFEFF\u00AD]+/g, ' ');
  const qStrip = raw
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]+/g, '')
    .replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ');
  for (const q of [qSpace, qStrip]) {
    if (BOARD_BLOCK_TERMS.some((term) => q.includes(term))) return true;
    if (/\d{6}\s*-?\s*[1-4]\d{6}/.test(q)) return true;
    if (/(차트\s*(?:번호)?\s*[:#]?\s*)\d{3,}/.test(q)) return true;
  }
  return false;
}

export function validateChatPayload(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'invalid_json', message: '요청 형식이 올바르지 않습니다.' };
  }
  const query = String(body.query || '').trim();
  if (!query) {
    return { ok: false, error: 'empty_query', message: '질문을 입력해 주세요.' };
  }
  if (query.length > MAX_QUERY_CHARS) {
    return { ok: false, error: 'query_too_long', message: `질문은 ${MAX_QUERY_CHARS}자 이하로 입력해 주세요.` };
  }
  if (looksLikeBoardOrPatientQuery(query)) {
    return {
      ok: false,
      error: 'board_query_blocked',
      message: '기공차트·교정보드·환자 식별 질문은 외부 AI 서버로 보내지 않습니다. 허브 직접 조회를 이용해 주세요.',
    };
  }
  const rawDept = String(body.dept || '공통').trim();
  const dept = ALLOWED_DEPTS.has(rawDept) ? rawDept : '공통';
  // 클라이언트 전달 텍스트는 신뢰하지 않고 식별자만 추출해 Worker가 호출자 JWT로 Supabase에서 재조회한다.
  const rawManualIds = Array.isArray(body.manualIds)
    ? body.manualIds
    : (Array.isArray(body.manualHits) ? body.manualHits.map((m) => m?.id) : []);
  const manualIds = [...new Set(
    rawManualIds
      .map((id) => String(id || '').trim())
      .filter((id) => SAFE_ID_RE.test(id))
  )].slice(0, MAX_CONTEXT_ITEMS);

  const rawSlideNos = Array.isArray(body.slideNos)
    ? body.slideNos
    : (Array.isArray(body.slideHits) ? body.slideHits.map((s) => s?.no) : []);
  const slideNos = [...new Set(
    rawSlideNos
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n > 0 && n < 10000)
  )].slice(0, 4);

  return {
    ok: true,
    value: {
      query: maskPii(query),
      dept,
      manualIds,
      slideNos,
    },
  };
}

export function sanitizeVerifiedHits(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((m) => m && m.published === true && m.source_kind !== 'slide_meta' && SAFE_ID_RE.test(String(m.id || '')))
    .slice(0, MAX_CONTEXT_ITEMS)
    .map((m) => ({
      id: String(m.id),
      source_kind: String(m.source_kind || ''),
      source_id: String(m.source_id || ''),
      dept: String(m.dept || '').slice(0, 40),
      title: maskPii(String(m.title || '').slice(0, 160)),
      source: maskPii(String(m.source_label || m.source || '').slice(0, 160)),
      summary: maskPii(String(m.summary || '').slice(0, 420)),
      body: maskPii(String(m.body || '').slice(0, 900)),
      checklist: Array.isArray(m.checklist)
        ? m.checklist.slice(0, 8).map((c) => maskPii(String(c || '').slice(0, 180))).filter(Boolean)
        : [],
      cautions: maskPii(String(m.cautions || '').slice(0, 240)),
      slide_nos: Array.isArray(m.slide_nos) ? m.slide_nos.filter((n) => Number.isInteger(n)) : [],
    }));
}

export function sanitizeVerifiedSlides(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((s) => s && s.published === true && s.source_kind === 'slide_meta')
    .slice(0, 4)
    .map((s) => ({
      no: Array.isArray(s.slide_nos) && Number.isInteger(s.slide_nos[0]) ? s.slide_nos[0] : (Number.isInteger(Number(s.source_id)) ? Number(s.source_id) : null),
      title: maskPii(String(s.title || '').slice(0, 120)),
      text: maskPii(String(s.summary || s.body || '').slice(0, 260)),
    }))
    .filter((s) => s.title || s.text);
}

export function resolveSafeModelConfig(settingsMap, env) {
  const modelRaw = settingsMap?.model_id ?? env?.DEFAULT_MODEL ?? DEFAULT_MODEL;
  const modelId = (typeof modelRaw === 'string' && /^[A-Za-z0-9._:/-]{1,100}$/.test(modelRaw.trim()))
    ? modelRaw.trim()
    : DEFAULT_MODEL;

  const baseRaw = settingsMap?.api_base_url ?? env?.DEFAULT_API_BASE_URL ?? DEFAULT_API_BASE_URL;
  let baseUrl = DEFAULT_API_BASE_URL;
  try {
    const parsed = new URL(String(baseRaw));
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (
      parsed.protocol === 'https:'
      && ALLOWED_AI_HOSTS.has(parsed.hostname)
      && !parsed.port
      && !parsed.username
      && !parsed.password
      && !parsed.search
      && !parsed.hash
      && (cleanPath === '' || cleanPath === '/v1')
    ) {
      baseUrl = `https://${parsed.hostname}${cleanPath || '/v1'}`;
    }
  } catch {
    baseUrl = DEFAULT_API_BASE_URL;
  }

  const maxTokRaw = Number(settingsMap?.max_tokens ?? env?.DEFAULT_MAX_TOKENS ?? DEFAULT_MAX_TOKENS);
  const maxTokens = Number.isFinite(maxTokRaw)
    ? Math.max(256, Math.min(4000, Math.round(maxTokRaw)))
    : DEFAULT_MAX_TOKENS;

  // 누락·미인식 값은 fail-closed(strict) 처리
  const modeRaw = String(settingsMap?.answer_mode ?? '').trim().toLowerCase();
  const answerMode = modeRaw === 'supplement' ? 'supplement' : 'strict';

  return { modelId, baseUrl, maxTokens, answerMode };
}

export function buildDeepSeekPayload({ modelId, maxTokens, query, dept, mode, manualHits, slideHits }) {
  const contextLines = [];
  manualHits.forEach((m, i) => {
    const checklistTxt = m.checklist.length ? m.checklist.join(' / ') : '';
    const detail = m.body && m.body !== m.summary ? m.body.slice(0, 600) : '';
    contextLines.push(
      `[매뉴얼${i + 1}] id=${m.id} | 부서=${m.dept} | 제목=${m.title} | 출처=${m.source} | 요약=${m.summary}` +
      (detail ? ` | 본문=${detail}` : '') +
      (checklistTxt ? ` | 체크리스트=${checklistTxt}` : '') +
      (m.cautions ? ` | 주의=${m.cautions}` : '')
    );
  });
  slideHits.forEach((s) => {
    contextLines.push(`[슬라이드 ${s.no ?? '?'}쪽] 제목=${s.title} | 내용=${s.text}`);
  });
  const contextBlock = contextLines.length ? contextLines.join('\n') : '(일치하는 매뉴얼 근거 없음)';

  const modeRule = mode === 'strict'
    ? "현재 모드는 '매뉴얼 전용'입니다. 아래 병원 매뉴얼 근거에 없는 내용은 추측하지 말고 sourceBadge='missing'으로, reply에 '우리 병원 매뉴얼에 기재되어 있지 않아 원장·실장 확인이 필요합니다.'라고 안내하세요."
    : "현재 모드는 '매뉴얼 우선+보충'입니다. 근거가 충분하면 sourceBadge='manual'로 매뉴얼 우선 답변하고, 근거가 부족하거나 없으면 일반 치과 실무 기준을 간결히 보충하되 sourceBadge='supplement' 또는 'missing'으로 원장·실장 확인이 필요함을 표시하세요.";

  const systemPrompt = [
    '당신은 아산정플란트치과 직원 허브 AI 도우미입니다.',
    '신규·기존 직원이 바로 따라할 수 있게 쉬운 한국어로 짧고 정확하게 답합니다.',
    modeRule,
    '반드시 아래 JSON 객체 하나만 출력하세요(마크다운 코드블록·군더더기 금지):',
    '{',
    '  "reply": "2~4문장 핵심 답변",',
    '  "sourceBadge": "manual | supplement | missing",',
    '  "checklist": ["바로 실행할 준비물·절차 항목 2~6개 (없으면 빈 배열)"],',
    '  "caution": "주의사항 1문장 (없으면 빈 문자열)",',
    '  "usedManualIds": ["근거로 쓴 매뉴얼 id"],',
    '  "usedSlideNos": [근거로 쓴 슬라이드 번호 정수]',
    '}',
    '규칙:',
    '- 과장 표현("100%", "완벽", "무조건")을 쓰지 마세요.',
    '- 환자 실명·주민번호·연락처 같은 개인정보를 요구하거나 지어내지 마세요.',
    `- 질문 부서: ${dept}`,
    `- 병원 매뉴얼·슬라이드 근거:\n${contextBlock}`,
  ].join('\n');

  return {
    model: modelId,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: query },
    ],
    temperature: 0.2,
    max_tokens: maxTokens,
  };
}

export function extractJsonObject(raw) {
  if (!raw) return null;
  let text = String(raw).trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    // fallback bracket extraction
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function formatAiResponse(rawContent, mode, manualHits, modelId, slideHits = []) {
  const validManualIds = new Set((manualHits || []).map((m) => String(m?.id || '')).filter(Boolean));
  const validSlideNos = new Set();
  (slideHits || []).forEach((s) => {
    if (Number.isInteger(s?.no)) validSlideNos.add(s.no);
  });
  (manualHits || []).forEach((m) => {
    if (Array.isArray(m?.slide_nos)) {
      m.slide_nos.forEach((n) => { if (Number.isInteger(n)) validSlideNos.add(n); });
    }
  });

  const strictMissing = () => ({
    reply: STRICT_MISSING_REPLY,
    sourceBadge: 'missing',
    checklist: [],
    caution: '',
    usedManualIds: [],
    usedSlideNos: [],
    model: modelId,
    externalSent: true,
    gapLogged: false,
    gapLogRequired: true,
  });

  const parsed = extractJsonObject(rawContent);
  if (!parsed) {
    if (mode === 'strict') return strictMissing();
    return {
      reply: maskPii(String(rawContent || '응답을 정리하지 못했습니다.').trim()).slice(0, 1200),
      sourceBadge: 'supplement',
      checklist: [],
      caution: '',
      usedManualIds: [],
      usedSlideNos: [],
      model: modelId,
      externalSent: true,
      gapLogged: false,
      gapLogRequired: true,
    };
  }

  let badge = String(parsed.sourceBadge || 'supplement').trim().toLowerCase();
  if (!['manual', 'supplement', 'missing'].includes(badge)) {
    badge = mode === 'strict' ? 'missing' : 'supplement';
  }
  const usedManualIds = Array.isArray(parsed.usedManualIds)
    ? [...new Set(parsed.usedManualIds.map((x) => String(x || '').trim()).filter((id) => validManualIds.has(id)))].slice(0, 6)
    : [];
  const usedSlideNos = Array.isArray(parsed.usedSlideNos)
    ? [...new Set(parsed.usedSlideNos.filter((n) => Number.isInteger(n) && validSlideNos.has(n)))].slice(0, 6)
    : [];
  const replyText = typeof parsed.reply === 'string' ? maskPii(parsed.reply.trim()).slice(0, 1500) : '';

  // strict 모드에서는 검증된 매뉴얼 근거(usedManualIds)·문자열 reply·manual 배지가 모두 충족돼야만 통과한다.
  if (mode === 'strict' && (badge !== 'manual' || usedManualIds.length === 0 || !replyText)) {
    return strictMissing();
  }

  // supplement 모드라도 검증된 출처 ID가 없거나 reply가 비어 있으면 manual 배지로 위장하지 않는다.
  if (badge === 'manual' && (usedManualIds.length === 0 || !replyText)) {
    badge = 'supplement';
  }

  return {
    reply: replyText || '응답을 정리하지 못했습니다.',
    sourceBadge: badge,
    checklist: Array.isArray(parsed.checklist)
      ? parsed.checklist.map((x) => maskPii(String(x || '').trim())).filter(Boolean).slice(0, 8)
      : [],
    caution: maskPii(String(parsed.caution || '').trim()).slice(0, 400),
    usedManualIds,
    usedSlideNos,
    model: modelId,
    externalSent: true,
    gapLogged: false,
    gapLogRequired: badge !== 'manual',
  };
}

// ── Base64URL + Web Crypto JWT 검증(ES256/RS256 JWKS, RFC 8725 algorithm pinning) ──
export function base64UrlToBytes(input) {
  const b64 = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function parseJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const decoder = new TextDecoder();
    const header = JSON.parse(decoder.decode(base64UrlToBytes(parts[0])));
    const payload = JSON.parse(decoder.decode(base64UrlToBytes(parts[1])));
    return {
      header,
      payload,
      signingInput: new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
      signature: base64UrlToBytes(parts[2]),
    };
  } catch {
    return null;
  }
}

export async function verifySupabaseJwtWithJwks(token, jwks, { expectedIssuer, expectedAudience = 'authenticated', nowSec = Math.floor(Date.now() / 1000), cryptoSubtle = globalThis.crypto?.subtle } = {}) {
  const parsed = parseJwt(token);
  if (!parsed || !parsed.header || !parsed.payload) {
    return { ok: false, error: 'jwt_malformed' };
  }
  const { alg, kid } = parsed.header;
  if (!ALLOWED_JWT_ALGS.has(alg)) {
    return { ok: false, error: 'jwt_alg_not_allowed' };
  }
  if (!expectedIssuer || parsed.payload.iss !== expectedIssuer) {
    return { ok: false, error: 'jwt_bad_issuer' };
  }
  const aud = parsed.payload.aud;
  const audOk = aud === expectedAudience || (Array.isArray(aud) && aud.includes(expectedAudience));
  if (!audOk) {
    return { ok: false, error: 'jwt_bad_audience' };
  }
  if (typeof parsed.payload.exp !== 'number' || parsed.payload.exp <= nowSec) {
    return { ok: false, error: 'jwt_expired' };
  }
  if (typeof parsed.payload.nbf === 'number' && parsed.payload.nbf > nowSec + 30) {
    return { ok: false, error: 'jwt_not_yet_valid' };
  }
  if (!parsed.payload.sub || !UUID_RE.test(String(parsed.payload.sub))) {
    return { ok: false, error: 'jwt_bad_sub' };
  }

  const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
  let jwk;
  if (kid) {
    jwk = keys.find((k) => k.kid === kid);
  } else if (keys.length === 1) {
    jwk = keys[0];
  } else {
    return { ok: false, error: 'jwt_missing_kid' };
  }
  if (!jwk) {
    return { ok: false, error: 'jwt_kid_not_found' };
  }
  if (jwk.alg && jwk.alg !== alg) {
    return { ok: false, error: 'jwt_jwk_alg_mismatch' };
  }
  if ((alg === 'ES256' && (jwk.kty !== 'EC' || jwk.crv !== 'P-256')) || (alg === 'RS256' && jwk.kty !== 'RSA')) {
    return { ok: false, error: 'jwt_jwk_kty_mismatch' };
  }
  if (!cryptoSubtle) {
    return { ok: false, error: 'crypto_unavailable' };
  }

  try {
    let key;
    let verifyParams;
    if (alg === 'ES256') {
      key = await cryptoSubtle.importKey(
        'jwk',
        { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, ext: true },
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
      verifyParams = { name: 'ECDSA', hash: { name: 'SHA-256' } };
    } else {
      key = await cryptoSubtle.importKey(
        'jwk',
        { kty: jwk.kty, n: jwk.n, e: jwk.e, ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: { name: 'SHA-256' } },
        false,
        ['verify']
      );
      verifyParams = { name: 'RSASSA-PKCS1-v1_5' };
    }
    const valid = await cryptoSubtle.verify(verifyParams, key, parsed.signature, parsed.signingInput);
    if (!valid) {
      return { ok: false, error: 'jwt_bad_signature' };
    }
    return { ok: true, claims: parsed.payload };
  } catch {
    return { ok: false, error: 'jwt_verify_failed' };
  }
}
