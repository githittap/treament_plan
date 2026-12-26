-- Rollback B2: landing_events event_id 부분 고유 인덱스 제거 (2026-12-27)
drop index if exists public.idx_landing_events_event_id_uniq;
