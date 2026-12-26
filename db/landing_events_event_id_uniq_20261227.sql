-- B2: landing_events detail->>'event_id' 부분 고유 인덱스 (중복 event_id 원자 차단, 2026-12-27)
create unique index if not exists idx_landing_events_event_id_uniq
  on public.landing_events ((detail->>'event_id'))
  where nullif(detail->>'event_id', '') is not null;
