-- 되돌리기: db/gbp_sync_proposals_20261205.sql (구글 반영 제안·승인)
-- hr.html 을 먼저 옛 판으로 되돌리지 않아도 됨(표가 없으면 팝업·안내만 안 뜸). 여러 번 돌려도 안전.
-- 먼저 T2 예약 작업(승인 확인 · 10분마다)을 끄고 돌림 — 반영 중이던 작업의 늦은 완료는 uid 가 없어져 거절되므로 다른 제안을 끝내지 못함(Sol 2차 B12).
-- 제안 기록(누가 언제 승인했는지)은 백업 표로 남김.
begin;

drop trigger if exists holidays_gbp_propose on public.holidays;

do $b$
begin
  if to_regclass('public.gbp_sync_proposals') is not null then
    create table if not exists public.gbp_sync_proposals_backup_20261205 as
      select p.*, now() as backed_up_at from public.gbp_sync_proposals p with no data;
    insert into public.gbp_sync_proposals_backup_20261205
      select p.*, now() from public.gbp_sync_proposals p
       where not exists (select 1 from public.gbp_sync_proposals_backup_20261205 b where b.id = p.id and b.updated_at = p.updated_at);
    revoke all on table public.gbp_sync_proposals_backup_20261205 from public, anon, authenticated;
  end if;
end $b$;

drop function if exists public.gbp_sync_finish(uuid, boolean, text);
drop function if exists public.gbp_sync_finish(bigint, boolean, text);
drop function if exists public.gbp_sync_next();
drop function if exists public.gbp_sync_decide(uuid, text, text);
drop function if exists public.gbp_sync_decide(uuid, int, text);
drop function if exists public.gbp_sync_preview();
drop function if exists public.gbp_sync_busy();
drop function if exists public.gbp_sync_decide(bigint, text);
drop function if exists public.gbp_sync_items(date[]);
drop function if exists public.holidays_gbp_propose();
drop function if exists public.gbp_sync_key(jsonb);
drop function if exists public.gbp_sync_value(jsonb);
drop table if exists public.gbp_sync_proposals;
drop function if exists public.gbp_sync_can_decide();

do $s$
begin
  if to_regclass('public.app_settings') is not null then
    delete from public.app_settings where key in ('gbp.propose_on','gbp.approvers');
  end if;
end $s$;

commit;
