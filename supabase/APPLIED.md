# Nhật ký áp dụng lên production

Ghi lại **thứ tự thật** các migration đã chạy lên database production, để sau này
dựng lại hoặc điều tra sự cố còn lần được dấu vết.

Ba thư mục, ba vai trò khác nhau:

| Thư mục | Vai trò | Chạy lại được? |
|---|---|---|
| `schema.sql` | Bản dựng database MỚI từ đầu | Chỉ cho DB trống — xem cảnh báo cuối trang |
| `rollouts/` | Lịch sử migration, đặt tên theo ngày | Có, đều idempotent — **trừ hai ngoại lệ dưới đây** |
| `checks/` | Công cụ kiểm tra, chỉ đọc | Có, chạy bất cứ lúc nào |

---

## 2026-12-28 — Website: bảng nhận yêu cầu của khách

- Đã chạy `rollouts/2026-12-28-website-requests.sql` trên Portal production bằng Supabase CLI (Bảo duyệt, ~17:40 UTC).
- Tạo bảng `website_requests` và hàm `submit_website_request`. Người ngoài chỉ gọi được hàm, không đọc/ghi thẳng bảng. Đã gửi thử một yêu cầu rồi hoàn tác; yêu cầu thiếu dữ liệu bị từ chối.
- Bản website công khai vẫn dùng Jotform (`ownForms` trong `website/src/data/requests.ts`). Chưa cấp quyền đọc bảng này cho `slack_bot_reader`.

## 2026-12-14 — Đổi nhãn quyền "Staff Performance" thành "Task Tracking"

- Đã chạy `rollouts/2026-12-14-task-tracking-label.sql` trên Portal production bằng Supabase CLI (Bảo duyệt, ~11:18 UTC).
  - Sửa `label` + `description` của một dòng `permissions` (`staff_dashboard.view`). Không đổi key hay phân quyền. Kiểm: dòng đó đã hiện `Task Tracking`.
- Chạy lại được.

## 2026-12-13 — Staff Performance: một mẫu chung (rollout lần 3)

- Đã chạy `rollouts/2026-12-12-staff-performance-cohort.sql` trên Portal production bằng Supabase CLI (Bảo duyệt, ~17:10 UTC 13/12), kèm `notify pgrst, 'reload schema'` trong file.
  - Thêm `staff_perf_records`, `staff_perf_tasks`, `staff_perf_stage_moves`, `staff_perf_thresholds`; xoá `staff_perf_daily`, `staff_perf_task_daily`, `staff_perf_program_daily`, `staff_perf_range`, `staff_perf_now`.
  - Kiểm: còn đúng 5 hàm `staff_perf_*` (4 mới + `staff_perf_task_owners`), anon không gọi được. Trước khi chạy đã thử bản tạm `pg_temp` trên prod: records ~1.550 dòng, tasks ~860, stage_moves 6.420 + 4.987 dòng (~0,9MB).
- Chỉ đổi hàm, không đổi dữ liệu. Chạy lại được (chạy sau hai rollout 2026-12-12-staff-performance*.sql).

## 2026-12-12 — Staff Performance: 2 tab Task / Enrollment (rollout lần 2)

- Đã chạy `rollouts/2026-12-12-staff-performance-overview.sql` trên Portal production bằng Supabase CLI (Bảo duyệt, ~16:32 UTC), sau đó `notify pgrst, 'reload schema'`.
  - Thêm `staff_perf_task_daily`, `staff_perf_program_daily`; thay `staff_perf_daily` (+2 cột), `staff_perf_now` (+`backlog`), `staff_perf_range` (+`p_completed`, +`added`; bản 6 tham số cũ đã xoá).
  - Kiểm: còn đúng 6 hàm `staff_perf_*`, mỗi tên một bản, anon không gọi được. Trước khi chạy đã thử bản tạm `pg_temp` trên prod: daily 157ms, task_daily 14ms, program_daily 24ms, range 30 ngày 112ms, now 17ms.
- Chỉ đổi hàm, không đổi dữ liệu. Chạy lại được (chạy sau rollout đầu).

## 2026-12-12 — Staff Performance Dashboard

- Đã chạy `rollouts/2026-12-12-staff-performance.sql` trên Portal production bằng Supabase CLI (Bảo duyệt, ~15:45 UTC).
  - Tạo 4 hàm `staff_perf_task_owners`, `staff_perf_daily`, `staff_perf_range`, `staff_perf_now`: anon không gọi được, chỉ service_role.
  - Thêm quyền `staff_dashboard.view` (Staff Performance, nhóm Dashboard, sort 450), cấp cho role Admin.
  - Kiểm: `staff_perf_daily` trả 1.588 dòng (người × ngày). Trước khi chạy đã thử bản tạm `pg_temp` trên prod: daily 159ms, range 1 ngày 56ms, range all time 257ms, now 25ms.
- Chỉ thêm hàm + quyền, không đổi dữ liệu. Chạy lại được.

## 2026-12-06 — Slack bot đọc mọi bảng public (R1)

- Đã chạy `rollouts/2026-12-06-slack-bot-read-all.sql` trên Portal production bằng Supabase CLI (Bảo duyệt, tối 06/12).
  - Trước: `slack_bot_reader` đọc 11 bảng cấu hình + các cột cũ của `portal_account`; 12 policy `slack_bot_reader_select`.
  - Sau: đọc 89/89 bảng public, 89 policy (mọi bảng đều bật RLS). Vẫn KHÔNG đọc được `portal_account.password_hash` và `push_subscriptions.{auth,p256dh,endpoint}`.
  - Kiểm bằng tool `query_database` của bot (test tích hợp eps-slack-bot): đếm policy Health ra số > 1.000; đọc `password_hash` bị `permission denied`.
  - Test trên Postgres tạm: `-test.sql` pass, rollback trả về đúng quyền cũ, chạy lại 2 lần vẫn đúng. Hoàn tác: `.rollback.sql`.
- Chạy lại file này khi thêm bảng mới để bot đọc được bảng đó.

## 2026-12-06 — P&C agent_id viết hoa (FIONA 0.60) + Health đọc ngày năm 2 chữ số

- Đã chạy `rollouts/2026-12-06-pc-mart-agent-id.sql` trên Portal production bằng Supabase CLI (Bảo duyệt, ~10:30 UTC).
  - Trước: `pc_mart` 4.626 dòng, `agent_id` trống cả 4.626; FIONA `agent_commission_amount` $154.704,30; EPS commission tổng $127.298,92.
  - Sau: 4.626 dòng; 4.607 dòng có `agent_id` (19 còn trống = 13 dòng không có agent + 6 dòng TRANG LE không có trong danh sách map); FIONA 0.60 → $123.762,55; EPS tổng $158.237,92. Hàm giữ `SECURITY DEFINER` + `search_path = public, pg_temp`.
  - Test trên Postgres tạm: `rollouts/2026-12-06-pc-mart-agent-id-test.sql` fail với hàm cũ, pass với hàm mới. Hoàn tác: `.rollback.sql`.
- Đã chạy `rollouts/2026-12-06-health-date-two-digit-year.sql` ngay sau đó.
  - `health_mart` dòng có `paid_to_date`: 14.865 → 14.927 (+62 dòng ghi `M/D/YY`). Số dòng (19.766) và tổng `carriers_messer_paid` ($709.797,56) không đổi.
  - Hàm giữ `search_path = public, extensions, pg_temp` (đặt từ `2026-11-07-function-search-path.sql`, nay ghi luôn trong rollout và `schema.sql`).
  - Test DB tạm: `-test.sql`. Hoàn tác: `.rollback.sql`.

## 2026-12-06 — Health: đổi nguồn sync sang file "EPS Health Data"

- Đã chạy `rollouts/2026-12-06-health-raw-data-switch-source.sql` trên Portal production lúc ~09:31 UTC (user duyệt), ngay sau khi Vercel deploy `3b2a02c` (config `health-mart` trỏ sang file mới, gid 0) và trước lần sync đầu tiên của nguồn mới. Trước: 18.474 dòng ở `1tVJEcK…` / `167479012`; sau: cùng 18.474 dòng ở `1rI3PZUy…` / `0`, không còn dòng nguồn cũ. Lần sync kế tiếp (chạy tay bằng `vercel crons run /api/cron/sync-data`) thay chúng bằng dữ liệu file mới.
- Chạy lại thì khối kiểm đầu file dừng ngay (nguồn mới đã có dòng) — không đổi gì.

## 2026-11-26 — Enrollment: thu quyền EXECUTE của 3 hàm nội bộ

- Đã chạy `rollouts/2026-11-22-revoke-internal-enrollment-fns.sql` trên Portal production (user duyệt). Kiểm sau khi chạy: cả 3 chữ ký có ACL `{postgres=X/postgres,service_role=X/postgres}`, anon/authenticated không còn EXECUTE, service_role còn. `schema.sql` cập nhật theo.

## 2026-11-15 — Slack Bot: bảng yêu cầu chờ duyệt

- Đã chạy `eps-slack-bot/sql/2026-11-15-pending-actions.sql` (repo bot) trên Portal production (user duyệt "chạy SQL + push"), TRƯỚC khi deploy code bot và route `/api/slack-bot/actions`. Tạo `slack_bot.pending_actions` (cột `event_id`, `idempotency_key`, trạng thái `interrupted`), index `pending_actions_status_idx`, `pending_actions_event_idx`, index duy nhất `pending_actions_once_idx`; `slack_bot_writer` được select/insert/update. Kiểm sau khi chạy: đủ cột, writer có quyền insert.

## 2026-11-14 — Slack Bot: danh sách người dùng bot + role riêng của bot

- Đã chạy `rollouts/2026-11-14-slack-bot-users.sql` trên Portal production (user duyệt "check oke thì chạy"), TRƯỚC khi deploy code. Chạy thử trong transaction rồi rollback trước, kèm kiểm `on delete cascade` (tạo account tạm → dòng bot → xoá account → dòng bot mất). Kiểm sau khi chạy: có bảng `slack_bot_users`, bật RLS, `anon`/`authenticated` không đọc được; quyền `slack_bot.manage` cấp cho role Admin.
- Đã chạy `eps-slack-bot/sql/2026-11-14-bot-roles.sql` (repo bot) ngay sau đó, cũng chạy thử + rollback trước. Tạo role `slack_bot_reader` / `slack_bot_writer` (CHƯA đặt mật khẩu — đặt lúc cấu hình Vercel env của bot), 12 policy `slack_bot_reader_select`, schema `slack_bot` với `events`, `requests` (bảng `vercel_errors` tạo kèm lần đầu đã được xoá ngay sau đó khi bỏ Log Drain — bảng rỗng; bot đọc log qua Vercel Observability API). Kiểm sau khi chạy: reader không đọc được `portal_account.password_hash` và `enrollment_records`; writer không đọc được bảng nào ở `public`.

---

## 2026-11-14 — Health State Licensing Map

Các file chạy trên Portal production theo đúng thứ tự dưới (user duyệt từng lượt), trước khi deploy code 5399d7b:

1. `rollouts/2026-11-14-health-licensing.sql`: bảng `licensing_products`, `licensing_appointments`, `licensing_appointment_agents`, `licensing_events`, các hàm ghi, quyền `health_licensing.view` / `.manage` (cấp Manage cho Admin). Kiểm: 2 quyền, Admin có Manage, hàm chỉ `service_role` gọi được.
2. `rollouts/2026-11-14-health-licensing-seed.sql` (sinh bởi `scripts/licensing-seed-from-csv.mjs` từ "Appointment list.csv"): 283 appointment, 30 bang, 1 dòng lịch sử import.
3. `rollouts/2026-11-14-health-licensing-table-config.sql`: scope `licensing` cho table-config (2 ràng buộc + `is_table_scope` + `table_column_option_usage_count`); 5 sản phẩm thành 5 cột multiselect, 36 cặp sản phẩm–hãng thành option; appointment trỏ `option_id`; **xoá** `licensing_products`, cột `carrier` / `product_key` và các hàm cũ. Kiểm: 283 appointment → 36 option, không dòng nào lạc.
4. `rollouts/2026-11-14-health-licensing-colors.sql`: 22 màu khác nhau cho 22 hãng.
5. `rollouts/2026-11-14-health-licensing-merge-shl.sql` (sau khi deploy 3b7f8d2, user duyệt): gộp "HealthSpring (SHL)" vào "HealthSpring" — 7 appointment Medicare Advantage (CA, IA, IN, LA, MI, ND, WV) đổi sang HealthSpring kèm ghi chú "SHL", 7 dòng lịch sử; archive giá trị SHL. Kiểm: HealthSpring ở Medicare Advantage đủ 30 bang, không còn giá trị SHL hoạt động, tổng vẫn 283 appointment.

**Không chạy lại file 1–2 sau file 3**: chúng tạo lại cấu trúc cũ (cột `carrier`, `licensing_products`) mà file 3 đã bỏ, nên sẽ lỗi. Trên DB mới thì chạy cả bốn theo thứ tự, hoặc dùng `schema.sql` (đã là cấu trúc sau file 3) rồi nạp dữ liệu riêng.

---

## 2026-11-12 — Task Search lọc quyền trong PostgreSQL

Đã chạy `rollouts/2026-11-12-task-search-visible-content.sql` trên Portal production lúc 18:02 (user duyệt), TRƯỚC khi deploy code gọi hàm. Chạy thử trong transaction rồi rollback trước. Hàm `search_visible_task_content(text, text[], boolean, text)` dùng cùng luật phạm vi với `tasks_visible_to_worker`, thêm cờ xem toàn bộ; chỉ `service_role` được gọi (đã kiểm `anon`/`authenticated` không có quyền). Kiểm sau khi chạy: người không có task nào ra 0 kết quả, Manager ra 7 (6 hiện + 1 cho dấu "+").

---

## 2026-11-09 → 2026-11-12 — Enrollment list stats, ACA Consent dropdown, nhập file QDI vào Provider List

- `rollouts/2026-11-09-enrollment-list-child-stats.sql`: hàm `enrollment_list_child_stats(uuid[])`. Kiểm ngày 12/11: đã có trên Portal production (code 87948f7 gọi hàm này).
- `rollouts/2026-11-10-enrollment-list-preflight.sql`: chỉ `EXPLAIN (ANALYZE, BUFFERS)` đo truy vấn trước khi chạy file 11-09, không đổi gì.
- `rollouts/2026-11-11-aca-consent-dropdown.sql`: cột `aca / consent` từ `checkbox` sang `dropdown`. Kiểm ngày 12/11: đã là `dropdown`.
- 12/11, ngoài `rollouts/`, user duyệt từng bước: archive 10 dòng sample TEST của Provider Backlog; nhập file QDI Houston vào `provider_directory` (60 dòng cập nhật, bản cũ lưu ở bảng `_bk_20261112_provider_qdi` đã bật RLS; 102 dòng vào Backlog; 92 comment), rồi chạy `scripts/geocode-providers.mjs --write`. SQL nhập và hoàn tác giữ ngoài repo.

---

## 2026-10-26 — Provider List: cột Reviewed đổi tên thành Verified

Đã chạy `rollouts/2026-10-26-provider-verified-label.sql` trên Portal production (user duyệt). Chỉ đổi `table_column.label` của `provider / needs_review` từ "Reviewed" sang "Verified" — không đụng dữ liệu provider. Kiểm sau khi chạy: ba nhãn là Verified / Verified by / Verified date. Bản đang chạy trên Vercel đọc nhãn từ bảng này nên đổi theo ngay.

---

## 2026-10-26 — Backlog: Update existing chạy trong một transaction

Đã chạy `rollouts/2026-10-26-provider-backlog-atomic-merge.sql` (sau `2026-10-26-provider-backlog.sql`) trên Portal production. Chạy thử trước trong transaction rồi huỷ: gọi hàm trên một dòng Backlog mẫu thì dòng cũ nhận đúng các ô gộp, dấu Verified, `custom_values`, toạ độ bị xoá; dòng Backlog bị archive; gọi lần hai báo `BACKLOG_CONFLICT`; key ngoài danh sách báo `INVALID_PROVIDER_MERGE_PATCH`; sau khi huỷ không còn hàm và dữ liệu y nguyên. Rồi chạy thật kèm `notify pgrst, 'reload schema'`. Kiểm sau khi chạy: `merge_provider_backlog_atomic` là SECURITY DEFINER, chỉ `service_role` gọi được (`anon`/`authenticated` không).

---

## 2026-10-26 — Backlog chờ duyệt cho Provider List

Đã chạy `rollouts/2026-10-26-provider-backlog.sql` trên Portal production (local dùng chung DB) để test tính năng trước khi deploy. Chạy thử trong transaction rollback trước, rồi chạy thật kèm `notify pgrst, 'reload schema'`. Kiểm sau khi chạy: `provider_directory` có `pending boolean not null default false` và `duplicate_of uuid` (FK về chính bảng, `on delete set null`); CHECK của `provider_activity` thêm `submitted`/`approved`/`merged`/`rejected`, của `provider_notifications` thêm `submitted`/`approved`/`rejected`. Dòng cũ đều `pending = false`. **Lưu ý:** code đang chạy trên production trước lần deploy này KHÔNG lọc `pending` — dòng Backlog tạo ra lúc test local sẽ hiện trong List/Finder của bản đang chạy cho tới khi deploy.

---

## 2026-10-25 — Comments + Activity + thông báo @mention cho Provider List

Đã chạy `rollouts/2026-10-25-provider-comments-activity.sql` trên Portal production (local dùng chung DB) để test tính năng trước khi deploy. Chạy thử trong transaction rollback trước (tạo đủ 5 bảng, sau rollback không còn bảng nào), rồi chạy thật kèm `notify pgrst, 'reload schema'`. Kiểm sau khi chạy: 5 bảng (`provider_comments`, `provider_comment_edits`, `provider_comment_reactions`, `provider_activity`, `provider_notifications`) đều bật RLS; 5 RPC chỉ `service_role` gọi được (`anon`/`authenticated` không). Chỉ thêm mới, không đụng bảng cũ; code đang chạy trên production không dùng tới. Không nằm trong `schema.sql` vì chính `provider_directory` cũng chỉ có trong rollout.

---

## 2026-10-24 — Bảng upload intent cho luồng đính kèm 50 MB

Đã chạy `rollouts/2026-10-22-attachment-upload-intents.sql` trên Portal production (local dùng chung DB) khi test nhánh `dev/attachment-50mb-rebuild`: thiếu bảng làm mọi lượt xin link upload trả 500 ("Could not find the table 'public.attachment_upload_intents'"). Chạy thử trong transaction rollback trước, rồi chạy thật và `notify pgrst, 'reload schema'`. Kiểm sau khi chạy: bảng có 3 index, RLS bật, chỉ `service_role` đọc/ghi (`authenticated`/`anon` không có quyền). Code `main` không dùng bảng này.

Cùng lúc, bucket `task-attachments` đang 4 MiB nên mọi lượt xin link vẫn lỗi "Attachment storage is not configured for 50MB uploads" (code 50 MB cố ý không tự sửa bucket). Đã đặt qua Storage API `updateBucket`: `fileSizeLimit` 52428800, giữ nguyên danh sách MIME (đã đủ). **Lưu ý khi deploy:** code `main` (4 MiB) tự hạ bucket về 4 MiB ở lượt upload đầu của mỗi instance mới, nên phải đặt lại 50 MiB ngay sau khi bản 50 MB lên production và các instance cũ đã thay hết.

---

## 2026-10-21 — Giới hạn đính kèm nguyên tử cho Task và Lead

Đã chạy `rollouts/2026-10-21-attachment-limits-atomic.sql` trên EPS Portal production trước khi deploy luồng upload 50 MB. RPC Task khóa task rồi kiểm 50 file / 250 MB ngay trước insert; RPC Lead mới khóa lead rồi kiểm 50 file. Đã thử hai giới hạn trong một transaction rollback trên production: file Task thứ sáu 50 MB và file Lead thứ 51 đều bị từ chối. Không còn dòng thử sau rollback; chỉ `service_role` gọi được RPC Lead.

---

## 2026-10-19 — Xóa Role nguyên tử

Đã chạy `rollouts/2026-10-18-delete-role-atomic.sql` trên Portal production bằng Supabase CLI trước khi deploy API mới. Migration chỉ tạo RPC `delete_role_atomic`, không chuyển account hoặc sửa Role/permission. Kiểm sau khi chạy: RPC tồn tại, chỉ `service_role` được execute; 49 account, 47 active và 49 dòng `user_roles` như trước. RPC đã được thử trên Postgres tạm với chuyển Role hợp lệ, chặn vượt trần quyền và rollback khi DELETE thất bại.

---

## 2026-08-16 — đợt vá lớn

Chạy theo đúng thứ tự dưới đây. Cột "Vì sao" ghi lại lý do, vì vài file sửa
những lỗi rất khó tìm lại nếu quên mất bối cảnh.

| # | File | Vì sao |
|---|---|---|
| 1 | `rollouts/2026-08-16-fix-write-context.sql` | `table_config_write_context` thiếu hẳn trong DB (commit `ae2ca0d` thêm hàm mà không viết rollout) → **mọi thao tác tạo/sửa task và enrollment trả 503**. Bản đầu tiên cài lên còn dính lỗi thứ hai: thân hàm gọi `jsonb_object_length()` — hàm này **không tồn tại trong PostgreSQL**. plpgsql không phân giải thân hàm lúc CREATE nên nó "cài thành công" rồi lỗi `42883` ở mọi lần gọi. File này là bản đã vá. |
| 2 | `rollouts/2026-08-15-agent-membership-invariants.sql` | `create_agent_membership_atomic` |
| 3 | `rollouts/2026-08-15-table-config-reorder-rpc.sql` | `reorder_table_columns_atomic` |
| 4 | `rollouts/2026-08-15-sla-versioned-mutations.sql` | `save_/delete_task_sla_rule_atomic` |
| 5 | `rollouts/2026-08-15-reminder-partial-update.sql` | `update_task_reminder_setting_atomic` |
| 6 | `rollouts/2026-08-15-config-option-usage.sql` | 2 GIN index + 2 hàm đếm usage. **Phải tách file**: nó trộn `CREATE INDEX CONCURRENTLY` với `create function`, mà Supabase Studio bọc mọi lệnh trong transaction nên `CONCURRENTLY` sẽ lỗi. Bảng nhỏ (431/667 dòng) nên bỏ `CONCURRENTLY` là xong. |
| 7 | `rollouts/2026-08-15-table-config-option-label-unique.sql` | Unique index nhãn dropdown. Bỏ `CONCURRENTLY`, lý do như trên. |
| 8 | `rollouts/2026-08-15-task-category-active-guard.sql` | Trigger chặn gán category đã tắt |
| 9 | `rollouts/2026-08-13-aca-person-stage-timing.sql` | Riêng `enrollment_stage_cycles_attributed_idx` |
| 10 | `rollouts/2026-08-15-enrollment-stage-setup.sql` | Chuẩn hoá catalog stage ACA (12) + Medicare (11). **Không lùi được.** Bản gốc dùng `create temporary table ... on commit drop` ở cấp cao nhất rồi tham chiếu ở câu sau — Studio không giữ được temp table giữa các câu lệnh, báo `42P01`. Đã gói lại thành một khối `DO` duy nhất. Cũng thêm bước đưa `stage_id` về NULL cho record trỏ vào stage sắp bị archive. |
| 11 | `rollouts/2026-08-13-aca-overview-schema.sql` | Phần backfill. Bản gốc viết `update ... from lateral (... where activity.record_id = records.id)` — PostgreSQL **không** đưa bảng đích của UPDATE vào phạm vi LATERAL, nên câu đó luôn lỗi `42P10` và backfill này **chưa bao giờ chạy được**. Đã đổi sang gom nhóm rồi join. |
| 12 | `rollouts/2026-08-09-enrollment-stage-time-backfill.sql` | Dựng `enrollment_stage_cycles` từ lịch sử. Cũng chưa từng chạy trước đó. |
| 13 | `rollouts/2026-08-16-merge-terminal-semantics.sql` | Gộp ngữ nghĩa terminal: `is_terminal` là chuẩn duy nhất, `treat_as_terminal` bị bỏ và luôn `false`. |
| 14 | `rollouts/2026-08-16-reshape-sample-data.sql` | Tạo hình lại dữ liệu mẫu để bộ lọc và dashboard có ý nghĩa. |
| 15 | `rollouts/2026-08-16-fix-overdue-events.sql` | **Vá gấp.** Xem mục dưới. |

### Vì sao cần file 15

`task_overdue_events_open_idx` là unique trên `(task_id)` khi `resolved_at is null`.
`mark_task_overdue_atomic` chặn bằng `tasks.overdue_flagged_at is null`, tức nó
**ngầm giả định** một bất biến không ai viết ra:

> `tasks.overdue_flagged_at is null` ⟺ task đó không còn sự kiện quá hạn nào đang mở

Không có gì bảo vệ cặp này. File 14 đưa `overdue_flagged_at` về null mà không đụng
`task_overdue_events` → 60 task lệch (59 mẫu + 1 thật) → cron nhắc việc chết vì
trùng khoá **mỗi 15 phút suốt 6 tiếng**.

Khó tìm vì hai lớp che: route không có try/catch nên Next trả 500 **body rỗng**, còn
workflow dùng `curl --fail` nên Actions chỉ hiện `exit code 22`. Cả hai đã sửa
(`33eb4de`, `b677327`).

File 15 làm hai việc: đóng các sự kiện mồ côi, và thêm
`on conflict (task_id) where resolved_at is null do nothing` để RPC thật sự
idempotent — trước đó nó chỉ idempotent ở bước UPDATE.

---

## 2026-10-03 → 2026-10-04 — Lead Management go-live

User báo đã chạy hết ngày 2026-10-04 (thứ tự thật không ghi lại). Hai file đầu
phải chạy SAU khi deploy code `e775c79` — code cũ đọc cột `leads.product` mà
file 1 xoá.

| # | File | Vì sao |
|---|---|---|
| 1 | `rollouts/2026-10-03-lead-remove-product-event-pools.sql` | Bỏ Product; pool chia + cờ auto-assign theo từng Event (`lead_event_assignment_*`); ngưỡng cảnh báo còn một dòng |
| 2 | `rollouts/2026-10-03-lead-personal-agent-integrity.sql` | Personal lead (không Event) luôn có Agent đang hoạt động: constraint + trigger, chặn gỡ Agent / tắt tài khoản còn giữ Personal lead |
| 3 | `rollouts/2026-10-03-lead-retire-tag-column.sql` | Archive cột Tag trong Table Config (tuỳ chọn; code đã ẩn sẵn) |
| 4 | `rollouts/2026-10-03-sheet-sync-timeout.sql` | `service_role` statement_timeout 120s + `notify pgrst, 'reload config'` — `finalize_sheet_sync` 17k dòng bị cắt ở ~8s (57014) |
| 5 | `rollouts/2026-10-04-reset-leads-sample-data.sql` | ⛔ Xoá toàn bộ lead mẫu trước khi nhập thật — **KHÔNG chạy lại**, xem mục dưới |
| 6 | `rollouts/2026-10-04-lead-statuses-new-set.sql` | Bộ status mới (New, Need to call back, Can't contact, Called but no response, Do not contact, Quoted, Closed/Purchased); đổi tên status cũ để giữ id |

---

## ⛔ Hai ngoại lệ KHÔNG idempotent

`rollouts/2026-08-17-reset-cs-for-golive.sql` — reset dữ liệu Customer Service
trước go-live. **Chạy đúng một lần.**

`rollouts/2026-10-04-reset-leads-sample-data.sql` — xoá mọi lead + event trước
khi nhập lead thật. **Đã chạy, đừng chạy lại**: chốt chặn còn lại là hơn 150
lead thì dừng, nhưng đừng dựa vào đó. Các bảng `_bk_20261004_*` đã xoá ngày
27/10/2026 (CSV giữ ở máy local).

Mọi file khác trong `rollouts/` chạy lại đều vô hại. File CS thì không: chạy lần
hai sẽ xoá dữ liệu thật phát sinh sau go-live, và khối kiểm tra vẫn báo ✅ vì nó
chỉ khẳng định `tasks = 0` — đúng y kết quả của một lần chạy nhầm.

Chốt chặn ở đầu file giờ dừng vô điều kiện, vì các bảng `_bk_20260817_*` nó
từng dựa vào đã xoá ngày 27/10/2026. Vẫn hãy đọc file trước khi chạy.

Trước khi chạy nhớ **tắt workflow "Task reminders cron"**, bật lại sau khi xong.

---

## Công cụ kiểm tra — `checks/`

Chỉ đọc, chạy lại bao nhiêu lần cũng được. Trả về **bảng** chứ không dùng
`RAISE NOTICE`, vì Supabase Studio không hiển thị notice (chỉ báo
"Success. No rows returned" và nuốt luôn báo cáo).

| File | Kiểm gì |
|---|---|
| `checks/full-state.sql` | 11 mục: terminal semantics, số lượng stage, stage mồ côi, backfill, QC trên stage kết thúc |
| `checks/sample-data-report.sql` | Phân bố dữ liệu mẫu — ràng buộc + độ "phẳng" |
| `checks/stage-time-backfill.sql` | Bất biến của `enrollment_stage_cycles` |

---

## ⚠️ Đừng chạy nguyên `schema.sql` lên production

Nó là bản dựng DB mới, **không phải công cụ migration**. Có khoảng 8 câu ghi đè
cấu hình admin đã chỉnh tay:

- `delete from role_permissions` cho role Admin/Agent (`:283`)
- `delete from dashboard_filter_defaults` (`:468`)
- 4 câu `update table_column set pinned/required/show_in_detail` (`:5394+`)
- `update enrollment_records set caller_email = null, ...` cho Medicare (`:4342`)

Và một bẫy thứ tự: nếu chạy **trước** file stage-setup, khối seed stage sẽ chèn
stage mới với UUID mới, chặn toàn bộ bước đổi tên, khiến **399/667 record trỏ vào
stage đã archive** — mà khối tự kiểm của stage-setup vẫn báo pass.

Cần đồng bộ thì chạy từng rollout, hoặc chạy `schema.sql` **sau** stage-setup và
bọc `--single-transaction`.
