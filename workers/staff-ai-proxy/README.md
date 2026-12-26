# asan-staff-ai-proxy (Cloudflare Workers)

직원 허브 AI 도우미 2차 무료 중계 서버.

## 보안 구조
- 추가 Supabase 프로젝트 없음, `SERVICE_ROLE_KEY` 미사용.
- Supabase JWKS(`ES256`/`RS256` algorithm pinning, `kty`/`crv`/`alg` 일치, 복수 키 환경 `kid` 필수, UUID `sub` 검증)로 JWT 검증.
- 호출자 본인 JWT로 `employee_hub_access_allowed()`, `my_role()`, `staff_ai_settings`를 확인(RLS 그대로 적용, `deputy`·`pending` 차단).
- **fail-closed**: `staff_ai_settings` 조회 실패·빈 응답·미인식 `answer_mode` 시 외부 호출을 차단하거나 `strict` 모드로 강제함.
- 클라이언트 본문 매뉴얼 텍스트 대신 `manualIds`/`slideNos`만 받아 호출자 JWT(RLS)로 `published=true` 행을 재조회해 전달(미공개 초안·위조 근거 차단).
- `strict` 모드에서는 검증된 `usedManualIds`가 없는 응답·JSON 파싱 실패·`supplement` 응답을 고정 안내 문구로 치환하고 체크리스트를 비움.
- `api_base_url`은 `https://api.deepseek.com`(`/v1`) 전용 고정(포트·userinfo·타 업체 호스트 차단) 및 모든 외부 `fetch`에 `redirect: 'manual'` 적용.
- 기공차트·교정보드·차트번호·주민번호 관련 질의는 외부 전송 전 `403 board_query_blocked`로 차단하고 전화번호·주민번호·이메일·날짜·이름(`OO님`)을 마스킹함.
- 응답의 `gapLogged`는 Worker가 DB에 직접 쓰지 않으므로 항상 `false`이며, 클라이언트가 `gapLogRequired: true`일 때 익명 빈칸 장부 RPC 결과를 확인해 안내함.
- **Realtime 공유 발행 한계**: `supabase_realtime`은 프로젝트 공용 발행(`pubdelete=true`)을 사용하므로 서랍 클라이언트가 `DELETE`를 구독하지 않더라도 RLS 표 삭제 시 삭제 전 기본키(`id`/`key`)가 전달될 수 있음(본문 미포함, 민감 문자열을 기본키에 넣지 않는 전제).
- 기본 모델: `deepseek-flash` (`DeepSeek-V4.1-Flash-1214`, `max_tokens: 2000`).

## 배포 절차 (원장 최종 승인 후 실행)
```powershell
cd workers\staff-ai-proxy
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put SUPABASE_ANON_KEY
npx wrangler deploy
```
배포 후 병원 소유 커스텀 도메인(`https://staff-ai.jung-plant.com` 또는 `https://ai.jung-plant.com`)을 연결하고 `staff_ai_settings`의 `proxy_url`(또는 직원 허브 AI 도우미 내 `⚙️ 원장 관리`) 칸에 입력하면 즉시 연결됨(임의 `workers.dev` 계정 주소는 차단됨).
