-- 되돌리기(Astra B4 회수 전으로): 운영 서비스 계정의 구글 반영 기록표 직접 변경 권한을 다시 줌(12-01 적용 전 운영 값 — 검증_휴진연동_Astra_20261201\B4_적용전.json).
grant insert, update, delete, truncate, references, trigger on table public.gbp_special_hours_sync_log to service_role;
