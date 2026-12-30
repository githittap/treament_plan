# 직원허브 접속자 감시 Playwright 영구 시각·기능 자동검수 (`tests/playwright`)

## 1. 목적 및 분리 원칙
- 이 폴더의 `test_traffic_visual_qa.py`는 **직원허브(`hr.html`) `#traffic` 화면의 영구 자동검수 스위트**다.
- **일시 점검 작업과 영구 분리**: `weekly_watch_check.py`(2027-01-05 만료 예정 일시 점검 스크립트)와 완전히 별개이며, 이 스위트는 기한 없이 영구 유지된다.
- **100% 오프라인·격리 실행**: Playwright `page.route()`가 모든 Supabase/외부 요청을 가로채 `tests/playwright/fixtures/traffic_qa_fixtures.json` 목 데이터로 응답하므로 실제 운영 사이트·DB·네트워크에 어떠한 요청이나 쓰기도 발생하지 않는다.
- **새 버그 영구 편입 규칙**: 원장이 스크린샷이나 대화로 새 화면/기능 버그를 제보해 수정할 때마다, 이 파일(`test_traffic_visual_qa.py`)에 **영구 재발 방지 테스트 1개 이상을 추가**한다.

## 2. 12종 영구 검수 시나리오 (15개 pytest 케이스)
1. `#traffic` 초기 진입 및 상단 1줄 `#trafficHealthStrip` 렌더링(건강점수·측정커버리지·상태 배지)
2. `🩺 관제 상태` 8대 신호등(정상 / 주의 / 치명 고장 빨강 강제) + 2클릭 드릴다운 + 5번 신호(`fail_open_summary` `0`건 정상 vs `>0`건 주의 vs `fetch_error:500` 치명 고장)
3. 의심 방문자 타임라인 시간순 정렬 및 동일 IP 내 교차 `vid` 오염 차단
4. 티스토리(`ztdrdbe1m8`)·러시아어 홈페이지(`homepage_ru`) Clarity 녹화목록 링크 및 클릭 시 `clarity_id` 클립보드 자동 복사 + 토스트 안내
5. 기존 미번역 9종 이벤트 한국어 표시 확인(개발자 원문 토큰 `ctrl_shortcut`, `device_fp_v6`, `relay_log`, `consult_submit`, `undefined`, `NaN` 노출 0건)
6. 타임라인 4상태 분리 (`로딩` / `오류` / `요약 대체` / `빈 상태`)
7. 달력 빠른 연속 클릭 경합 가드 및 이전 차단 이력 드로어 표시
8. 경고 건수 일치(`warnRepCnt == warnMatchedCnt`, 단순 기지국 라벨 제외)
9. 차단 보관함(`remove_pending` / `released` / `banned`) 및 `push_ep_hash` · `jevWatchPushKpi` 표시
10. 설정 탭 `_strict_bool` 체크박스 및 `#trafficWorkerHeartbeatCfgCard` 가시성
11. 4개 뷰포트(`390px`, `768px`, `1280px`, `1440px`) 가로 넘침 0건(`scrollWidth <= innerWidth`) + `<=1280px` 행 클릭 시 `#jevWatchSplitDetail` 자동 스크롤
12. 전 시나리오 `console.error` / `pageerror` 0건 및 깨진 링크(`href=""`, `//impressions`) 0건

## 3. 실행 방법
### 수동 실행
```powershell
powershell -ExecutionPolicy Bypass -File .\tests\playwright\run_permanent_qa.ps1
```
또는 직접 pytest 실행:
```powershell
python -m pytest -q tests/playwright/test_traffic_visual_qa.py
```

### 작업 스케줄러 연동 안내 (나중 배포 시)
- `run_permanent_qa.ps1`는 종료 코드(`$LASTEXITCODE`)를 그대로 반환하므로 Windows 작업 스케줄러(Task Scheduler)에 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<경로>\tests\playwright\run_permanent_qa.ps1"`로 바로 등록해 야간/주간 자동 회귀 검수에 연결할 수 있다. (현재 단계에서는 OS 스케줄러 등록을 보류하고 스크립트만 준비함.)
