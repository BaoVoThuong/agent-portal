-- =====================================================================
-- Đổi tên hiển thị dashboard /dashboard/staff: "Staff Performance" → "Task Tracking".
-- Role Manager đọc nhãn quyền từ bảng permissions. Chỉ đổi nhãn + mô tả của MỘT dòng;
-- key staff_dashboard.view và mọi phân quyền giữ nguyên. Chạy lại không sao.
-- =====================================================================

update permissions
set label = 'Task Tracking',
    description = 'View the Task Tracking dashboard: every staff member''s Task and Enrollment work, by day, by period and all time.'
where key = 'staff_dashboard.view';

-- Kiểm
select key, label, description from permissions where key = 'staff_dashboard.view';
