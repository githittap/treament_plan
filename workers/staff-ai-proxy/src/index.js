// 아산정플란트치과 직원 허브 AI 도우미 — Cloudflare Workers 무료 중계 서버
// - 추가 Supabase 프로젝트 없음, SERVICE_ROLE_KEY 불필요
// - Supabase JWKS(ES256/RS256)로 JWT 서명·iss·aud·exp 검증 후, 호출자 본인 JWT로 RLS 권한 및 staff_ai_settings 확인
// - 환자·기공차트·교정보드 질의는 외부 전송 전 차단(board_query_blocked)
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_MAX_TOKENS,
  DEFAULT_MODEL,
  MAX_BODY_BYTES,
  STRICT_MISSING_REPLY,
  buildDeepSeekPayload,
  formatAiResponse,
  normalizeOrigin,
  resolveSafeModelConfig,
  sanitizeVerifiedHits,
  sanitizeVerifiedSlides,
  validateChatPayload,
  verifySupabaseJwtWithJwks,
} from './core.mjs';

const JWKS_TTL_MS = 15 * 60 * 1000;
let jwksCache = { url: '', expiresAt: 0, jwks: null };

function jsonResponse(body, status, allowOrigin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (allowOrigin) {
    headers['Access-Control-Allow-Origin'] = allowOrigin;
    headers['Vary'] = 'Origin';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function fetchJwks(supabaseUrl, forceRefresh = false) {
  const jwksUrl = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/.well-known/jwks.json`;
  const now = Date.now();
  if (!forceRefresh && jwksCache.jwks && jwksCache.url === jwksUrl && jwksCache.expiresAt > now) {
    return jwksCache.jwks;
  }
  const resp = await fetch(jwksUrl, { redirect: 'manual', cf: { cacheTtl: 300, cacheEverything: true } });
  if (!resp.ok) throw new Error(`jwks_http_${resp.status}`);
  const jwks = await resp.json();
  jwksCache = { url: jwksUrl, expiresAt: now + JWKS_TTL_MS, jwks };
  return jwks;
}

async function verifyCallerJwt(authHeader, supabaseUrl) {
  const m = String(authHeader || '').match(/^Bearer\s+(\S+)$/i);
  if (!m) return { ok: false, error: 'missing_bearer_token' };
  const token = m[1];
  const expectedIssuer = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1`;

  let jwks = await fetchJwks(supabaseUrl, false);
  let res = await verifySupabaseJwtWithJwks(token, jwks, { expectedIssuer });
  if (!res.ok && res.error === 'jwt_kid_not_found') {
    jwks = await fetchJwks(supabaseUrl, true);
    res = await verifySupabaseJwtWithJwks(token, jwks, { expectedIssuer });
  }
  return res.ok ? { ok: true, token, claims: res.claims } : res;
}

async function checkHubAccessAndLoadSettings(supabaseUrl, anonKey, userToken) {
  const base = supabaseUrl.replace(/\/+$/, '');
  const headers = {
    apikey: anonKey,
    Authorization: `Bearer ${userToken}`,
    'Content-Type': 'application/json',
  };

  const [accessRes, roleRes, cfgRes] = await Promise.all([
    fetch(`${base}/rest/v1/rpc/employee_hub_access_allowed`, { method: 'POST', headers, body: '{}', redirect: 'manual' }),
    fetch(`${base}/rest/v1/rpc/my_role`, { method: 'POST', headers, body: '{}', redirect: 'manual' }),
    fetch(`${base}/rest/v1/staff_ai_settings?select=key,value`, { method: 'GET', headers, redirect: 'manual' }),
  ]);

  if (!accessRes.ok || !roleRes.ok) {
    return { ok: false, status: 403, error: 'hub_access_check_failed' };
  }
  const allowed = await accessRes.json();
  const role = await roleRes.json();
  if (allowed !== true || !role || role === 'pending' || role === 'deputy') {
    return { ok: false, status: 403, error: 'hub_access_denied' };
  }

  // fail-closed: 설정 조회 실패 또는 빈 응답이면 일반 보충 모드로 외부 호출하지 않고 차단한다.
  if (!cfgRes.ok) {
    return { ok: false, status: 503, error: 'settings_unavailable' };
  }
  const rows = await cfgRes.json().catch(() => null);
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, status: 503, error: 'settings_unavailable' };
  }
  const settingsMap = {};
  for (const r of rows) {
    if (r && typeof r.key === 'string') settingsMap[r.key] = r.value;
  }
  return { ok: true, role, settingsMap };
}

async function fetchVerifiedContextFromSupabase(supabaseUrl, anonKey, userToken, manualIds, slideNos) {
  const base = supabaseUrl.replace(/\/+$/, '');
  const headers = {
    apikey: anonKey,
    Authorization: `Bearer ${userToken}`,
    'Content-Type': 'application/json',
  };
  let manualHits = [];
  let slideHits = [];

  if (manualIds.length) {
    const inList = manualIds.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
    const url = `${base}/rest/v1/staff_ai_manual_chunks?select=id,source_kind,source_id,dept,title,source_label,summary,body,checklist,cautions,slide_nos,published&published=eq.true&source_kind=in.(seed_manual,manual_deck,workdoc)&id=in.(${encodeURIComponent(inList)})`;
    const r = await fetch(url, { method: 'GET', headers, redirect: 'manual' });
    if (!r.ok) {
      throw new Error(`manual_context_http_${r.status}`);
    }
    manualHits = sanitizeVerifiedHits(await r.json().catch(() => null));
    // source_kind 기준으로 모든 manual_deck 행을 원본과 대조한다. 비표준 id·비-UUID source_id는 즉시 제외한다.
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const deckIds = [...new Set(
      manualHits
        .filter((m) => m.source_kind === 'manual_deck' && uuidRe.test(m.source_id))
        .map((m) => m.source_id)
    )];
    let pubDeckSet = new Set();
    if (deckIds.length) {
      const deckIn = deckIds.map((id) => `"${id}"`).join(',');
      const dr = await fetch(`${base}/rest/v1/manual_decks?select=id&published=eq.true&id=in.(${encodeURIComponent(deckIn)})`, {
        method: 'GET',
        headers,
        redirect: 'manual',
      });
      if (!dr.ok) {
        throw new Error(`manual_deck_verify_http_${dr.status}`);
      }
      const pubDeckRows = await dr.json().catch(() => null);
      pubDeckSet = new Set(Array.isArray(pubDeckRows) ? pubDeckRows.map((x) => String(x?.id || '')) : []);
    }
    manualHits = manualHits.filter((m) => m.source_kind !== 'manual_deck' || (uuidRe.test(m.source_id) && pubDeckSet.has(m.source_id)));
  }
  if (slideNos.length) {
    const slideIds = slideNos.map((n) => `"slide:${String(n).padStart(3, '0')}"`).join(',');
    const url = `${base}/rest/v1/staff_ai_manual_chunks?select=id,source_kind,source_id,title,summary,body,slide_nos,published&published=eq.true&source_kind=eq.slide_meta&id=in.(${encodeURIComponent(slideIds)})`;
    const r = await fetch(url, { method: 'GET', headers, redirect: 'manual' });
    if (!r.ok) {
      throw new Error(`slide_context_http_${r.status}`);
    }
    slideHits = sanitizeVerifiedSlides(await r.json().catch(() => null));
  }
  return { manualHits, slideHits };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const allowOrigin = normalizeOrigin(origin, env.ALLOWED_ORIGINS);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: allowOrigin
          ? {
              'Access-Control-Allow-Origin': allowOrigin,
              Vary: 'Origin',
              'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
              'Access-Control-Allow-Headers': 'Authorization, Content-Type',
              'Access-Control-Max-Age': '600',
            }
          : {},
      });
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse(
        {
          ok: true,
          model: env.DEFAULT_MODEL || DEFAULT_MODEL,
          configured: Boolean(env.DEEPSEEK_API_KEY && env.SUPABASE_URL && env.SUPABASE_ANON_KEY),
          maxTokensDefault: Number(env.DEFAULT_MAX_TOKENS || DEFAULT_MAX_TOKENS),
        },
        200,
        allowOrigin
      );
    }

    if (url.pathname !== '/api/chat') {
      return jsonResponse({ ok: false, error: 'not_found' }, 404, allowOrigin);
    }
    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405, allowOrigin);
    }
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.DEEPSEEK_API_KEY) {
      return jsonResponse({ ok: false, error: 'server_not_configured' }, 500, allowOrigin);
    }

    // 1) JWT 서명·발급자·만료 검증
    let jwtCheck;
    try {
      jwtCheck = await verifyCallerJwt(request.headers.get('Authorization'), env.SUPABASE_URL);
    } catch {
      return jsonResponse({ ok: false, error: 'jwks_unavailable' }, 503, allowOrigin);
    }
    if (!jwtCheck.ok) {
      return jsonResponse({ ok: false, error: jwtCheck.error }, 401, allowOrigin);
    }

    // 2) 요청 본문 크기 제한 & 검증 (바이트 단위 스트림 상한)
    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: 'body_too_large' }, 413, allowOrigin);
    }
    let rawBody;
    try {
      const reader = request.body?.getReader();
      if (!reader) {
        return jsonResponse({ ok: false, error: 'invalid_json' }, 400, allowOrigin);
      }
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          return jsonResponse({ ok: false, error: 'body_too_large' }, 413, allowOrigin);
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      const text = new TextDecoder().decode(merged);
      rawBody = JSON.parse(text);
    } catch {
      return jsonResponse({ ok: false, error: 'invalid_json' }, 400, allowOrigin);
    }

    const validated = validateChatPayload(rawBody);
    if (!validated.ok) {
      const code = validated.error === 'board_query_blocked' ? 403 : 400;
      return jsonResponse(validated, code, allowOrigin);
    }

    // 3) 호출자 본인 JWT로 직원 허브 권한 및 staff_ai_settings 조회
    let authCtx;
    try {
      authCtx = await checkHubAccessAndLoadSettings(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, jwtCheck.token);
    } catch {
      return jsonResponse({ ok: false, error: 'supabase_unreachable' }, 502, allowOrigin);
    }
    if (!authCtx.ok) {
      return jsonResponse({ ok: false, error: authCtx.error }, authCtx.status, allowOrigin);
    }

    // DB 설정이 클라이언트 전달 값보다 우선함(누락/조회 실패 시 fail-closed).
    const cfg = resolveSafeModelConfig(authCtx.settingsMap, env);
    const effectiveMode = cfg.answerMode;

    // 클라이언트 본문 대신 호출자 본인 JWT(RLS)로 공개 매뉴얼·슬라이드 근거를 재조회한다.
    let verifiedCtx = { manualHits: [], slideHits: [] };
    try {
      verifiedCtx = await fetchVerifiedContextFromSupabase(
        env.SUPABASE_URL,
        env.SUPABASE_ANON_KEY,
        jwtCheck.token,
        validated.value.manualIds,
        validated.value.slideNos
      );
    } catch {
      return jsonResponse({ ok: false, error: 'context_unavailable' }, 503, allowOrigin);
    }

    // strict 모드에서 공개 매뉴얼 근거가 0건이면 외부 모델 호출 없이 즉시 고정 안내 반환
    if (effectiveMode === 'strict' && verifiedCtx.manualHits.length === 0) {
      return jsonResponse({
        ok: true,
        reply: STRICT_MISSING_REPLY,
        sourceBadge: 'missing',
        checklist: [],
        caution: '',
        usedManualIds: [],
        usedSlideNos: [],
        model: cfg.modelId || DEFAULT_MODEL,
        externalSent: false,
        gapLogged: false,
        gapLogRequired: true,
      }, 200, allowOrigin);
    }

    const payload = buildDeepSeekPayload({
      modelId: cfg.modelId || DEFAULT_MODEL,
      maxTokens: cfg.maxTokens || DEFAULT_MAX_TOKENS,
      query: validated.value.query,
      dept: validated.value.dept,
      mode: effectiveMode,
      manualHits: verifiedCtx.manualHits,
      slideHits: verifiedCtx.slideHits,
    });

    // 4) DeepSeek 공식 OpenAI 호환 엔드포인트 호출 (25초 타임아웃 · 리디렉션 차단으로 API 키 유출 방지)
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const baseUrl = cfg.baseUrl || DEFAULT_API_BASE_URL;
      const aiRes = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (aiRes.status >= 300 && aiRes.status < 400) {
        console.log(JSON.stringify({ event: 'upstream_redirect_blocked', status: aiRes.status }));
        return jsonResponse({ ok: false, error: 'upstream_redirect_blocked' }, 502, allowOrigin);
      }
      if (!aiRes.ok) {
        console.log(JSON.stringify({ event: 'upstream_error', status: aiRes.status, model: cfg.modelId }));
        return jsonResponse({ ok: false, error: `upstream_http_${aiRes.status}` }, 502, allowOrigin);
      }

      const aiJson = await aiRes.json();
      const rawContent = aiJson?.choices?.[0]?.message?.content || '';
      const formatted = formatAiResponse(rawContent, effectiveMode, verifiedCtx.manualHits, cfg.modelId, verifiedCtx.slideHits);
      console.log(JSON.stringify({ event: 'chat_ok', model: cfg.modelId, badge: formatted.sourceBadge, role: authCtx.role, mode: effectiveMode }));
      return jsonResponse({ ok: true, ...formatted }, 200, allowOrigin);
    } catch (err) {
      const isTimeout = err && err.name === 'AbortError';
      console.log(JSON.stringify({ event: isTimeout ? 'upstream_timeout' : 'upstream_failed', model: cfg.modelId }));
      return jsonResponse({ ok: false, error: isTimeout ? 'upstream_timeout' : 'upstream_failed' }, isTimeout ? 504 : 502, allowOrigin);
    } finally {
      clearTimeout(timer);
    }
  },
};
