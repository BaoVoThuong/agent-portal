-- Scratch-only test for refresh_pc_mart agent_id / FIONA rate (2026-12-06).
-- Run with ON_ERROR_STOP=1 after supabase/schema.sql (or the rollout) in a disposable database.
-- Bug từ 03f050d (2026-06-16): agent_id so 'Fiona Huynh' với tên đã viết hoa, nên agent_id trống
-- và FIONA bị tính 0.75 thay vì 0.60.
begin;

truncate table public.pc_raw_data;

insert into public.pc_raw_data (
  source_sheet_id, source_gid, source_row_number, source_row_hash, raw_row,
  agent, agency, policy_number, premium, true_premium, effective_date, expired_date, carrier_commission
) values
  ('t', '0', 2, 'h2', '{}', 'Fiona Huynh', 'TWFG', 'P-1', '1000', '1000', '01/15/2026', '01/15/2027', '10%'),
  ('t', '0', 3, 'h3', '{}', 'nam nguyen ', 'DP', 'P-2', '1000', '1000', '02/01/2026', '02/01/2027', '10%'),
  ('t', '0', 4, 'h4', '{}', 'Linh Le', 'TWFG', 'P-3', '1000', '1000', '03/01/2026', '03/01/2027', '10%'),
  ('t', '0', 5, 'h5', '{}', 'VUONG PHAM', 'DP', 'P-4', '1000', '1000', '04/01/2026', '04/01/2027', '10%');

select public.refresh_pc_mart();

do $$
declare
  fiona record;
  nam record;
begin
  select * into fiona from public.pc_mart where policy_number = 'P-1';
  select * into nam from public.pc_mart where policy_number = 'P-2';

  if fiona.agent_id is distinct from 'EPS1001' then
    raise exception 'FIONA HUYNH must map to EPS1001, got %', fiona.agent_id;
  end if;
  if fiona.agent_commission_rate is distinct from 0.60 then
    raise exception 'FIONA must earn 0.60 of total commission, got %', fiona.agent_commission_rate;
  end if;
  -- TWFG: 0.10 × 1000 × 0.80 = 80; FIONA 60% = 48; EPS 32.
  if fiona.total_commission <> 80 or fiona.agent_commission_amount <> 48 or fiona.eps_commission_amount <> 32 then
    raise exception 'FIONA amounts wrong: total %, agent %, eps %', fiona.total_commission, fiona.agent_commission_amount, fiona.eps_commission_amount;
  end if;

  if nam.agent_id is distinct from 'EPS1003' or nam.agent_commission_rate is distinct from 0.75 then
    raise exception 'NAM NGUYEN (lower case + space in the Sheet) must map to EPS1003 at 0.75, got % / %', nam.agent_id, nam.agent_commission_rate;
  end if;
  if (select agent_id from public.pc_mart where policy_number = 'P-3') is distinct from 'EPS1002'
     or (select agent_id from public.pc_mart where policy_number = 'P-4') is distinct from 'EPS1004' then
    raise exception 'LINH LE / VUONG PHAM must map to EPS1002 / EPS1004';
  end if;
  if (select agent_name from public.pc_mart where policy_number = 'P-1') <> 'FIONA HUYNH' then
    raise exception 'agent_name keeps the upper-case full name';
  end if;
end;
$$;

rollback;
