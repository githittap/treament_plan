-- db/att_direct_edit_20261207.sql 되돌리기. 이미 고친 출퇴근과 수정 기록은 그대로 둠(그래서 기록 종류 검사도 그대로 둠).
drop function if exists public.att_direct_edit(uuid,date,time,time,int,int,int,text);
