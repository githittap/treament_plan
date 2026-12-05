# 구글 특별 영업시간 연동 — 직원허브 데이터 계약 (T8 → T2)

작성: 2026-11-23 · 고침 2026-11-25 · T8 9차 B · 상태: **운영 적용됨(2026-11-25)** — `db/holiday_gbp_sync.sql` → `db/holiday_editors_20261125.sql` → `db/holiday_fix_20261125b.sql` → `db/holiday_fix_20261125c.sql` → `db/holiday_fix_20261125d.sql`(+ 2027 공휴일 시드 23일) 순서로 운영 DB(texevhsxttfoqkrucfzl)에 적용, 허브 화면 main 배포.
**T2 연동 작업이 아직 없음**: 허브는 지금 「구글에 보낼 대상」을 기록만 하고 구글 영업시간은 바뀌지 않음. 허브 화면은 설정 `gbp.sync_live`(허브 설정, 기본 꺼짐)가 꺼져 있는 동안 「구글 자동 반영은 아직 연결 전입니다 — 지금은 기록만 됩니다」라고 안내하고, 월말 알림 창도 「허브에 기록만 됩니다」로 안내함.
**첫 가동 순서(스위치와 첫 반영이 서로 기다리지 않게 · 2026-11-23 판 — 12-05부터 실제 반영은 아래 0장 「승인한 제안의 items만」이 이 절보다 우선)**: ① 스위치가 꺼진 상태에서 T2가 **미리보기 실행**(읽기·비교만, 구글에 쓰지 않음)을 하고 날짜마다 `p_action=noop, p_result=skipped`, `p_sent_value`에 보낼 값으로 기록(허브 「구글 반영 기록」에 「보낼 값: 휴무」 또는 「보낼 값: 10:00~14:00」으로 보임 — `p_sent_value`는 `{"closed":true}` 또는 `{"open_time":"10:00","close_time":"14:00"}` 꼴) → ② 원장(또는 T8)이 허브 「구글 반영 기록」에서 확인 → ③ 원장 지시가 오면 T2가 `gbp.sync_live`를 `true`로 켜고(원장 설정 화면 또는 app_settings 한 줄) 바로 첫 실제 반영. 스위치가 꺼져 있는 동안에는 `set`·`clear`를 절대 하지 않음.
T2가 만들 일(**매월 1일 1회 + 원장이 「휴진 반영」이라고 지시할 때** — 원장 11-25 「매일 연동은 비효율, 매월 혹은 내가 지시시」 · 앞으로 60일, 구글 비즈니스 프로필 specialHours와 비교 후 패치)이 읽고 쓰는 약속만 적음. 구글 API 호출·n8n 작업은 T8이 안 만듦.

## 0. 2026-12-05 바뀜 — 「휴진 입력 → 허브 제안 창 → 승인하면 한 번 반영」 (월초 자동은 끔)
원장 노션 1204-01(12-05): 「구글은 휴진 입력되면 켜는 거고(자동으로 하기엔 리소스가 많이 소모됨) … 허브에 들어오면 그걸 제안하는 팝업이 뜨고 → 거기서 승인하면 돌게」 · 「(구글 자동 스위치) 끄는 게 좋겠다, 직원허브에서 이벤트가 등록되면 자동으로 트리거」.
T2 예약 작업 「T2_GBP_휴진_월초반영」은 사용 안 함(12-05 T2) · `gbp.sync_live`는 `true` 그대로(승인한 반영이 실제로 써지려면 켜져 있어야 함). 아래 3장의 기록 약속(`gbp_special_hours_log_write`)은 그대로이고, **언제 무엇을 반영하는지**가 바뀜 — 반영할 날짜와 값은 승인 때 DB가 고정한 `items`만(2장의 `gbp_special_hours_due`로 다시 고르지 않음).
**T2 인계서(`Z:\09_claude-output\01_마케팅·블로그\T2_로컬\work\2026-12-05-1204지시\허브_구글특별시간_입구_T2.md`)의 1·2장(`due` 읽기 · `request`/`pending` 기록)과 4장(`due(60)` 흐름 · `finish(id, …)`)은 이 0장으로 대체됨** — 바꿀 점은 `Z:\09_claude-output\03_병원운영·전산\T8_인프라\구글휴진제안팝업_20261205\T2전달_계약변경_20261205.md`(12-05 T0 경유 전달).
1. 허브: 「구글에 보내기」를 켠 휴진·단축을 넣거나 고치거나 지우면(구글에 보낼 값이 바뀐 오늘 이후 날짜 · 1년 넘게 앞선 날짜도) DB 트리거 `holidays_gbp_propose`가 대기 제안(`gbp_sync_proposals`, status `pending`)을 만들거나 그 제안에 날짜를 더함 — 대기 제안은 늘 1개. 복원 SQL(`holiday_gbp_sync_restore.sql`)이 값을 되살릴 때는 제안을 만들지 않음.
2. 원장·실장·매니저(설정 `gbp.approvers`)가 허브에 들어오면 제안 창이 뜸. 창은 `gbp_sync_preview()`가 준 「지금 승인하면 구글에 보낼 날짜별 값(`items`)」과 그 지문(`sig` = md5(items))을 그대로 보여 줌.
   「승인」 = `gbp_sync_decide(uid, sig, 'approve')` → status `approved`, 그 순간 `items` 고정(승인 뒤에 바뀐 일정은 새 대기 제안). 「반영 안 함」 = `'dismiss'` → `dismissed`. 「나중에」는 닫기만.
   창을 연 뒤 일정이 바뀌어 지금 계산한 `items`의 지문이 다르면 DB가 `gbp_proposal_changed`로 거절하고 창이 새 내용으로 다시 그려짐. 바꿀 것이 없는 제안(`items` 빈 배열)을 승인하면 바로 `done`(T2가 받지 않음).
   `gbp.sync_live`가 꺼져 있으면 승인이 `gbp_sync_off`로 거절됨(꺼진 동안 승인된 제안이 「끝남」으로 사라져 켠 뒤에도 반영되지 않는 일을 막음 · 제안은 남아 있다가 켠 뒤 승인).
   **한 번에 하나만**: 앞서 승인한 제안이 아직 `approved`·`running`이면 다음 대기 제안의 승인·반영 안 함은 `gbp_sync_busy`로 거절됨(창에는 내용과 함께 「앞선 구글 반영이 아직 끝나지 않았습니다」가 보이고 단추가 막힘). 앞선 반영 기록이 끝난 뒤 다시 계산한 내용으로만 정하므로, 승인 뒤 날짜를 옮기거나 지운 것이 빠지지 않고 같은 날짜 작업 순서가 뒤바뀌지 않음.
3. `items` 꼴(날짜 오름차순): `{"date":"2026-12-25","action":"set","value":{"closed":true},"name":"성탄 휴진","kind":"지정휴일"}` · 단축은 `"value":{"open_time":"10:00","close_time":"14:00"}` · 지우기는 `{"date":"2026-12-27","action":"clear","expect":[{"closed":true}]}`.
   `clear`는 보낼 값이 없어진 날짜 중, 그 날짜의 마지막 성공 지움(`clear`·`ok`) 뒤에 **허브가 넣었거나 넣으려 한 값**이 있는 날짜에만 들어감 — 근거는 ① `gbp_special_hours_sync_log`의 `set` 기록(`result` `ok`·`failed` — 실패도 일부 써졌을 수 있음) ② T2가 받아 간 제안(`started_at` 있음)의 `set` 항목(구글에 쓴 뒤 기록 전에 끊겨도 놓치지 않게 · Sol 3차 B13). 허브가 넣은 적 없는 날짜의 구글 값은 건드리지 않음(`noop`·`skipped` 기록은 판단에 안 씀).
   `expect`는 그 근거 값들을 허브 꼴(`{"closed":true}` 또는 `{"open_time":"HH:MM","close_time":"HH:MM"}`)로 맞춘 목록(중복 없음·정렬 · DB 함수 `gbp_sync_norm` — 구글 API 꼴 `openTime`/`closeTime`{hours,minutes}·`closed`도 맞춤). 맞출 수 없는 기록 값(빈 값·한쪽 시각만 등)은 근거로 안 쓰고, 그런 값만 있는 날짜는 `clear`를 안 냄(2026-12-05 운영 기록표에 `set` 기록 0건 — 옛 기록 영향 없음 · Sol 3차 N7).
   **지우기 직전 비교(필수)**: T2는 지우기 바로 전에 그 날짜의 지금 구글 특별 영업시간을 읽어 허브 꼴로 맞추고(종일 휴무 → `{"closed":true}` · 한 구간 → `{"open_time":"HH:MM","close_time":"HH:MM"}` · 여러 구간이거나 읽기 실패면 비교 못 함) `expect` 목록 중 하나와 같을 때만 지움. 구글에 그 날짜가 이미 없으면 지우지 않고 `noop`·`skipped`. 구글 값을 **읽지 못하면**(화면·API 오류) 지우지 않고 `clear`·`failed`로 남기고 그 실행은 `finish(uid, false, …)`(날짜가 대기 제안으로 돌아가 다시 시도 · Sol 4차 N10). 읽었는데 비교 못 하거나(여러 구간 등) 다르면 사람이 구글에서 고친 값이므로 지우지 않고 `gbp_special_hours_log_write(date, 'clear', 지금 구글 값, 'skipped', '구글 값이 허브가 넣은 값과 다름')`으로 남김(2장 「지울 때」 보호와 같은 뜻).
   **남는 위험(받아들임 · Sol 3차 B15)**: 읽은 뒤 저장하기까지 몇 초 사이에 사람이 같은 날짜를 구글에서 고치면 지우기가 그 값을 덮을 수 있음 — 구글 화면·API에 「이 값일 때만 저장」 조건이 없어 막을 수 없음. 줄이는 법: 같은 편집 화면에서 읽고 곧바로 저장 · 저장 직후 다시 읽어 **지우기 전에 읽은 값과 다시 읽은 값을 그 날짜 기록의 `p_error` 칸(2000자 · 기록표 `error`)에 남김**(사람이 허브 「구글 반영 기록」에서 찾아 되살릴 수 있게).
4. T2 PC 숨김 작업(10분마다 · 입구는 T2가 정함, 예 `gbp_holiday_monthly.py --queue`): `select * from gbp_sync_next()` (service_role 전용) — 비면 바로 끝(기록 안 남김). 있으면 그 제안이 `running`으로 바뀌어 `id, uid, items, dates`가 옴(같은 제안은 두 번 안 옴 · 한 번에 하나만 승인되므로 겹치는 작업 없음). **작업은 한 번에 하나만**: 앞 실행의 작업 프로세스가 살아 있으면 next를 부르지 않음(한 대만 도는 잠금). **날짜마다 구글에 쓰기 직전에** `select gbp_sync_alive(uid)`(service_role 전용 · 그 작업이 「반영 중」이고 `gbp.sync_live`가 켜져 있을 때만 true)를 불러 `false`면 그 자리에서 멈춤 — 구글에 더 쓰지 않고 `gbp_sync_finish(uid, false, '중단')`을 한 번 부름(이미 닫힌 작업이면 `gbp_proposal_not_running` 오류 — 무시 · Sol 3차 B14 · 4차 B21). `items`의 날짜마다 `set`이면 그 값으로 특별 영업시간을 넣고 `clear`면 위 3번 비교 뒤 지움 — 날짜마다 `gbp_special_hours_log_write(date, 'set'|'clear', value, 'ok'|'failed'|'skipped', …)`로 기록(기록이 다음 제안의 지움 판단 근거이므로 **finish 전에** 남김). 스위치(`gbp.sync_live`) 확인은 next로 uid를 받은 뒤 첫 쓰기 전 alive가 함 — 꺼져 있으면 쓰지 않고 `gbp_sync_finish(uid, false, '중단')`(날짜는 대기 제안으로 돌아감).
5. 끝나면 `select gbp_sync_finish(uid, true, '<한 줄 결과>')`, 실패면 `false` + 사유(500자까지 · 허브 입력 창 위에 「지난 구글 반영이 실패했습니다: 사유」로 보임). **끝낼 때는 next가 준 `uid`로만**(숫자 `id`는 롤백·재적용 뒤 다시 1부터 쓰여 옛 작업의 늦은 완료가 새 작업을 끝낼 수 있음). 코덱스 화면 입력이 24시간 안에 안 끝나면 T2가 **먼저 그 작업 프로세스를 PID로 끝내고 없어진 것을 확인한 뒤** `gbp_sync_finish(uid, false, '시간 초과')`로 닫음(살아 있는 작업을 닫으면 늦은 쓰기가 다음 작업 결과를 덮을 수 있음 · Sol 3차 B14). `running`이 아닌(또는 없어진) 제안을 끝내면 `gbp_proposal_not_running`, 결과(true/false)나 uid가 비면 `gbp_proposal_bad_result` 오류. **실패(false)로 끝내면** 그 제안의 오늘 이후 날짜가 대기 제안으로 돌아가 승인자가 다음 입장 때 다시 정함(items는 그때 반영 기록대로 다시 계산 — 이미 넣은 날은 같은 값 다시 넣기, 이미 지운 날은 빠짐).
6. 끄기: 허브 설정 「구글 반영 제안 창」(`gbp.propose_on`)을 끄면 새 제안이 안 생기고 창도 안 뜸(이미 생긴 제안은 입력 창 위 「검토하기」로 처리). 되돌리기: ① T2 예약 작업(승인 확인 · 10분마다)을 끄고 돌던 작업 프로세스가 없는지 확인(있으면 끝나기를 기다리거나 PID로 끝낸 뒤, `running`으로 남은 제안은 `gbp_sync_finish(uid, false, '롤백')`) → ② `db/gbp_sync_proposals_20261205_rollback.sql`(`running` 제안이 남아 있으면 `gbp_proposal_running`으로 거절 · 제안 기록은 `gbp_sync_proposals_backup_20261205`에 남김 · `gbp.sync_live`는 건드리지 않음 · 그래도 늦게 온 완료는 uid가 없어져 거절됨) → 필요하면 ③ 아래 「되돌리기 순서」. 기존 기반 롤백(`holiday_gbp_sync_rollback.sql`)은 제안 표가 남아 있으면 `gbp_proposals_rollback_first`로 거절하므로 ②를 먼저 돌림.
7. 배포: `db/gbp_sync_proposals_20261205.sql` → `hr.html`과 `hub-texts.js`를 **같은 커밋으로 함께**(hr.html이 `hub-texts.js?v=2026120501`로 새 글 파일을 부름 — 둘 중 하나만 올리면 글 기본값이 어긋남) → T2가 인계서를 이 0장(items · expect 목록 · `gbp_sync_alive` · `finish(uid, …)` · 한 번에 하나)대로 고친 뒤 위 4·5번 입구와 10분 예약 작업을 켬.

## 1. 한눈에 (2026-11-23 월초 방식 — 12-05부터 쓰지 않음 · 실제 반영은 0장)
1. 매월 1일(또는 원장 지시 때) `gbp_special_hours_due(60)`를 부름 → 앞으로 60일 안에 구글로 보낼 날짜 목록이 옴.
2. 구글 specialHours와 비교해서 다르면 패치.
3. 날짜마다 결과를 `gbp_special_hours_log_write(...)`로 남김 → 허브 「구글 반영 기록」(원장·실장·매니저·데스크)에 최근 20건이 보임.

## 2. 읽기 — `public.gbp_special_hours_due(p_days int default 60)`
- 호출: service_role 키로 Supabase REST `POST /rest/v1/rpc/gbp_special_hours_due` 본문 `{"p_days":60}`(키는 환경변수 이름으로만 다룸, 값은 어디에도 적지 않음). 원장 로그인 세션도 호출됨(허브 확인용). 익명·직원·실장은 거절됨(42501/permission denied).
- 범위: 오늘(서울 기준 날짜) ~ 오늘+p_days일, **포함**. p_days는 0~366으로 잘림. 기본 60(2026-11-25 `db/holiday_editors_20261125.sql`에서 30→60).
- 대상: `holidays.sync_gbp = true`인 행만. 날짜 오름차순.
- 돌려주는 칸:

| 칸 | 뜻 |
|---|---|
| `date` | 대상 날짜(서울 달력 날짜, 시각 없음). **날짜당 최대 1행**(holidays의 기본키) |
| `closed` | true = 그날 종일 휴진(구글에 closed 로 보냄). false = 단축 진료(open_time~close_time 구간만 진료). **시각이 있으면 false, 없으면 true**(종류와 상관없음 — 공휴일 단축 진료도 false) |
| `open_time` · `close_time` | 단축 진료일 때만 값(`HH:MM:SS`). 휴진이면 둘 다 null. 항상 open_time < close_time(자정 넘김 없음). 시각이 비었거나 거꾸로인 단축 행은 함수가 아예 돌려주지 않음(되돌림 뒤 복원 전 상태 포함) |
| `name` | 사유(예: 학회 참석 휴진). 구글에는 안 보내도 됨, 기록·디버그용 |
| `kind` | 원래 종류: `지정휴일`(원장·실장이 올린 휴진) · `단축` · `공휴일` |
| `note` | 메모(없으면 null). 공휴일 시드는 「2027 공휴일 시드」 |

- 시간대: **모든 시각은 한국 표준시(Asia/Seoul, UTC+9) 현지 시각**. 구글 specialHourPeriod의 openTime·closeTime은 영업장 현지 시각이라 변환 없이 그대로 씀. `date`도 서울 날짜 그대로 startDate/endDate에 씀.
- 구글 매핑 제안: `closed=true` → `{startDate, endDate, closed:true}` · `closed=false` → `{startDate, endDate, openTime, closeTime}`(둘 다 같은 날). 최종 필드명은 T2가 GBP API 문서로 확인.
- **스위치가 먼저임(Sol 4차 B1)**: 매 실행 처음에 app_settings의 `gbp.sync_live`를 읽어 `'true'`가 아니면 구글에 **set·clear를 하나도 하지 않음**(읽기와 `noop` 기록만). 되돌림 SQL(db/holiday_gbp_sync_rollback.sql)은 이 스위치를 자동으로 끄므로, 되돌림→재적용→복원 사이에 목록이 잠깐 비어도 구글 날짜가 지워지지 않음. 복원 뒤 목록을 확인하고 다시 켬.
- **지우기는 이 연동이 넣은 날짜만**: `clear`는 이 기록표에 `set`·`ok`로 남은 날짜 중 지금 목록에 없고, 지금 구글 값이 그때 보낸 값과 같은 날짜에만 함. 사람이 구글에 직접 넣었거나 그 뒤 고친 날짜는 건드리지 않음.
- 「없는 날은 평소 시간」: 목록에 없는 날짜의 구글 특별 영업시간은 **위 「지우기는 이 연동이 넣은 날짜만」 규칙으로만** 지움 — 조건 셋을 모두 만족할 때만 `clear`: ① 기록표에 그 날짜의 `set`·`ok`가 있고 ② 지금 목록에 그 날짜가 없고 ③ 지금 구글 값이 이 연동이 마지막으로 보낸 값(그 `set` 기록의 `sent_value`)과 같음. 사람이 구글에 직접 넣었거나 연동 뒤 사람이 고친 값은 지우지 않고 `noop`·`skipped`로 기록만(Sol 4차 B4). 창 밖 날짜는 건드리지 않음. 지금 구글 특별 영업시간은 비어 있음.
- 허브에서 행을 **삭제하거나 「구글에 보내기」를 끄면** 목록에서 사라짐 → 구글에 이미 올라간 날짜는 `clear`로 되돌려야 함(되돌리는 법 = 허브에서 행을 끄거나 지우고 다음 실행을 기다림).
- 병원은 공휴일에도 진료(원장 11-25)라 `공휴일` 행은 기본 `sync_gbp=false`(평소 진료 · 목록에 안 옴). 그날 단축·휴진이면 허브 카드의 「이날 병원은」에서 고름.

## 3. 쓰기 — `public.gbp_special_hours_log_write(...)`
- service_role만 실행. 직원·익명·원장 로그인 세션은 거절됨. 표 `gbp_special_hours_sync_log`에는 직접 insert 못 함(함수로만).
- 호출: `POST /rest/v1/rpc/gbp_special_hours_log_write`

| 인자 | 뜻 |
|---|---|
| `p_holiday_date` | 대상 날짜(date). 실행 전체 오류처럼 날짜가 없으면 null |
| `p_action` | `set`(구글에 이 날짜를 넣음/바꿈) · `clear`(구글에서 이 날짜를 지움) · `noop`(이미 같아서 안 고침) · `error`(실패). 그 밖의 값은 거절 |
| `p_sent_value` | 구글에 보낸 값(jsonb, 20KB 이하). 예: `{"startDate":"2026-12-04","openTime":"09:00","closeTime":"13:00"}`. 안 보냈으면 null |
| `p_result` | `ok` · `failed` · `skipped`(예: 승인 전·점검 중이라 건너뜀). 기본 ok |
| `p_error` | 실패 사유(2000자까지 자름). 성공이면 null. 비밀값·토큰은 절대 넣지 않음 |
| `p_created_by` | 작업 이름(기본 `gbp-sync`, 60자까지) |

- 돌려주는 값: 새 기록 id(bigint).
- 한 날짜당 한 줄이 원칙(성공이든 noop이든 이번 실행에서 확인한 날짜를 남기면 원장 화면에서 「확인됨」을 볼 수 있음). 실행마다 noop을 전부 남기면 최근 20건이 noop으로 채워지므로 **noop은 실제로 비교했을 때 기록이 필요할 때만**(예: 실행 1번에 1줄 요약은 `p_holiday_date=null, p_action=noop`) 권장.
- 허브 화면(원장·실장)이 이 표를 최근 20건 읽음. 직원 화면에는 안 보임.

## 4. 허브 쪽 바뀐 것(참고)
- `holidays` 새 칸: `open_time` · `close_time` · `sync_gbp`(기본 true, 기존 공휴일 행은 false) · `note` · `updated_at` · `updated_by`.
- 「단축」은 쉬는 날이 아님: 연차 일수·월차 결근 후보·공휴일 근무 보기·노무사 회신 공휴일 집합에서 단축 행을 휴일로 세지 않도록 같이 고침(PGlite 시험 있음).
- 2027년 공휴일 24일 시드(`db/holidays_2027_public_seed.sql` — 그날을 지나는 대기·승인 연차가 있는 날짜는 건너뜀): 근거 우주항공청 월력요항(2026-06-29). 전부 `sync_gbp=false`. 설날 2027-02-06~08 + 대체공휴일 02-09, 추석 09-14~16(대체 없음), 노동절·제헌절 포함. 전부 평소대로 진료(sync_gbp=false). **운영 적용(2026-11-25): 23일 — 2027-05-05 어린이날은 그날을 지나는 대기·승인 연차가 있어 보호 트리거가 막아 빠짐(실장이 연차를 조정한 뒤 카드에서 추가).**
- 공휴일 행(병원은 365일 진료 · 원장 11-25): `sync_gbp=false` → 평소대로 진료(목록에 안 나옴, 구글 그대로) · `sync_gbp=true`+시각 → 단축 진료(`closed=false`) · `sync_gbp=true`+시각 없음 → 휴진(`closed=true`). 공휴일은 연차·급여의 휴일 기준이라 종류는 그대로 둠. 2026-11-25부터 `sync_gbp` 기본값은 false(전송 여부를 안 적은 행은 안 보냄).
- 입력 화면: 허브 캘린더 아래 「🏥 병원 휴진·단축 진료」 카드(원장·실장·매니저·데스크 — 원장 11-25 · 매니저·데스크는 휴진(지정휴일)·단축을 넣고 고치고 지움 · 공휴일 행은 「진료 방식」만 고침, 공휴일 추가·삭제·날짜·이름은 원장·실장만). 매달 마지막 월요일부터 말일까지 이 사람들이 허브를 열면 「다음 달 휴진·단축 진료 입력」 알림 창이 뜸(설정 `hgbp.remind_on`, 기본 켬). 병원은 365일 진료라 공휴일 행은 `sync_gbp=false`(구글로 안 보냄)가 기본. 글은 허브 설정 › 글 고치기에서 원장이 고침(키 접두 `hgbp.`).
- **2026-11-28 바뀜**: 입력 칸은 캘린더 아래가 아니라 캘린더 위 「🏥 휴진·단축 입력」 단추로 여는 창(원장 11-28 「아래에 넣지말고 … 팝업」) · 휴진·단축 3일 전(설정 `hgbp.notice_days`)부터 전 직원에게 허브 들어올 때마다 안내 창 · 월말 입력 알림은 그만 보기 없이 매번 · `hr.html?open=hgbp`로 열면 창의 「구글 반영 기록」으로 바로 감(2026-12-01).
- **2026-12-01 바뀜(원장 「어린이날 추가 같은것은 실장, 매니저에게 맡긴다」)**: 공휴일 행 넣기·이름·날짜·종류·지우기는 **원장·실장·매니저**(`db/holiday_public_manager_20261201.sql`). 데스크는 휴진·단축 행 + 공휴일 「진료 방식」만.

## 4b. 휴진을 바꿀 때의 안전장치(DB 트리거 `holidays_guard_status_change`)
- 어떤 날짜의 「쉬는 날」 여부(휴진·공휴일 행이 있는지)가 바뀌는 저장(행 추가·삭제·휴진↔단축 전환·날짜 변경)은 아래를 따름. 오류는 안정된 코드 문자열로 나오고 화면이 글(`hgbp.err_leave_conflict`·`hgbp.err_month_closed`)로 바꿔 보여 줌.
  1. 그날을 지나는 승인·대기(대기·1차승인·승인) 연차(연차·기타)가 있으면 `holiday_conflicts_leave`로 거절 → 연차 「날짜 바꾸기」로 먼저 조정한 뒤 다시 저장.
  2. 그날의 기존 근태 `attendance.is_holiday`를 같은 트랜잭션에서 새 상태로 고침(휴일근로·급여 회신이 새로 계산한 값과 같아짐). 그 달이 이미 확정(`att_months.status='확정'`)이고 바뀔 근태가 있으면 `holiday_month_closed`로 거절.
- 시드·SQL 편집기처럼 충돌이 없으면 그대로 적용됨. 충돌하는 날짜가 있으면 그 문장에서 멈추므로 연차를 먼저 조정.

## 4c. 되돌리기와 복원
- `db/holiday_gbp_sync_rollback.sql`은 새 칸·기록 표를 지우기 **전에** `holidays_gbp_backup_20261123`(holidays 전 행의 새 칸 값)과 `gbp_special_hours_sync_log_backup_20261123`(기록 전체)에 복사하고, 백업 표는 되돌린 뒤에도 남김(RLS 켜고 직원·익명 접근 없음, 서비스 롤·SQL 편집기만 봄). 백업 삭제는 원장 승인 뒤에만.
- 되살리기: 마이그레이션 다섯(`db/holiday_gbp_sync.sql` → `db/holiday_editors_20261125.sql` → `db/holiday_fix_20261125b.sql` → `db/holiday_fix_20261125c.sql` → `db/holiday_fix_20261125d.sql`) 다시 적용 → `db/holiday_gbp_sync_restore.sql` 실행(날짜·종류가 같은 행의 시각·전송 여부·메모·수정 기록과 반영 기록 전체를 되돌림, 여러 번 실행해도 같음).
- 옛 「단축」 행의 시각이 롤백으로 사라진 채 다시 적용해도 막히지 않도록 시각 검사 제약은 `not valid`(이미 있던 행은 면제, 새로 넣거나 고치는 행은 검사)로 만듦.

## 5. 파일
- `db/holiday_gbp_sync.sql`(적용) · `db/holiday_gbp_sync_rollback.sql`(되돌리기, 백업 남김) · `db/holiday_gbp_sync_restore.sql`(백업에서 복원)
- `db/holidays_2027_public_seed.sql` · `db/holidays_2027_public_seed_rollback.sql`
- 시험: `tests/holiday-gbp-sync.test.js` · `tests/sql/pglite-holiday-gbp-sync.mjs`

## 배포 순서

(2026-12-05 구글 반영 제안은 위 0장 7번이 이 절보다 나중 순서 — 아래 1~3은 11-23 첫 배포 기록.)
1. 마이그레이션 다섯을 순서대로 적용: `db/holiday_gbp_sync.sql` → `db/holiday_editors_20261125.sql` → `db/holiday_fix_20261125b.sql` → `db/holiday_fix_20261125c.sql` → `db/holiday_fix_20261125d.sql` (+ `db/holidays_2027_public_seed.sql` — 운영에는 2027-05-05만 빼고 23일 적용, 그날을 지나는 연차가 있어서)  2. `hr.html` 배포  3. (T2) 위 「첫 가동 순서」대로 미리보기 실행 → 원장 확인·지시 → `gbp.sync_live`를 `true`로 켜고 첫 실제 반영.
되돌릴 때는 `hr.html` 먼저, 그다음 `db/holiday_gbp_sync_rollback.sql`. 달력·첫 화면은 새 칸이 없으면 옛 칸(`date,name,kind`)으로 다시 읽어 깨지지 않음.

## 되돌리기 순서(2026-11-25)
-1. (12-05 구글 반영 제안이 깔려 있으면 먼저) T2 승인 확인 예약 작업 끔 · 돌던 작업 없음 확인(0장 6번) → `db/gbp_sync_proposals_20261205_rollback.sql` — 이걸 먼저 안 돌리면 3의 기반 롤백이 `gbp_proposals_rollback_first`로 거절함.
0. (12-01 변경을 걷을 때) `db/holiday_public_manager_20261201_rollback.sql` → 1. `db/holiday_fix_20261125d_rollback.sql` → `db/holiday_fix_20261125b_rollback.sql` → 2. `db/holiday_editors_20261125_rollback.sql` → 3. `db/holiday_gbp_sync_rollback.sql`(`holiday_fix_20261125c.sql`은 잠금 순서만 바꿔 되돌릴 것 없음). 기반 롤백(3)만 돌려도 1·2에서 더한 권한·트리거를 함께 걷음. 모든 롤백은 먼저 `gbp.sync_live`를 끔.
- 다시 적용할 땐 **마이그레이션 다섯 모두**(`holiday_gbp_sync.sql` → `holiday_editors_20261125.sql` → `holiday_fix_20261125b.sql` → `holiday_fix_20261125c.sql` → `holiday_fix_20261125d.sql`)를 적용한 뒤 `db/holiday_gbp_sync_restore.sql`로 되살림(기반만 다시 적용하면 공휴일 진료 시각이 옛 제약에 걸림). 복원은 기록 고유번호 `record_uid`로 같은 기록을 알아보고 빠진 것만 새 행 번호로 넣음 — **T2는 기록의 행 번호(id)에 기대지 말고 날짜·동작·결과(·record_uid)로 읽을 것**. 고유번호가 없던 옛 백업 기록은 내용으로 정해지는 번호를 한 번 붙여 여러 번 백업돼도 한 번만 되살림.
- **2026-12-01 덧붙임(Astra 재검증)**: 재적용 순서 끝에 `db/holiday_public_manager_20261201.sql`도 적용해야 매니저 공휴일 권한이 돌아옴(복원 전). 모든 기반 롤백 파일은 먼저 `gbp.sync_live`를 끔(12-05 제안 롤백 `gbp_sync_proposals_20261205_rollback.sql`은 예외 — 스위치를 그대로 두고, 반영 중 제안이 있으면 거절). 기반 롤백은 **복원 전 재되돌림을 거절**함(`holiday_gbp_restore_pending` — 재적용만 하고 복원하지 않은 채 또 되돌리면 임시 값이 백업이 돼 원래 진료 방식을 잃음 → 복원부터). 복원 파일이 복원 표지(`holidays_gbp_restore_marks_20261123`)를 남김.
- 근태 `attendance.is_holiday`는 2026-11-25부터 DB가 holidays 표로 직접 정함(`attendance_set_is_holiday`) — 근태 업로드와 휴진 입력이 동시에 일어나도 같은 날짜 잠금으로 어긋나지 않음.
- 연차 신청·수정(`leave_requests`)도 같은 날짜 잠금을 잡고 DB가 일수를 다시 셈(`leave_requests_days_check`) — 화면이 보낸 일수와 다르면 `leave_days_stale`로 막고 화면은 「한 번 더 눌러 달라」고 안내함.
