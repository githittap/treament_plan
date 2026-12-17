-- [롤백] 확장판 get_longterm_scouts_v2 · 서버 검색 search_traffic_by_query · 도우미 함수 4개를 제거한다.
-- 기존 get_longterm_scouts(integer)(21칸)는 마이그레이션이 건드리지 않았으므로 되돌릴 것이 없다.
begin;

drop function if exists public.search_traffic_by_query(text, integer);
drop function if exists public.get_longterm_scouts_v2(integer);
drop function if exists public.traffic_norm_clarity_id(text);
drop function if exists public.traffic_norm_net6(text);
drop function if exists public.traffic_net6_of_ip(text);
drop function if exists public.traffic_norm_ip(text);

commit;
