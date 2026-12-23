-- visitor_ip_labels에 일반 메모 전용 라벨('memo') 허용 추가 (2026-12-24)
-- 미차단 IP에도 텔레그램 오경보·의심자 강제 편입 없이 메모를 남기고 전용 DB 탭에서 관리하기 위함.
-- 기존 원장 전용 RLS 정책은 변경하지 않음.

ALTER TABLE public.visitor_ip_labels
  DROP CONSTRAINT IF EXISTS visitor_ip_labels_label_check;

ALTER TABLE public.visitor_ip_labels
  ADD CONSTRAINT visitor_ip_labels_label_check
  CHECK (label = ANY (ARRAY[
    'clinic_ignore'::text,
    'competitor'::text,
    'agency'::text,
    'watch'::text,
    'banned'::text,
    'auto_ban_exempt'::text,
    'memo'::text
  ]));
