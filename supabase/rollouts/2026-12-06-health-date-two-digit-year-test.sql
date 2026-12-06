-- Scratch-only test for parse_health_date with 2-digit years (2026-12-06).
-- Run with ON_ERROR_STOP=1 after supabase/schema.sql (or the rollout) in a disposable database.
-- Ô "Paid To Date" của Sheet Health có dạng "7/31/26 - 7/31/26": trước bản sửa, năm 2 chữ số
-- không đọc được nên dòng bị tính là chưa paid.
begin;

do $$
begin
  if public.parse_health_date('7/31/26 - 7/31/26') is distinct from date '2026-07-31' then
    raise exception 'range with 2-digit years: got %', public.parse_health_date('7/31/26 - 7/31/26');
  end if;
  if public.parse_health_date('7/31/26 - 8/31/26') is distinct from date '2026-08-31' then
    raise exception 'a range must give its later date';
  end if;
  if public.parse_health_date('31/7/26') is distinct from date '2026-07-31' then
    raise exception 'DD/MM/YY (first part above 12) must still parse';
  end if;
  if public.parse_health_date('7/31/2026') is distinct from date '2026-07-31' then
    raise exception '4-digit years must not change';
  end if;
  if public.parse_health_date('Sep-26') is distinct from date '2026-09-30' then
    raise exception 'month names must not change';
  end if;
  if public.parse_health_date('13/13/26') is not null then
    raise exception 'an impossible date must stay null';
  end if;
  if public.parse_health_date('P4') is not null or public.parse_health_date('N/C') is not null
     or public.parse_health_date('OWED COMMISSION FROM PREV YEAR') is not null then
    raise exception 'status codes must stay null';
  end if;
end;
$$;

rollback;
