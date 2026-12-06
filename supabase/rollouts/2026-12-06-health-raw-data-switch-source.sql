-- Chuyển nguồn health_raw_data: tab Summary của file kế toán → tab Summary (gid 0) của file
-- Health Data riêng. ĐÃ CHẠY trên production 2026-12-06 (xem supabase/APPLIED.md), ngay sau khi
-- deploy datasync/configs/health-mart.js trỏ sang file mới, trước lần sync đầu của nguồn mới.
--
-- Vì sao: finalize_sheet_sync chỉ xoá dòng cùng source_sheet_id + source_gid. Đổi nguồn mà không
-- làm gì thì 18.474 dòng của nguồn cũ nằm lại, refresh_health_mart() đọc cả hai → tiền đếm đôi.
-- Lệnh này gắn nhãn nguồn mới cho các dòng cũ; lần sync kế tiếp của nguồn mới xoá + thay chúng,
-- nên health_mart không lúc nào bị đếm đôi. Mart không đổi cho tới lần sync đó.
--
-- Nếu nguồn mới ĐÃ sync trước khi chạy file này (khối kiểm bên dưới sẽ dừng), thay vào đó chạy:
--   delete from public.health_raw_data
--   where source_sheet_id = '1tVJEcK-DIfaaOtH1ZYKovgKK-H6GBgeHIKPFgXSPjYk' and source_gid = '167479012';
--   select public.refresh_health_mart();
--
-- Hoàn tác (trước lần sync kế tiếp): đổi ngược hai giá trị trong lệnh update.

begin;

do $$
begin
  if exists (
    select 1 from public.health_raw_data
    where source_sheet_id = '1rI3PZUyHjFzaKwz3Plmw00ITC_ITAMUN_RL15iABXXA' and source_gid = '0'
  ) then
    raise exception 'Nguồn mới đã có dòng: đừng gắn lại, dùng lệnh delete ở đầu file.';
  end if;
end $$;

update public.health_raw_data
set source_sheet_id = '1rI3PZUyHjFzaKwz3Plmw00ITC_ITAMUN_RL15iABXXA',
    source_gid = '0'
where source_sheet_id = '1tVJEcK-DIfaaOtH1ZYKovgKK-H6GBgeHIKPFgXSPjYk'
  and source_gid = '167479012';

commit;

-- Kiểm: select source_sheet_id, source_gid, count(*) from public.health_raw_data group by 1, 2;
