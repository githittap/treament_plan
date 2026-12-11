-- 진료기록 날짜·현찰 금액 컬럼 롤백
drop index if exists public.confidential_records_chart_date_idx;
alter table public.confidential_records drop column if exists amount;
alter table public.confidential_records drop column if exists record_date;
