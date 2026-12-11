-- 진료기록(confidential_records)에 날짜 지정(record_date) 및 현찰 금액(amount) 컬럼 추가
alter table public.confidential_records
  add column if not exists record_date date;

alter table public.confidential_records
  add column if not exists amount bigint check (amount is null or amount > 0);

create index if not exists confidential_records_chart_date_idx
  on public.confidential_records (chart_no, record_date desc, created_at desc);
