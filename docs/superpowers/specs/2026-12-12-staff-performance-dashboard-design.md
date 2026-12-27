# Staff Performance Dashboard — thiết kế

Ngày: 2026-12-12 · Trạng thái: ĐÃ DEPLOY (75df4de, 2a7b633, fc50a38, 14/12/2026). Tên hiện nay: Task Tracking; tab Overall đã bỏ

## 1. Mục tiêu

Một dashboard để quản lý xem **từng nhân viên làm được bao nhiêu và làm thế nào**, gộp
**Task (Health Customer Service)** và **Enrollment (ACA / Medicare / Medicaid / Other Service)**
vào một chỗ:

- Xem **một ngày bất kỳ** (mặc định hôm nay): hôm nay mỗi người làm được bao nhiêu, so với
  mức bình thường của chính họ (tiến độ).
- Xem **một khoảng** (tuần, tháng, tuỳ chọn) để đánh giá theo kỳ.
- Xem **all time theo ngày**: một bảng mỗi dòng là một ngày, từ ngày đầu có dữ liệu tới hôm nay.
- Mức công ty, có bộ lọc xem riêng một nhân viên.

Không thay CS Workload (Task) hay Overview (Enrollment): hai màn đó vẫn dùng để điều phối
từng module. Dashboard này để đánh giá con người, nhìn cả hai mảng cùng lúc.

## 2. Ai được xem

- Quyền mới `staff_dashboard.view`, nhãn **"Staff Performance"**, nhóm **Dashboard** trong
  Role Manager (`src/lib/rbac/permissions.ts`, cạnh `company_dashboard.pc` sortOrder 400).
- Ai được tick thì xem được toàn công ty và lọc tới từng người. Không tự gán cho role nào —
  Bảo tự tick trong Role Manager (RBAC chỉ theo tick).
- Trang `/dashboard/staff`, chặn bằng `requireAnyPermission([PERMISSIONS.STAFF_DASHBOARD_VIEW])`
  như `src/app/(authed)/dashboard/pc/page.tsx`.
- Sidebar: thêm mục **"Staff Performance"** vào nhóm "Dashboard"
  (`src/app/(authed)/_components/Sidebar.tsx`), thêm quyền mới vào `anyPermission` của nhóm.
- Rollout SQL thêm dòng vào bảng `permissions` (theo mẫu `supabase/rollouts/2026-11-14-health-licensing.sql`).
  Chạy rollout lên production phải hỏi Bảo trước.

## 3. Ai hiện trên dashboard

Ai có **ít nhất một Task hoặc một hồ sơ Enrollment** trong khoảng đang lọc thì hiện (không lọc
theo Position). Tên hiện bằng tên người, không phải email (`personLabel` / `formatEmailAsName`
trong `src/lib/tasks/people.ts`).

## 4. Dữ liệu thật đã kiểm (production, 2026-12-12) và luật tính công rút ra

| Phát hiện | Luật |
|---|---|
| 57% task Done do Assistant/Agent bấm (Ngan 196, Kay 81…), CS mới là người làm. | Công **Done** tính cho **người được giao task lúc task đóng**, không tính cho người bấm. |
| Có task giao nhiều người (935 lượt giao / 870 task). | Mỗi người được giao lúc đóng đều được 1 Done. Tổng công ty đếm task một lần. |
| SLA chỉ tính ở stage In progress (`task_stage_cycles.sla_minutes`); Due date là custom column `custom_values.due_date` (89% task có). | Hai cột đúng hạn riêng: **SLA on-time** và **Due date on-time**. |
| Waiting median 17,6 giờ — chờ khách/phòng khám. | Tốc độ cá nhân chỉ gồm **thời gian nhận việc** (Todo) và **thời gian xử lý** (In progress). Tổng thời gian từ tạo tới xong chỉ để tham khảo. |
| 129 lần reopen, nhiều lý do là "reschedule", "Đổi lịch hẹn". | Reopen hiện **số + lý do**, không tô đỏ như lỗi. |
| ACA: 97% lần vào Enrolled do chính người phụ trách bấm. | Công Enrollment tính cho **người phụ trách** (`responsible_enroll_email`). |
| Ngưỡng "kẹt" chung 3 ngày → ~80% hồ sơ đang mở bị đánh kẹt. | Dashboard này dùng **ngưỡng riêng từng stage** (mục 6.3). Không sửa Overview. |
| ACA theo mùa: median tạo → Enrolled 0,6 ngày (tháng 10) lên ~30 ngày (tháng 12). Medicare phần lớn import thẳng vào stage sau, không có lịch sử. | So tốc độ **chỉ trong cùng khoảng**. Hồ sơ không có lịch sử thì không vào số theo ngày, chỉ vào số "đang giữ". |
| Mỗi ngày: Task done 1–3/người; hồ sơ được chuyển stage 6–9/người. Mỗi người làm mảng khác nhau (có người chủ yếu Task, có người chủ yếu Enrollment). | Luôn hiện **cả hai mảng** cạnh nhau. Không gộp thành một điểm tổng. |
| Lịch sử Task từ 2026-08-17, Enrollment từ 2026-09-03 (`enrollment_stage_history`). | "All time" bắt đầu từ các ngày đó; ghi rõ trên trang. |

"Ngày" luôn là ngày giờ Texas: SQL dùng `at time zone 'America/Chicago'`, TS dùng
`businessDateKey` (`src/lib/tasks/business-date.ts`).

## 5. Bộ lọc (thanh cố định trên cùng, lưu trên URL)

- **Ngày / khoảng:** Today (mặc định) · Yesterday · This week · This month · Last month ·
  Custom · All time. Chọn một ngày = xem số đúng ngày đó.
- **Nhân viên:** All staff hoặc một người.
- **Chương trình (chỉ ảnh hưởng phần Enrollment):** All · ACA · Medicare · Medicaid · Other Service.
- **So với:** kỳ trước cùng độ dài (bật mặc định).

## 6. Chỉ số

Mọi chỉ số so với **median của team** trong cùng khoảng. Ô chỉ tô màu khi mẫu ≥ 5.

### 6.1 Task

| Chỉ số | Định nghĩa | Nguồn |
|---|---|---|
| Received | Số lần được giao task trong khoảng | `task_assignment_cycles.assigned_at` |
| Done | Task `status='done'` có `closed_at` trong khoảng; công cho email có assignment cycle phủ thời điểm `closed_at` | `tasks`, `task_assignment_cycles` |
| (ghi chú Done) | Task mở lại rồi đóng lại chỉ đếm một lần, ở lần đóng cuối — nên số Done của một ngày cũ có thể giảm khi task đó bị reopen sau này | — |
| Done / active day | Done ÷ số ngày người đó có hoạt động | — |
| SLA on-time % | Trong task Done: % không có dòng nào trong `task_overdue_events` | `task_overdue_events` |
| Due date on-time % | Trong task Done có due date: % đóng (ngày Texas) ≤ due date | `custom_values.due_date` |
| Pickup time (median) | Thời gian stage Todo trước lần In progress đầu tiên | `task_stage_cycles` stage `todo` |
| Handling time (median) | Tổng thời gian In progress của task | `tasks.in_progress_seconds` |
| Reopened | Số lần task bị mở lại trong khoảng, kèm lý do | `task_activity` type `task_reopened` (meta.reason) |
| QC returned | Số lần QC bị gỡ xác nhận | `task_activity` type `done_review_cleared` |
| Open now / Overdue now | Chỉ cho "hiện tại": task đang mở theo stage, số đang trễ (SLA hoặc due date) | `tasks` |

### 6.2 Enrollment

Công tính cho `enrollment_records.responsible_enroll_email` hiện tại của hồ sơ; trống thì người
đổi stage (`enrollment_stage_history.changed_by_email`). (Đổi khi code: `responsible_start_email`
trống ở phần lớn lịch sử cũ.)

| Chỉ số | Định nghĩa | Nguồn |
|---|---|---|
| Moved forward | Số lần hồ sơ chuyển sang stage sau. ACA/Medicare so theo số đầu nhãn ("6-Enrolled" → 6), stage không số ("Can not contact") không tính tới/lùi; Medicaid/Other Service so theo thứ tự kéo-thả. Vào stage mất không tính. Lùi stage đếm riêng | `enrollment_stage_history` + thứ tự do TS truyền vào |
| Reached Enrolled | Lần đầu hồ sơ vào nhóm stage "đã enroll" — dùng đúng `reachedEnrolledStageIds` / `findEnrolledStage` trong `src/lib/enrollment/aca-overview-enrolled.ts` (ACA ≥ 6-Enrolled, Medicaid = Approved, Terminated không tự tính) | như trên |
| Completed | Vào stage hoàn tất (`isCompletedStage`: ID card done / Approved / ID card Done) | như trên |
| Lost | Vào stage mất hoặc ngõ cụt (`isLostStage` hoặc `isDeadEndStage`: Terminated, Cancelled, Denied, Expired, Can not contact, ID card unavailable) | như trên |
| Days to Enrolled (median) | `created_at` → lần đầu Reached Enrolled, với hồ sơ đạt trong khoảng | như trên |
| Holding now | Hồ sơ đang mở người đó giữ, chia theo stage | `enrollment_records` |
| Stuck now | Hồ sơ nằm ở stage lâu hơn **p90 thời gian ở stage đó** (các lần rời stage trong 90 ngày, `enrollment_stage_cycles` kind `dwell`, ≥ 5 mẫu); thiếu mẫu thì `enrollment_overview_settings.threshold_days` (3). Không dùng 2 × median: median chỉ thấy hồ sơ đã rời stage (nhanh) nên báo kẹt 67% hồ sơ; p90 còn 31%. Task dùng cùng luật | `stage_entered_at` |
| Silent now | Hồ sơ đang mở không có hoạt động làm việc quá `threshold_days` | `last_work_activity_at` |

### 6.3 Mức hoạt động hằng ngày

- **Comments**: số comment người đó viết (Task + Enrollment).
- **Active day**: ngày có ít nhất một hoạt động (comment, đổi trạng thái, chuyển stage).

Ghi rõ trên trang: đây là **mức hoạt động, không phải hiệu suất**.

### 6.4 Tiến độ trong ngày

Khi lọc một ngày: mỗi người có **Done hôm nay** và **Moved forward hôm nay**, kèm
**% so với median mỗi ngày của chính họ trong 30 ngày có làm việc gần nhất**, có ▲▼.
Không đặt chỉ tiêu cứng.

## 7. Bố cục (theo kiểu Dashboard P&C / Health: ECharts, section đánh số, filter dính)

1. **Score card** (công ty, hoặc một người nếu đã lọc): Tasks done · SLA on-time % ·
   Reopened · Open now / Overdue now · Moved forward · Reached Enrolled · Completed · Stuck now.
   Mỗi thẻ có ▲▼ so với kỳ trước.
2. **Staff table** (khoảng đang lọc): mỗi người một dòng; nhóm cột Task | Enrollment | Activity;
   dòng "Team median" ở trên cùng; sort được; bấm tên → lọc người đó. Khi lọc một ngày,
   cột thêm "vs usual".
3. **Chart theo ngày**: cột = Tasks done, đường = Moved forward và Reached Enrolled. Khi lọc
   một ngày thì chart hiện 30 ngày kết thúc ở ngày đó.
4. **Daily table — all time theo ngày**: mỗi dòng một ngày (mới nhất trên cùng), từ
   2026-08-17 tới hôm nay, không phụ thuộc bộ lọc ngày (chỉ theo bộ lọc nhân viên và chương trình).
   Cột: Received · Done · SLA on-time % · Overdue events · Reopened · Moved forward ·
   Reached Enrolled · Completed · Terminated · Comments · Active staff. Dòng tổng ở trên. Bấm một
   ngày → bộ lọc chuyển về ngày đó. Khung cố định, cuộn bên trong.
5. **Khi lọc một người** thêm: heatmap kiểu lịch (all time, mỗi ô một ngày, màu theo Done +
   Moved forward), danh sách task đang mở / trễ (mở được drawer), hồ sơ đang giữ theo stage +
   danh sách hồ sơ kẹt, danh sách reopen kèm lý do.

## 8. Cách tính (Hướng B — hàm SQL gom sẵn)

Ba hàm Postgres, chỉ server gọi bằng service role (`getSupabaseAdmin`), `revoke` khỏi
`anon`/`authenticated` (như rollout 870c2aa):

- `staff_perf_daily(p_from date, p_to date, p_program text)` → mỗi dòng `(day, email, ...counts)`.
  All time ≈ 120 ngày × ~25 người ≈ 3.000 dòng. Dùng cho bảng theo ngày, chart, heatmap,
  tổng theo khoảng.
- `staff_perf_range(p_from date, p_to date, p_program text)` → mỗi người một dòng với các số
  không cộng dồn được (median, %).
- `staff_perf_now(p_program text)` → số hiện tại: open, overdue, holding theo stage, stuck, silent.

TS chỉ ghép và trình bày, đặt trong `src/lib/staff-performance/` (hàm thuần, có test).
Trang server component đọc filter từ URL, gọi 3 hàm song song.

Không dùng cách tải hết dữ liệu về TS (chậm dần theo lịch sử) và không dùng bảng snapshot cron
(chưa cần).

## 9. Kiểm thử

- Vitest cho các hàm thuần: ghép dòng ngày thành khoảng, median team, tiến độ so với 30 ngày,
  ngưỡng kẹt theo stage.
- SQL check trong `supabase/checks/`: chạy hàm và đối chiếu với query tay đã chạy 2026-12-12
  (ví dụ một CS Done 30 ngày; số lần vào 6-Enrolled ACA theo người theo tháng).
- Mở trang trên localhost (DB production, chỉ đọc) và soát bằng Chrome trước khi báo.

### 6.5 Hai tab Task / Enrollment (Bảo 2026-12-12, sau khi xem bản đầu)

Bỏ "All work" và số tổng Completed / Progress. Trang có 2 tab: **Task** (mặc định) và
**Enrollment** (`?view=enrollment`); mỗi tab toàn diện về mảng đó, không chỉ công CS:

- Số cả công ty đếm mỗi task / hồ sơ một lần (`staff_perf_task_daily`, `staff_perf_program_daily`);
  chọn một người thì là công của người đó (`staff_perf_daily`).
- Task: task tạo / Done / trễ / mở lại / Cancel theo ngày, bảng theo danh mục, đang mở theo stage + Backlog,
  rồi bảng nhân viên và các phần chi tiết (board, aging, chuyển stage, đường đi, ưu tiên, mở lại, log).
- Enrollment: hồ sơ thêm mới theo ngày × chương trình, bảng theo chương trình, hồ sơ đang ở từng stage,
  hồ sơ mới từ Agent nào / ai thêm và giờ ra sao, rồi bảng nhân viên, đang giữ, đi qua stage, tới Enrolled.

## 10. Không làm ở bản này

Điểm tổng hợp / xếp hạng · chỉ tiêu (target) · Manager xem team · nhân viên tự xem số mình ·
Export Excel · thay ngưỡng kẹt của Enrollment Overview.

## 11. Changelog

Khi code: ghi vào `agent-portal/changelog.md`.
