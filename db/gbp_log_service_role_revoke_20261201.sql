-- Astra B4(2026-12-01): 구글 반영 기록표는 기록 함수(gbp_special_hours_log_write)로만 씀 — 운영 서비스 계정의 표 직접 변경 권한 회수.
-- T2 확인(T0 노션1130 전달 12-01): T2 연동은 기록 함수로만 씀(기록 id 1·2 모두 함수). 조회(SELECT)와 함수 실행 권한은 그대로.
-- 되돌리기: db/gbp_log_service_role_revoke_20261201_rollback.sql
revoke insert, update, delete, truncate, references, trigger on table public.gbp_special_hours_sync_log from service_role;
grant select on table public.gbp_special_hours_sync_log to service_role;
grant execute on function public.gbp_special_hours_log_write(date,text,jsonb,text,text,text) to service_role;
