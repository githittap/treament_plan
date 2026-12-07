-- db/staff_benefits_20261207.sql 되돌리기. 표에 넣은 복지비 내역도 함께 지워지므로 먼저 내려받아 둘 것.
begin;
drop table if exists public.staff_benefits;
drop function if exists public.staff_benefits_touch();
commit;
