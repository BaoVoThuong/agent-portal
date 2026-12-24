# Changelog

Ghi lại **mọi thay đổi LOGIC** của agent-portal: business rule, quyền/RBAC, luồng dữ liệu,
điều kiện, tính toán, schema. **Không** ghi: đổi UI thuần (màu/spacing/copy), rename biến,
format code, thay đổi test đơn thuần.

Mới nhất ở trên cùng. Mỗi thay đổi logic → thêm 1 entry ngay trong lượt code đó.

## 2026-12-23 — Provider Finder: mọi lượt tìm dưới 5 giây, định vị đúng địa chỉ khách

- Lỗi tốc độ: Apps Script hỏi Maps tuần tự từng nhà, 20 nhà mất tới 10–12 giây khi địa chỉ khách chưa có trong cache. Giờ chỉ tính đường cho 12 nhà gần nhất (`routeCandidateCap`), chia nhóm 2 nhà gọi song song (`routeGroupSize`), và có hạn chót cả lượt tìm 4,5 giây (`searchBudgetMs`, Maps được ít nhất 1,2 giây). Nhóm nào trả lời trễ thì nhà trong đó được ước lượng = đường chim bay × 1,25 (`roadDistanceFactor`), trả về `distanceEstimated: true` và giao diện hiện "≈". Định vị khách chạy song song với đọc DB, tối đa 2,5 giây.
- Có street thì luôn định vị đúng địa chỉ khách, kể cả khi có ZIP: tâm ZIP có thể lệch vài dặm (ZIP chỉ có 1 phòng khám có toạ độ thì "tâm" chính là phòng khám đó) làm bác sĩ gần rơi khỏi danh sách. Chỉ có ZIP (không street) thì vẫn dùng tâm ZIP. Street + ZIP mà Maps không ra thì dùng tâm ZIP.
- Street mà Maps không ra địa chỉ (hoặc ra điểm xa mọi phòng khám > 100 dặm) và không có ZIP: trả lỗi "Couldn't find this address…" ngay, không tính đường. Trước đây mất ~12 giây rồi hiện một danh sách đoán bừa. Lỗi mạng/quá hạn khi định vị thì không kết luận địa chỉ sai: rơi về so chuỗi như cũ.
- Bác sĩ thiếu toạ độ: chỉ lấy tâm ZIP làm vị trí khi ZIP có ≥ 2 phòng khám có toạ độ. Suất dự phòng (3) chỉ dành cho nhà thiếu toạ độ ở cùng vùng với khách (3 số đầu ZIP trùng một phòng khám có toạ độ trong 25 dặm), xếp theo khoảng cách thô tới tâm ZIP 1 mẫu rồi mới so chuỗi. Trước đây suất này chia bằng so chuỗi, có lần rơi vào bác sĩ ở El Paso và Houston cho khách ở San Antonio.
- Định vị ra điểm "xa" (> 100 dặm) nhưng có phòng khám trùng ZIP hoặc thành phố khách gõ: không báo lỗi, tìm theo so chuỗi (phòng khám ở đó có thể chưa có toạ độ, ví dụ El Paso). Chỉ báo "Couldn't find…" khi không ai trùng.
- Lỗi 502 khi một phòng khám có `&`, `<` hoặc `>` trong địa chỉ (ví dụ "Suite A & B") lọt vào danh sách tính đường: hàm đọc trang HtmlService của Apps Script (`parseAppsScriptHtmlResponse`) giải mã escape từng loại một nên hỏng JSON. Giờ giải mã một lượt. Prod trước đó cũng dính (một số lượt tìm quanh Austin ra 502).
- `isMapsProviderConfigError` chỉ còn coi là lỗi cấu hình: thiếu env, sai secret (`unauthorized`/`not configured`), redirect sai, lỗi Google key. Lỗi của một lượt gọi Apps Script (trả HTML lạ, 5xx, thiếu kết quả) chỉ làm hỏng nhóm đó, nhóm hỏng hiện "≈"; trước đây cả lượt tìm ra 502.
- Bảng kết quả: cột ACA/Medicare plans hiện tối đa 3 plan + "+N" (rê chuột xem đủ).
- Ghi chú: `GOOGLE_MAPS_API_KEY` không gọi được Maps trả phí vì tài khoản thanh toán của project đặt ở khu vực Google không cho tính tiền Maps. Finder vẫn dùng Apps Script (miễn phí). Muốn dùng Google REST phải có tài khoản thanh toán ở Mỹ.

## 2026-12-23 — Provider: tự điền toạ độ, không còn phải chạy script tay

- Trước đây toạ độ bác sĩ (Finder dùng để đoán ai gần khách) chỉ có khi có người chạy tay `scripts/geocode-providers.mjs`; bác sĩ thêm/sửa địa chỉ sau lần chạy cuối không có toạ độ. Import file có cột địa chỉ còn xoá toạ độ của MỌI dòng được cập nhật, kể cả khi địa chỉ không đổi (`buildProviderPatch` xoá khi ô địa chỉ có mặt trong lượt ghi).
- Lớp 1 — điền ngay sau khi lưu (`geocodeProvidersAfterSave` trong `lib/providers/geocode-after-save.ts`, chạy trong `after()` nên người dùng không phải chờ): thêm bác sĩ (cả vào Backlog), sửa ô địa chỉ, Backlog "Update existing" có đổi địa chỉ, Import (tối đa 25 dòng/lượt). Gọi Census; trượt thì lấy tâm ZIP từ ≥ 2 nhà Census cùng ZIP; không có thì để lớp 2.
- Lớp 2 — job hằng ngày `/api/cron/provider-geocode` lúc 02:30 UTC (`vercel.json`): cùng logic với script (Census cho dòng đổi địa chỉ, rồi lấp tâm ZIP), gồm cả Backlog; tối đa 150 lượt Census hoặc 200 giây mỗi ngày, phần còn lại để hôm sau.
- Logic một chỗ: `runCoordinateBackfill` và `geocodeProvidersNow` trong `scripts/lib/geocode.mjs`, script tay giờ chỉ gọi lại `runCoordinateBackfill`. Ghi toạ độ chỉ khi `updated_at` chưa đổi kể từ lúc đọc (không đè lượt sửa tay; ghi toạ độ không đổi `updated_at`). Ước lượng tâm ZIP không đổi thì không ghi lại (so sai số 1e-9 độ vì DB làm tròn ~15 chữ số).

## 2026-12-23 — Provider Finder: không nhập ZIP vẫn tìm đúng bác sĩ gần nhất

- Lỗi: chỉ nhập số nhà + tên đường (không ZIP) thì Finder không biết khách ở đâu, 20 bác sĩ đem đi tính đường là 20 dòng đầu bảng (có nhà cách ~200 dặm). Bác sĩ chưa có toạ độ chỉ giành được 3 suất dự phòng bằng cách trùng ZIP với khách, nên khách ở ZIP bên cạnh không bao giờ thấy họ.
- Vị trí khách: vẫn ưu tiên tâm ZIP (không tốn lượt Maps). Không có ZIP, hoặc ZIP chưa có bác sĩ nào có toạ độ, thì nhờ Maps định vị địa chỉ khách (`geocodeCustomer` trong `lib/provider-finder/search.ts`, thêm khoảng 1–2 giây cho lượt tìm đó). Điểm định vị xa mọi bác sĩ quá 100 dặm thì bỏ qua (Maps hiểu nhầm sang bang khác), rơi về so chuỗi như cũ. Không tách ZIP từ ô Street (số nhà 5 chữ số như "12345" sẽ bị hiểu nhầm).
- Bác sĩ chưa có toạ độ: tạm lấy tâm ZIP của họ (`zipCentroids` trong `lib/provider-finder/distance.ts`, chỉ dùng lúc tìm, không ghi DB) để xếp theo khoảng cách như mọi người. Chỉ nhà nào ZIP cũng không suy ra được mới dùng 3 suất dự phòng.
- ZIP so theo 5 số đầu (`zip5`): "78229-1234" tính là 78229.
- Chưa làm: chạy lại `scripts/geocode-providers.mjs` cho các dòng thêm/sửa sau 12/11 (đang thiếu toạ độ).

## 2026-12-21 — Provider List: lọc theo cột checkbox tự thêm (Presidio/First Health)

- Thanh lọc Provider List có thêm một ô cho mỗi cột checkbox admin tự thêm ở Table Configuration (không tính cột hệ thống, không tính cột đã archive), đứng sau Medicare plans. Ô có 3 lựa chọn: All, `<tên cột>: Yes` (đã tick), `<tên cột>: No` (chưa tick, kể cả ô trống). Khang xin để lọc Presidio/First Health.
- "Đã tick" dùng chung hàm `isProviderCheckboxChecked` (`lib/providers/search.ts`) với dấu tick trên bảng: `true` hoặc chữ "yes/true/1/y" từ Sheet. Bộ lọc nằm trong `ProviderFilters.checkboxes` (khoá = `column.key`), có tính vào số bộ lọc đang bật trên điện thoại.

## 2026-12-16 — Task Tracking: dòng "Newly reached Enrolled" dưới bảng stage theo ngày

- Tab Enrollment, bảng stage theo ngày/tuần/tháng có thêm dòng cuối: số hồ sơ **lần đầu** vào một stage tính là đã Enrolled trong kỳ đó. Stage tính là Enrolled dùng đúng `reachedEnrolledStageIds` (ACA/Medicare: số ≥ 6, trừ Terminated) như Enrollment Overview, nên nhảy 3 → 8 cũng tính.
- Mỗi hồ sơ chỉ tính một lần, ở ngày đầu tiên nó nằm ở stage Enrolled lúc cuối ngày (`stageStock` trong `lib/staff-performance/cohort.ts`, tham số `reachedStages`). Thêm thẳng vào stage Enrolled thì tính vào ngày thêm. Vào rồi ra trong cùng một ngày thì không tính (khớp với các ô khác của bảng, vốn chụp cuối ngày).
- Bảng stage của tab Task không đổi.

## 2026-12-16 — Chuông thông báo: tab Mentions

- Chuông có thêm tab **Mentions** (sau All, Unread): chỉ những thông báo mình được @mention, cả đã đọc lẫn chưa đọc, giống mục Mentions của Slack.
- `GET /api/tasks/notifications?filter=mentions` lọc `type = 'mentioned'` trên mọi bảng thông báo (task, enrollment, time off, provider); phân trang `before`/`skip` như cũ. Số trên chuông và tab Unread không đổi.
- Tab tải khi được mở, tải lại khi có thông báo mới hoặc đã quá 60 giây; đọc / bỏ đọc / Mark all read cập nhật cả tab này.

## 2026-12-16 — Enrollment: tạo mới thì Year mặc định 2027

- Form New enrollment điền sẵn cột Year = 2027 (`CREATE_DEFAULT_YEAR` trong `EnrollmentClient.tsx`). Cột Year nhận theo `isYearTableColumn`; dropdown thì chọn lựa chọn có nhãn "2027" (không có lựa chọn đó thì để trống như cũ), cột chữ/số thì ghi thẳng 2027. Người tạo vẫn đổi được.
- Chỉ áp dụng khi tạo bằng form; Import và hồ sơ cũ không đổi. Giá trị điền sẵn không tính là "chưa lưu" khi đóng tab.

## 2026-12-14 — Enrollment: có người sửa 1 hồ sơ thì tab khác chỉ tải lại hồ sơ đó

- Trước đây mỗi lần ai đó sửa, tạo, archive, comment hay thêm file ở một hồ sơ, mọi tab Enrollment đang mở tải lại **cả danh sách** (~0,5 MB với ACA). Đo 13/12: 81% số lượt tải cả list là vì lý do này, và `/api/enrollment` chiếm ~93% Fast Origin Transfer.
- Tin Realtime `changed` nay kèm `recordIds`. Tab khác chỉ gọi `GET /api/enrollment?program=…&ids=…` (tối đa 50 mã) rồi vá các dòng đó. Dùng cùng quyền xem và cùng cột với danh sách: hồ sơ ngoài quyền xem hoặc đã archive không trả về, tab bỏ dòng đó. Tab khác trong cùng trình duyệt và drawer lưu comment cũng chỉ tải đúng 1 hồ sơ. Tín hiệu giữa các tab cùng trình duyệt (localStorage) nay ghi kèm mã hồ sơ; trước đó tab nhận không biết hồ sơ nào nên tải cả danh sách (`client-events.ts`).
- Import, đổi option sets, đổi cấu hình bảng, đổi người trong queue vẫn tải cả danh sách như cũ. Quá 50 hồ sơ hoặc tải theo dòng bị lỗi thì cũng tải cả danh sách.
- ETag của danh sách Enrollment đổi từ sha1 của cả body sang dấu ghép từ dấu từng dòng (`src/lib/enrollment/list-sync.ts`). Tab tự tính lại dấu sau khi vá dòng nên poll 60 giây vẫn nhận 304 khi đã khớp server. Nhận 304 thì giữ nguyên dữ liệu đang hiện, không dán lại bản cũ. Lệch bất cứ gì (lỡ tin Realtime, đổi quyền xem…) thì poll tải cả danh sách như trước.
- Tab đang lưu thì không tải danh sách nữa (trước đây tải rồi bỏ kết quả), chạy lại khi lưu xong.
- Task board không đổi.

## 2026-12-14 — Task Tracking: bấm con số trong bảng để xem danh sách

- Bảng theo người, theo category / chương trình / Agent: bấm một con số thì hiện ngay dưới bảng đúng những task / enrollment làm ra số đó, có link mở ở tab mới. Số % và số ngày mở danh sách nằm sau phép tính đó.
- Tên khách và link của enrollment lọc theo quyền xem Enrollment của người đang mở trang (`enrollment/scope.ts`). Hồ sơ ngoài quyền vẫn được đếm nhưng ghi "Not shared with you", không có link.

## 2026-12-14 — Task Tracking: bỏ tab Overall, tab Task có cột Stuck và "No action over N days"

- Bỏ tab **Overall**. Trang mở mặc định tab **Task**; link cũ không có `view` cũng mở Task.
- Bảng By person của tab Task thêm hai cột. Stuck: task còn mở nằm yên một stage quá N ngày. No action: task còn mở mà quá N ngày không ai sửa, đổi stage, đổi người, comment hay đính kèm file, lấy từ `tasks.last_activity_at` (cron nhắc việc không tính). Cả hai không tính Backlog, N theo bộ lọc Stuck.

## 2026-12-14 — Task Tracking: cột "No action over N days" ở bảng By Responsible Enroll person

- Đếm enrollment còn Still in progress mà quá N ngày không ai động vào: không sửa, không đổi stage, không đổi người phụ trách, không comment, không đính kèm file. Lấy từ `enrollment_records.last_work_activity_at` (việc hệ thống tự chạy không tính), không cần chạy SQL.
- N dùng chung với bộ lọc Stuck. Khác cột Stuck: Stuck là nằm yên một stage quá N ngày, kể cả khi vẫn có người comment hay sửa.

## 2026-12-14 — Dashboard "Staff Performance" đổi tên thành "Task Tracking"

- Chỉ đổi tên hiển thị ở menu, tiêu đề trang và Role Manager. Đường dẫn `/dashboard/staff`, quyền `staff_dashboard.view` và ai đang có quyền đều giữ nguyên.
- Role Manager đọc nhãn từ bảng `permissions` → rollout `2026-12-14-task-tracking-label.sql`.

## 2026-12-14 — Staff Performance: tab Overall

- Thêm tab **Overall**, đứng đầu và mở mặc định (Task giờ là `?view=task`). 6 thẻ, mỗi thẻ hai số **Task / Enrollment**: New, Finished (Done / Reached Enrolled), Not finished yet, Stuck quá N ngày, Ended without finishing (Cancelled / Terminated), Usual time to finish (trung vị). Dưới là bảng từng người cùng kiểu "15 / 26".
- Cách đếm y hệt hai tab kia (`summarizeTasks`, `summarizeEnrollments`); gộp theo người bằng `overallByPerson` trong `lib/staff-performance/cohort.ts`. Bộ lọc chương trình chỉ tác động số Enrollment.
- Đổi tab thì **giữ người đang chọn**, chỉ bỏ chọn khi người đó không có gì ở tab mới (trước đây luôn bỏ chọn).

## 2026-12-14 — Staff Performance: bảng từng người theo stage, so với N ngày trước

- Hai tab có thêm bảng **"Each person's enrollments / tasks by stage"**: hàng = stage, cột = người (bấm tên ở đầu cột để lọc), ô = số người đó đang có ở stage đó bây giờ, số trong ngoặc +/− = thay đổi so với lúc cuối ngày của **1 / 3 / 7 / 30 ngày trước** (mặc định 1 ngày). Tab Enrollment dùng chung nút lọc service với bảng stage theo thời gian: xem từng service một, **mặc định ACA**, All là lựa chọn cuối.
- Tính theo người phụ trách **hiện tại**, kể cả cho mốc so sánh (không có lịch sử đổi người ở đây). Task nhiều người thì tính cho mỗi người; dòng Everyone tính mỗi task một lần.
- Hàm `personStock` trong `lib/staff-performance/cohort.ts`, dùng lại lịch sử stage đã tải; không thêm truy vấn hay SQL.

## 2026-12-13 — Dashboard Staff Performance (/dashboard/staff)

- Quyền mới `staff_dashboard.view` ("Staff Performance", nhóm Dashboard, nằm ở mục "Other" của Role Manager). Ai được tick thì thấy **Dashboard → Staff Performance**; Admin có sẵn.
- Hai tab **Task** (mặc định) và **Enrollment** (`?view=enrollment`). Bộ lọc: khoảng ngày (mặc định **All time**, bắt đầu từ task / enrollment đầu tiên), chương trình (chỉ tab Enrollment), người, và **Stuck**.
- **Một mẫu chung:** chọn khoảng ngày nào thì chỉ tính task / enrollment **được thêm trong khoảng đó**, mọi số là "trong N cái này, giờ đang ở đâu" và luôn cộng lại khớp (Reached Enrolled + Still in progress + Terminated = Enrollments added; Done + Still open + Cancelled = New tasks).
- Dùng chữ "enrollment", không dùng "record". **Terminated** = đang ở stage kết thúc mà không enroll (Terminated, Cancelled, Denied, Can not contact, ID card unavailable). **Reached Enrolled** = từng tới Enrolled, theo luật của Enrollment Overview (`aca-overview-enrolled.ts`, phân loại ở `lib/staff-performance/stages.ts`). **Still in progress** = chưa tới Enrolled và chưa Terminated (đã Enrolled đang chờ ID card / PCP không tính).
- **Kẹt (Stuck) = nằm ở một stage quá N ngày.** N mặc định = mức đang đặt ở Enrollment Overview (3 ngày), đổi ở bộ lọc Stuck (1 / 3 / 7 / 10 / 14 / 30 ngày, giữ trên URL `?stuck=`). Task trong Backlog không bao giờ tính kẹt.
- Mỗi tab: khung nhận xét tự động (so với khoảng liền trước cùng số ngày), 4 thẻ số, biểu đồ thêm mới theo **Day / Week / Month** (mặc định Week; tuần thứ Hai → Chủ nhật, ghi theo ngày cuối tuần; kỳ bằng 0 bị bỏ) tô theo kết quả hiện tại, **bảng "đang ở stage nào" theo thời gian** (hàng = stage, mỗi cột chụp lúc cuối ngày / tuần / tháng, mới nhất bên trái; cả cột = 100% số đã thêm tới lúc đó; số trong ngoặc +/− = thay đổi so với lần chụp trước; tab Enrollment có lọc service riêng), bảng theo người (bấm tên để lọc), theo chương trình + Agent (Enrollment) hoặc theo danh mục (Task), biểu đồ "đang chờ ở stage nào" (kẹt tô đỏ), danh sách task quá hạn.
- Ghi công: task tính cho người được giao lúc Done (`task_assignment_cycles`, thiếu thì `assignee_email`) hoặc đang giữ; task 2 người tính cho cả hai, dòng tổng tính 1. Enrollment tính cho Responsible Enroll.
- Hàm SQL (chỉ service_role gọi): `staff_perf_task_owners`, `staff_perf_records`, `staff_perf_tasks`, `staff_perf_stage_moves` (trang dùng), `staff_perf_thresholds` (còn trên prod, trang không dùng). Ba rollout `supabase/rollouts/2026-12-12-staff-performance*.sql` đã chạy production theo thứ tự (bản đầu → -overview → -cohort; hai bản đầu tạo các hàm theo-hoạt-động mà -cohort đã xoá).

## 2026-12-09 — Enrollment: bỏ thông báo "record created" khi tạo deal

- Theo yêu cầu chị Dung Ha: tạo deal Enrollment mới (cả 4 chương trình ACA / Medicare / Medicaid / Other Service) **không còn** gửi thông báo "record created" cho manager và Assistant của Agent.
- Vẫn giữ: người được giao deal (caller / responsible / agent, người được chọn ở cột Person) nhận "assigned"; manager vẫn nhận khi deal tới stage chính (ACA/Medicare: Ready to enroll, Terminated; Medicaid: Urgent, Need apply, Approved; Other Service: Enrolled, Cancelled), QC needed (kể cả khi deal tạo ra đã ở stage QC) và nhắc quá hạn; comment / @mention không đổi.
- Không đụng module Task: CS tạo task vẫn báo "task created" như cũ.
- Thông báo "record created" cũ vẫn nằm trong chuông, vẫn hiển thị bình thường; chỉ không tạo thêm. Code: `buildCreateEnrollmentNotificationRows` (lib/enrollment/create-notifications.ts) bỏ tham số `createdRecipients`.

## 2026-12-06 — Slack bot đọc được mọi bảng để trả lời câu hỏi data

- Role chỉ đọc `slack_bot_reader` của bot Slack (eps-slack-bot) giờ được SELECT mọi bảng / view trong schema `public`, kèm policy RLS `slack_bot_reader_select` trên mọi bảng. Trước chỉ 11 bảng cấu hình. Không bao giờ đọc được `portal_account.password_hash` và khoá `push_subscriptions`.
- Bot dùng quyền này cho tool `query_database` (một câu SELECT/WITH trong transaction read only, tối đa 200 dòng) để trả lời câu hỏi số liệu theo knowledge base `eps-slack-bot/kb/`. Bảo chốt tạm: chưa giới hạn theo quyền người hỏi, chưa che PII (privacy làm sau); tool chỉ mở cho người có quyền tra cứu trong `/slack-bot`.
- Thêm bảng mới: chạy lại `supabase/rollouts/2026-12-06-slack-bot-read-all.sql`.

## 2026-12-06 — P&C: sửa agent_id trống trong pc_mart (FIONA bị tính 0.75 thay vì 0.60)

- `refresh_pc_mart()` gán `agent_id` (EPS1001–EPS1004) bằng cách so `f.agent` với tên đầy đủ, nhưng `f.agent` đã được viết hoa ở bước `clean_excel` (`upper(btrim(agent))`). Từ `03f050d` (2026-06-16) tên so sánh là `'Fiona Huynh'`… viết thường nên không khớp dòng nào: `agent_id` trống 100% và `agent_commission_rate` của FIONA thành 0.75 thay vì 0.60.
- Sửa: so với tên viết hoa (`'FIONA HUYNH'`, `'LINH LE'`, `'NAM NGUYEN'`, `'VUONG PHAM'`). Công thức commission không đổi.
- Ảnh hưởng (số ngày 06/12): FIONA 1.758 dòng, `agent_commission_amount` $154.704,30 → $123.762,27 (−$30.940,57); `eps_commission_amount` tăng đúng số đó. Dashboard P&C và các số commission của FIONA / EPS đổi theo sau khi chạy `supabase/rollouts/2026-12-06-pc-mart-agent-id.sql` (hoàn tác: `.rollback.sql`; test DB tạm: `-test.sql`).

## 2026-12-06 — Health: đọc ngày có năm 2 chữ số ("7/31/26")

- `parse_health_date_token` (SQL) và `getHealthPaidPeriodLabel` (`src/lib/health-paid-period.ts`) chỉ nhận năm 4 chữ số. Ô Paid To Date dạng `7/31/26 - 7/31/26` thành `paid_to_date = null`, nên dòng bị tính là chưa paid trên dashboard Health (36 dòng ngày 06/12).
- Giờ `M/D/YY` đọc là năm 20YY, cùng luật đảo D/M (phần đầu > 12) như năm 4 chữ số. Các mã trạng thái (`P4`, `N/C`, `T`…) vẫn là null.
- `health_mart` đổi sau khi chạy `supabase/rollouts/2026-12-06-health-date-two-digit-year.sql` (đổi hàm + `refresh_health_mart()`; hoàn tác: `.rollback.sql`; test DB tạm: `-test.sql`), hoặc tự đổi ở lần sync 02:00 UTC kế tiếp nếu hàm đã được tạo.

## 2026-12-06 — Health: sync đọc file "EPS Health Data" riêng thay cho file kế toán

- `datasync/configs/health-mart.js` đổi nguồn sang tab `Summary` (gid 0) của file Health Data mới. Tab đó do Apps Script trong file mới sinh mỗi ngày 00:00–01:00 UTC (trước cron 02:00 UTC): đọc `Current_2026` của kế toán (chỉ đọc), trải dọc thành `Summary_2026`, gộp với `Summary_2025` (2025 đã chốt, nhập một lần theo khuôn 2026). Tên cột của `Summary` giữ nguyên nên alias không đổi.
- Sửa so với luồng cũ: tháng 2/2026 Messer về $36.935 (ô ngày 07/01/2026 bị đọc thành $46.204); Transaction ID/Statement không còn bị đổi thành ngày; giữ số 0 đầu của member ID; có tháng 9/2026; 83 ô ngày 2025 gõ tháng/năm/ngày ("12/25/31") sửa thành 12/31/2025. Tiền 2025 khớp từng cent.
- `finalize_sheet_sync` chỉ xoá dòng cùng sheet + gid, nên khi đổi nguồn đã chạy `supabase/rollouts/2026-12-06-health-raw-data-switch-source.sql` gắn 18.474 dòng cũ sang nguồn mới — lần sync kế tiếp thay chúng, mart không bị đếm đôi.

## 2026-12-06 — Sync Sheet → Supabase: từ chối ghi đè khi tab nguồn hỏng

- Mỗi lần sync xoá hết dòng của tab trong bảng đích rồi ghi lại. Trước khi ghi, `datasync/lib/sync-runner.js` giờ dừng hẳn (không stage, bảng giữ nguyên, cron trả 500) khi: tab thiếu một cột có trong config (đổi tên header trước đây cho ra cả cột null); tab không có dòng dữ liệu; hoặc config đặt `minRowRatio` mà số dòng mới < tỉ lệ đó × số dòng đang có trong bảng cho cùng sheet + gid.
- `health-mart` đặt `minRowRatio: 0.9` — tab `Summary` chỉ tăng dần, tụt hơn 10% nghĩa là Apps Script đang xoá/ghi dở hoặc tab bị phá. `pc-raw-data` không đặt tỉ lệ, chỉ có 2 kiểm tra đầu.
- Giảm thật thì chạy tay `node datasync/sync.js --config health-mart --allow-shrink`. `--dry-run` (không `--limit`) in kết quả kiểm tra ("Replace check").
- Đếm số dòng hiện có qua `countSupabaseRows` (PostgREST `Prefer: count=exact`, đọc `Content-Range`).

## 2026-12-06 — Bảng Lead: tắt flushSync của virtualizer

- `LeadTable` truyền `useFlushSync: false` cho `useVirtualizer`. Khi một dòng nằm trên chỗ đang cuộn được đo lần đầu và cao khác 44px, `@tanstack/virtual-core` 3.17.8 chỉnh scroll rồi đòi vẽ lại đồng bộ bằng `flushSync`; việc đo chạy trong ref callback lúc React commit nên React 19 từ chối và báo lỗi console "flushSync was called from inside a lifecycle method". Giờ lần vẽ lại đó vào lượt render kế tiếp — đúng như React vẫn làm khi từ chối, nên hành vi không đổi, chỉ hết lỗi.

## 2026-12-01 — ETag của list Enrollment/Task về tới function (cắt Fast Origin Transfer)

- Đo 23/11: với `GET /api/enrollment` và `GET /api/tasks`, CDN của Vercel trả 304 cho trình duyệt (~60% lượt), nhưng function luôn trả 200 kèm nguyên list (~230 KB / ~190 KB), vì `If-None-Match` không được chuyển vào function. Vercel tính Fast Origin Transfer ở chặng function → CDN, nên bản ETag ngày 14/11 không giảm tiền.
- Client (`lib/http/etag-fetch.ts`) gửi ETag bằng cả `If-None-Match` lẫn header riêng `X-List-ETag` (`lib/http/list-etag-header.ts`). Server (`lib/http/json-etag.ts`) khớp ở header nào cũng trả 304 không body. Ngoài cách đọc header, không đổi gì: vẫn đọc DB và kiểm quyền đủ mỗi lượt, ETag vẫn là sha1 của JSON theo đúng người xem.
- Mỗi lượt ghi một dòng `[list-etag] route=<enrollment-list|tasks-list> x=<absent|miss|hit> inm=<absent|miss|hit>` (`x` = `X-List-ETag`, `inm` = `If-None-Match`; không có ETag, email hay dữ liệu), để kiểm sau deploy header nào về tới function và header nào tạo ra 304.

## 2026-12-01 — Overview cho Medicare, Medicaid, Other Service

- Overview của mọi chương trình mặc định **toàn thời gian** (trước Medicare/Medicaid/Other Service mặc định "tháng này" — hôm 01/12 chỉ ra hồ sơ tạo trong ngày); phạm vi mặc định do bộ lọc Year (năm plan đang mở bán) lo, giống ACA.
- **Thứ tự stage** trên Overview (Pipeline, Stage details, Owner × stage) theo `position` — thứ tự admin kéo-thả trong /config, giống List — thay vì theo nhãn. Medicaid / Other Service không đánh số nên trước đó bị xếp theo chữ cái. ACA chỉ đổi một chỗ: "Can not contact" đứng trước "13-Enrolled no AOR" đúng như /config.
- **Mốc thành công** khi chương trình không có stage Enrolled = stage Final hoàn tất đầu tiên: Medicaid → "Approved" (user chọn). Thẻ Reached / rate, biểu đồ theo tuần, By agent, Payment dùng mốc này; chú thích biểu đồ ghi theo mốc ("Closed before Approved", "Approved rate").
- **Outcomes & flow** không còn dò nhãn ACA ("id card done", "terminated"): Completed = hồ sơ ở stage Final hoàn tất (`isCompletedStage`: Final, không phải mất, không phải "unavailable" — ACA/Medicare ID card done, Medicaid Approved, Other Service ID card Done); mỗi stage kết thúc không hoàn tất (`isDeadEndStage`: Final còn lại + "ID card unavailable" của Medicare chưa đặt Final) một ô, quá 3 thì gộp ô cuối. Cột Completed của bảng People dùng cùng định nghĩa (trước Medicaid luôn 0).
- Ẩn thẻ khi chương trình không dùng trường đó: By carrier khi không hồ sơ nào có hãng (Medicaid, Other Service), Payment status / Platform khi mọi hồ sơ để trống (Medicare, Medicaid, Other Service).

## 2026-12-01 — Enrollment Overview: lọc Year, đếm hồ sơ đã qua Enrolled, biểu đồ ECharts

- Overview có bộ lọc **Year** (chọn nhiều) theo cột Year của chương trình — cùng cột và cách so nhãn với bộ lọc Year bên List (`isYearTableColumn` chuyển sang `lib/enrollment/year-filter.ts`, hai nơi dùng chung). `GET /api/enrollment/aca-overview` nhận `year=` lặp lại; không chọn = mọi năm, có chọn thì hồ sơ để trống Year bị loại. Lọc khoảng ngày tạo vẫn giữ và áp cùng lúc.
- Overview có thêm bộ lọc **Agent** (chọn nhiều, cùng danh sách agent với List). `GET /api/enrollment/aca-overview` nhận `agent=<email>` lặp lại (tối đa 100); server so email đã chuẩn hoá với `agent_email` và lọc trước khi tính, nên mọi thẻ số, biểu đồ và bảng (kể cả People / Queue) chỉ còn hồ sơ của các agent đã chọn. Không chọn = mọi agent; có chọn thì hồ sơ chưa có agent bị loại. Snapshot trả `agents` để thanh trên hiện đang lọc ai.
- Overview mặc định lọc **Year = năm plan đang mở bán** (user: "year mặc định 2027"): từ tháng 11 lấy năm sau, còn lại lấy năm nay — hôm nay ra 2027. Chỉ áp khi chương trình có cột Year và năm đó có trong dữ liệu; user chọn lại thì giữ lựa chọn của user.
- Thẻ số thêm **số khách = tổng Household number** (cột tự thêm kiểu số, tìm theo tên "household"; ACA là `household`) cho Total và Reached Enrolled — một hồ sơ là một deal, một hộ nhiều người. Deal để trống (hoặc giá trị không phải số nguyên 1–30) tính 0 và thẻ ghi rõ "N deals not filled". Chương trình không có cột này thì không hiện.
- Chỉ số mới **Reached Enrolled** (`lib/enrollment/aca-overview-enrolled.ts`). Quyết định của user: "từ stage 6 trở lên là đã qua enroll". Stage Enrolled = stage đầu tiên theo position có nhãn (bỏ số) bắt đầu bằng "enrolled". Nếu nó có số (ACA "6-Enrolled", Medicare "6-Enrolled-1stpayment done"), mọi stage có số ≥ số đó đều tính, kể cả ID card unavailable và "13-Enrolled no AOR" — trừ Terminated (user: có thể chỉ là đóng deal, khách không cần enroll); stage không đánh số ("Need send quote", "Can not contact") không bao giờ tính dù position đứng sau. Chương trình không đánh số (Other Service) tính chính stage Enrolled + stage cuối không phải mất (Cancelled/Denied/Expired/Terminated/Can not contact). Medicaid không có stage Enrolled → không hiện thẻ.
- Hồ sơ đang ở stage thấp hơn hoặc đang Terminated / Can not contact vẫn được tính nếu `enrollment_stage_cycles` có một lần ở / chuyển tới stage đã tính. Lịch sử chỉ có từ 2026-08-31.
- Snapshot thêm `cohort` (hồ sơ theo tuần tạo, quá 26 tuần thì theo tháng; chia đã Enrolled / đang làm / đóng trước Enrolled), `breakdowns` (theo hãng; theo agent, top 11 + Other; Payment status của hồ sơ đã Enrolled; Platform), `pipeline`, `years`.
- **Theo hãng gộp về hãng gốc** (`lib/enrollment/carrier-family.ts`, chỉ đổi cách nhóm trên biểu đồ, không sửa option): "Ambetter EPO" + "Ambetter HMO" → Ambetter chia EPO/HMO; tương tự Oscar; BCBS / BCBS Advantage / BCBS Myblue → BCBS (Unspecified / Blue Advantage / MyBlue Health); CHC 019 / Premier / Select → Community Health Choice; UHC / UHC Sanitas → UnitedHealthcare; Healthspring/Cigna → Cigna Healthspring. Nhãn kết thúc bằng HMO/EPO/PPO/POS tự tách. Hồ sơ nhiều hãng tính cho mỗi hãng; hai sản phẩm cùng hãng chỉ tính một lần (vào sản phẩm đầu). Mỗi hàng hãng có `byProduct` và `byStage`; biểu đồ chuyển được "By product" / "By stage".
- **Pipeline by stage** (`buildStagePipeline`) đếm mọi hồ sơ theo stage thật, chia không có người phụ trách / chờ ≥ ngưỡng / đúng hạn / stage cuối. Trước đó hồ sơ chưa giao bị gom vào "0-Unassigned" nên 1-Need quote chỉ hiện 12 thay vì 93.
- **Bảng Stage details** (`buildStageTable`) cũng đếm mọi deal theo stage thật, khớp Pipeline: bỏ dòng "0-Unassigned", thay bằng cột **No owner** (deal đang mở chưa có người phụ trách). Thêm cột **Customers** = tổng Household number của stage (ô trống tính 0, ghi "· N empty"). Median/Longest wait, Waiting ≥ Nd, No activity ≥ Nd tính trên mọi deal của stage (trước chỉ deal đã giao). Stage cuối không có deal thì ẩn; có deal không stage thì thêm dòng "No stage". Đổi tên cột: Deals, Customers, % of open, No owner, Median wait, Longest wait, Waiting ≥ Nd, No activity ≥ Nd; dòng Total ở cuối.
- Bảng **People** ẩn account không giữ deal mở và không có deal hoàn thành trong kỳ (caption ghi số đã ẩn), xếp theo số deal đang giữ. Bảng **Owner × stage** chỉ hiện người có deal (Occupancy) hoặc có số liệu thời gian (Speed).
- Sửa lỗi cũ: thẻ "Unable to contact" luôn 0 vì chỉ khớp nhãn "Can't Contact" (stage này đã archive); giờ khớp cả "Can not contact" / "Cannot contact".
- Tỉ lệ Enrolled theo tuần bỏ tuần dưới 5 hồ sơ (1/1 = 100% gây nhiễu). Khối lượng theo người bỏ dòng Unassigned (đã có trên Pipeline).
- Giao diện Overview làm lại theo Dashboard: thẻ lớn có sparkline, dải số phụ, dải cảnh báo, biểu đồ ECharts (stage, theo tuần, hãng, agent, khối lượng theo người, payment, platform). Bảng thao tác (Needs action, People, Owner × stage, Queue, Unassigned) giữ nguyên chức năng. `echarts-engine` đăng ký thêm PieChart và TitleComponent.

## 2026-11-26 — Gộp tín hiệu Realtime khi làm mới danh sách

- Task Board, Enrollment và Leads gộp các tín hiệu `changed` đến gần nhau; lần đầu chạy ngay, các tín hiệu tiếp theo trong cửa sổ 5 giây thành một lần làm mới cuối cửa sổ.
- Khi nhiều tín hiệu yêu cầu phạm vi khác nhau, phạm vi rộng hơn được giữ lại. Poll và lần làm mới khi tab hoạt động trở lại không đổi.
- Log `[enrollment-list]` thêm `tab=<8 ký tự>`, mã ngẫu nhiên của từng tab (không gắn với người dùng), để đo khoảng cách giữa các lượt tải trên cùng tab.

## 2026-11-26 — Thu quyền gọi trực tiếp 3 hàm nội bộ của Enrollment

- `enrollment_close_open_cycle_internal` (2 overload) và `enrollment_write_activity_internal`: thu quyền EXECUTE của PUBLIC/anon/authenticated, chỉ còn postgres (chủ) và service_role.
- App không đổi: chỉ `archive_enrollment_atomic`, `create_enrollment_atomic`, `patch_enrollment_atomic` (SECURITY DEFINER, chủ postgres) gọi các hàm này.
## 2026-11-22 — Giảm request thừa khi mở portal

- Enrollment và Task chỉ prefetch chi tiết khi chuột dừng trên dòng hoặc thẻ 150 ms; rời trước thời gian đó thì huỷ. Mở chi tiết vẫn tải ngay theo luồng hiện có.
- Sidebar dùng prefetch mặc định của Next.js 16 thay vì render sẵn toàn bộ trang động cho mọi link đang hiện; khi bấm vào trang động có thể thấy skeleton trước dữ liệu.
- Banner phiên bản bỏ lượt kiểm thứ hai khi `focus` và `visibilitychange` tới gần nhau; `/api/app-version` không đi qua auth proxy vì chỉ trả deployment id đã công khai trong bundle.

## 2026-11-15 — Slack bot: file import đã sửa đúng y file mẫu, dòng lỗi tô đỏ

- Chạy thử import của bot (`POST /api/enrollment/import/dry-run`) với `fill_template: true` trả kèm file mẫu Import đã điền dữ liệu (`lib/enrollment/bot-template.ts`), dựng bằng đúng hàm của nút Download template: cùng sheet Data, cột và thứ tự, dropdown, cột Required tô vàng, dấu phiên bản. Bot đăng và import đúng file này. File có Record ID (cập nhật hồ sơ cũ) không chuyển được vì file mẫu không có cột ID.
- Dòng Import sẽ bỏ qua không bị bỏ khỏi file: nằm cuối, cả dòng đỏ nhạt, ô cần sửa / cần điền đỏ đậm kèm ghi chú lý do. Tìm đủ mọi ô sai của dòng (đọc dòng chỉ báo lỗi đầu tiên nên đọc lại tới hết) và cả cột Required để trống.
- `buildImportTemplateWorkbook` nhận thêm dòng điền sẵn (mặc định không có, nút Download template không đổi); `importableEnrollmentColumns` tách ra dùng chung.

## 2026-11-15 — Slack bot: thay đổi quyền và import thật sau khi được duyệt

- Route mới `POST /api/slack-bot/actions` (xác thực `BOT_PORTAL_SECRET`, bỏ qua middleware như route dry-run). Slack bot chỉ gọi nó sau khi một người có quyền Approve trong `/slack-bot` bấm duyệt trong Slack.
- Các thay đổi: tick/bỏ tick một quyền trên role, đổi role của account, đổi Position, gán/gỡ Assistant cho một Agent, khoá/mở account. Mỗi thay đổi chạy như chính người duyệt tự làm trên Account Manager / Role Manager: cùng quyền đòi hỏi (Role Manager hoặc Account Manager), cùng kiểm uỷ quyền (`checkRolePermissionChange`, `checkAccountChange`, `checkMembershipChange`) và cùng hàm ghi (`update_role_atomic`, `update_account_atomic` kèm `expected` để chặn ghi đè).
- Bot không bao giờ sửa Admin, role đang có Role Manager hoặc Slack Bot - Manage, hay account đang giữ hai quyền đó, và không đưa ai vào role có hai quyền đó.
- Code: thao tác role ở `lib/rbac/bot-role-change.ts` (Role Manager), thao tác account ở `lib/admin/bot-account-change.ts` (Account Manager), luật "không đụng quyền quản trị" ở `lib/rbac/bot-changes.ts`; `lib/slack-bot/actions.ts` chỉ điều phối, đúng luật module-boundaries. Admin bị chặn vì giữ Role Manager, không so tên role.
- Import Enrollment thật qua bot chạy với quyền của người yêu cầu (`requester_email`), đúng đường import của dialog. Logic đọc file chuyển sang `lib/enrollment/bot-import.ts`, dùng chung với dry-run.
- Workflow `.github/workflows/slack-bot-code-change.yml`: bot gọi sau khi sửa code được duyệt; Claude Code sửa trên nhánh `bot/*`, chạy lint + typecheck + vitest rồi mở PR (không merge). Kiểm tra lỗi thì PR mở ở dạng draft, tiêu đề `[checks failed]`, không merge được cho tới khi bấm Ready for review.
- Workflow mới `.github/workflows/portal-pr-checks.yml`: mọi PR vào main chạy lint + typecheck + test (job `lint-typecheck-tests`, không dùng secret, commit mới huỷ lượt cũ). PR của bot do `GITHUB_TOKEN` mở không tự kích hoạt `pull_request`, nên workflow sửa code gọi nó bằng `workflow_dispatch` trên nhánh `bot/*`.

## 2026-11-14 — List Enrollment và Task Board: poll không đổi thì trả 304

- `GET /api/enrollment` và `GET /api/tasks` gắn `ETag` (sha1 của JSON) và `Cache-Control: private, no-store`. Client gửi lại `If-None-Match`; nếu danh sách y hệt lần trước thì server trả 304 không body. Mục đích là cắt Fast Origin Transfer của Vercel: hai route này chiếm ~85% (~120 KB/lượt Enrollment, ~200 KB/lượt Task, ~19.000 lượt/ngày làm việc).
- Server vẫn đọc DB và kiểm quyền đầy đủ mỗi lần như cũ; chỉ bỏ việc gửi lại body. Không giảm request Supabase hay Observability events.
- Client (`lib/http/etag-fetch.ts`) giữ text của lần tải trước trong bộ nhớ trang (không cache đĩa), theo key: chương trình Enrollment, hoặc `tasks`. Gặp 304 thì parse lại text đó và đi tiếp đúng nhánh xử lý như một phản hồi 200 (single-flight, defer/retry khi đang có mutation, authoritative snapshot không đổi). ETag yếu `W/` do CDN nén vẫn khớp.

## 2026-11-14 — Slack Bot access and Enrollment import dry-run

- Thêm quyền `slack_bot.manage`, trang `/slack-bot` và API quản lý danh sách người dùng bot theo Slack email. Quyền Change access, Edit code và Approve yêu cầu gắn account portal active; người quản lý không được gắn account có quyền vượt quá quyền của mình.
- Bảng `slack_bot_users` dùng `on delete cascade`: xoá account thì xoá luôn quyền bot đã gắn. Khoá account thì bot từ chối cho đến khi mở lại.
- Tách vòng kiểm import Enrollment để route import thật và route dry-run dùng chung logic. Dry-run xác thực bằng `BOT_PORTAL_SECRET`, kiểm theo `actor_email`, không ghi hồ sơ hay broadcast. Lỗi chỉ phát sinh khi ghi DB thật không thể được dự báo bởi dry-run.
- Đọc ma trận Excel bằng hàm chung và giữ số dòng gốc qua các dòng trống hoặc sheet bắt đầu dưới dòng 1; lỗi import nay chỉ đúng dòng trong file.
- Rollout `2026-11-14-slack-bot-users.sql` và env `BOT_PORTAL_SECRET` cần được áp dụng trước khi dùng chức năng mới. Rollout production chưa chạy trong worktree này.

## 2026-11-14 — Health State Licensing Map

- Trang mới `/health/licensing` (menu **Task Management → State Licensing Map**, sau Provider List; nhóm hiện cả với người chỉ có quyền licensing) thay ảnh poster licensing: bản đồ Mỹ tô bang theo appointment, bảng hãng theo bang × sản phẩm, chi tiết từng bang kèm Activity, History toàn trang.
- Một appointment = 1 hãng × 1 sản phẩm × 1 bang, có trạng thái Active/Pending/Terminated, ngày appoint, ghi chú và danh sách agent (account active có Position loại Agent; agent cũ vẫn giữ được khi sửa). Bang tô xanh khi có ít nhất một hãng Active, sọc khi chỉ có Pending; Terminated không tô và ẩn khỏi bảng trừ khi lọc "All". Một hãng chỉ xuất hiện một lần trong mỗi ô (bang + sản phẩm).
- Lọc như các bảng khác: ô tìm (tên hãng, mã hoặc tên bang) + State / Product / Carrier / Status / Agent (chọn nhiều). Status mặc định Active + Pending; "Clear all" đưa về mặc định. Lọc hãng / agent / bang / tìm làm mờ bang không khớp trên bản đồ và chỉ giữ dòng bang có khớp trong bảng; Product ẩn cột không chọn.
- Sản phẩm và hãng quản ở **Table Configuration → State Licensing Map** (scope mới `licensing`): mỗi sản phẩm là một cột Multi dropdown, hãng là giá trị có màu của cột đó (mỗi sản phẩm một danh sách riêng). Cột licensing chỉ được là Multi dropdown (API chặn tạo/đổi kiểu khác). Đọc cấu hình cần State Licensing - View, sửa cần Manage; `/config?scope=licensing` mở thẳng bảng này. Archive hãng / cột ở đó thì appointment của nó ẩn khỏi trang (dữ liệu giữ nguyên); ô "đang dùng" đếm appointment còn hiệu lực.
- Dialog chi tiết bang: mỗi sản phẩm là ô chọn nhiều chip màu; Save changes lưu cả bang một lần (`licensing_save_state`): hãng mới chọn thành appointment Active, hãng bỏ chọn bị xoá mềm, mỗi thay đổi một dòng lịch sử. Bấm chip mở chi tiết hãng (trạng thái, ngày, ghi chú, agent); bang + hãng của một appointment không sửa ở đó. Bỏ dialog Columns và bảng `licensing_products` (rollout `2026-11-14-health-licensing-table-config.sql` chuyển 5 sản phẩm thành cột, mỗi cặp sản phẩm–hãng thành một giá trị, màu theo tên hãng). Sau đó `2026-11-14-health-licensing-colors.sql` đặt 22 màu khác nhau cho 22 hãng (bảng 7 màu chung làm nhiều hãng trùng màu).
- Mở một hãng là mở dialog appointment kiểu dialog sửa Provider: người chỉ có View xem ở chế độ chỉ đọc; có Activity riêng của appointment đó (`/api/health-licensing/history?appointment=<id>`) và hàng Added by / Updated by (nạp từ file thì hiện "Appointment list"). Remove xác nhận ngay ở footer.
- Mọi thay đổi ghi `licensing_events` trong cùng transaction qua các hàm `licensing_save_appointment` / `licensing_save_state` / `licensing_delete_appointment` (xoá mềm); "Last updated" = event mới nhất.
- Quyền mới `health_licensing.view` / `health_licensing.manage` (Manage bao gồm View), hàng "State Licensing" trong ma trận Role Manager; rollout cấp Manage cho Admin. Trang nằm cuối `ACCESSIBLE_ROUTES` nên không đổi trang đích sau đăng nhập của ai.
- Rollout `2026-11-14-health-licensing.sql` rồi `2026-11-14-health-licensing-seed.sql` (283 appointment từ "Appointment list.csv", sinh bởi `scripts/licensing-seed-from-csv.mjs`) phải chạy trước khi deploy.

## 2026-11-12 — Task Search tìm trong tập hợp quyền trước khi giới hạn kết quả

- Thay vòng quét tối đa 1.000 ứng viên mỗi nhóm bằng RPC `search_visible_task_content`: lọc quyền Task Board trong PostgreSQL rồi mới lấy tối đa 7 kết quả mỗi nhóm (6 hiển thị và 1 để xác định dấu `+`). Tìm trong tiêu đề, bình luận và tệp đính kèm không còn bỏ sót kết quả hợp quyền nằm sau nhiều bản ghi bị ẩn.
- RPC chỉ cho service role gọi; ứng dụng vẫn kiểm `task.work`/`task.manage` và truyền scope Agent/Assistant/CS. Cần áp dụng rollout SQL trước khi deploy ứng dụng gọi RPC.

## 2026-11-12 — Keyset: không bỏ sót dòng khi có insert giữa các trang

- Enrollment và các luồng dùng reader chung: nếu Supabase trả trang đầu ngắn hơn kích thước yêu cầu do `max_rows` thấp hơn, việc đạt COUNT ban đầu ở trang sau chưa chứng minh đã tới cuối. Tiếp tục đến trang rỗng để không bỏ sót dòng cũ khi có dòng mới được thêm giữa lúc đọc.
- Task Board và bảng assignee: khi một trang đầy vừa đạt COUNT cũ, vẫn đọc tiếp để lấy dòng cũ có thể đã bị dòng mới đẩy sang trang sau. Trang đầu hoàn chỉnh và trang cuối thực sự ngắn vẫn giữ đường dừng nhanh.

## 2026-11-12 — Task: gỡ 3 điểm chậm của đợt đọc vượt trần 1.000 dòng

- Task search: đặt lại trần quét 1.000 ứng viên mỗi nhóm (entry dưới đã gỡ). Mỗi trang 50 ứng viên tốn 3 truy vấn, nên không có trần thì một từ phổ biến, với người ít quyền xem, có thể quét cả bảng ở mỗi lần gõ. Chạm trần thì số đếm của nhóm hiện "+".
- Bảng Task đọc mỗi trang 1.000 dòng (đúng trần `max_rows`) thay vì 500: các trang đi tuần tự, nên 500 nhân đôi số lượt đi-về mỗi lần nạp board.
- Assignee của danh sách task (`fetchTaskAssigneeRowsForTaskIds`) đọc theo keyset khoá chính (task_id, email) thay vì OFFSET. OFFSET bỏ sót một dòng khi có người bị gỡ giữa hai trang, rồi ném "Task assignee read incomplete" làm hỏng cả lượt nạp board, và đọc lặp khi có người được thêm.

## 2026-11-12 — Supabase: các màn còn lại cũng đọc đủ khi dữ liệu vượt trần 1.000 dòng

- Code Codex (plan `docs/superpowers/plans/2026-11-12-supabase-row-limit-remediation.md`), dùng chung `readAllRowsById` của entry dưới; mỗi request vẫn dưới `max_rows` 1.000, không đổi cấu hình Supabase.
- Enrollment: Overview ACA (trước đọc OFFSET theo `created_at`), Overview các chương trình, stage cycles và comment của hồ sơ đọc theo keyset `id`, áp cùng quyền xem ở mọi trang.
- Provider List/API/Export, Health/P&C Registration, Task Overview/cron, Task assignee/participant, notification fallback, Lead Overview và phép tính quỹ nghỉ phép theo năm đọc đủ tập kết quả theo scope. Task search không còn dừng sau 1.000 ứng viên.
- Dashboard, AI, Provider Finder, health statement và Lead import vốn đã phân trang: lô 1.000 → 500. Giữ các giới hạn nghiệp vụ có chủ ý của import và Task/Lead list.

## 2026-11-12 — Enrollment: danh sách đọc theo trang, hết sập khi chương trình vượt 1.000 hồ sơ

- Trước: `fetchEnrollmentRecords` đọc cả chương trình bằng một request; Supabase cắt mỗi response ở 1.000 dòng (`max_rows`), nên từ 18:35 UTC 11/11 khi ACA vượt 1.000 hồ sơ, code ném `EnrollmentListTruncatedError` và trang `/enrollment` sập ("This page couldn't load") cho Manager và CS xem toàn bộ; `/api/enrollment` và Export ACA trả 503. Agent/Assistant đọc phần của mình nên không bị.
- Giờ đọc tuần tự từng trang 500 dòng theo keyset `id` (`src/lib/pagination/all-rows.ts`, code Codex), `count: exact` chỉ ở trang đầu, phạm vi xem áp cho mọi trang, các nhánh tương thích schema cũng đọc theo trang; sắp lại theo `updated_at` như cũ. Activity của hồ sơ và đường dự phòng đếm comment/file (khi thiếu RPC) cũng đọc theo trang.
- Vòng đọc chỉ dừng ở trang rỗng, hoặc trang ngắn khi đã đủ COUNT của trang đầu: không dừng chỉ vì đủ COUNT trên một trang đầy, vì hồ sơ mới tạo giữa chừng sẽ đẩy hồ sơ cũ ra ngoài và làm mất nó không báo. Hồ sơ bị archive hoặc rời phạm vi xem giữa các trang chỉ log `[enrollment-list] list changed while paging`, không làm sập trang.

## 2026-11-11 — Table Configuration: Consent thêm / đổi tên / archive như bộ lựa chọn thường

- Gỡ ràng buộc "Consent đúng 2 lựa chọn (Yes / khác)", khoá đổi tên và chặn archive dưới 2 — chỉ cần khi Consent còn là ô tick. Stage vẫn khoá đổi tên. Route `option-sets/[id]` bỏ chặn đổi tên Consent theo.

## 2026-11-11 — ACA: cột Consent đổi từ ô tick sang dropdown

- Bảng, khung chi tiết và form tạo mới dùng dropdown Yes / Not Yet (như Platform) thay cho ô tick: ô tick không phân biệt được "Not Yet" với chưa điền. Hồ sơ trống giữ trống, hiện "No consent" (user chốt không điền hàng loạt).
- `table_column` ACA `consent` đổi `checkbox` → `dropdown` (rollout `2026-11-11-aca-consent-dropdown.sql`, giữ local) để tiêu đề không canh giữa và bộ lọc lọc theo lựa chọn thay vì true/false; cấu hình mặc định trong `lib/table-config/queries.ts` đổi theo.

## 2026-11-11 — Enrollment: bấm thông báo khi đang ở trang Enrollment mở đúng hồ sơ

- Trước: link chuông `/enrollment?record=…` bấm lúc ĐANG ở trang Enrollment cùng chương trình là chuyển trang mềm, component không dựng lại và chỉ đọc `?record=` lúc mount, nên khung chi tiết không mở. Giờ trang theo dõi tham số `record`/`comment` trên URL, đổi là mở hồ sơ đó. Đóng khung (tham số mất) không làm gì thêm.

## 2026-11-11 — Template Import: bỏ dòng ví dụ, tô vàng cột Required (đã deploy)

- File mẫu Enrollment và Provider chỉ còn dòng tiêu đề: dòng ví dụ làm người điền rối (có file chép nguyên giá trị mẫu cho mọi dòng). Lead vốn không có.
- Cột đang bật Required trong Table Configuration được tô vàng cả cột, để thấy ngay phải điền gì. Đổi Required trong /config thì file tải sau đổi theo.

## 2026-11-11 — Provider + Lead Import: template có dropdown (đã deploy)

- Provider: "Download template" lấy tên cột theo Table Config hiện tại (Doctor, Specialty, New Patient, ZIP, ACA plans, Medicare plans…) thay cho bộ tiêu đề cắm cứng cũ, giữ thứ tự Google Sheet của đội; cột tuỳ chỉnh admin thêm được nối cuối. Dropdown: Specialty/ACA plans/Medicare plans (cảnh báo, vì "A, B" hợp lệ), New Patient Yes/No và State (chặn). File mẫu cũ vẫn nhập được (alias giữ nguyên). Import file tải trước khi cấu hình đổi thì cảnh báo như Enrollment.
- Lead: template đổi từ CSV sang xlsx, giữ đúng 13 tiêu đề cố định. Dropdown Gender/Contact Method/Best Time to Contact/Insurance Needs theo Table Config (chỉ cảnh báo, vì Import tự tạo nhãn mới) và Agent (tên Agent, tên trùng thì email). Không có dòng ví dụ để tránh nhập nhầm một lead giả.

## 2026-11-11 — Enrollment Import: template có dropdown, preview hiện tên (đã deploy)

- "Download template" của Enrollment tải file xlsx có dropdown thật: Stage/Payment/ACA status/Consent/Platform và cột tuỳ chỉnh dạng dropdown (vd. Authorization) chặn giá trị ngoài danh sách; Carrier và cột tuỳ chỉnh nhiều lựa chọn chỉ cảnh báo vì "A, B" hợp lệ; cột người (Agent/Caller/Responsible) là tên, tên trùng thì email; checkbox Yes/No. Giá trị nằm ở sheet ẩn `Lists`, lấy từ cấu hình lúc tải.
- File mẫu mang dấu phiên bản (sheet ẩn `_template`). Import một file tải trước khi cột hoặc giá trị dropdown đổi thì hiện cảnh báo "older template" kèm nút tải lại; thêm người mới không tính là đổi. Không chặn Import.
- Preview Import hiện avatar + tên cho cột người thay vì email, và nhãn cho cột tuỳ chỉnh (Authorization) thay vì uuid.
- Thêm thư viện `exceljs` (chỉ tải khi bấm Download template) vì SheetJS bản cộng đồng không ghi được dropdown.

## 2026-11-10 — Enrollment: giảm tải danh sách (đã deploy)

- Bảng và thẻ điện thoại hiển thị tối đa 50 hồ sơ mỗi trang; tìm kiếm, sắp xếp, tổng cột và Export vẫn tính trên toàn bộ kết quả lọc. Đổi bộ lọc/sort về trang đầu; khi dữ liệu co lại tự giữ trang trong phạm vi hợp lệ. Đây là phân trang phần hiển thị, không thêm request DB.
- Danh sách gộp số comment, số attachment và nội dung comment để tìm kiếm qua một RPC thay cho nhiều request theo lô; chỉ dùng đường đọc cũ khi RPC chưa có trong schema cache.
- Ghi lý do mỗi lần client tải lại danh sách (`broadcast`, `poll`, `focus`...) vào log server để xác định nguồn tăng request; không ghi thông tin hồ sơ.
- Danh sách poll mỗi 60 giây kể cả khi Realtime lỗi; khung chi tiết giữ nhịp 15 giây khi lỗi. Danh mục option poll mỗi 5 phút và các lần tải lại option được gộp thành tối đa một request đang chạy cùng một request tiếp theo.
- SQL rollout `supabase/rollouts/2026-11-09-enrollment-list-child-stats.sql` và app đã chạy production ngày 10/11; preflight trên 614 hồ sơ ACA mất khoảng 5 ms, dùng index và không spill ra disk. Phần giãn broadcast chỉ triển khai nếu log sau deploy đạt điều kiện của plan; phân trang bỏ vì chưa chạm ngưỡng 800 hồ sơ.

## 2026-11-09 — Dashboard Health: giao diện và chart như P&C (đã deploy)

- 3 chart Agent commission/policies/clients, Carrier paid và Commission Trend chuyển từ SVG vẽ tay sang combo ECharts. Thứ tự kỳ và cách tính giữ nguyên; tooltip tiền rút gọn như P&C ($12.3K).
- Điện thoại dùng chung chart ECharts như P&C, bỏ `PhoneTrendChart` vì không còn nơi nào dùng.
- Agent và Company dùng đúng thẻ của P&C: 4 thẻ chính có line, 4 thẻ tỉ lệ, dải số đếm. Section đánh số, có khung và mô tả; filter và Report Month dính đầu trang.
- Agent: Active Policies, Active Clients, Monthly Commission vẫn là số của tháng mới nhất (không cộng dồn); năm hiện tại vẫn là tổng năm. Thêm Paid/Unpaid Policies, Paid/Unpaid Clients, Paid Rate, Avg Comm / Policy từ dữ liệu sẵn có; Avg / month chuyển thành thẻ Avg Comm / Month.
- Company: số lớn vẫn là tổng theo bộ lọc. Thêm dải Policies, Clients, Paid/Unpaid Policies, Active Agents và mức thay đổi so với tháng trước.
- So sánh tháng trước theo luật P&C: chỉ hiện khi tháng liền trước có dữ liệu; trước đây Agent so với tháng có dữ liệu gần nhất dù cách quãng.

## 2026-11-09 — P&C Agent: Personal Overview dùng ECharts (đã deploy)

- Thay các ô KPI bằng 4 thẻ chính có line, 4 thẻ tỉ lệ và dải New Business / Renewals / Cancellation / Carrier / Line of Service.
- Số lớn vẫn là tổng theo bộ lọc. Line, tháng mới nhất, peak và số so sánh dừng ở tháng hiện tại; hợp đồng hiệu lực tháng sau
  vẫn được tính vào số tổng. Chênh lệch chỉ hiện khi tháng liền trước có dữ liệu.
- ECharts (thêm dependency `echarts@5.6.0`) chỉ tải phần line, sau khi trang đã hiện số.
- Chart Portfolio & Premium Trend (Agent, Company) là combo ECharts: cột stack premium theo line, đường Policies; bấm tên trên legend để
  ẩn line, tổng trên cột tự tính lại. Umbrella, Motorcycle, Mobile Home, Wind và Unspecified gom vào Other.
- Chart stack có nút Premium / Volume: Volume đổi cột thành số policy theo line, đường thành Total Premium. Commission Trend và Monthly Expired
  Policy cũng sang combo ECharts, Expired ghi trục Policy Expired Date.
- Bản đồ Top 5 Texas cities / Policies by state (dùng chung cho Agent và Company) cũng vẽ bằng ECharts, số liệu và cách xếp hạng giữ nguyên.
- Company: Premium per Policy thành thẻ có line, tính bằng Written Premium chia Policies Sold như Agent; trước đây chỉ cộng các dòng premium dương.
- Company dashboard dùng thẻ có line như Agent, đủ 15 chỉ số cũ. Tháng mới nhất và số so sánh dừng ở tháng hiện tại, trước đây lấy tháng có dữ liệu mới nhất kể cả tháng sau.
- Bộ lọc Paid Date của trang Agent chọn được nhiều ngày; URL ghi lặp `paidDate`, link cũ một ngày vẫn dùng được.
- Trang P&C ghi rõ các tháng theo Policy Effective Date (trừ chart Expiring Premium & Policies, theo Policy Expired Date) trên bộ lọc tháng, chart và đầu trang.

## 2026-11-09 — Dashboard P&C: score card và thống kê theo Line of Service (đã deploy)

- Áp dụng cho Company và Agent dashboard, theo bộ lọc đang chọn. Agent chỉ thấy Agent Comm, không có Total/EPS Comm.
- Score card: New Business, Renewals, Cancellation, Carrier, Line of Service; Company có thêm Premium per Policy (Agent đã có
  Average Premium / Policy). Số lớn là tổng theo bộ lọc, dòng dưới là tháng mới nhất và chênh lệch so với tháng liền trước.
  Tháng liền trước không nằm trong dữ liệu đang lọc thì không hiện chênh lệch.
- Cách đếm theo `pc_mart.status`, gom theo số policy, tháng theo `effective_date`. New Business và Renewals chỉ tính policy có
  premium dương (giống Policies Sold và Renewal Rate). Cancellation đếm cả policy chỉ còn dòng premium âm.
- Line of Service lấy từ `pc_mart.type`. `refresh_pc_mart` gom 44 giá trị gốc thành 10 line: Auto, Home, Dwelling, Commercial,
  Flood, Renters, Umbrella, Motorcycle, Mobile Home, Wind. Dwelling gồm DWELLING, DWELLING FIRE (trước thuộc Home), DF, DP, DP3,
  TDP 3, LANDLORD, VACANT, RENTAL. Commercial gồm BOP, GL, AUTO COMERCIAL. HO3, HOB thuộc Home. Giá trị lạ, ô trống và tên hãng
  ghi nhầm vào cột Type thành null, hiện là "Unspecified". `pc_raw_data` không đổi. Rollout `2026-11-09-pc-line-normalize.sql` đã chạy production 09/11.
- Không làm các ô Account (không có mã account, gộp theo tên dễ lệch) và Rewritten (không có dữ liệu).
- Hiển thị một bảng theo line, xếp theo premium, khung vừa 5 line và cuộn để xem tiếp.
- Tăng tốc: trang Company đọc `pc_mart` một lần (trước 3 query chồng nhau), tải tối đa 3 trang cùng lúc, trình duyệt tự chia tập theo
  khoảng tháng, All-time và Expired, nên dữ liệu không gửi trùng. Tab Quarter/Year chỉ tính khi mở. Bảng Policy Details ở cả 2
  dashboard dựng 100 dòng đầu, cuộn thì dựng thêm; khi lọc/sắp xếp quay về đầu bảng. "Showing X of Y" và Export vẫn theo toàn bộ
  danh sách đã lọc. Trang Agent tải 2 query song song. Bỏ `COUNT(*)` chính xác trên toàn `pc_mart` trước khi tải trang (bảng nhỏ
  chỉ cần một query). Chỉ tải thư viện XLSX khi bấm Export; dùng lại formatter số/ngày khi dựng các bảng. Số liệu không đổi.

## 2026-11-09 — Enrollment Import: cột "ID" của ACA không còn bị đọc thành mã hồ sơ (đã deploy)

- Lý do (report của anh Nam): ACA (13/10) và Other Service (20/10) có cột tuỳ chỉnh "ID" (mã member, 48 hồ sơ ACA đang
  dùng), trùng tiêu đề "ID" mà Export ghi cho uuid hồ sơ. File xuất ra có hai cột "ID"; Import đọc cột "ID" nào cũng thành
  uuid nên mã member gõ vào → "Invalid ID" → bỏ cả dòng.
- Export ghi uuid với tiêu đề **"Record ID"**. Import: "Record ID" là uuid; "ID" là cột của chương trình nếu chương trình có cột
  tên "ID", còn không thì vẫn là uuid (file cũ của Medicare/Medicaid). File Export cũ của ACA (hai cột "ID"): cột "ID" nào có
  ô uuid mới là uuid hồ sơ, cột "ID" còn lại có dữ liệu là mã member (không đoán theo vị trí: lần thử thật gõ "1" vào cột ID
  đầu của file cũ và bị bỏ dòng). Cột "ID" thừa mà trống thì bỏ qua lặng lẽ.
- Đọc file theo vị trí cột (`uniqueImportHeaders`) thay vì `sheet_to_json` dạng object, để hai cột trùng tên giữ ô riêng.
- Lỗi "Invalid …" nói thêm "Leave it blank to add a new record."; danh sách dòng bị bỏ mở sẵn trong hộp thoại.
- Chữ bảng hiện ở ô trống ("No payment", "No carrier", "No AC status", "No ACA status", "No platform", "No consent",
  "No agent", "No caller", "Unassigned", "No FUB link") và mọi "No <nhãn cột>" được đọc là ô trống. Lựa chọn thật trùng tên
  vẫn thắng; chữ lạ khác vẫn bỏ dòng. Lý do: file thử thật chép "No Payment" từ bảng và bị bỏ dòng.

## 2026-11-07 — DB nghẽn không còn bị hiểu là "không có quyền"; dọn lỗi lặp của upload (đã deploy, đã chạy rollout)

- Lý do: log Vercel tuần 31/10–07/11 cho thấy cả 141 lỗi 403 và 74 lỗi 401 đều nằm trong 2 đợt Supabase nghẽn: tra quyền
  timeout → danh sách quyền rỗng → route trả Forbidden/Unauthorized dù role không đổi.
- `getUserAccessByEmail` trả `unavailable: true` khi DB lỗi (khác với không có tài khoản). Callback `jwt` (`auth.ts`) khi đó
  dùng lại kết quả đọc thành công gần nhất **trên cùng instance**, tối đa 10 phút (`lib/rbac/access-fallback.ts`);
  `invalidateRbacLookups` xoá luôn bộ nhớ này nên đổi role không bị ghi đè. Không có bản cũ thì vẫn rỗng quyền (fail closed)
  nhưng session có `accessUnavailable`, trang `/unauthorized` báo "Portal is busy" thay vì "No Access", và tự chuyển về trang
  đúng khi tải lại sau khi hết nghẽn.
- Route tự tra quyền (`/api/tasks/notifications`, `/read`, `/api/notifications/push/subscribe`, người nhận ở
  `/api/leads/assign`) trả 503 "busy" thay vì 401/400 khi DB lỗi.
- Đăng nhập bằng mật khẩu: DB lỗi khi đọc tài khoản → báo "The portal is busy", **không** ghi `login_attempts` thất bại (trước
  báo sai mật khẩu và tính vào giới hạn 5 lần/15 phút). Đổi `.single()` → `.maybeSingle()` để không có tài khoản ≠ lỗi DB.
- Upload intent mà file không bao giờ lên Storage: quá 1 giờ thì 15 phút mới kiểm lại (trước 15 giây mỗi lần mở chi tiết),
  quá 24 giờ thì đánh dấu failed "The file never finished uploading. Attach it again." (trước kiểm lại mãi; 2 intent kẹt gây
  219 lỗi Storage 400 trong tuần).
- Trình duyệt: đường upload và đường dò xác nhận dùng chung một request `finalize` đang chạy (`upload-attachment.ts`), hết
  cảnh tự đua nhau gây 409 ở `enrollment_attachments` (279 lần / 480 file trong tuần, vô hại nhưng làm bẩn log).
- Rollout `2026-11-07-function-search-path.sql` (11 cảnh báo Advisors, không hàm nào SECURITY DEFINER): đã chạy production 07/11,
  kiểm lại 11/11 hàm đã ghim, Advisors chỉ còn `extension_in_public` (cố ý giữ).

## 2026-11-07 — Chống treo khi Supabase nghẽn: timeout truy vấn + gộp request chuông (đã deploy, đã chạy rollout)

- Thêm timeout để request không chờ tới hết giới hạn của Vercel: đăng nhập và tra quyền 8 giây, kiểm tra rate limit 5 giây,
  ghi `login_attempts` và danh bạ avatar 3 giây, mọi GET của `/api/tasks/notifications` 8 giây (`getSupabaseAdmin(ms)`).
- Hết timeout thì đi theo nhánh lỗi có sẵn: tra quyền lỗi coi như không có quyền trong đúng request đó (không cache), đăng nhập
  báo sai mật khẩu và tính một lần thất bại, avatar về chữ viết tắt. `getUserAccessByEmail` giờ có log lỗi.
- Polling chuông (`mode=summary`) gọi một RPC `get_notification_summary` thay vì 9 request song song. Vẫn lọc task theo quyền
  như cũ. Hàm chưa có trên DB (`PGRST202`) thì tự về đường cũ, nên deploy trước hay chạy SQL trước đều được.
- Rollout `2026-11-07-notification-summary.sql`: đã chạy trên production ngày 07/11, sau khi deploy code.

## 2026-11-06 — Enrollment: Caller / Responsible Enroll sửa được hết (đã deploy)

- `resolveEnrollmentCapabilities` (`lib/enrollment/access.ts`): với hồ sơ mình là Caller hoặc Responsible Enroll, worker
  được thêm `canEditContent` (Client name, FUB, Description), `canReviewQC`, `canAssignPeople`, `canTransferAgent`.
  Lý do: Responsible Enroll báo không sửa được 3 ô trên của hồ sơ không thuộc Agent mình làm Assistant.
- Không đổi: `canArchive` vẫn chỉ chủ record (Agent / Assistant) và Manager. Áp cho cả 4 chương trình, UI và API dùng chung
  hàm này.

## 2026-11-04 — Provider List: Work cũng comment được (đã deploy)

- `loadProviderCollabContext`: ai mở được Provider List (Work hoặc Manage) đều comment, trả lời, reaction được —
  trước chỉ Manage. Sửa / xoá vẫn chỉ comment của chính mình (route + hàm SQL kiểm `author_email`).
- Bỏ dòng "Only Provider List managers can comment." và tham số `write` không còn dùng.

## 2026-11-02 — Provider Finder: gợi ý City / State chỉ lấy từ địa chỉ Valid (đã deploy)

- Ô City của Finder từng gợi ý cả giá trị của dòng gộp nhiều chi nhánh ("Corpus Christi, Cypress, … Sugar Land") —
  4 dòng, đều Invalid (Street "… Locations", ZIP 77***). Gợi ý City / State của Finder giờ chỉ rút từ dòng
  `isProviderAddressUsable`. Bộ lọc của tab List không đổi.
- Finder: ô State đứng trước City; chọn State thì City chỉ gợi ý thành phố của State đó (`citiesByState`), đổi sang
  State không chứa City đang nhập thì City tự xoá. Giao diện Finder đổi theo kiểu tab List (hàng ô 36px, bảng, nhãn
  bảo hiểm cùng màu cột List); "Map all" nằm ở đầu cột Map của bảng.

## 2026-11-02 — Provider List: lưu được dòng có giá trị của cột tuỳ chỉnh đã xoá (đã deploy)

- Lỗi (anh Khang báo): sửa Specialty → "aca_note: unknown column." Form Sửa gửi lại **cả** `custom_values` cũ của dòng,
  trong đó còn khoá `aca_note` của cột tuỳ chỉnh đã xoá → `validateCustomValues` từ chối cả lần lưu. 4 dòng dính.
- `providerFormPayload` giờ chỉ gửi cột tuỳ chỉnh đang sửa được; PATCH vốn đã gộp từng khoá vào giá trị cũ, nên
  không mất dữ liệu cột khác. Khoá cũ vẫn nằm trong DB, không còn chặn lưu.

## 2026-11-01 — Time Off: Approval by = Manager của người nộp; chọn ngày trên lịch (đã deploy)

- Ô **Approval by** không chọn tay nữa: server tự gán `time_off_requests.manager_id` = Manager của người nộp
  (`portal_account.manager_id`, đang hoạt động, không phải chính họ); `body.manager_id` bị bỏ qua. Chưa có Manager
  → để trống, ô ghi "Admin" (người có Time Off Admin vẫn luôn được báo). Ai duyệt **không đổi**: Time Off Admin.
- Dữ liệu trang: `manager_options` (cả danh bạ) → `request_approver` (Manager của người xem hoặc null).
- Modal xin nghỉ: chọn ngày trên lịch nhỏ thay 2 ô date (bấm 1 ngày = đơn 1 ngày, bấm thêm = kéo dài). Lịch chấm màu
  lễ liên bang / ngày nghỉ công ty / đơn đã duyệt / đơn đang chờ của mình, kèm danh sách "Days off this month".
- Trang Time Off từ 6 tab còn 3: **My leave · Approvals · Team**. Approvals có Pending / History (Leave history cũ);
  Team = bảng số dư + nút Monthly accruals / Adjust all (hộp thoại); Company days off quản lý ở khung "Upcoming days
  off" (Add / View all). Link cũ `?tab=balances|accruals|admin` → Team, `history` → Approvals mở sẵn History,
  `company-days` → My leave.

## 2026-11-01 — Notification Alerts gộp vào Account Manager (đã deploy)

- Bỏ key `management.notification_alerts`. Ai có `management.account_manager` là bật/tắt Alerts của từng user:
  cột Alerts ở Account Manager luôn hiện, API `PATCH /api/admin/users/[id]/notification-alerts` đòi Account Manager.
- Key này vào danh sách key đã bỏ (`isAssignablePermissionKey`, như `settings.access`): Role Manager không hiện,
  lưu role không ghi nó — kể cả khi DB còn dòng cũ.
- Lúc đổi chỉ role Admin có Notification Alerts, Admin cũng có Account Manager → không ai đổi quyền.
- Rollout `2026-11-01-notification-alerts-into-account-manager.sql` (giữ local): xoá key khỏi `role_permissions` +
  `permissions`, cập nhật mô tả Account Manager. **Chạy sau khi deploy code** — **đã chạy production 02/11**.

## 2026-11-01 — Lead Management / Provider List: quyền Export và Import riêng (đã deploy)

- Key mới, đứng riêng như `task.export` / `task.import` — Work / Manage không còn mở Export / Import:
  `lead.export`, `lead.import`, `automation.provider_export`, `automation.provider_import`.
- Là quyền **cộng thêm**: chỉ có tác dụng khi đã có Work hoặc Manage của module đó (helper `canExport*/canImport*`
  kiểm cả hai, nên trang lẫn API đều chặn người chỉ có Export/Import). Role Manager khoá ô Export/Import khi hàng ở
  No access, và chọn No access thì gỡ luôn Export/Import.
- Ô tìm kiếm của Role Manager xét cả nhãn lẫn key của Export/Import, quyền "All agents" và key của mọi quyền.
- Lead: Import trước đòi `lead.manage` → nay `lead.import` (nút + API `/api/leads/import`). **Export Leads là tính năng
  mới**: nút Export ở chế độ list, xuất Excel đúng các lead đang hiện với các cột đang hiện (bỏ Tag / Interaction).
- Provider: Export trước đòi Manage → nay `automation.provider_export`; Import trước Work hoặc Manage → nay
  `automation.provider_import`. Import đổ vào đâu vẫn theo Manage: có Manage → vào thẳng list, không → Backlog.
- Role Manager: hai ô Export / Import ở hàng Lead Management và Provider List.
- Rollout `2026-11-01-export-import-permissions.sql` (giữ local): thêm 4 quyền + cấp cho các role đang có quyền cũ
  (lead.manage → lead export/import; provider_manage → provider export/import; provider_finder → provider import).
  **Phải chạy trước khi deploy code** (khoá ngoại) — **đã chạy production 01/11**.

## 2026-10-31 — Role Manager: quyền dạng ma trận "checkbox cộng dồn"; Time Off Admin bao gồm User (đã deploy)

- Tab Permissions của Role Manager thay danh sách checkbox theo nhóm bằng ma trận (`PermissionMatrix`):
  Modules (No access / Work / Manage + Export / Import; hàng **Statement Tool**: tick 1 ô là cấp cả Health Statement + P&C Statement, vẫn lưu 2 key cũ),
  Data Accessibility (Registration / Agent dashboard / Company dashboard, công tắc Own/All agents ở đầu cột), Administration, và "Other" cho key mới
  chưa có chỗ. Chọn Manage thì ô Work hiện "included". Chỉ là cách tick — lưu đúng các key cũ.
- Bố cục ma trận ở `lib/rbac/permission-matrix.ts` (trang role-manager không được nhắc quyền module khác).
- `IMPLIED_PERMISSIONS`: `timeoff.admin` ⊃ `timeoff.user` (canUseTimeOff vốn đã nhận Admin; chỉ role Admin có Time Off).

## 2026-10-31 — Provider List: Manage bao gồm Work (như task.manage / task.work) (đã deploy)

- `IMPLIED_PERMISSIONS`: `automation.provider_manage` ⊃ `automation.provider_finder`. Role Manager khoá ô Provider
  Finder khi tick Manage và không lưu Finder bên cạnh Manage.
- `canManageProviders` chỉ còn đòi Manage (trước: Manage **và** Finder). Mọi cổng "vào Provider List" nhận Finder
  **hoặc** Manage (`canViewProviders` / `PROVIDER_VIEW_PERMISSIONS`): trang, sidebar, trang đích sau đăng nhập, API
  list/[id]/review/finder search, chuông, @mention, Table Configuration.
- Role đang có cả hai (Admin, Restricted Admin, Health Task Manager) không đổi gì; lần lưu role sau sẽ bỏ Finder thừa.
- Role Manager: nhóm riêng **Provider List** (Manage 100, Work 200); `automation.provider_finder` đổi tên
  "Provider Finder" → **"Provider List - Work"**. Rollout `2026-10-31-provider-list-permission-group.sql` (chỉ
  label/group/mô tả của bảng `permissions`, key giữ nguyên) **đã chạy production 31/10**; file giữ local.

## 2026-10-31 — Enrollment: CS xem được hồ sơ thì sửa được trường của hồ sơ (đã deploy)

- `resolveEnrollmentCapabilities` (`lib/enrollment/access.ts`): `canEditFields` của worker = `true` (trước: chỉ agent
  owner/assistant, Caller, Responsible Enroll, người tạo). Lý do: CS báo không điền được cột **ID** của ACA cho hồ sơ
  trong hàng đợi chung. Áp cho mọi chương trình (ACA/Medicare/Medicaid/Other) và cả upload đính kèm (cùng cờ).
- Không đổi: nội dung chính (Client name, FUB, Description), Stage/Reopen, QC, gán người, Archive, chuyển Agent.

## 2026-10-27 — P&C Statement: map cột bằng modal, chỉ mở khi thiếu (đã deploy)

- File thanh toán tự khớp đủ 5/5 cột thì chỉ hiện dòng `✓ 5/5 columns matched` + Edit; thiếu cột thì modal
  **Map columns** tự mở (xem trước file, bấm cột để gán, tự nhảy sang ô còn thiếu, Save khi đủ 5/5).
  Bỏ khối kéo-thả cũ luôn hiện trên trang.
- `inspectPcPaymentWorkbook` trả thêm `preview` (15 dòng dữ liệu đầu, mỗi ô theo `columns`) cho modal.

## 2026-10-27 — Sync Google Sheet chặn dữ liệu rác; dọn bảng backup cũ (code chưa deploy, DB đã chạy)

- **datasync** (`lib/google-sheet.js`): phản hồi không phải `text/csv` giờ làm sync báo lỗi. Trước đây, Sheet bị
  tắt chia sẻ link trả về trang đăng nhập Google (HTTP 200); trang đó bị đọc như CSV rồi thay bảng
  `health_raw_data` / `pc_raw_data` bằng dòng rác.
- **DB** (rollout `2026-10-27-drop-legacy-objects.sql`, đã chạy production 27/10; file giữ local):
  - Đã xoá 2 hàm không dùng (`ai_run_select`, `create_adaptive_test`), 20 bảng `_bk_*`, 3 bảng legacy
    (`health_client_submission`, `pc_month_base_policy`, `role_permissions_lead_timeoff_backup`) và schema
    `access_backup`. CSV của 33 bảng giữ ở máy local.
  - Script khôi phục `2026-10-16-access-restore.sql` vì thế không còn dùng được.
  - Chốt chặn của `2026-08-17-reset-cs-for-golive.sql` trước đây dựa vào `_bk_20260817_tasks`, giờ dừng vô điều kiện.

## 2026-10-26 — Provider: State → City → ZIP là dropdown lọc dây chuyền; sửa bộ lọc City (chưa deploy)

- **Form Add / Edit** (user chốt 26/10: danh sách đầy đủ của Mỹ, chỉ được chọn): State là 50 bang + DC; City chỉ còn
  thành phố của bang đang chọn; ZIP của City đang chọn lên đầu, các ZIP khác của bang vẫn chọn được ở dưới. Đổi
  sang bang khác thì xoá City / ZIP cũ; đổi City thì bỏ ZIP không thuộc City đó (City một ZIP thì điền luôn); chọn
  ZIP khi chưa có City thì điền City theo ZIP (`lib/providers/us-places.ts`). Giá trị cũ không có trong danh sách
  vẫn giữ nguyên cho tới khi chọn lại; tải danh sách hỏng thì quay về ô gõ tay. State đứng trước City trên form.
- Dữ liệu: GeoNames (CC BY 4.0) — tên bưu điện của 40.977 ZIP, cộng thành phố thật mà bưu điện gộp vào tên khác
  (The Woodlands, Live Oak, Farmers Branch…, ZIP gán theo khoảng cách). `scripts/build-us-places.mjs` dựng
  `public/us-places/<BANG>.json`, form chỉ tải bang đang chọn (TX ~54 KB).
- **Bộ lọc City trên List hiện giá trị chọn vào ra 0 dòng**: lựa chọn lấy từ toàn bảng trong khi bảng mặc định chỉ
  hiện địa chỉ Valid, nên City của dòng địa chỉ hỏng ("Corpus Christi, Cypress, … Sugar Land" — một ô ghi nhiều
  thành phố) vẫn hiện. Nay mỗi ô lọc lấy giá trị từ những dòng khớp các bộ lọc KHÁC (`providerFacetOptions`):
  chọn State thì City chỉ còn thành phố của bang đó, lựa chọn nào cũng có kết quả; đổi State thì bỏ City không
  thuộc bang (`keepCitiesInSelectedStates`). Tab Finder vẫn dùng danh sách đầy đủ.

## 2026-10-26 — Provider List: Backlog chờ duyệt cho dòng của người không có Manage (chưa deploy)

- **Luật** (user chốt 26/10): ai xem được Provider List (`automation.provider_finder`) cũng Add / Import được.
  Người có Provider List - Manage thì vào thẳng danh sách như cũ; người không có thì dòng vào **tab Backlog**
  (`provider_directory.pending = true`), Reviewed tắt, Verified by / date để trống. Export vẫn chỉ Manage.
  `lib/providers/access.ts`: `canAddProviders`, `canImportProviders` (nay = xem được bảng), `providerWritesGoLive`,
  `canReviewProviderBacklog`.
- **Dòng chờ duyệt không bao giờ ra ngoài**: trang List, API danh sách, Export và Provider Finder đều lọc
  `pending = false`; test `backlog-readers.test.ts` khoá bốn chỗ đó.
- **Duplicate** (user chốt 26/10: dòng đã có cũng vào Backlog, kèm tag): dòng Import mang ID của một dòng đã có thành
  bản đề xuất (dòng cũ phủ phần trong file, `proposedProviderValues`); dòng mới thì dò trùng — cùng Street + ZIP và cùng
  NPI khi cả hai có NPI, thiếu NPI thì cùng tên (`findProviderDuplicate`, gộp viết tắt St/Ave/Ste…). Dòng trùng lưu
  `duplicate_of`; sửa tên / NPI / địa chỉ của dòng Backlog thì dò lại.
- **Duyệt** (`POST /api/automation/provider-list/[id]/review`, chỉ Manage): Verify = vào danh sách, giữ nguyên id
  (comment / activity đi theo), đóng dấu Verified người duyệt; dòng Duplicate có thêm **Update existing** — chép sang dòng
  cũ những ô dòng gửi lên CÓ giá trị và khác (`providerMergeChanges`; ô trống không xoá dữ liệu cũ, không chép dấu
  Verified), đóng dấu Verified trên dòng cũ, đóng dòng Backlog — và Add as new; **Reject** = archive kèm lý do tuỳ chọn.
  Mọi lượt ghi có điều kiện `pending = true AND archived_at IS NULL`, hai người duyệt cùng lúc thì người sau nhận 409.
- Dòng Backlog chỉ người gửi và người duyệt sửa được; người gửi rút lại được (Withdraw). Ô Reviewed không áp lên dòng
  Backlog — chỉ Verify mới đóng dấu.
- **Chuông, cả hai phía**: `submitted` → mọi người có Manage (một lượt Import = một thông báo, `detail` = số dòng);
  `approved` (`detail` = "merged" khi Update existing, trỏ về dòng cũ) / `rejected` (lý do trong `detail`, vẫn đọc được dù
  dòng đã archive) → người gửi. Activity thêm `submitted`, `approved`, `merged`, `rejected`.
- Rollout `supabase/rollouts/2026-10-26-provider-backlog.sql` (giữ local): cột `pending`, `duplicate_of`, index,
  nới CHECK của `provider_activity` và `provider_notifications`.
- Review bổ sung rollout `supabase/rollouts/2026-10-26-provider-backlog-atomic-merge.sql` (chưa áp dụng):
  Update existing khoá và kiểm phiên bản cả dòng gửi lẫn dòng cũ, rồi cập nhật/đóng Backlog trong một transaction.
  Form từ chối ghi nếu dòng đổi trạng thái giữa lúc mở và lúc lưu; preview gộp dùng các giá trị đang nhập.
- Backlog và tập khoá dò trùng đọc theo trang thay vì dừng ở 2.000/10.000 dòng; nhập Backlog theo lô 100 dòng để
  không gọi database tuần tự hàng nghìn lần. Tab Comments/Activity xác thực và đọc provider song song, chỉ tải
  danh sách @mention sau khi comment hiện và không tải lại Activity mỗi lần đổi tab.
- Kèm theo: form provider hiện Opened by / Created date / Verified by / Verified date dạng ô chỉ-đọc có avatar + tên (bỏ
  Last updated — đã có ở Activity); cột Opened by / Updated by của bảng hiện tên thay vì email.
- **Reviewed = Verified** (user chốt 26/10: chỉ đổi tên): cột `needs_review` đổi nhãn "Reviewed" → "Verified" (rollout
  `2026-10-26-provider-verified-label.sql`, chỉ đổi khi nhãn còn là "Reviewed"), nhãn trên dialog cũng vậy; cách hoạt
  động giữ nguyên. File Excel cũ có cột "Reviewed" vẫn nhập được (alias `reviewed`).

## 2026-10-26 — Enrollment ACA: tiêu đề cột Apply number kèm tổng (chưa deploy)

- Tiêu đề hiện "APPLY NUMBER (597)": tổng các dòng ĐANG HIỆN — theo bộ lọc, năm, ô tìm kiếm — như tổng có lọc trong
  Excel (user chốt 26/10). Chỉ cột tự tạo key `apply_number` (`HEADER_TOTAL_COLUMN_KEYS`,
  `lib/enrollment/column-totals.ts`); ô trống hoặc không phải số bị bỏ qua. Cột tự rộng thêm để số không bị cắt.

## 2026-10-25 — Provider: Verified by / Verified date thôi là ô gõ tay (chưa deploy)

- **Luật** (user chốt 25/10): người soát là một người thật, không phải chữ ai cũng gõ được. Form Thêm/Sửa chỉ HIỆN
  hai ô này (Verified by kèm chữ viết tắt); hệ thống điền khi bật Reviewed — tên người bật và ngày hôm đó, như trước.
  Giữ tên cột cũ; không đổi sang Updated By/Updated Date.
- Vì không gõ lại được, **bỏ tick Reviewed trả hai ô về như trước khi tick** (`providerFieldPatch`, `unreviewed`):
  form Sửa về giá trị đang lưu (vẫn không xoá người soát cũ từ Sheet), form Thêm về trống — dòng mới bỏ tick là chưa
  ai soát. API Thêm/Sửa tự đóng dấu theo ngày Việt Nam khi chuyển sang Reviewed và bỏ qua dấu do client tự gửi;
  bỏ Reviewed hoặc chỉ sửa ô khác thì giữ dấu đã lưu. Import vẫn để máy chủ đóng dấu như cũ. Form xem trước, API và
  Import dùng chung một múi giờ (`PROVIDER_STAMP_TIME_ZONE` = Asia/Ho_Chi_Minh), nên ngày hiện trên form là ngày được lưu.
- Ô nhiều lựa chọn của form (Specialty, ACA/Medicare plans) mở menu qua `useAnchoredMenu` vẽ ra `document.body`:
  trước đây menu nằm trong vùng cuộn của dialog nên ô sát đáy bị footer cắt mất nửa danh sách.

## 2026-10-25 — Provider List: Comments + Activity trong dialog provider, @mention báo lên chuông (chưa deploy)

- **Review 25/10**: Comments, Activity và danh sách @mention tải độc lập; Activity nạp nền khi mở dialog.
  Snapshot reaction chỉ đọc các comment của trang hiện tại. "Load older" lấy cursor từ trang truy vấn trước khi
  kéo comment gốc của reply vào, tránh bỏ qua các comment nằm giữa. Link từ chuông bỏ tham số bằng History API để
  không tải lại cả Provider List. Đổi tab giữ nguyên bản nháp comment đang gõ. Import dừng trước khi ghi nếu không
  đọc được snapshot phục vụ Activity.
  Chuông chỉ bỏ qua lỗi *thiếu bảng* của module phụ; lỗi truy vấn thật được báo ra.
- **Luật** (user chốt 25/10): comment như Enrollment (trả lời, sửa/xoá, lịch sử sửa, reaction, @mention) nhưng
  **không có đính kèm**. Ai xem được Provider List (`automation.provider_finder`) thì đọc được; **chỉ tầng Manage**
  (`canManageProviders`) được viết, trả lời, reaction; sửa/xoá chỉ comment của chính mình. Kiểm ở API
  (`loadProviderCollabContext`, `write: true`) và lại trong RPC.
- **Activity** ghi chi tiết từng ô: thêm provider (`created`, cả dòng nhập từ import), sửa (`field_changed`, meta
  `changes: [{key, from, to}]` — so bản đã lưu trước/sau, không so thân request), xoá address (`archived`), và
  comment thêm/sửa/xoá. Sửa tay, sửa ô trên bảng và import đều ghi; import ghi `source: "import"`. Lịch sử bắt đầu
  từ lúc deploy. Nhãn cột tra lúc hiển thị (`lib/providers/activity.ts`).
- **@mention → chuông**: bảng mới `provider_notifications` (chỉ loại `mentioned`) là nguồn thứ tư của chuông: đếm
  chưa đọc, trang danh sách, "đã đọc tất cả", phân trang `provider:<id>`, push. Chỉ báo người xem được Provider List,
  không báo chính người viết; sửa comment chỉ báo người được tag mới. Bấm thông báo mở
  `/tasks/providers?provider=<id>`. Reaction không gửi thông báo.
- **UI**: dialog provider chia hai cột như drawer Enrollment (form | Comments · Activity). `CommentThread` thêm
  `attachmentsEnabled` và `canComment` (mặc định như cũ, Task/Enrollment không đổi). Realtime qua kênh
  `provider-<id>`.
- **Rollout** `supabase/rollouts/2026-10-25-provider-comments-activity.sql` (5 bảng + 5 RPC) **đã chạy production
  25/10** (xem `supabase/APPLIED.md`); đã thử đủ 5 RPC trong transaction rollback, không để lại dòng nào.

## 2026-10-25 — Tạo Task nhanh hơn: các lượt đọc DB độc lập chạy song song (chưa deploy)

- **Vấn đề**: `POST /api/tasks` gọi khoảng 15–20 lượt đọc/ghi Supabase nối đuôi nhau; ở local (VN → Sydney, mỗi
  lượt 0,3 giây tới vài giây) tạo một task mất ~6,6 giây (`checks` ~3,8 s, `side_effects` 1,8 s, `assignees` 0,46 s).
- **Đổi** (không đổi kết quả, thông báo hay thứ tự lỗi trả về):
  - Context kiểm cột Config và bảng SLA rules bắt đầu đọc ngay sau khi có body; vị trí cuối cột bắt đầu ngay khi
    biết status; hai lượt kiểm phạm vi Agent chạy cùng lúc. Chỗ dùng vẫn `await` đúng vị trí cũ (`startEarly`).
  - Kiểm "assignee có được gán không" chỉ lấy email (join `user_roles` trong một lượt), bỏ phần dựng nhãn vai trò
    vốn chỉ cho ô chọn người — `findIneligibleTaskAssigneeEmail`, `fetchEligibleTaskAssigneeEmails`. So trên dữ liệu
    thật: cùng 47 email.
  - Thông báo `backlog_attention` dùng lại danh sách phụ tá + quản lý đã đọc cho `task_created` thay vì đọc lại lần
    hai, lần lượt.
  - Đọc lại assignee để trả về chạy song song với rotation/thông báo. Rotation và dòng thông báo vẫn ghi trong
    request như trước.
  - Thêm số đo `checks` (từ sau body tới trước lượt ghi) vào dòng `[perf:tasks-create]`.

## 2026-10-25 — Form tạo Task: Agent/Assistant tự điền ô Agent, Assignee để trống (chưa deploy)

- **Lỗi**: với người không phải quản lý, danh sách Agent của form chỉ gồm các Agent mà họ làm Assistant — KHÔNG
  gồm chính họ — nên một Agent không chọn được mình (ô Agent trống, API từ chối vì thiếu Agent trong phạm vi); còn ô
  Assignee khoá ở "Assigned to you", một nhánh tự-giao mà API không còn dùng. Người dùng thấy như bị ngược.
- **Luật mới** (user chốt 25/10, `lib/tasks/new-task-agent.ts`): Agent → ô Agent tự là chính mình (khoá; nếu họ
  cũng là Assistant của Agent khác thì chọn thêm được các Agent đó). Assistant của 1 Agent → tự điền Agent đó và
  khoá; của nhiều Agent → phải chọn (Create báo thiếu Agent). Assignee mặc định trống, chọn được bất kỳ ai làm
  task; để trống thì task vào Backlog như trước. Quản lý giữ nguyên. API không đổi (vốn đã đúng luật này).

## 2026-10-24 — Đưa upload đính kèm 50 MiB lên production (merge `dev/attachment-50mb-rebuild` vào `main`)

- Gộp 10 commit của nhánh: luồng upload thẳng lên Supabase Storage (TUS `/upload/resumable/sign`, intent +
  recovery khi mở task/hồ sơ, xác nhận không treo trong Next.js), Agent theo cờ Required, chọn Stage khi tạo
  Enrollment. Các entry "chưa triển khai production" bên dưới nay đã lên production.
- Trước deploy: bảng `attachment_upload_intents` đã có, bucket `task-attachments` 52,428,800 byte, không còn intent
  treo; typecheck, 1.876 test, lint (0 lỗi), build đều qua. Route vẫn nhận multipart cũ cho tab mở trước deploy.
- **Sau deploy phải kiểm lại bucket 50 MiB**: code mới không tự sửa bucket, còn instance `main` cũ có thể đã hạ về
  4 MiB — khi đó mọi upload (kể cả multipart) báo "not configured for 50MB" cho tới khi đặt lại.

## 2026-10-24 — Rà soát upload 50 MiB trước khi test

- Signed TUS gửi thêm public Supabase API key đúng ví dụ chính thức; token `x-signature` vẫn giới hạn quyền theo object. Nếu trình duyệt không đọc được bộ nhớ URL resume, upload mới vẫn chạy thay vì dừng ngay.
- Khi xác minh 512 byte đầu của file, dừng fetch ngay sau khi đủ dữ liệu; không chờ `reader.cancel()` trên stream đã được Next.js tee vì có thể treo finalize. Cập nhật tài liệu rollout theo trạng thái migration/bucket đã ghi trong `supabase/APPLIED.md`.
- Trong lúc file vẫn truyền đều, không gọi finalize kiểm Storage mỗi 10 giây; chỉ kiểm khi đã gửi hết bytes, TUS kết thúc, hoặc tiến độ đứng 30 giây. Vẫn giữ phục hồi khi promise TUS bị treo.
- Chỉ gia hạn timeout upload khi số byte thực sự tăng; TUS báo lặp cùng offset trong lúc retry sẽ không giữ giao diện `Uploading` vô hạn.
- Mỗi lượt cấp token kiểm lại giới hạn bucket; một instance đã kiểm thành công không tiếp tục cấp token sai nếu deployment cũ hạ bucket xuống 4 MiB sau đó.

## 2026-10-24 — Enrollment: chọn Stage ngay khi tạo hồ sơ

- Stage đầu tiên theo thứ tự cấu hình vẫn được điền sẵn, nhưng form tạo cho chọn bất kỳ Stage đang hoạt động của đúng chương trình. Gửi Stage đã chọn vào API; API sẵn có kiểm đúng option/program và xử lý `closed_at`/QC theo Stage đó.
- Nếu Stage được chọn bị archive lúc form đang mở, form bắt chọn lại thay vì âm thầm trở về Stage đầu tiên khi gửi.

## 2026-10-24 — Task: Agent theo cờ Required trong Table Configuration

- Bỏ điều kiện Agent bắt buộc ghi cứng trong API tạo Task. Form đã bỏ dấu `*` khi cấu hình `required=false`, nhưng API vẫn trả `Agent is required.`; nay API dùng cùng `table_column.required` để quyết định. Manager tạo Task không có Agent được; quyền tạo Task của worker vẫn cần scope Agent như trước.
- Form tạo/sửa có lựa chọn `Unassigned` khi Agent không Required — **chỉ quản lý thấy**; API sửa Task trả 403 "Only a manager can leave Agent empty." nếu người không phải quản lý xoá Agent (tránh tự rơi khỏi hàng đợi theo Agent của mình). Khi sửa Task, Agent rỗng được lưu `null`; nếu bật Required, bộ kiểm Table Configuration vẫn từ chối trước khi ghi DB.

## 2026-10-24 — Nhánh dev 50 MiB: rà lại sau rebase, chưa triển khai production

- Rebase `dev/attachment-50mb-rebuild` lên `main` `ef2a302`, giữ phần thông báo Enrollment và nhận diện tab cũ.
- Storage từ chối upload chắc chắn (ví dụ 413) thì đánh dấu intent thất bại, tránh comment cứ hiện đang upload sau reload. Không đánh dấu lỗi mạng chưa rõ đã commit hay chưa.
- Retry cùng request ID kiểm tra intent và file/path/kích thước của attachment đã lưu; không trả nhầm file hoặc phục hồi attachment đã xoá. Khi metadata đã có nhưng intent còn treo, đánh dấu hoàn tất.
- Luồng khôi phục attachment Enrollment gửi thông báo cho Assistant và người ở cột Person theo luật watcher mới trên `main`.
- Chờ xác nhận TUS theo 15 phút không có tiến độ, để upload 50 MiB chậm nhưng vẫn chạy không bị timeout theo tổng thời gian.

## 2026-10-24 — Tab cũ tự biết có bản mới + 3 lỗ hổng thông báo

- **Tab cũ sau deploy** (nguyên nhân sự cố upload 22/10: tab mở trước rollback vẫn chạy code cũ):
  `next.config.ts` lấy `VERCEL_DEPLOYMENT_ID` (dự phòng commit SHA) làm `deploymentId` → lần chuyển trang kế
  tiếp của tab cũ thành tải lại cả trang; đồng thời nướng vào `NEXT_PUBLIC_APP_VERSION`. `GET /api/app-version`
  trả id của bản đang chạy; `NewVersionBanner` (layout authed) hỏi mỗi 5 phút và mỗi khi tab được mở lại, khác
  id thì hiện thanh "A new version… Reload". Không tự reload (giữ comment đang gõ). Local không có id → tắt.
- **Enrollment: Assistant của Agent** nhận mọi thông báo mà Owner (Agent/Caller/Responsible) nhận — đổi stage,
  QC, reopen, đã duyệt QC, comment, file đính kèm, sắp/quá hạn, QC treo — như Task CS. Lúc tạo hồ sơ Assistant
  nhận "Hồ sơ mới" (không phải "Được giao").
- **Enrollment: người trong cột Person tự tạo** (Follow up, Monitor, Caller của Medicare…, cột chưa archive
  của đúng chương trình) cũng nhận như Owner; được chọn vào cột (lúc tạo hoặc lúc sửa) → "Được giao", detail
  "Picked as <tên cột>". Module `lib/enrollment/watchers.ts`; mọi dòng vẫn qua kiểm quyền xem hồ sơ.
  Cron Due/QC treo: thêm `program,custom_values` vào select; bỏ bước tự kiểm Owner/Quản lý trùng lặp (để hồ sơ
  chỉ có người Follow up vẫn được báo).
- **Time off**: duyệt / từ chối → báo người nộp ("duyệt/từ chối đơn xin nghỉ của bạn", có tiếng như thông báo
  trực tiếp); người nộp huỷ → báo những người đã nhận đơn (manager được chọn + Time Off Admin). Trước đây ba
  loại này có trong CHECK constraint nhưng không chỗ nào ghi. Link: người nộp → My leave, đơn huỷ → History.
- Dọn: xoá 10 thông báo `TEST #` của bao.vo (19/10) trên production.

## 2026-10-22 — ROLLBACK: bỏ upload đính kèm 50MB, về luồng multipart 4MB như trước

- User yêu cầu ("lỗi quá"). Gỡ code của ee8065e, 9bcabcf, c0c2d52, 6485325 và 2676326 (push lúc 00:19, giữa
  lúc đang rollback) — ba entry đính kèm ngay dưới
  (50MB, PUT treo, khôi phục ảnh) KHÔNG còn hiệu lực. Các file đính kèm của Task/Enrollment/Leads về đúng bản
  d833990: upload multipart qua route, tối đa 4MB/tệp (giới hạn body 4.5MB của Vercel).
- **Giữ nguyên DB**: rollout `2026-10-21-attachment-limits-atomic.sql` đã chạy production nên `schema.sql`,
  `APPLIED.md`, file rollout giữ như cũ. Code cũ vẫn khớp: `create_task_attachment_atomic` cùng tham số và kiểu
  trả về, chỉ thêm khoá + kiểm 50 tệp / 250MB (đúng trần app vẫn dùng); `create_lead_attachment_atomic` không
  được code cũ gọi tới.
- Bucket `task-attachments` đang 50MB; code cũ tự đặt lại 4MB ở lần upload đầu của mỗi instance
  (`configureTaskBucket`). File >4MB đã lên trong lúc chạy bản 50MB vẫn xem/tải bình thường (signed URL).
- Giữ phần P&C Statement (a8f2852).

## 2026-10-22 — Nhánh dev: xây lại upload 50 MiB, chưa triển khai production

- Đổi upload thẳng lên Supabase từ PUT một lần sang TUS 6 MiB/chunk, có retry/resume, dành cho Task, Lead và Enrollment. File không đi qua giới hạn body 4.5 MB của Vercel.
- Trước khi cấp token, server lưu `attachment_upload_intents` gồm đúng record, comment, người gửi, đường dẫn và request ID. `finalize` bắt buộc khớp intent; mỗi lần đọc detail có thể tự hoàn tất object đã vào Storage bằng service role, kể cả tab cũ đã tắt hoặc người khác mở trang. Intent và metadata đều idempotent.
- Không còn cập nhật cấu hình bucket trong request. Bucket phải được cấu hình trong rollout riêng để phiên bản cũ không hạ trần 50 MiB về 4 MiB khi còn chạy song song.
- Không tự xoá comment chỉ có file sau lỗi upload không chắc chắn. Detail hiển thị upload chưa hoàn tất để người dùng không nhầm ảnh blob tạm với file đã lưu.
- Preview hiển thị phần trăm bytes đã chuyển; khi đủ bytes nhưng chưa ghi DB, hiện "Confirming the attachment" thay vì báo đang upload mãi.
- Migration mới chỉ nằm trong nhánh; xem `docs/attachment-50mb-rebuild.md` để chạy staging, kiểm tra thực tế và thứ tự rollout.

## 2026-10-22 — PUT Storage treo sau khi đã lưu file

- Production ghi nhận file đã vào Storage nhưng promise `uploadToSignedUrl` của trình duyệt không hoàn tất,
  nên bước `finalize` không chạy và comment cứ hiện "Uploading attachment". Trình duyệt giờ chủ động hỏi
  server theo chu kỳ xem object đã có chưa; khi có, server kiểm tra và ghi attachment bằng request ID cố định,
  ngay cả khi promise PUT vẫn treo. Nếu PUT báo lỗi trước khi Storage ghi xong, chờ thêm 30 giây để xác nhận
  thay vì xoá comment ngay. Chu kỳ và thời gian chờ được giới hạn; request xác nhận cũng có timeout.

## 2026-10-22 — Khôi phục ảnh đính kèm khi PUT đã thành công nhưng trình duyệt mất phản hồi

- Sau khi tải thẳng lên Storage, ảnh chỉ hiện bằng blob URL tạm nếu bước `finalize` chưa ghi dòng
  `task_attachments`; tải lại trang làm ảnh biến mất. Production có các object mới trong Storage nhưng không
  có dòng đính kèm tương ứng. Khi Storage báo lỗi mạng sau PUT, trình duyệt giờ vẫn gọi `finalize` để server
  kiểm tra object thực tế. Lỗi tạm ở `finalize` được thử lại với cùng request ID để không tạo dòng trùng.
- Lưu yêu cầu xác nhận đang chờ trong `sessionStorage`; khi mở lại task/comment, thử xác nhận file đã lên rồi
  tải lại danh sách comment. Nếu Storage từ chối chắc chắn vì quá dung lượng thì bỏ yêu cầu chờ.
- Preview trong comment hiện rõ trạng thái đang tải và nhắc giữ tab mở cho tới khi hoàn tất, tránh nhầm ảnh
  tạm trên trình duyệt với ảnh đã được lưu.

## 2026-10-21 — P&C Statement: kéo 5 cột của file vào 5 input (đã deploy 2026-10-21)

- **Lỗi**: "Could not detect column: Commission Paid to TWFG" — file payment mới đổi tiêu đề thành "Ag Comm".
  Parser bắt buộc đủ 12 cột theo đúng tên, nhưng chỉ dùng 5: Insured, Policy No, Policy Exp, Commissionable
  Premium, Carrier Rate (Tran/Prod Comm chỉ để nhận dòng). Bỏ hết yêu cầu thừa; dòng dữ liệu = có Insured
  (không phải dòng tổng/chân trang) và có Premium là số hoặc có Policy No.
- **Map cột lúc nhập file** (user chốt 21/10): chọn file → `POST /api/automation/pc-statement/inspect` đọc
  bố cục (dòng tiêu đề, tiêu đề 2 dòng, ô gộp — "Ag Comm" ở P gộp sang Q nơi có số) → liệt kê cột có dữ liệu
  kèm 3 giá trị mẫu, tự điền 5 input theo tên tiêu đề. Người dùng kéo cột vào input (hoặc bấm input rồi bấm
  cột); mỗi cột chỉ cho một input. Đủ 5/5 mới chạy review / Run Report / Create Excel; mapping gửi kèm form
  field `mappings` (mảng theo thứ tự file). Không gửi mapping thì đoán theo tiêu đề, thiếu input → 422
  `mapping_required`. Mapping được nhớ trong trình duyệt theo bộ tiêu đề của file.
- **Cột tên công ty** không còn ghi cứng cột C: lấy cột của dòng một-ô đứng ngay trên các dòng payment.
- **Cảnh báo** (Statement Summary): Carrier Rate > 100% (file ghi 15 thay vì 0.15 → tiền ×100 và mọi dòng
  thành Fee); không có dòng producer "(TWFG)"/"(DP)" (chia 80%/75% để trống); không thấy dòng công ty.
- Kiểm trên file thật ProducerCommissionDetailClosed.xlsx: 56 dòng, tổng premium 54,686.79 = dòng Grand Total
  của file, 7 công ty, agency TWFG, không cảnh báo. Phần tính report/reconcile không đổi.

## 2026-10-21 — File đính kèm tối đa 50MB: trình duyệt tải thẳng lên Supabase Storage

- **Vì sao**: Medicaid cần đính kèm application scan lớn. Trần cũ 4MB/tệp vì tệp đi xuyên API route và Vercel
  chặn mọi request body > 4.5MB (không nâng được; Vercel khuyên upload thẳng từ trình duyệt). User chốt 50MB.
- **Luồng mới** (Task CS, Enrollment, Leads — cùng endpoint POST `.../attachments`, body JSON):
  1. `prepare`: kiểm quyền y như cũ + đuôi tệp + dung lượng khai báo + trần số lượng/tổng → cấp token upload
     một lần (`createSignedUploadUrl`, 2 giờ, không ghi đè) cho đường dẫn DO ROUTE dựng:
     `<tasks|enrollment|leads>/<id>/<client_request_id>-<tên>`.
  2. Trình duyệt PUT tệp thẳng lên Storage (`uploadToSignedUrl`, anon key, content-type theo đuôi).
  3. `finalize`: kiểm quyền lại, dựng lại đúng đường dẫn, đọc dung lượng + loại Storage ghi nhận (`info`),
     đọc 512 byte đầu (Range) để kiểm chữ ký tệp như cũ; sai thì xoá object. Đạt mới ghi dòng đính kèm,
     thông báo, realtime như trước. Dung lượng ghi DB lấy từ Storage, không tin số trình duyệt gửi.
- **Gửi lại / trùng**: đường dẫn suy từ `client_request_id` nên retry dùng lại đúng object + khoá unique cũ;
  `prepare` lần hai cho object đã có thì trả `already_uploaded` (Storage từ chối ký đường dẫn đã tồn tại) →
  bỏ qua PUT, đi thẳng `finalize`. Nhánh trùng khoá (23505) của luồng mới KHÔNG xoá object (bản thắng trỏ
  cùng object). Task: khi kiểm trần tổng không đếm lại chính dòng của request đang gửi lại.
- **Bucket** `task-attachments`: `fileSizeLimit` theo `TASK_ATTACHMENT_MAX_BYTES` = 50MB (`configureTaskBucket`
  tự cập nhật). Không được vượt "Global file size limit" của project. Supabase vẫn tự chặn > 50MB (413) và
  content-type ngoài danh sách. Đã thử thật trên Storage 21/10: PDF 20MB lên được, 51MB bị 413, `text/html`
  bị chặn, PDF giả bị finalize xoá.
- **Tương thích**: multipart cũ vẫn nhận (tab mở trước khi deploy), vẫn bị Vercel giới hạn 4.5MB.
  Mỗi bình luận vẫn tối đa 50 tệp / 250MB tổng (= 5 tệp 50MB). Chưa có cron dọn object mồ côi
  (upload xong nhưng không finalize) — để sau.
- **Vá trước deploy**: Task/Lead kiểm trần số lượng và tổng bên trong RPC có khóa dòng cha,
  tránh hai lượt finalize song song cùng vượt giới hạn. Khi DB/transport trả lỗi chưa rõ đã commit hay chưa,
  giữ object direct upload để retry theo cùng request id; chỉ xoá khi RPC từ chối dứt khoát. Rollout
  `2026-10-21-attachment-limits-atomic.sql` đã chạy trên production trước code, thử giới hạn trong
  transaction rollback và xác nhận không còn dòng thử. Signed upload đúng 50 MiB đã được thử trên
  Storage production: `info.size = 52.428.800` byte; object thử đã xoá.
- Nút Attach file riêng lẻ giữ lại `File` và request id khi thất bại, hiện nút Retry upload để hoàn tất
  object đã tải lên mà không bắt người dùng chọn lại và gửi lại 50 MiB.

## 2026-10-21 — Comment: Enter khi đang @mention bằng bộ gõ tiếng Việt chỉ chọn người, không gửi (đã deploy 2026-10-21)

- Lỗi user báo: gõ `@bao` bằng Telex rồi Enter → chèn người đầu danh sách + chữ "bao" dính sau, và comment
  bị gửi luôn. Nguyên nhân: phím Enter dùng để chốt chữ của bộ gõ (IME composition) bị ô comment xử lý như
  Enter chọn mention; bộ gõ chốt chữ sau đó rồi phát thêm một Enter thường → gửi.
- Sửa: ô viết comment và ô sửa comment bỏ qua mọi keydown thuộc composition (`isComposing` hoặc keyCode
  229 cho Safari). Enter khi danh sách mention đang mở chỉ chọn người; Enter tiếp theo mới gửi.

## 2026-10-21 — List mặc định xếp theo Created date mới nhất trước (đã deploy 2026-10-21)

- User chốt 21/10: **mọi list** mở ra là xếp theo Created date giảm dần, mũi tên hiện trên cột Created date.
  Bấm tiêu đề cột vẫn đổi cách xếp như cũ.
  - **Enrollment** (ACA/Medicare/Medicaid/Other Service): trước xếp theo "attention" (Complete chưa tick,
    thiếu Responsible/Caller/Due lên đầu). Bỏ hẳn khoá sort `attention` (không còn đường nào chọn tới);
    bộ lọc "Needs attention" giữ nguyên. Created date so bằng số thời gian, không so chuỗi ISO.
  - **Task CS — List**: trước xếp theo mức ưu tiên SLA (`rankTasks` / `rankTasksForManager`). **Board
    (Kanban) giữ** xếp theo SLA.
  - **Leads**: server vốn đã trả theo `created_at` giảm dần; nay đặt sort mặc định rõ ràng trên client để
    giữ đúng thứ tự khi có lead mới/cập nhật realtime và hiện mũi tên trên cột.

## 2026-10-21 — Enrollment: mọi cột Person tuỳ chỉnh đều cho người được chọn xem hồ sơ (đã deploy 2026-10-21)

- **Trước**: Agent/Assistant (bị giới hạn phạm vi) chỉ xem được hồ sơ ngoài agent mình phụ trách khi là
  Opened by / Caller / Responsible, hoặc là cột tuỳ chỉnh `monitor` ghi cứng trong code
  (`VIEWER_PERSON_FIELD_KEYS`). Cột Person tuỳ chỉnh khác thì không cho xem, ví dụ Caller của Medicare
  (`caller_2`, 50 hồ sơ) và Follow up.
- **Sau** (user chốt 21/10): mọi cột **Person tuỳ chỉnh, chưa archive** của ACA/Medicare/Medicaid/Other
  Service có email của mình → mình xem được hồ sơ. Đọc danh sách cột từ `table_column` (`fetchViewerPersonColumns`)
  trong mỗi request, nên tạo/archive cột ở /config là có hiệu lực ngay, không sửa code. Cột hệ thống giữ luật
  cũ (Agent theo agent/assistant; Last Updated by không cho xem vì không phải người được giao).
- So theo cặp (chương trình, key): `follow_up` đang dùng ở Medicare nhưng đã archive ở ACA, nên giá trị cũ
  bên ACA không cho xem. Bộ lọc danh sách thêm `and(program.eq.<p>,custom_values->>key.eq."email")`
  mỗi cột; key chỉ nhận `a-z0-9_`. Áp dụng cho danh sách, chi tiết, export, Overview, chuông thông báo và
  push (lọc nội dung theo quyền xem). Không đổi ai **nhận** thông báo. Đọc cột lỗi thì báo lỗi, không mở
  rộng quyền. Không cần rollout.

## 2026-10-21 — Health Other Service Enrollment (chương trình thứ tư; rollout đã chạy production, code đã deploy 2026-10-21)

- **Chương trình mới `other_service`** ("Health Other Service Enrollment", số hồ sơ `OTH-1`…, menu Task
  Management, quyền task.* như ACA). Dùng chung toàn bộ backend với ACA như Medicaid đã làm; chỉ khác data
  schema. User chốt 21/10: bỏ Carrier, PCP 2025/2026, Platform, Consent, Payment status, ACA status
  (`INAPPLICABLE_FIELDS_BY_PROGRAM` + constraint `enrollment_records_other_service_fields_check`) và hai
  cột tuỳ chỉnh Household/Apply number; GIỮ Caller.
- **Stage đơn giản**: Need quote (mặc định) / In progress / Enrolled / Cancelled; Enrolled + Cancelled
  kết thúc và bật Complete (như stage kết thúc của ACA); key stage (bắn thông báo) = Enrolled, Cancelled.
- **Cột**: copy từ bảng ACA đang chạy — 14 cột hệ thống + 4 cột tuỳ chỉnh Year (kèm option),
  Broker Effective Date, Follow up, ID.
- **Overview**: Other Service tính stage chặn theo `is_terminal` như ACA, không có mục "thiếu thông tin"
  (không còn cột Carrier/PCP/…); nhãn Overview theo đúng chương trình (trước đây non-ACA đều ghi
  "Medicare"). Bảng /config: Other Service nằm trong nhóm Health (Lead Management lùi một vị trí).
- **Rollout** `2026-10-21-other-service-enrollment.sql` (một transaction, idempotent; rollback kèm theo):
  4 program check, 3 scope check, `is_table_scope`, sequence + nhánh trigger OTH, seed stage/cột. Phải chạy
  TRƯỚC khi deploy code. `schema.sql` cập nhật theo.

## 2026-10-20 — Enrollment Medicare: bộ lọc Caller (đã deploy 2026-10-20)

- Medicare không có Caller hệ thống (`caller_email` không áp dụng; cột hệ thống đã archive) nên ô lọc
  Caller bị ẩn. Admin đã thêm cột Person tuỳ chỉnh "Caller" (`caller_2`). Chương trình nào không có Caller
  hệ thống mà có cột Person tuỳ chỉnh chứa chữ "caller" (dò như cột Year) thì ô lọc Caller hiện và lọc
  theo `custom_values` của cột đó (tìm trong mọi cột của chương trình, không theo layout người xem). ACA
  vẫn lọc `caller_email` như cũ. So email không phân biệt hoa thường. Production: 50 hồ sơ Medicare có
  `caller_2`, đều khớp email tài khoản.

## 2026-10-20 — Provider Finder: lỗi 405 trên production (đã deploy 2026-10-20)

- **Nguyên nhân** (từ 07e098a, 18/09): commit đó đổi CẢ proxy Apps Script (ContentService → HtmlService,
  trả 200 thẳng) LẪN client (tự theo redirect và gửi lại POST). Bản proxy mới chỉ được deploy ở URL trong
  `.env.local`; URL trên Vercel vẫn trỏ bản cũ trả ContentService → Google redirect sang
  `script.googleusercontent.com/macros/echo` → client gửi lại POST → 405. Production hỏng từ ~18/09, ít
  người dùng nên không ai thấy (7 ngày chỉ 4 lượt, đều 502 ngày 20/10).
- **Sửa** `postAppsScriptMaps`: redirect tới `/macros/echo` (hoặc 303) thì đi theo bằng GET (kết quả
  doPost đã có sẵn ở đó); hop khác của Google (`/macros/u/0/s/…/exec`) vẫn gửi lại POST. Chạy được với
  cả proxy cũ lẫn mới (cùng hợp đồng `results`/`origin`). Thêm `maps-service.test.ts`.

## 2026-10-19 — Chuông thông báo: số chưa đọc luôn về được 0 (đã deploy 2026-10-19)

- **Lỗi**: danh sách chỉ lấy 30 thông báo mới nhất nhưng số "unread" đếm mọi thông báo chưa đọc trong
  DB → thông báo chưa đọc cũ hơn top 30 không bao giờ hiện để bấm, số không về 0 (trừ "Mark all
  read"). Production 19/10: 25/43 người bị (Khang 3.614 cái ẩn, Kay 3.138, Charlotte 1.449…).
- **Mốc `UNREAD_SINCE` = 2026-10-19T00:00:00Z** (`lib/notifications/unread-cutoff.ts`, user chốt "fix từ
  hôm nay"): thông báo trước mốc coi như đã đọc — không vào số unread (cả `mode=summary`), không vào
  tab Unread, trả về `is_read: true`, cũng không tính vào `unreadAssignedTaskIds`. DB không đổi; bỏ/dời
  mốc là các thông báo cũ quay lại.
- **API `GET /api/tasks/notifications`**: `filter=unread` (chỉ cái còn tính là chưa đọc), phân trang
  `before=<created_at>&skip=<id đã hiện tại đúng mốc đó>` (cron chèn nhiều dòng cùng một thời điểm —
  `lte` + `skip` để mép trang không làm rơi dòng), trả thêm `hasMore`. Đã chạy thử bộ lọc trên production
  (đọc): 7 trang liền, không trùng dòng.
- **Chuông**: tab Unread (mặc định, kèm số) / All, nút "Load older" cuối danh sách; đánh dấu đã đọc cập
  nhật mọi danh sách đang hiện.
- **Tốc độ / đúng trạng thái** (sau phản biện của agent thứ hai): tab Unread là nguồn chính — nạp lúc mở
  trang, realtime/poll làm mới, toast lấy từ đây (chỉ dòng mới hơn mốc trước, để đọc bớt đầu danh sách
  không làm bật toast cho dòng cũ); All chỉ nạp khi mở tab đó. Mở chuông hiện ngay dữ liệu có sẵn, chỉ
  gọi 1 request cho tab đang mở khi dữ liệu cũ hơn 60 giây. API trả `latestAt` (dòng mới nhất mọi trạng
  thái) làm mốc. Chống "lật lại": phản hồi cũ không đè lên dòng vừa đánh dấu đọc, số trên chuông không
  nhận từ phản hồi chạy cắt ngang một lượt đánh dấu; trang 1 mới không chạm danh sách cũ thì làm lại từ
  đầu (khỏi sót dòng giữa).
- **`POST /api/tasks/notifications/read`**: chỉ ghi dòng còn `is_read = false` (Mark all read và mở task
  trước đây ghi lại mọi dòng — hàng nghìn); Mark all read nhận `before` = mốc đã thấy, thông báo tới
  trong lúc gửi vẫn chưa đọc.
- **Mark as unread** (kiểu to-do): thông báo đã đọc có nút đưa về Unread; `POST .../read` với
  `{ ids, read: false }` đặt `is_read = false`. Chỉ cho thông báo từ `UNREAD_SINCE` (trước mốc vẫn luôn
  tính là đã đọc). Mark all read và mở task trên board vẫn xoá luôn các mục này.

## 2026-10-19 — Monitor của Medicaid xem được record như người được assign (đã deploy 2026-10-19)

- **Người được chọn ở cột "Monitor"** (cột Person tuỳ chỉnh của Medicaid, key `monitor`, Kay tạo
  19/10) giờ xem được record đó, giống người tạo / Caller / Responsible — chỉ thêm quyền XEM, không
  thêm quyền sửa. `VIEWER_PERSON_FIELD_KEYS` trong `enrollment/scope.ts`: `isRecordInScope` đọc
  `custom_values.monitor`, `applyEnrollmentScope` thêm `custom_values->>monitor.eq.<viewer>` vào bộ lọc
  danh sách / overview. Ba chỗ lọc thông báo (notifications route, recipients, push-dispatch) lấy thêm
  `custom_values` để Monitor cũng nhận thông báo của record. Chỉ ảnh hưởng người bị giới hạn phạm vi
  (Position Agent / Assistant); Manager và CS thường vốn thấy hết. Đã thử bộ lọc trên production (đọc):
  ra đúng 2 record Monitor của Cheryl.

## 2026-10-19 — Giữ notification theo quyền hiện tại và xóa Role trong một transaction

- Chuông và Web Push đọc trạng thái account, Role và membership hiện tại trước khi trả/gửi nội dung. Notification cũ mất phạm vi vẫn ở lịch sử và vẫn tính unread, nhưng không trả tiêu đề, bình luận, chi tiết, người gửi hay ID bản ghi. Account bị tắt không đọc/đánh dấu đã đọc/đăng ký push bằng cookie cũ.
- Summary chỉ đưa task ID còn xem được vào hint cập nhật board. Phạm vi Task và Enrollment của notification đọc trực tiếp từ bảng Agent/Assistant, không dùng cache 60 giây của Task Board.
- `DELETE /api/admin/roles/[id]` kiểm Role nguồn/đích trong trần quyền người thao tác; RPC `delete_role_atomic` kiểm lại quyền trong database rồi chuyển account và xóa Role trong cùng transaction. Rollout `2026-10-18-delete-role-atomic.sql` đã áp dụng production trước code; không sửa dòng Role, account hay permission hiện có.
- Đính chính audit: production đã có constraint chống manager tự quản lý và trigger chống vòng lặp, nên không thêm migration manager.

## 2026-10-18 — Account Manager: Org chart tương tác

- Thay Tree bằng Org chart có tìm người, pan/zoom, thu gọn nhánh và nhóm account chưa có manager.
- Người có quyền Account Manager có thể kéo account sang manager khác hoặc gỡ manager sau khi xác nhận; thao tác vẫn gọi API cập nhật account hiện tại với kiểm tra trạng thái cũ. Assistant tiếp tục sửa Agent hỗ trợ qua Edit account để giữ nguyên phạm vi dữ liệu.
- Không thay đổi Role, Position, quyền hoặc dữ liệu production khi mở chart.

## 2026-10-17 — Settings là trang cá nhân của mọi account đăng nhập

- Bỏ `settings.access` khỏi danh sách quyền gán trong Role Manager và API quyền. Dòng quyền cũ
  vẫn nằm trong DB/JWT để tương thích; nó không còn là điều kiện vào Settings hoặc trần uỷ quyền
  khi quản lý account/role. API tạo/sửa role không nhận lại tick Settings cũ.
- Account active không có role vẫn đổi được mật khẩu; account bị tắt bị chặn cả khi phiên cũ còn
  hiệu lực. Lượt ghi mật khẩu kiểm lại `is_active` để tránh account bị tắt giữa lúc đọc và ghi.
- Trang Settings yêu cầu account còn tồn tại và đang active, kể cả khi session cũ vẫn còn hiệu lực.

## 2026-10-17 — Đăng nhập Google lần đầu không còn được gán role (rollout đã chạy production)

- **Account Google mới không có role** (user chốt 17/10): rollout `2026-10-17-signup-without-role.sql`
  thay thân hàm `create_account_with_default_role` (giữ tên để code đang chạy không phải đổi) — chỉ
  tạo account, không chèn `user_roles`. Account đó 0 quyền → trang "No Access" cho tới khi admin đặt
  Accessibility (Account Manager đã hiện nhãn "No accessibility"). Trước: nhận role mặc định Agent (7
  quyền). Đã kiểm sau khi chạy: 0 role `is_default`, hàm không còn đụng `user_roles`, quyền gọi hàm
  giữ nguyên (chỉ service_role). Rollback: `2026-10-17-signup-without-role.rollback.sql`.
- **Bỏ khái niệm role mặc định**: `roles.is_default` về false hết (cột + index vẫn còn). Code không
  đọc cột nữa: bỏ chặn tắt/xoá role mặc định trong `PATCH`/`DELETE /api/admin/roles/[id]`, bỏ nhãn
  Default + khoá Delete ở Role Manager, form Add account không chọn sẵn role nào. Agent giờ xoá được
  như mọi role.
- `schema.sql`: hàm mới; backfill `user_roles` chỉ còn gán Admin cho account `role = 'admin'` cũ — trước
  đó gán Agent cho mọi account chưa có role, chạy lại schema sẽ cấp quyền cho account cố ý không role.

## 2026-10-17 — Role Manager dạng master-detail

- **Người giữ role trả thêm `agent_id`, `position_id`, `manager_id`** (`fetchRolesWithPermissions`,
  cũng là dữ liệu của `GET /api/admin/roles`): tab Members hiện Position, Manager, Agent ID. Chỉ đọc
  thêm cột, không đổi quyền hay cách đếm `user_count`.
- **Tắt/bật role giờ đi qua ô Active + Save** cùng lúc với tên và quyền (`PATCH` như cũ); menu ⋯ bỏ
  Disable/Enable. Rời role đang sửa dở thì hỏi trước khi bỏ thay đổi.
- Ô mô tả role bỏ khỏi giao diện; Save vẫn gửi lại mô tả đang lưu nên không mất.
- Tab Members tra manager từ toàn bộ account, kể cả account Google mới chưa có role.
- Account Manager mặc định hiển thị cả active và inactive như trước.

## 2026-10-17 — Sửa lỗi từ audit log Vercel (`2026-10-17-vercel-log-fixes.md`)

- **409 gửi lại tối đa 4 lượt:** Task và Enrollment đọc bản mới nhất sau mỗi 409,
  chỉ gửi lại khi mọi trường đang sửa vẫn chưa bị người khác đổi. Xử lý chuỗi
  `updated_at` nhảy liên tiếp khi nhiều file được tải lên cùng lúc.
- **File gắn comment Enrollment không chạm hồ sơ lần thứ hai:** comment đã cập nhật
  `updated_at` và `last_activity_at`; file độc lập vẫn chạm hồ sơ như trước.
- **Realtime Task hỏng sau khi ghi thông báo:** ghi lỗi delivery nhưng coi bản ghi
  thông báo đã lưu là thành công, tránh warning `notification_failed` sai.

## 2026-10-17 — Sửa theo review Codex (audit parity Account/Position; code chưa deploy)

- **Edit account chỉ gửi ô đã đổi** (F3): trước đó form luôn gửi lại Name và Agent ID, nên sửa
  Manager/Position có thể ghi đè Name/Agent ID mà admin khác vừa sửa.
- **Tạo account lỗi giữa chừng** (F4): xoá account vừa tạo và KIỂM xoá được thật
  (`removeCreatedAccount`); xoá không được thì báo rõ account còn tồn tại và cần Disable, không báo
  như đã hoàn tác. Áp dụng cả nhánh catch cũ.
- **Cảnh báo đổi Position nói đủ hậu quả** (F5, `accountConfigEffects` + `access`): phạm vi task
  (company queue / chỉ của mình / Agent được hỗ trợ / mọi task), vào/ra CS auto-assign pool (cùng điều
  kiện `assign_unassigned_task`: không Admin, không Agent/Assistant, queue không tắt), thông báo
  manager của người có task.manage khi vào/ra danh sách Agent. Câu mô tả đầu bảng sửa: chỉ Position
  Agent/Assistant đổi quyền.
- **Assistant chỉ cho người có quyền Task** (F7a): giống picker cũ (`fetchTaskAssignees`). Form khoá
  Position nhóm Assistant khi Accessibility không có task.work/manage và chặn Save. API cũ không chặn
  ở server nên giữ nguyên: chỉ chặn ở UI.
- **Preview khôi phục so cả `notification_preferences`** (F1).
- Trang Account Manager đọc quyền Task qua `buildTaskActor` (không gọi hằng quyền module khác).

## 2026-10-17 — Bỏ luật CS Manager; Add account đặt luôn Position/Manager; Role hiển thị là "Accessibility" (rollout đã chạy production; code chưa deploy)

- **Bỏ luật "CS Manager phải có Task Manage"** (user chốt 17/10): rollout
  `2026-10-17-drop-cs-manager-guard.sql` gỡ 4 constraint trigger và 2 hàm kiểm, tạo lại
  `update_account_atomic` không còn gọi luật đó (phần còn lại y như S2). Role Manager / Account
  Manager lại bỏ tick Task Manage, tắt role, đổi role thoải mái như production trước 16/10. Position
  CS Manager chỉ còn là nhãn công việc. Đã chạy thử trong giao dịch tự huỷ (5/5) rồi chạy thật.
- **Add account** chọn được Position, Manager, và Agent (nếu Position Assistant). `POST
  /api/admin/users` tạo account + role như cũ, rồi ghi phần này qua đúng `update_account_atomic`;
  bước này bị từ chối thì xoá account vừa tạo và trả lỗi.
- **Account Manager hiển thị "Role" là "Accessibility"** (cột, bộ lọc, hai form). Chỉ đổi chữ;
  dữ liệu và Role Manager giữ tên Role.
- **Lọc Status** thành nút All / Active / Inactive kèm số lượng.

## 2026-10-17 — Position S3: cây quản lý, bộ lọc, xoá API Agent membership cũ (code chưa deploy)

- **Account Manager → Tree:** cây ai báo cáo cho ai, chỉ để xem, không cấp quyền gì
  (`lib/admin/org-tree.ts`). Cha của một người = các Agent họ hỗ trợ nếu là Assistant (Assistant hỗ trợ
  nhiều Agent thì hiện dưới mỗi Agent), còn lại = Manager. Có chống vòng lặp; account đã tắt chỉ hiện
  khi còn người dưới họ hoặc khi tick "Show disabled accounts".
- **Bộ lọc bảng:** thêm Role, Manager ("Reports to …", cùng luật với cây) và Status; nút Clear filters.
- **Xoá hẳn** `/api/config/agents` và `/api/config/assistants` (S2 đã cho trả 410). Chữ hướng dẫn ở
  Lead (Distribute, Import) đổi từ "Agent membership" sang "Agent position in Account Manager".
- `PATCH /api/admin/users/[id]` dùng lại `checkMembershipChange` (luật của API cũ: không tự đổi
  membership của mình, không đụng account có quyền cao hơn mình) thay cho bản viết lại.

## 2026-10-16 — Position S2: Edit account là nơi duy nhất đặt Role, Position, Agent/Assistant, Manager (rollout đã chạy production 2026-10-16; code chưa deploy)

- **Một form, một lần lưu:** Edit account gồm Name, Agent ID, Role, Position, "Supports these Agents"
  (chỉ khi Position nhóm Assistant, chọn NHIỀU Agent) và Manager. Bỏ modal "Change role" riêng và bỏ
  tab "Agent membership". Ô Position ở danh sách account hiện thêm "Assists: …" / "Assistants: …".
- **`update_account_atomic`** (rollout `2026-10-16-account-position-write.sql` + `.rollback.sql`):
  giữ chữ ký cũ; request không gửi khoá mới thì chạy y như trước. Khoá mới trong `p_patch`:
  `position_id`, `assisted_agent_emails`, `manager_id`, `expected`. Ghi `task_agents`/`agent_members`
  y như API cũ:
  - Position vào nhóm Agent = "Add Agent" cũ (thêm dòng `task_agents`).
  - Position ra khỏi nhóm Agent = "Remove Agent" cũ (`delete_task_agent_atomic`: xoá dòng
    `task_agents` và MỌI dòng `agent_members` trỏ tới Agent đó). User chốt 16/10 cho phép, để admin
    vẫn gỡ được Agent như trước; form cảnh báo tên các Assistant bị ảnh hưởng.
  - Đổi danh sách Agent của Assistant = thêm/gỡ Assistant cũ (cùng điều kiện: Agent phải trong
    danh sách Agent và account active; dòng cũ `is_assistant=false` được nâng lên tại chỗ).
  - Position ra khỏi nhóm Assistant thì gỡ mọi liên kết Assistant của người đó.
  - Lưu mà không đổi Position/Agent thì không ghi hai bảng đó.
  - `expected`: form gửi giá trị lúc mở; khác giá trị hiện tại thì báo `ACCOUNT_CONFIG_CONFLICT`,
    không ghi đè sửa đổi của admin khác.
  - Không ai vừa là Agent vừa là Assistant; Manager phải là account active, chống tự trỏ và vòng lặp.
- **CS Manager cần Role có `task.manage`:** kiểm trong `update_account_atomic`, và 4 constraint
  trigger hoãn tới commit trên `role_permissions`, `roles`, `user_roles`, `portal_account`. Nhờ vậy
  Role Manager không bỏ tick, tắt role hay chuyển người được khi còn CS Manager dùng role đó. Hiện
  chưa ai giữ CS Manager nên trigger không thể chặn gì trên dữ liệu hiện tại.
- **Đóng đường ghi cũ:** `POST`/`DELETE` `/api/config/agents` và `/api/config/assistants` trả 410;
  `GET` giữ tạm. Xoá `AgentMembershipSection.tsx` và `lib/tasks/membership-mutation.ts`.
- **Tự sửa mình:** không đổi được Position/Agent của chính mình (như API cũ), không đổi được Role
  của mình; Manager thì được.
- **Account đã tắt:** không đổi được sang Position nhóm Agent hay Assistant (API cũ "Add Agent" /
  "Add Assistant" cũng chỉ nhận account active); ra khỏi hai nhóm đó thì vẫn được.
- **Sửa ngay trên bảng:** ô Position và ô Manager chọn trực tiếp; dòng đổi ngay khi bấm, server từ
  chối thì trả về như cũ. Đổi Position mà đổi quyền (vào/ra danh sách Agent, gỡ Assistant) phải bấm
  xác nhận, hộp xác nhận ghi hậu quả; chọn Position Assistant thì mở Edit account để chọn Agent.
- **Kiểm:** 15 tình huống SQL chạy trên production trong giao dịch tự huỷ, mỗi thao tác mới cho ra
  đúng trạng thái `task_agents`/`agent_members` như thao tác cũ tương ứng; lưu lại cả 49 account
  với giá trị hiện có không đổi gì. Sau rollout: đầu vào 49/49 không đổi, bảng quyền thấy/làm/nhận
  thông báo trước–sau 0 khác biệt, khớp backup `before-s2`, kiểm lệch Position (0 dòng).
- **Backup/khôi phục:** schema `access_backup` (không lộ qua API); script
  `2026-10-16-access-backup.sql`, `-access-restore-preview.sql`, `-access-restore.sql`; kiểm lệch
  `2026-10-16-position-drift-check.sql`.

## 2026-10-16 — Position S1: danh mục Position và cột `position_id`, không đổi quyền ai (rollout đã chạy production 2026-10-16)

Plan `docs/superpowers/plans/2026-10-16-account-position-unification.md`, stage S1. Luật của đợt:
đổi nơi cấu hình nhưng không ai đổi quyền (tab/API, task/lead thấy được, hàng chờ CS, Time Off,
thông báo).

- **Schema** (rollout `2026-10-16-positions.sql` + `.rollback.sql`):
  - Bảng `positions` (`name` unique không phân biệt hoa thường, `kind` agent/assistant/cs/other,
    `system_key`). Seed 4 Position hệ thống: Agent, Assistant, Customer Service, CS Manager.
    Position hệ thống tìm theo `system_key`, không so tên. RLS bật, không có policy.
  - `portal_account.position_id` (FK `on delete restrict`: không xoá được Position đang có người).
  - `portal_account.manager_id` + check không tự trỏ + trigger chống vòng lặp: production ĐÃ CÓ
    sẵn từ nhánh `org-chart` (12/09, chưa merge). Rollout chỉ ghi lại cho `schema.sql`, trên
    production là no-op. Code main trước giờ không đọc cột này.
  - Hàm `update_unused_position`: chỉ sửa tên/nhóm khi Position không phải hệ thống và chưa ai giữ;
    khoá dòng `FOR UPDATE` để không lọt khi đang có người được gán cùng lúc.
  - Backfill chỉ từ dữ liệu cũ sang cột mới: email trong `task_agents` → Position Agent; email có
    dòng `agent_members.is_assistant` → Position Assistant. Ai vừa là Agent vừa là Assistant thì
    rollout dừng (audit 16/10: không có ai). Người khác để trống. Không đoán CS Manager. Không ghi
    `task_agents`, `agent_members`, `user_roles`, hàng chờ CS, Time Off.
- **Role Manager → tab Positions** (quyền `management.role_manager`, API `/api/admin/positions`):
  tạo Position; sửa/xoá chỉ khi chưa ai giữ (kể cả account đã tắt) và không phải Position hệ thống.
- **Account Manager:** bỏ cột "Position" suy ra từ quyền + membership (`account-position.ts`, quyết
  định user 16/10) và bộ lọc theo nhãn suy ra. Cột Position giờ hiện Position đã gán và manager; bộ
  lọc theo Position đã gán. Chưa sửa được ở đây (S2).
- **Không đổi:** mọi chỗ phân quyền vẫn đọc `user_roles`/`role_permissions` và
  `task_agents`/`agent_members`. Nhãn phía Task (`lib/tasks/positions.ts`: Admin > Agent > Assistant
  > Customer Service) giữ nguyên.

## 2026-10-16 — Task Board: phạm vi task của Agent/Assistant tính trong database (rollout SQL đã chạy production 2026-10-16)

- **Lỗi:** Agent/Assistant mở `/tasks` thì sập với `TaskScopeTooLargeError` (155 id, 6.246 byte, vượt
  trần 6.000). Code gom mọi task_id người đó từng được giao hoặc @mention, kể cả task đã xong hay
  archive, rồi nhét vào URL. Danh sách chỉ tăng. Cùng lỗi còn làm hỏng `GET /api/tasks` (503) và
  Export.
- **Sửa:** hàm SQL `tasks_visible_to_worker(p_email, p_agent_emails)` (rollout
  `2026-10-16-tasks-visible-to-worker.sql`, chỉ service role gọi được). `fetchTasksForActor` gọi hàm
  qua RPC, vẫn lọc archived, sắp theo `id`, phân trang keyset và đếm ở trang đầu. Request chỉ mang
  email và các Agent mà người đó làm Assistant.
  - Điều kiện giữ y hệt cũ: `assignee_email`, `agent_email` hoặc `reporter_email` bằng email;
    `agent_email` thuộc các Agent mình làm Assistant; có dòng `task_assignees`; có dòng
    `task_participants`.
  - Cờ `viewer_is_participant` chỉ tra cho các task vừa tải (`task_participants` theo email, mỗi lô
    300 mã task, đúng cỡ lô tra người được giao đang chạy production), nên đúng cho từng dòng. Trước đây cờ
    lấy từ danh sách toàn lịch sử, vốn bị PostgREST cắt ở 1.000 dòng, nên `canViewTask` có thể âm
    thầm bỏ task chỉ thấy được nhờ @mention. Không embed `task_participants` lên RPC: PostgREST gắn
    bộ lọc embed vào chính hàm ("column pgrst_call.email does not exist").
  - Đường Task Board không còn tải toàn bộ id giao và @mention.
  - Bỏ `TaskScopeTooLargeError`, `SCOPE_FILTER_MAX_BYTES`, `buildWorkerTaskOrs`,
    `quotePostgrestFilterValue` và nhánh 503 `TASK_SCOPE_TOO_LARGE`.
  - Manager và CS thường không đổi: không gọi hàm mới.
  - Lỗi của RPC được báo ra, không bao giờ rơi về truy vấn không phạm vi.
- **Chưa đổi:** tìm kiếm (`search.ts`) vẫn tải hai danh sách id vào Node, không qua URL (P3 trong
  plan của Sol, chờ user chọn).
- **Thứ tự deploy:** chạy rollout trước, rồi mới deploy code.

## 2026-10-16 — Account/Role redo P1: mỗi người một nhãn vị trí (không có SQL)

- **Nhãn người ở phía Task chỉ còn MỘT, lấy cái cao nhất** (user chốt 2026-10-14):
  Admin > Agent > Assistant > Customer Service.
  - "Admin" nghĩa là có `task.manage`, đúng như tiêu đề "Admin Task Board". Bỏ cách gán cũ: Admin
    theo tên role, nhiều nhãn một người, và "Customer Service" cho mọi người còn lại.
  - Không có quyền Tasks (hoặc account/role đang tắt) thì không có nhãn. Ô @mention hiện "Team member".
  - Ô @mention của Task Board trước nay **không hề** hiện nhãn: `TaskBoardClient` dựng danh sách chỉ
    với email + tên, bỏ mất `roles`, nên ai cũng là "Team member". Nay giữ `roles` lại.
  - Một hàm thuần `src/lib/tasks/positions.ts` dùng chung cho 4 chỗ: tiêu đề Task Board của chính
    mình, ô @mention trong comment, CS Overview, và Account Manager. Nhãn người khác thấy luôn khớp
    tiêu đề người đó thấy.
  - Thay đổi người dùng thấy:
    - ô @mention ở Task Board: trước ai cũng "Team member", nay hiện nhãn (ví dụ Linh Le và Kay hiện
      "Admin");
    - CS Overview: người Admin Health Task hiện "Admin" (trước là "Customer Service").
- **Account Manager, tab Accounts thêm cột "Position" (chỉ để xem):**
  - Hiện nhãn ở trên. Có ⚠ khi người đó là Assistant của một email không còn trong danh sách Agent
    (link vẫn giữ họ ngoài pool CS).
  - Bộ lọc theo Position, và ô tìm kiếm tìm cả nhãn.
  - Nếu tải roster/link lỗi thì chỉ cột này hiện "—", trang vẫn mở.
- **Đã bỏ khỏi plan:**
  - Cảnh báo "Agent không có Leads". Code cố ý cho Agent không cần quyền Lead (Assistant của họ xử
    lý lead, xem `fetchLeadMemberEmails`), nên cảnh báo sẽ báo sai hàng loạt.
  - Role Manager chọn 1 trong 3 (No access / Work / Manage) và mô tả thay mã quyền. User muốn giữ 2 ô
    tick Manage + Work như cũ; Role Manager không đổi gì.
  - Cột "Assignment queue" ở Account Manager. Ai được tự động giao task CS đã xem ở CS Overview →
    Assignment queue.
- `lib/tasks/assignees.ts` không còn dùng tên role Admin; bỏ khỏi allow-list của
  `no-role-name-authz.test.ts`.

## 2026-10-13 — Thông báo cho manager: manager là Agent chỉ nhận case của chính họ (commit 0f5e0bc, đã deploy; không có SQL)

- **Người nhận "thông báo cho manager"** (mọi người có `task.manage` qua role đang bật) nay lọc theo
  từng case:
  - manager **không phải Agent** → nhận mọi case, như trước;
  - manager **cũng là Agent** (có trong `task_agents`) → chỉ nhận case có Agent là chính họ.

  Trước đây, sau khi RBAC chỉ theo tick lên production, cả Khang (Admin + Agent) lẫn Linh Le (Task
  Manager + Agent) đều nhận thông báo của mọi Agent khác.
- **Áp cho Task:** task urgent/high nằm backlog chưa ai nhận (`backlog_attention`); quá hạn SLA
  (`sla_escalated`); quá Due Date và nhắc lại (`due_date_overdue`); gỡ quá hạn kèm lý do
  (`overdue_unlocked`); task mới tạo (`task_created`).
- **Áp cho Enrollment:** record mới tạo; chuyển sang stage chính hoặc stage QC; sắp tới hạn, quá hạn,
  nhắc quá hạn; QC để lâu.
- **Không đổi:** Agent không có `task.manage`; người được giao; Assistant; thông báo gửi riêng cho
  Agent của task (Due Date).
- **"Task mới" (`task_created`) gửi thêm cho Assistant của Agent của task.** Luật user chốt: ở Task,
  chỗ nào Agent nhận thì Assistant của Agent cũng nhận. Các loại khác đã đúng luật này từ trước.
  Enrollment giữ nguyên, không thêm Assistant (user xác nhận).
- Luật nằm ở một hàm thuần `managerRecipientsForCase` (`src/lib/tasks/manager-audience.ts`, có test).
  - `fetchTaskManagerEmails()` đổi thành `fetchTaskManagerRecipients(agentEmail)`.
  - `fetchSupervisionRecipientEmails` nhận thêm Agent của task.
  - `fetchEnrollmentManagerEmails()` đổi thành `fetchEnrollmentManagerAudience()`, trả hàm lọc theo
    từng record.
- Kiểm tra: `tsc` sạch, vitest 207 file / 1.684 test pass, eslint các file đổi sạch.

## 2026-10-13 — Account/Role redo P0: xoá role phải chuyển người, bỏ đổi email, bỏ xoá account (commit fb8ec28, đã deploy; không có SQL)

- **Xoá role:**
  - Role còn người giữ (kể cả account đã tắt) thì không xoá thẳng được. `DELETE /api/admin/roles/[id]`
    trả 409, trừ khi request có `moveToRoleId` trỏ tới một role khác đang bật. Khi đó server chuyển mọi
    người giữ sang role đó bằng một câu UPDATE, rồi mới xoá role.
  - Trước đây xoá role kéo theo xoá `user_roles`, nên người giữ thành "không có role" mà không ai biết.
  - Role Manager hiện số người giữ, có ghi thêm số account đã tắt và mở ra xem được danh sách.
  - Bấm Delete khi role còn người giữ sẽ mở modal chọn role để chuyển họ sang. Nút Delete của role
    mặc định bị tắt.
  - Logic kiểm nằm trong `src/lib/rbac/role-deletion.ts` (có test).
- **Email account không đổi được nữa.** Email là khoá nối của khoảng 40 bảng. Modal Edit chỉ hiện
  email. `PATCH /api/admin/users/[id]` trả 400 nếu gửi email khác. Gửi lại đúng email cũ thì được
  bỏ qua.
- **Bỏ xoá account, chỉ còn Disable/Enable.**
  - Menu dòng có lại "Disable account" / "Enable account", thay cho "Delete account".
  - Handler `DELETE /api/admin/users/[id]` bị gỡ, nên route trả 405.
  - Bỏ `findEmailReference`: danh sách kiểm của hàm này sót lead/enrollment/Time Off, và xoá account
    còn xoá dây chuyền đơn nghỉ + số dư phép.
  - RPC `delete_account_atomic` vẫn còn trong DB nhưng không ai gọi.
- Không vá trần uỷ quyền cho Role/Account Manager: theo quyết định user, chỉ role Admin giữ hai quyền
  này. Plan `docs/superpowers/plans/2026-10-13-account-role-redo.md` (U1–U4).
- Kiểm tra: `tsc` sạch, vitest 206 file / 1.679 test pass, eslint các file đã đổi sạch. Chưa chạy
  `next build`, chưa kiểm tay trên giao diện.

## 2026-10-12 — Sửa lỗi sau review DB optimize + Role Manager (SQL đã chạy; code deploy 2026-10-12)

- **Nhóm CS:** role có `task.manage` vẫn tham gia Overview và được nhận task như `task.work`; role Admin cố định vẫn ở ngoài nhóm. Rollout SQL có guard và rollback đã chạy production, xác minh cả hai điều kiện; phần Overview cần deploy code.
- **Role Manager:** chặn `PATCH {}` khi thiếu quyền; không chấp nhận payload rỗng; bật lại role phải qua trần quyền; tạo và sửa role bằng RPC giao dịch để tránh ghi một nửa. Sửa thông báo cho role mặc định.
- **Account Manager:** không cho tự sửa Agent/Assistant membership, áp trần quyền khi sửa membership; sửa/xóa account bằng RPC giao dịch có khóa kiểm tra còn ít nhất một Admin đang hoạt động.
- **RBAC:** ô chọn người nhận Task/Lead chỉ lấy role đang bật; gộp truy vấn người giữ quyền. Sau khi sửa/xóa account hoặc role, xóa cache quyền trên instance hiện tại. Mỗi lần kiểm quyền tham chiếu lookup dùng chung để JWT cũ không giữ quyền quá 5 phút; instance khác cập nhật trong tối đa 60 giây.
- **Google sign-in:** tạo account và gán role mặc định trong một giao dịch; lỗi tạo account hoặc gán role sẽ chặn đăng nhập.
- **Sheet sync:** chặn run cũ ghi đè khi run mới đã finalize; dọn run `running` cùng tab quá 10 phút trong database. Run manual còn upload quá 10 phút có thể bị dọn và cần chạy lại. Rollout SQL có guard và rollback đã chạy production; đồng bộ thử P&C thành công 4.239 dòng, `refresh_pc_mart` thành công.
- **Push:** có VAPID keys nhưng thiếu `VAPID_SUBJECT` thì ghi cảnh báo một lần.
- Các rollout SQL mới đã chạy trên production theo thứ tự. Cần deploy code tương ứng trước khi kiểm tra API/UI sau deploy.
- Smoke test RPC trong giao dịch rollback đã qua; không để lại account/role test. Đã kiểm quyền gọi RPC: `service_role` được gọi, `authenticated` không được gọi.

## 2026-10-10 — Hiệu năng database: region, cache tra cứu, ảnh đính kèm, dọn sync

Số đo Supabase (log 24h + pg_stat_statements từ 30/4): DB chỉ xử lý ~5 ms mỗi
request, nhưng mỗi lượt Vercel → Supabase mất ~190 ms vì Vercel ở Singapore còn
Supabase ở Sydney.

- **Region Vercel `sin1` → `syd1`** (`vercel.json`): cùng vùng với Supabase. User
  US không chậm hơn; user VN chậm thêm ~90 ms/lượt tải nhưng bớt ~190 ms cho mỗi
  lần gọi DB. Deploy 2026-10-12. Đo lại sau deploy: `response.origin_time` trong edge
  logs của Supabase phải tụt từ ~190 ms xuống vài ms.
- **Tra quyền (`auth.ts`):** cửa sổ 5 phút `rbacRefreshedAt` không có tác dụng —
  `await auth()` ở page/route không ghi cookie mới (next-auth 5 beta trả về JSON,
  bỏ Set-Cookie), còn `proxy.ts` không có callback `jwt`. Từ phút thứ 5 sau đăng
  nhập, mọi `auth()` đều query `portal_account` (~24.500 lần/ngày). Giờ dùng chung
  một lần tra theo email trong 60 giây trên mỗi instance (`src/lib/shared-lookup.ts`).
  **Đổi quyền / khoá tài khoản có hiệu lực trong ≤ 60 giây** (trước: gần như tức
  thì, do lỗi trên). Lần đọc lỗi không được dùng lại.
  Hệ quả phụ cho đợt RBAC: `delete token.role/roles` trong callback `jwt` cũng
  không bao giờ được ghi xuống cookie, cùng lý do.
- **`task_agents` và `agent_members` theo CS** (`fetchSelectedAgentEmails`,
  `fetchAgentsForCs`, `fetchAssistantAgentsForCs`): dùng chung 60 giây trên mỗi
  instance. `/api/config/agents` và `/api/config/assistants` xoá cache sau khi
  ghi (`invalidateTaskMembershipLookups`); instance khác cập nhật trong ≤ 60 giây.
  Giữ nguyên fail-closed: `fetchAssistantAgentsForCs` / `fetchSelectedAgentEmails`
  vẫn ném lỗi, `fetchAgentsForCs` vẫn trả `[]`; lần đọc lỗi không bao giờ được cache.
- **Ảnh đính kèm task tải lại liên tục:** drawer tải lại chi tiết mỗi 60 giây và
  mỗi lần server ký link mới → `<img>` thấy URL khác → tải lại nguyên ảnh (~180
  lượt/ảnh/ngày). `detail-cache.ts` giữ link cũ theo id file tới khi link được 45
  phút (link sống 1 giờ). Server vẫn quyết định ai thấy file nào: link cũ chỉ thay
  cho đúng file server vừa trả về.
- **Dọn `sheet_sync_staging` — ĐÃ CHẠY trên production 2026-10-10:**
  `supabase/rollouts/2026-10-09-sheet-sync-staging-cleanup.sql` xoá 10 lần sync
  Health hỏng (6 cron tháng 9, 4 lần chạy tay 3/10) — 163.878 dòng staging, rồi
  `TRUNCATE` bảng đã trống. Database 483 MB → 118 MB.
- **Sync dọn run hỏng:** bản JS dọn sau finalize đã được thay bằng hàm SQL trong
  entry 2026-10-12 ở trên; cần rollout SQL trước khi deploy code mới.
- **Ảnh đính kèm Enrollment (2026-10-12):** cùng lỗi tải lại như Task (drawer tải
  lại mỗi 60 giây) — dùng chung `src/lib/attachments/reuse-signed-urls.ts`.
- **Xoá 3 index thừa trên `health_raw_data` — ĐÃ CHẠY trên production 2026-10-12:**
  `supabase/rollouts/2026-10-10-health-raw-data-drop-unused-indexes.sql`.
- **`search_path` cho 3 hàm SECURITY DEFINER — ĐÃ CHẠY trên production 2026-10-12**
  (đã gọi thử `refresh_health_mart` / `refresh_pc_mart`: số dòng mart không đổi):
  `supabase/rollouts/2026-10-12-definer-functions-search-path.sql`
  (`refresh_health_mart`, `refresh_pc_mart`, `clear_health_payment_summary`).
  11 hàm còn lại advisor báo thì cố ý bỏ qua: không phải definer, và SET làm
  Postgres hết inline được `parse_health_*` trong refresh mart.

## 2026-10-09 — Phân quyền chỉ theo ô tick: bỏ tên role, bỏ quyền chéo

- **Task + Enrollment:** `task.manage` là manager đầy đủ. Không còn cần role tên
  "Admin" / "Admin Health Task" / "Task Admin" (`isTaskViewAdmin` đã xoá). CS
  Overview đòi `task.manage` (trước chỉ xét TÊN role). Linh Le (role "Linh Le")
  thành manager Task + Enrollment.
- **Lead:** manager chỉ theo `lead.manage`, worker theo `lead.work`. Bỏ đường tắt
  "admin là lead manager" (`isLeadViewAdmin` đã xoá) và bỏ quyền chéo
  `task.manage` → xem mọi lead / vào trang Lead. Rollout cấp `lead.work` cho
  role Linh Le và Admin Health Task để họ giữ lead đang làm (Linh Le có 9 lead
  mở; Kay Huynh là Assistant của Khang Nguyen, 10 lead): vẫn xem / làm lead của
  mình và của Agent mình phụ, chỉ mất "xem mọi lead" + tab Overview Lead. Không
  vào chia lead tự động (roster theo `task_agents`).
- **Manage bao gồm Work** (Task, Lead): Role Manager tự bỏ và mờ ô Work khi tick
  Manage; API cũng lọc (`normalizeExclusivePermissionKeys`). Nhóm chia task CS ở
  Overview chỉ xét `task.work` — bỏ luật "trừ Admin"; Admin ra khỏi nhóm vì role
  Admin không còn `task.work`.
- **Role Admin:** role cố định, toàn quyền, chỉ xem trong Role Manager. Tên
  "Admin" dành riêng (không phân biệt hoa thường) — chỉ dùng cho khoá, nhãn và
  luật "luôn còn ≥ 1 Admin" (`lib/rbac/admin-role.ts`), không quyết định quyền.
  Bỏ hẳn "Super Admin". Xoá `lib/rbac/system-roles.ts`.
- **Uỷ quyền** (`lib/rbac/delegation.ts`): chỉ cấp quyền / gán role / sửa tài
  khoản khi quyền của nó nằm trong quyền của mình; không ai tự đổi role của
  mình. API tạo / sửa user bỏ trường `role` cũ ("admin"/"agent") và bắt buộc
  chọn đúng 1 role.
- **Cột `portal_account.role`:** ngừng đọc, ngừng ghi. Phiên đăng nhập không còn
  `role` / `roles` (tên role), chỉ còn `permissions`.
- **Thông báo giám sát** (task gấp chưa ai nhận, quá SLA, quá Due Date, giải
  trình quá hạn): gửi cho người có `task.manage` (trước: cột cũ = 3 Admin).
  Thêm 5 Admin Health Task và Linh Le.
- **Quyền chéo đã bỏ:**
  - Export / Import Provider List chỉ theo `automation.provider_manage` (bỏ
    `task.export` / `task.import`);
  - Registration xem mọi agent theo quyền MỚI `customer_registration.view_all`;
    `company.view_all` chỉ còn cho Dashboard;
  - `management.role_manager` không còn sửa được bộ lọc mặc định Dashboard;
  - chuông thông báo hiện cho mọi người đăng nhập (trước cần quyền Task, nên
    người chỉ có Time Off không thấy thông báo nghỉ phép);
  - Agent membership (`/api/config/agents|assistants`) theo
    `management.account_manager` (trước theo task manager).
- **Role mặc định** cho user Google mới: cột `roles.is_default` (Agent), không
  tìm theo tên. Role mặc định không xoá / tắt được.
- **RPC `assign_unassigned_task`:** bỏ so tên role và cột cũ; thu quyền gọi của
  anon / authenticated (trước có thể gọi bằng anon key).
- **Apps Script:** secret và ID sheet Policy Tracker chuyển sang Script
  Properties (`ENTRIES_SHARED_SECRET`, `PC_POLICY_SOURCE_SPREADSHEET_ID`). Chủ
  repo chọn **giữ secret cũ** (không đổi): bản Apps Script đang chạy để nguyên;
  lần tới dán `Code.gs` mới thì đặt 2 Script Properties trước (secret = giá trị
  `APPS_SCRIPT_SECRET` hiện tại). `VAPID_SUBJECT` bắt buộc, bỏ email dự phòng. Script
  seed đọc email từ `.env.local`.
- **Test chặn tái phát:** `lib/rbac/no-role-name-authz.test.ts` (cấm so tên
  role / cột cũ), `lib/rbac/module-boundaries.test.ts` (cấm quyền chéo).
- **SQL rollout — ĐÃ CHẠY trên production 2026-10-10** (trước deploy):
  `supabase/rollouts/2026-10-09-rbac-cleanup.sql`. Kiểm chứng: không role nào giữ
  cả Manage và Work; `customer_registration.view_all` ở Admin, Linh Le, Sub Admin;
  `lead.work` ở Admin Health Task, Health Agent, Linh Le; role mặc định Agent;
  Admin không thiếu quyền nào. Hàm `assign_unassigned_task` vốn chỉ
  postgres / service_role gọi được (anon chưa từng gọi được).

## 2026-10-09 — Time Off: sửa cron cộng phép hằng tháng chưa từng chạy được

- **Lỗi:** cron `/api/cron/time-off-monthly-accrual` (07:15 UTC mỗi ngày) và nút
  apply tay `/api/time-off/accruals/apply` đều chết với `column reference
  "policy_code" is ambiguous` từ lúc tạo (2026-09-04). Hàm
  `apply_time_off_monthly_accruals()` trả về cột tên `policy_code`, trùng tên cột
  bảng, nên `order by policy_code` / `on conflict (... policy_code ...)` bị mơ hồ.
  Chưa từng có batch `monthly_accrual` nào → chưa ai được cộng phép tháng 9, 10.
- **Sửa:** thêm `#variable_conflict use_column` đầu thân hàm; phần còn lại giữ
  nguyên. Hàm vẫn idempotent theo policy + tháng.
- **Tắt cả 2 quy tắc cộng phép** (`time_off_monthly_accrual_rules.is_active =
  false`): `sick` vì policy đã bỏ; `vacation` vì Time Off chưa đi vào hoạt động.
  Cron vẫn chạy mỗi ngày nhưng không cộng gì. Lúc go-live bật lại `vacation` ở
  trang Time Off (admin); cron sẽ cộng từ tháng đang chạy.
- **Không bù tháng 9, 10.**
- **SQL rollout — ĐÃ CHẠY trên production 2026-10-09:**
  `supabase/rollouts/2026-10-09-time-off-accrual-ambiguous-fix.sql`. Không cần
  deploy code.

## 2026-10-08 — Provider List: tầng quyền Manage (Add / Delete address, cột, Export / Import)

- **Trước:** MỘT quyền `automation.provider_finder` (~41 người: Task CS, Health
  Agent, Admin…) cho tất cả: xem, tìm, sửa ô, thêm dòng, archive dòng, đổi cột
  bảng Provider. Export / Import đòi thêm `task.export` / `task.import`.
- **Giờ hai tầng.** Tầng 1 `automation.provider_finder` — xem, chạy Finder, sửa ô
  (không đổi). Tầng 2 quyền MỚI `automation.provider_manage` ("Provider List -
  Manage"), đứng TRÊN tầng 1 (thiếu finder thì vô hiệu): thêm address, xoá
  address, đổi cột bảng Provider, Export và Import bảng Provider.
- Luật nằm ở một chỗ: `lib/providers/access.ts` (`canManageProviders`,
  `canExportProviders` = finder + (`task.export` | manage), `canImportProviders` =
  finder + (`task.import` | manage)). Manage KHÔNG mở Export / Import của Task hay
  Enrollment.
- Server: `POST /api/automation/provider-list` (thêm) đòi manage; `PATCH
  .../[id]` với `archived: true` (xoá) đòi manage, sửa ô thì không; ghi cấu hình
  cột scope provider (`loadConfigAdminForScope`) đòi manage, còn đọc cấu hình và
  lưu bố cục riêng vẫn chỉ cần finder. Trang `/config` và mục sidebar "Table
  Configuration" chỉ hiện Provider cho người có manage.
- Giao diện: nút "Add address" chỉ hiện khi có manage. Dialog sửa provider có nút
  **Delete address** (hỏi xác nhận, chỉ archive chứ không xoá thật) cho người có
  manage.
- **SQL rollout (user chạy, chạy TRƯỚC deploy):**
  `supabase/rollouts/2026-10-08-provider-manage-permission.sql` — tạo quyền và cấp
  cho role đã có cả `provider_finder` lẫn `task.export` (Admin, Linh Le, Sub
  Admin). Task CS và Health Agent giữ xem / tìm / sửa ô nhưng mất nút Add
  address. **Import mở rộng:** trước chỉ Admin có `task.import`, giờ cả Linh Le và
  Sub Admin Import được bảng Provider.

## 2026-10-07 — Enrollment: record quá hạn Due Date thì cả dòng đỏ

- Bảng Enrollment (ACA, Medicare, Medicaid — dùng chung một dòng) tô dòng hồng
  đỏ nhạt khi record **quá hạn**, như Task CS. Ai cũng thấy, không phân quyền.
- **Quá hạn** = `due_date` nhỏ hơn hôm nay theo giờ Texas **và** record chưa
  đóng (`closed_at` rỗng) và không ở Final Stage (`is_terminal`, như Overview
  ACA — hồ sơ cũ có thể ở Final Stage mà `closed_at` còn rỗng). Hạn đúng hôm
  nay chưa tính. Hàm
  `isEnrollmentPastDue` (lib/enrollment/due-schedule.ts) dùng cùng luật với cron
  nhắc hạn (`classifyDueRecord`) và nhãn "Overdue by …" ở cột Time progress,
  nên dòng đỏ, thông báo và nhãn khớp nhau. Cột ghim dùng cùng màu nền.
- Dòng tự đỏ đúng lúc qua ngày Texas nhờ đồng hồ `timeProgressNow` có sẵn,
  không cần tải lại. Không đổi schema.
- **Medicaid không tô đỏ**: cột này của Medicaid là "Renewal Date" (ngày gia
  hạn trôi qua, không phải hạn chót bị lỡ). `enrollmentTintsPastDue(program)`
  chặn màu đỏ cho Medicaid ở cả bảng List lẫn Overview. Chỉ ảnh hưởng màu —
  cron nhắc hạn và ô "Past due" ở Overview không đổi.
- **Overview (manager)**: hai bảng "Needs action" và "Unassigned" cũng tô đỏ
  dòng quá hạn; mỗi `AcaOverviewActionRow` giờ mang thêm `dueDate`.
- **Ô "Past due" ở Overview** (`enrollmentIsOverdue`, lib/enrollment/helpers.ts)
  đổi sang cùng luật giờ Texas. Trước đó nó so theo giờ máy (server chạy UTC) nên
  đếm một record là quá hạn từ ~7 giờ tối ngày hạn giờ Texas, sớm hơn dòng đỏ và
  thông báo vài tiếng; con số có thể lệch 1 record ở ranh giới đó.

## 2026-10-07 — Enrollment: ai xem được record thì đổi được Due Date

- **Trước:** Due Date nằm chung nhóm `canEditFields` (manager, Agent chủ /
  Assistant, Caller, Responsible Enroll, người tạo). CS thường thấy hàng đợi
  chung nhưng không đổi được hạn: ô bị khoá, API trả 403 "You cannot edit this
  record." — trong khi Task CS đổi được từ 2026-09-04.
- **Giờ:** thêm capability `canEditDueDate` (lib/enrollment/access.ts) = ai xem
  được record thì đổi được; `PATCH /api/enrollment/[id]` gác `due_date` riêng
  bằng nó (403 "You cannot change this record's due date.") và không còn tính
  nó vào `touchesOtherFields`. Các trường khác vẫn đòi `canEditFields`.
- Người mới được đổi: CS thường (worker thấy hàng đợi chung). Agent/Assistant
  vốn chỉ thấy record họ đã có quyền sửa nên không đổi gì. Áp cho cả Medicare
  và ACA (cùng route).
- Đổi hạn vẫn reset `due_soon_notified_at` / `overdue_notified_at` /
  `overdue_reminded_at` như cũ, nên thông báo nhắc bắn lại theo hạn mới.
- Không đổi schema, không có SQL rollout.

## 2026-10-06 — Lead: Agent và Assistant tự thêm Personal lead

- **Trước:** chỉ manager (`lead.manage` hoặc admin) tạo được lead; `POST /api/leads`
  trả 403 cho mọi worker, nút "Add lead" chỉ hiện cho manager.
- **Giờ:** worker (`lead.work`/`task.manage`) tạo được lead nếu là Agent trong
  Account Management hoặc là Assistant của ít nhất một Agent — và **chỉ Personal
  lead**. Event lead vẫn chỉ manager (worker gửi lead_type khác "personal", kể cả
  client cũ không gửi lead_type → 403).
- **Chủ của lead do server quyết**, không tin `assigned_to_email` của client.
  Danh sách Agent hợp lệ = chính mình (nếu là Agent) + các Agent mình làm
  Assistant (`agent_members.is_assistant`), giao với roster Account Management
  (`personalLeadAgentEmailsForWorker` trong lib/leads/access.ts):
  - đúng 1 Agent → lead thuộc Agent đó, ô Agent bị khoá;
  - nhiều Agent → chọn trong số đó, ngoài danh sách → 403;
  - rỗng (plain CS) → 403, nút "Add lead" không hiện.
- Dialog Add lead ở chế độ worker: ẩn chọn Lead type và Event, không gọi
  `/api/leads/events` và `/api/leads/assignment-roster` (chỉ cho Event lead /
  manager). Collaborators, đính kèm file giữ nguyên.
- Không đổi schema, không có SQL rollout. Manager không đổi gì.

## 2026-10-04 — Sửa lỗi layout bảng tự reset + "Layout changed elsewhere"

- **Nguyên nhân:** Lead Management, Provider List và Task board bật cờ "đã tải
  layout" TRƯỚC khi gọi `/api/config/layout`. Lần chạy effect đầu bị huỷ (React
  dev chạy effect hai lần; hoặc `columns` đổi khi request đang bay) thì lần sau
  thấy cờ đã bật và thoát → layout đã lưu không bao giờ được áp (bảng về mặc
  định), `updated_at` còn null nên lần lưu sau server coi là tạo mới → 409
  "Layout changed elsewhere". Task board còn tệ hơn: timer bị huỷ nên không gọi
  API layout lần nào.
- **Sửa:** cờ chỉ bật sau khi áp xong layout. Lưu layout (Lead, Provider) qua
  `saveUserTableLayout` (lib/table-config/save-layout.ts): gặp 409 thì đọc
  `updated_at` mới nhất rồi ghi lại lựa chọn hiện tại MỘT lần — layout là của
  riêng người đó, 409 chỉ nghĩa là họ vừa lưu ở tab/máy khác.

## 2026-10-04 — Lead: bỏ tự chia khi import, tìm Agent trong Distribute pool, bộ status mới

- **Bỏ hẳn tự chia lead khi import.** Bỏ công tắc "Auto-assign on import for
  this Event" ở Distribute pool và ô "Distribute leads without an Agent by
  ratio" ở Import; route Import không còn đọc `auto_assign`
  (`LeadImportResult.autoAssign` bỏ). Lead không có Agent nằm trong pool của
  Event — bấm Distribute pool để chia. Cột `auto_assign_enabled` trong DB để
  nguyên, không còn ai đọc.
- Distribute pool có **ô tìm Agent** theo tên/email (không phân biệt dấu).
- Bảng Lead **không còn cột ô chọn mặc định**; nút "Reassign leads" (cạnh
  Distribute pool) bật chế độ chọn + thanh gán hàng loạt, bấm "Done" thì tắt
  và bỏ chọn.
- **Bộ status mới** (SQL `2026-10-04-lead-statuses-new-set.sql`, user chạy):
  New (mặc định), Need to call back (scheduled), Can't contact (lost), Called
  but no response (open), Do not contact (lost), Quoted (open),
  Closed/Purchased (won). Đổi tên status cũ để giữ id; status khác bị archive.
- Cột Phone ở bảng Lead rộng 112 → 140px: số 10 chữ số có chữ số "rộng" bị
  cắt "…" dù dữ liệu đủ.

## 2026-10-03 — Provider List chuyển sang Task Management

- Trang Provider List (kèm tab Finder Tool) dời từ `/automation/provider-list`
  sang `/tasks/providers`; sidebar hiện nó trong nhóm **Task Management** thay
  vì Automation Tool. `/automation/provider-list` và `/automation/provider-finder`
  chuyển hướng về địa chỉ mới (giữ query). API vẫn ở `/api/automation/provider-*`.
- Quyền không đổi (`automation.provider_finder`). Nhóm Task Management và mục
  Table Configuration nay hiện cho cả người chỉ có quyền này — trước đó họ vào
  được `/config` (scope Provider) nhưng sidebar không có mục.
- Thứ tự trang đích sau đăng nhập không đổi (`lib/rbac/routes.ts` giữ vị trí).

## 2026-10-03 — Lead: bỏ Product, pool chia theo Event, Personal lead luôn có Agent

Cần chạy SQL **sau khi** deploy code này (code mới vẫn đọc/ghi được DB cũ; code
cũ thì hỏng ngay khi cột Product bị xoá):
`2026-10-03-lead-remove-product-event-pools.sql` rồi
`2026-10-03-lead-personal-agent-integrity.sql`.

- **Bỏ hẳn Product** của Lead: cột `leads.product/products`, bộ lọc, cột bảng,
  ô trong Add/drawer/Import, `?product=` trên URL, màu Product ở Config. SQL xoá
  cột, trigger `lead_sync_primary_product`, cột Product trong Table Config và
  layout đã lưu.
- **Distribute pool theo từng Event** thay cho theo Product: bảng
  `lead_event_assignment_weights` / `lead_event_assignment_settings` (mặc định
  tắt tự chia), RPC `assign_leads_round_robin(…, p_event_id, …)` và
  `save_lead_event_assignment_weights`. Tỉ lệ cũ theo Product bị bỏ (không map
  được sang Event). Import chỉ tự chia khi pool của chính Event đó bật; Add lead
  Event chỉ gán cho người trong pool của Event đó.
- **Ngưỡng cảnh báo** (Config → Alert settings) còn MỘT bộ cho mọi Event — SQL
  giữ giá trị chặt nhất trong các bộ cũ.
- **Personal lead (không có Event) luôn có một Agent đang hoạt động** ở Account
  Management: Add lead bắt buộc chọn Agent (không còn tự gán người tạo); Import
  Personal bỏ dòng không khớp Agent; không Unassign được; bỏ event của một lead
  chưa có Agent bị chặn. SQL thêm constraint + trigger, backfill lead thiếu
  Agent bằng người tạo nếu người đó là Agent, và chặn gỡ Agent / tắt tài khoản
  còn giữ Personal lead (API trả 409 dễ hiểu thay vì lỗi DB thô).
- Account Management: **Agent ID không còn bắt buộc** (để trống = null; vẫn
  không được trùng).
- Sync Sheet: `node datasync/sync.js --config <x> --resume-run <run-id>` chạy lại
  bước `finalize_sheet_sync` của một lượt đã upload xong mà bị timeout; SQL
  `2026-10-03-sheet-sync-timeout.sql` nâng `statement_timeout` của
  `service_role` lên 120s.

## 2026-10-03 — Lead Import: chọn Lead type, gõ tên event; trùng tên không bỏ được

- **Lead type thay cho ô chọn event + nút Create.** Dialog Import chọn Personal
  lead (mặc định) hoặc Event lead; Event lead thì GÕ tên event (gợi ý từ event
  có sẵn). Route `/api/leads/import` nhận `lead_type` + `event_name` (vẫn nhận
  `event_id` cũ). Preview (`dry_run`) chỉ TÌM event theo tên (`findEventIdByName`,
  không tạo) và báo "Existing event" / "New event"; Import thật mới tìm-hoặc-tạo
  (`resolveEventByName`), và chỉ khi có ít nhất một dòng để ghi — không để lại
  event rỗng. Tên "Personal lead" bị từ chối ở Event lead.
- **Trùng tên không còn là khách cũ** (2026-10-04, thay quyết định "chỉ trùng
  tên thì không bỏ được" của 2026-10-03). `findExistingLeadMatches` chỉ so phone,
  email, FUB link; dòng chỉ trùng tên không hiện trong khối đỏ nữa. Bỏ cờ
  `removable`.
- **Preview chạy ngay khi chọn file** (2026-10-04), không phải gõ tên event
  trước: route cho `dry_run` Event lead chưa có tên (không chặn dòng "đã có
  trong event"); Import thật vẫn bắt buộc tên event. Nút Import chỉ bật khi
  preview chạy đúng Lead type / tên event / Agent đang chọn.
- **Tên event mặc định = tên file** bỏ đuôi (vd. "Mid-Autumn Festival 0926"),
  sửa được; chỉ tự điền khi ô trống hoặc vẫn là tên tự điền từ file trước.
- **Preview hiện MỌI dòng** của file (trước chỉ 10 dòng đầu), chia trang 20
  dòng/trang, đủ các cột của mẫu (Age, Gender, Email, Ticket #, Contact Method,
  Best Time, FUB link…); bảng cuộn/kéo ngang, cột Row + Full Name đứng yên.
- Mặc định của dialog Import là **Event lead** (2026-10-04); Personal lead phải
  chọn tay.
- **Import Personal lead: chọn MỘT Agent cho cả file** (2026-10-04) thay cho
  cột Agent trong file. Route nhận `agent_email` (phải là Agent đang hoạt động ở
  Account Management), bắt buộc khi Import thật; cột Agent của file bị bỏ qua và
  không còn dòng nào bị bỏ vì "không khớp Agent". Event lead vẫn gán theo cột
  Agent như cũ.
- Event chưa tồn tại: dò "trùng trong cùng event" dùng `EVENT_NOT_CREATED_YET`
  (không chặn dòng nào) thay vì null — null là Personal lead.

## 2026-10-03 — Lead: sửa lỗi file đính kèm, bỏ Tag, drawer giống Enrollment

- **Sửa lỗi:** `/api/leads/[id]/attachments` kiểm id bằng regex thiếu nhóm
  `{3}-` (từ `6575485`, 2026-09-30) nên MỌI lead bị coi là id sai — drawer báo
  "Invalid lead id." và không xem/đính kèm được file trên production từ đó.
- **Import file Excel nhiều sheet:** đọc sheet khớp mẫu cột nhiều nhất thay vì
  luôn sheet đầu (file "Mid-Autumn Festival 0926.xlsx" có sheet đầu là danh
  sách hãng nên bị báo "không đúng mẫu"). Preview ghi tên sheet đã đọc.
- **Bỏ cột Tag** (nhãn cảnh báo No contact / Stale…) và ô lọc theo nó ("All
  leads (N)") khỏi bảng Lead. Cột ẩn bằng `LEAD_LIST_RETIRED_COLUMN_KEYS`; bộ lọc
  cũ lưu trong trình duyệt không được khôi phục (tránh lọc vô hình). Link
  `?alert=` từ Overview vẫn chạy. SQL tuỳ chọn
  `2026-10-03-lead-retire-tag-column.sql` archive cột trong Table Config.
- Drawer Lead cùng khung với Enrollment: trên-trái cố định (tên, FUB link có
  nút mở, mô tả gọn "Show more", file), "Lead details" 3 cột cuộn riêng, comment
  bên phải; ô viết comment cùng kiểu Task/Enrollment. Nút Add lead ra ngoài cùng
  bên phải.

## 2026-10-03 — Lead: Agent và Collaborators lấy từ danh sách Agent

- Bộ lọc Assignee, ô Agent (bảng, drawer, gán hàng loạt), Assign to của
  Personal lead và ô Collaborators giờ liệt kê **các Agent ở Account Management
  → Agent membership** (`task_agents`), thay cho danh sách người có quyền Lead
  (vốn toàn admin). Agent không cần tự có quyền Lead: Assistant của họ xem và xử
  lý lead.
- Server nhận người được gán / Collaborator là Agent HOẶC người có quyền Lead
  (`fetchLeadMemberEmails`, `/api/leads/assign`) — lead cũ đang giao cho admin
  không bị chặn sửa.
- Bộ lọc Assignee giữ thêm những người đang giữ lead mà không phải Agent, để vẫn
  lọc được lead cũ của họ. Tên hiển thị lấy từ Agent + người có quyền Lead.

## 2026-10-03 — Agents + Assistant membership chuyển sang Account Management

- Danh sách Agent (`task_agents`) và quan hệ Agent → Assistant (`agent_members`)
  giờ sửa ở **Account Management → tab Agent membership**; Table Configuration
  bỏ tab "Assistant Membership" và không còn nạp danh bạ công ty / quan hệ
  agent-assistant.
- Không đổi dữ liệu, API hay quyền: vẫn `/api/config/agents` và
  `/api/config/assistants`, vẫn cổng `loadConfigAdmin` (task.manage + admin).
  Tab chỉ hiện (và dữ liệu chỉ nạp) cho người qua cổng đó; trang Account
  Management vẫn đòi `management.account_manager`. Kiểm production 2026-10-03:
  3 người có quyền sửa Agent đều có `management.account_manager` — không ai mất
  quyền.
- Mọi nơi đọc hai bảng (Task board, Lead, Enrollment, thông báo, Import lead)
  đọc thẳng DB nên không bị ảnh hưởng. Các câu hướng dẫn trong Lead
  (Distribute pool, Import) trỏ sang chỗ mới.
- `DropdownSelect` tách khỏi ConfigClient thành `_shared/DropdownSelect.tsx`.

## 2026-10-03 — Lead Import theo mẫu cột cố định

- Import đọc thẳng 13 cột của mẫu (Full Name, Age, Gender, Phone Number, Email,
  Ticket #, Contact Method, Best Time to Contact, Insurance Needs, Client's
  Note, Agent, FUB link, Note). Bỏ bảng map cột và gợi ý map bằng AI
  (`/api/leads/import/suggest-mapping`, `lib/ai/import-mapping-agent.ts`).
  Dialog có nút "Download template".
- Ghi vào: name/phone/email/FUB link vào cột thật; Client's Note + Note gộp vào
  Description (mỗi phần có nhãn); 6 cột còn lại vào cột custom key cố định
  (`age`, `gender`, `ticket_number`, `contact_method`, `best_time_to_contact`,
  `insurance_needs`) — rollout `2026-10-03-lead-import-template-columns.sql`.
  Insurance Needs giữ đúng dữ liệu, KHÔNG suy ra Product.
- "Có gì ghi nấy": dòng không có số điện thoại vẫn import (cờ Required của
  Phone không áp cho import); giá trị lựa chọn chưa có thì Import tự thêm lựa
  chọn mới; `No ticket #` ghi nguyên.
- Agent theo tên → danh sách Agent ở Config → Assistant membership (bảng
  `task_agents`, cùng nguồn Task CS); bỏ dấu, cho phép khác tên đệm nếu chỉ một
  người khớp; gán ngay qua `assign_leads_manual`. Agent không cần tự có quyền
  Lead — Assistant của họ xử lý lead. Không phải Agent, không có tài khoản hay
  trùng tên → để trống, preview liệt kê kèm số dòng. Chia tự động chỉ áp cho
  lead chưa có Agent.
- Trang Lead lấy thêm tên Agent ở Config để hiện tên (không phải email) cho lead
  giao cho Agent không có quyền Lead; danh sách chọn Agent không đổi.
- 6 trường của mẫu (Age, Gender, Ticket #, Contact Method, Best Time to
  Contact, Insurance Needs) là TRƯỜNG CỐ ĐỊNH: `is_system = true`, Config không
  archive được, admin vẫn sửa lựa chọn (`is_admin_managed_system_column`). Giá
  trị vẫn ở `custom_values` dưới key cũ; `storesInCustomValues` cho chúng đi
  đường cột custom ở validate, Required, ô sửa bảng/drawer, Import. Rollout
  `2026-10-03-lead-import-fields-system.sql` (chạy sau rollout tạo cột).
- Form Add lead: 6 trường cố định nằm cùng các trường chính (sau Email), không
  còn ở mục "Custom fields"; cột chọn nhiều có ô chọn nhiều, lưu mảng option id
  (route nhận mảng chuỗi); Age lưu số. 6 cột không ẩn mặc định vì drawer Lead
  không hiện cột ẩn mặc định.
- Product chọn NHIỀU ở form Add lead và Import (cùng luật ô Product trên bảng:
  Unknown đứng một mình). Route nhận `products`; client cũ gửi `product` vẫn
  chạy. Chọn người nhận: người nằm trong Distribute pool của MỘT trong các
  product đã chọn. Import chia tự động theo product chính (phần tử đầu).
- Preview là route Import chạy `dry_run` (không ghi). Khách cũ — trùng tên,
  phone, email hoặc FUB link (so theo id người) với lead đang có — hiện đỏ trên
  đầu; tick "Remove" để bỏ dòng, không tick thì vẫn import. Trùng số trong cùng
  event thì khoá ở trạng thái bỏ (DB không cho ghi).
- Chặn trùng trong file: phone, không có thì FUB link, không có nữa thì email.
- Sửa: CSV UTF-8 không còn vỡ tiếng Việt (`codepage: 65001`); cột
  dropdown/multiselect import được (nhãn → option id; trước đây cả dòng bị loại
  vì "invalid option"). Trần file 5 MB → 4 MB (Vercel chặn body > 4.5 MB).

## 2026-10-03 — Lead: Lead type, Collaborators kiểu ô người, trả lời comment

- **Lead type** (Event lead / Personal lead) suy ra từ ô Event, KHÔNG có cột
  mới: có event là Event lead, không có event là Personal lead
  (`src/lib/leads/lead-type.ts`). Ô Event trống hiện "Personal lead" ở bảng,
  drawer và bảng Event performance; thanh lọc có thêm "All lead types".
- Form tạo lead có nút chọn loại. Event lead bắt buộc nhập Event (không có thì
  nó chính là Personal). Personal lead: không có event, mặc định gán cho người
  tạo; vẫn đổi được người — chọn trong mọi người có quyền Lead, không cần nằm
  trong Distribute pool. Route `POST /api/leads` nhận `lead_type`; client cũ
  không gửi thì giữ hành vi cũ.
- Gõ "Personal Lead" (cách đánh dấu cũ) vào ô Event giờ nghĩa là bỏ event: tạo
  mới, sửa tại chỗ đều không còn đẻ ra event tên đó; `POST /api/leads/events`
  từ chối tên này. Rollout `2026-10-03-lead-personal-event-cleanup.sql` bỏ event
  "Personal Lead" khỏi LEAD-227/228 và archive event đó.
- Trùng số điện thoại giữa các Personal lead báo "A personal lead with this
  phone number already exists." (luật chặn trùng không đổi).
- **Collaborators** dùng đúng control Assignees của Task (avatar + tên, ô tìm,
  tick nhiều người) ở form tạo, drawer và bảng. Mỗi cú tick lưu ngay qua
  `patchLead` (lạc quan, xếp hàng theo lead, hỏng thì trả lại + báo lỗi) — bỏ
  bản nháp + nút Save/Cancel. Ô bảng của Task List chuyển sang dùng chung
  `TaskAssigneeMenu` trong `TaskAssigneePicker.tsx`, hành vi Task không đổi.
- **Trả lời comment** trên Lead: nút Reply dưới mỗi comment gốc, reply hiện thụt
  vào dưới comment đó (một cấp như Task; RPC đã chặn trả lời một reply). Gửi thì
  hiện "Sending…" ngay; hỏng thì mở lại ô trả lời với chữ cũ và lỗi.

## 2026-10-02 — Đo thời gian tải chi tiết Lead

- Ba API được gọi khi mở Lead (`comments`, `interactions`, `attachments`) trả
  thêm `Server-Timing` cho auth, kiểm tra quyền/phạm vi, truy vấn nội dung và ký
  URL tệp. Log chỉ chứa thời lượng và mã trạng thái, không ghi dữ liệu hồ sơ.
- Dùng các số này cùng thời gian hiển thị trên trình duyệt để xác định bước nào
  làm drawer chờ.

## 2026-10-02 — Enrollment: ô cột tự thêm hết lệch khung

- Form tạo hồ sơ: ô cột tự thêm kiểu chữ, số, link, ngày (vd. "End Date") không
  còn hai lớp khung lồng nhau. `ControlledCustomField` bỏ viền riêng vì khung,
  viền đỏ khi thiếu và focus do `CreatePropertyField` vẽ; ô nay khớp ô Due date.
  Chỉ form tạo Enrollment dùng component này; form tạo Task và Lead không bị.
- Drawer: cột Person tự thêm (vd. "Follow up") dùng cùng menu người với
  Responsible enroll / Caller nên không còn lệch chiều cao và vị trí chữ; lưu
  lỗi thì viền đỏ như các ô tự thêm khác.

## 2026-10-02 — Enrollment: tạo hồ sơ xong không tự mở drawer

- Bỏ việc tự mở drawer sau khi tạo (Task 6/B2 của plan go-live), cho giống Task CS.
  Toast "ACA-xxx created" (kèm "— hidden by your current filters" nếu bộ lọc đang
  che) có nút **Open** để mở hồ sơ vừa tạo, hiện 8 giây.
- `Toast` dùng chung có thêm prop `action` (một nút cạnh nút đóng).

## 2026-10-02 — Task không còn bỏ lượt sửa khi bị 409 (plan instant feedback Phase 4)

- Tách `canRetryAfterConflict` sang `src/lib/collaboration/conflict-retry.ts`, nhận
  bảng khoá riêng của từng module; Enrollment giữ nguyên hành vi qua bảng của nó.
- `patchTask`: bị 409 mà không ai đổi các trường của lượt này (bảng Task: `status`
  kéo theo `closed_at`, `position` theo `status`, `done_reviewed` theo cột review)
  thì gửi lại MỘT lần với `updated_at` mới; cùng trường bị đổi thì vẫn báo xung đột
  và hiện bản mới nhất. Trước đây mọi 409 đều làm mất lượt sửa, kể cả khi mốc giờ
  chỉ bị đẩy lên vì người khác comment.
- `changeAssignee`: bị 409 mà bản mới nhất đã đúng ý (đã có / đã không còn người
  đó) thì coi như xong; chưa thì gửi lại một lần.

## 2026-10-02 — Chuông, ảnh đại diện, công tắc rule stage (plan instant feedback T3.5–T3.7)

- Chuông: đánh dấu đã đọc kiểm `response.ok`; lỗi thì chỉ trả lại đúng những
  thông báo lượt đó đã đổi và lấy số chưa đọc chuẩn từ server (`loadSummary`).
  Sửa lỗi nhỏ: trước đây số trên chuông bị trừ cả thông báo đã đọc rồi.
- Settings: ảnh đại diện mới hiện ngay (ảnh xem trước) trong lúc tải lên; xoá ảnh
  ẩn ngay. Lỗi thì trả ảnh cũ.
- Config: ô Final Stage / QC của stage Enrollment đổi ngay qua lớp phủ và không
  còn khoá cả trang Config (`run(..., { lock: false })`); vẫn khoá đúng stage đó
  tới khi lưu và tải lại xong.

## 2026-10-02 — Account Manager, Time Off, Customer Registration không còn khoá cả màn (plan instant feedback T3.1–T3.3)

- Account Manager: công tắc Alerts chỉ khoá đúng công tắc đó (trước đây khoá cả
  dòng: Edit, Role, Reset, Delete). Sửa tên/email/agent ID: hộp đóng và dòng đổi
  ngay qua lớp phủ; server từ chối thì mở lại hộp với dữ liệu vừa nhập. Lớp phủ
  đã xác nhận tự hết tác dụng khi `router.refresh()` mang về danh sách mới. Tạo,
  đổi role, reset mật khẩu, xoá vẫn chờ server.
- Time Off: Approve/Decline/Cancel đóng hộp ngay, dòng hiện "Approving…" /
  "Declining…" / "Cancelling…"; các đơn khác vẫn bấm được (trước đây một cờ `busy`
  chung khoá mọi nút trong hàng đợi). Số dư và lịch chỉ đổi khi server xác nhận;
  lịch tải lại chạy nền. Lỗi thì mở lại hộp với ghi chú vừa nhập (trừ khi đang mở
  hộp của đơn khác). Thêm/xoá ngày nghỉ công ty cũng tải lại lịch chạy nền.
- Customer Registration (Health, P&C): `loadHistory({ silent })` tải lại không bật
  overlay của cả bảng. Xoá dòng biến mất ngay; sửa trong hộp đóng ngay và dùng
  `entry` server trả về, lỗi thì trả dòng cũ và mở lại hộp; sửa trong ô bị lỗi chỉ
  trả đúng ô đó về giá trị cũ; gửi dòng mới chèn ngay các dòng POST trả về. Cảnh
  báo "Google Sheet sync failed" của lượt sửa nay được hiện. Ghi Sheet vẫn trong
  request (QĐ-F).

## 2026-10-02 — ACA Overview: gán người phụ trách và bật/tắt hàng đợi đổi ngay (plan instant feedback T2.8)

- Ô gán người phụ trách hiện ngay người vừa chọn trong lúc chờ server; lỗi thì về
  người cũ và hiện "Failed" như trước. Ô vẫn khoá tới khi xong vì lượt sau cần
  `expected_updated_at` mới.
- Ô tick hàng đợi đổi ngay qua lớp phủ, khoá theo từng người (trước đây một người
  đang lưu là chỉ người đó, nhưng phải chờ thêm một lượt tải lại cả Overview). Tắt
  thì thẻ biến mất ngay; bật thì chờ thẻ thật từ server vì số Open/Over limit do
  server tính. Tải lại Overview chạy nền; hỏng thì giữ lớp phủ.

## 2026-10-02 — Tạo task/hồ sơ Enrollment: form đóng khi server tạo xong, file tải nền (plan instant feedback T2.1)

- Thêm `uploadWithConcurrency` (`src/lib/attachments/background-uploads.ts`, tối đa
  3 file cùng lúc, trả file lỗi theo thứ tự đầu vào) và hook
  `useBackgroundUploads` (toast tiến trình, nhắc khi đóng tab lúc còn file đang tải).
- Tạo task: form đóng ngay khi `POST /api/tasks` trả về; file tải nền với key cố
  định của từng file (`silent=1`), có file vào được thì phát
  `publishTaskDataInvalidation` như trước. File lỗi: toast nêu tên và bảo mở task
  để đính kèm lại (thay cho việc giữ form mở để bấm Create lần nữa).
- Tạo hồ sơ Enrollment: trả về ngay sau POST để form đóng, drawer mở. File tải nền
  với key cố định (trước đây mỗi lần gọi tạo key mới) rồi đọc lại hồ sơ như bản
  sửa lỗi 2026-09-30; nếu người dùng đã sửa trong lúc file đang tải thì chỉ nâng
  bản đã xác nhận và phủ lại các lượt chờ, không đè giá trị đang hiện.

## 2026-10-02 — Sửa/xoá comment và ghi tương tác lead hiện ngay (plan instant feedback T2.4, T2.5)

- Comment Task/Enrollment: xoá thì comment biến mất ngay, giữ "tombstone" tới khi
  danh sách tải về không còn id đó (lượt tải cũ không làm nó hiện lại); lỗi thì
  hiện lại kèm thông báo ở cấp thread. Sửa thì form đóng ngay, chữ mới hiện tại
  chỗ kèm "Saving…", rồi thay bằng `comment` PATCH trả về; server từ chối (kể cả
  409) thì form mở lại với đúng chữ vừa gõ. Tải lại thread chạy nền, không còn
  chờ (Enrollment từng chờ tải lại cả chi tiết lẫn danh sách).
- Drawer Lead: hộp ghi tương tác đóng ngay, dòng "Saving interaction…" hiện trong
  feed; lỗi thì mở lại hộp với nội dung cũ, giữ `client_request_id` để thử lại
  không tạo trùng. Comment hiện ngay và xoá ô nhập; lỗi thì trả chữ về ô nhập.
  Status/follow-up/số lần liên hệ của lead vẫn chỉ đổi khi server trả về.

## 2026-10-02 — Leads: gán và tạo lead đổi ngay, tải lại nền không đè (plan instant feedback T2.2, T2.3)

- Gán một lead đổi tên người được gán ngay, qua cùng lớp phủ `pendingPatchesRef`
  và hàng đợi theo lead của `patchLead`; lỗi thì trả về bản trước nhưng giữ các
  lượt sửa sau còn chờ. Gán hàng loạt đổi mọi dòng ngay, chỉ hoàn lại đúng những
  dòng RPC không gán (vd. đã archive), giữ lựa chọn + lý do khi cả request hỏng.
  Quy tắc "ai gán sau thắng" giữ nguyên (route không kiểm `updated_at`).
- `reload` của danh sách lead (sửa lỗi có sẵn): phủ lại các lượt sửa đang chờ lên
  ảnh chụp tải về, và bỏ kết quả của lượt tải bắt đầu TRƯỚC một lần ghi cục bộ
  (bộ đếm `leadsWriteVersionRef`, như Task Board) rồi chạy lại. Trước đây lượt
  tải nền trả về đúng lúc đang lưu làm ô nháy về giá trị cũ.
- Tạo lead: hộp đóng ngay khi server tạo xong, không còn chờ tải lại cả danh sách
  và tải từng file. Trang nạp đúng dòng mới qua `patchLeadsById` (có tên event);
  file tải nền tối đa 3 cái cùng lúc với key cố định, có toast tiến trình và
  nhắc khi đóng tab lúc còn file đang tải.

## 2026-10-02 — Bộ khung optimistic dùng chung, thí điểm công tắc SLA; Overview gán không chờ tải lại (T2.0, T2.7)

- Thêm `src/lib/collaboration/optimistic.ts` (`requestJson`, `MutationError`,
  `runOptimistic` có `isLatest` để lượt cũ không đè lượt mới,
  `createMutationTracker`), `use-pending-keys.ts`, chuyển `createKeyedSerializer`
  sang `src/lib/collaboration/keyed-serializer.ts` (Leads export lại).
- Công tắc SLA ở Config đổi ngay qua lớp phủ, server trả lời thì thay bằng rule
  thật; 409 vẫn tải lại rules. Dòng chỉ đổi vị trí sắp xếp khi đã xác nhận.
- Gán task ở Workload Overview: vòng xoay tắt ngay khi POST xong, tải lại Overview
  chạy nền (trước đây chờ thêm một lượt tải lại cả Overview).

## 2026-10-02 — API Task/Enrollment trả lời trước khi phát realtime (plan instant feedback T1.0–T1.2)

- `insertNotifications` và `insertEnrollmentNotifications` có tuỳ chọn
  `deliverAfterResponse`: **dòng thông báo vẫn ghi trong request** (dữ liệu,
  phải bền), chỉ phần phát realtime + push chạy trong `after()`. Ngoài request
  scope thì phát luôn như cũ. Lỗi phát ghi log `task.notification.delivery_failed`
  / `enrollment.notification.delivery_failed`.
- Các API Task tạo, sửa, archive, gán ở Overview, gán/bỏ gán người, reopen,
  unlock overdue không còn chờ realtime (từng giữ response tới khoảng 3 giây khi
  Realtime chậm). Rotation hàng đợi vẫn ghi trong request vì nó quyết định người
  được gán kế tiếp.
- `PATCH /api/enrollment/[id]` không đọc lại hồ sơ sau khi ghi (bỏ 3 truy vấn):
  RPC `patch_enrollment_atomic` đã trả cả dòng; số comment/file lấy từ bản đã nạp
  lúc kiểm quyền. `POST /api/enrollment` phát thông báo sau response.
- Header `Server-Timing` cho nhánh thành công của `POST /api/tasks`,
  `PATCH /api/tasks/[id]`, `POST /api/enrollment`, `PATCH /api/enrollment/[id]`,
  `POST /api/entries` (có mốc `sheet` cho lượt ghi Google Sheet); log
  `mutation.conflict` (chỉ id) khi Task/Enrollment trả 409.

## 2026-10-02 — Admin điều khiển chuông, popup và Web Push theo người dùng

- Thêm RBAC permission `management.notification_alerts`, bảng preference và API
  Account Manager để bật/tắt alert cho từng tài khoản. Thông báo vẫn nằm trong
  chuông và số chưa đọc; `mentioned`, `assigned`, `unassigned`, `reopened` vẫn
  được báo dù người dùng đã tắt alert chung.
- Chuông đọc preference ở server, còn Web Push lọc theo cùng luật ở server để
  không thể lách bằng frontend. Người chưa có dòng preference mặc định vẫn bật.
- Account Manager có cột Alerts và Settings giải thích khi admin đã tắt âm thanh
  hoặc popup. Thêm test thuần cho mute/direct/push preference.

## 2026-10-02 — Enrollment go-live hardening

- Recipient Enrollment dùng một nhóm manager thống nhất (`task.manage` + quyền xem
  toàn bộ), kiểm tra phạm vi lúc ghi và che tên/nội dung của thông báo cũ khi
  phạm vi người nhận thay đổi. Agent được thêm vào mọi luồng owner notification.
- Cron due chạy theo ngày nghiệp vụ `America/Chicago`, phân trang, giới hạn batch,
  claim marker có điều kiện và chỉ đánh dấu sau khi có người nhận; overdue gửi
  thêm manager mỗi ngày. Vercel cron chạy lúc 13:00 UTC.
- Stage notifications dùng mapping theo program, tách `qc_needed` và
  `stage_changed`, hỗ trợ Medicaid và các stage vừa key vừa QC.
- Loại actor khỏi cả hai nhóm stage recipient, gửi assignment theo đúng trường
  vừa đổi, và ghi log cố định `enrollment.notification.failed` khi fan-out lỗi.
- Redact cả `detail` của thông báo Enrollment khi mất quyền; overdue reminder
  dùng mốc `overdue_notified_at` nếu chưa có reminder để cron chạy lặp trong ngày
  không tạo thông báo trùng.
- UI yêu cầu lý do khi đổi từ stage terminal, mở record vừa tạo, trả kết quả
  `patchRecord`, hiển thị cảnh báo side effect và thêm Time Progress cho cả ba
  program. Import đổi Due reset lại các cờ nhắc.
- Realtime cấu hình được giới hạn theo scope; option Enrollment không còn bật
  banner cấu hình bảng.

## 2026-10-02 — Cột Person tự thêm: nút "Assign" như cột người hệ thống

Cột Person do admin tự thêm (vd "Follow up" của ACA/Medicare) dùng ô chung
`EditableCustomCell`, khi trống hiện "Unassigned" xám nên trông như ô chỉ đọc —
khác Responsible Enroll / Caller / Agent / Assignee hiện nút "Assign" viền đứt.
Thêm prop `surface="list"`, bật ở bảng danh sách Task CS, Enrollment và
Leads (màn chi tiết giữ nguyên "Unassigned"). Chỉ hiện khi người xem sửa được ô.
Ô nhiều giá trị dùng chung component `_shared/MultiValueBadges.tsx` (Carrier
Enrollment, cột multiselect tự thêm, Collaborators của Leads, cột nhiều giá trị
của Provider List): hiện HẾT giá trị, xuống dòng khi hết chỗ, không gom "+N";
nhãn dài có "…" thay vì bị cắt cụt.

Kèm sửa lỗi: bảng Leads không truyền danh sách người cho cột Person tự thêm, nên
menu chọn người mở ra trống — nay truyền từ danh sách tên đang có của bảng.

## 2026-10-02 — Cột ngày tạo / cập nhật: một tên, một dạng cho mọi bảng (chuẩn Task CS)

Trước đây mỗi màn một kiểu cho cùng khái niệm: Task CS "Created date" `Oct 2` /
"Last activity" `Oct 2 05:31`; Enrollment "Created time" / "Last edited time" dạng
`5m ago` rồi `2026-09-24`; Leads "Imported Date" `10/2/2026`; Provider "Added on" /
"Last updated" `10/2/2026, 12:31:51 AM`.

- **Tên** (Task CS, ACA, Medicare, Medicaid, Leads, Provider List): `Created date`,
  `Last Updated`, `Opened by`, `Last Updated by`. Task CS đổi "Last activity" →
  "Last Updated". Khoá cột không đổi → layout đã lưu, sort, Import vẫn chạy; file
  Excel xuất trước đây mang tên cũ thì Import bỏ qua cột đó như mọi cột lịch sử.
- **Dạng**: một helper chung `src/lib/table-config/date-format.ts` (tách từ
  TaskRowItem): `Oct 2` / `Oct 2 05:31`, tooltip `2026-10-02 05:31 UTC`, tính theo UTC.
- **Enrollment "Last Updated" / "Last Updated by" đổi nguồn dữ liệu**: đọc
  `last_activity_at` / `last_activity_by_email` (như Task CS) thay vì `updated_at` /
  `updated_by_email`. Cron nhắc hạn ghi `updated_by_email = 'system'` và đẩy
  `updated_at`, nên hồ sơ không ai đụng tới vẫn hiện "vừa sửa, by system" (10 hồ
  sơ lúc đổi). Áp dụng cho cả bảng, sort và Export.
- **DB**: rollout `2026-10-02-standardize-meta-column-labels.sql` đổi tên trong
  `table_column`, CHỈ những dòng còn mang tên mặc định cũ (tên admin tự đặt giữ
  nguyên). `schema.sql` seed cập nhật theo.

## 2026-10-02 — Enrollment: task manager nhận thông báo stage quan trọng

Khi enrollment chuyển vào các stage `5-Ready to Enroll`, `11-Terminated` hoặc
`12-Terminated`, hệ thống giữ thông báo cho Caller + Responsible và bổ sung mọi
account active có quyền RBAC `task.manage`. Actor thực hiện thay đổi vẫn bị loại
khỏi danh sách; recipient trùng nhau chỉ nhận một thông báo.

## 2026-10-01 — Enrollment: tạo hồ sơ kèm file rồi sửa ngay thì mất phần vừa sửa

Cheryl báo: tạo deal ở Health Obamacare Enrollment → hiện dòng bảo reload →
reload thì "mất deal". DB cho thấy hồ sơ KHÔNG mất (3 hồ sơ còn nguyên, trong
phạm vi của cô ấy); thứ mất là lượt sửa ngay sau khi tạo. Cả ACA / Medicare /
Medicaid đều dính (chung `EnrollmentClient`).

**Chuỗi nguyên nhân:** upload file ở form tạo mới gọi `enrollment_touch_activity`
→ đẩy `updated_at` lên; tab của người tạo bỏ qua tín hiệu do chính nó phát
(`live-sync.ts`) nên dòng kẹt ở mốc lúc tạo → lượt sửa đầu gửi mốc cũ → 409 →
client BỎ lượt sửa và báo "canonical data was reloaded" → người dùng reload trang,
thấy phần vừa sửa đã mất.

**Sửa:**
- Sau khi upload file lúc tạo, đọc lại hồ sơ từ server để dòng có mốc mới.
- `patchRecord`: 409 mà không trường nào trong patch bị người khác đổi
  (`canRetryAfterConflict`, so từng trường, `custom_values` so từng khoá) thì gửi
  lại MỘT lần với bản mới nhất. Còn so cả cột server tự cập nhật: stage so
  `closed_at`/QC, QC so stage hiện tại, Carrier so `carrier_id`. Có trường liên
  quan bị đổi thì không đè — báo xung đột.
- Câu báo xung đột nói rõ "chưa lưu, dữ liệu mới nhất đã hiện, làm lại", không
  còn chữ "reloaded" xúi người dùng reload trang.
- Banner "Table configuration changed" khi đang mở form New enrollment: bảo lưu
  hoặc huỷ trước, ẩn nút Reload. Form có dữ liệu chưa lưu thì trình duyệt hỏi lại
  trước khi reload / đóng tab.

Plan: `docs/superpowers/plans/2026-09-30-enrollment-create-then-edit-conflict.md`.

## 2026-09-30 — Tệp đính kèm tối đa 4MB, quá thì bảo chia nhỏ

CS báo một tệp PDF 10.3MB thử 10 lần trong 2 ngày vẫn "Attachment upload failed".

**Nguyên nhân:** tệp đi xuyên qua API route, và Vercel chặn mọi request body
trên **4.5MB** ngay từ cửa, trước khi tới code. App tự đặt trần 15MB nên giao
diện cho chọn, rồi Vercel chặn, và người dùng chỉ thấy lỗi chung chung. Đọc DB
production: 638 tệp đính kèm (task + enrollment), **không tệp nào trên 4.5MB**,
lớn nhất 3.96MB — trần 15MB chưa bao giờ dùng được.

**Sửa (bản vá):** `TASK_ATTACHMENT_MAX_BYTES` 15MB → **4MB** (chừa chỗ cho phần
bao multipart). Mọi ô chọn tệp — comment, form tạo task, tạo hồ sơ enrollment,
panel đính kèm — đều kiểm qua hằng số này, nên chọn tệp quá cỡ là báo ngay:
"File is too large (max 4MB). Please break it down into smaller files and upload
them separately." Bảo **chia** tệp ra chứ không bảo nén: bản scan nhiều trang
tách vài tệp là xong, nén thì người dùng không biết làm và dễ mờ chữ.

Hệ quả: với 4MB/tệp, trần số tệp (50) giờ chặn trước trần tổng dung lượng
(250MB); trần tổng chỉ còn là lưới an toàn.

**Chưa làm:** sửa gốc để nâng trần thật — trình duyệt tải thẳng lên Supabase
Storage bằng signed upload URL thay vì đi qua route.

## 2026-09-29 — Carrier (ACA / Medicare) chọn được nhiều hãng

Trước đây Carrier là một ô `carrier_id` (một khoá ngoại). Đổi kiểu cột trong
Table Configuration không làm được: cột hệ thống bị khoá kiểu, và dữ liệu chỉ
chứa được một id.

**Cách lưu** (cùng mẫu `leads.products` / `leads.product`):

- Cột mới `enrollment_records.carrier_ids uuid[]` là nguồn sự thật, giữ **thứ tự
  người dùng chọn**.
- `carrier_id` vẫn giữ và luôn = `carrier_ids[1]`, do trigger
  `enrollment_sync_carrier_ids` duy trì, có CHECK chặn lệch. Nhờ vậy khoá ngoại,
  ràng buộc Medicaid, Overview ("đã điền Carrier chưa" — Overview không chia
  theo hãng nên không phải đổi) và mọi đường ghi một hãng kiểu cũ vẫn đúng.
- Trigger chặn hãng không thuộc bộ Carrier của đúng chương trình
  (`ENROLLMENT_CARRIER_INVALID`), nhưng chỉ kiểm hãng MỚI thêm: hồ sơ đang giữ
  một hãng đã archive vẫn sửa được. API cũng giữ lại hãng đã archive mà hồ sơ
  đang có khi người dùng tick thêm hãng khác.
- `enrollment_option_usage_count(s)` đếm cả hãng thứ hai trở đi — chúng không
  có khoá ngoại nào che, nên Config phải biết chúng đang được dùng.

**API**: tạo / sửa / import nhận `carrier_ids` (mảng); vẫn nhận `carrier_id`
một giá trị từ tab cũ đang mở trong lúc deploy. Import/Export: ô Carrier ghi các
nhãn cách nhau bằng dấu phẩy. Bộ lọc Carrier khớp khi hồ sơ có **một hãng bất
kỳ** trong bộ lọc.

**Rollout** `supabase/rollouts/2026-09-29-enrollment-multi-carrier.sql` — chạy
TRƯỚC khi deploy. Hai hàm ghi được **vá tại chỗ theo từng đoạn chữ** (mỗi đoạn
phải xuất hiện đúng 1 lần, không thì dừng cả file) vì repo có hai phiên bản hàm
và không biết chắc production chạy bản nào. Đã chạy thử trên PGlite với CẢ HAI
phiên bản, và trên DB dựng từ `schema.sql` mới. Code lỡ lên trước rollout thì
danh sách vẫn đọc được (tự bỏ cột `carrier_ids`), chỉ sửa Carrier là lỗi.

## 2026-09-29 — Lead Management: 3 lỗi chặn go live

Tìm ra khi rà toàn bộ luồng Lead trước go live.

- **Sửa nhanh hai lần trên cùng một lead báo nhầm "Someone else changed this
  lead".** Route PATCH đọc dòng rồi ghi có điều kiện `updated_at` không đổi, nên
  hai PATCH song song trên cùng lead (tick hai product liền tay) thì lượt sau
  luôn thua lượt trước. Nay client **xếp hàng PATCH theo từng lead**
  (`createKeyedSerializer`), khác lead vẫn song song. Bản server trả về được phủ
  thêm các lượt còn chờ (`overlayPendingPatches`) để ô Product không nhảy lùi rồi
  gửi đi mảng thiếu product. Drawer giờ cũng nhận bản lạc quan — trước đây nó
  đứng yên nên cú tick thứ hai trong drawer làm rơi product của cú đầu. Mọi lỗi
  PATCH (không riêng 409) kéo lại dòng thật khi hết hàng chờ.
- **Comment xong bấm Archive luôn bị từ chối lần đầu.** RPC comment đẩy
  `leads.updated_at` lên nhưng màn hình giữ mốc cũ, mà Archive gửi kèm mốc đó.
  Nay drawer cập nhật mốc từ `lead_updated_at` (`touchLeadUpdatedAt`, không bao
  giờ lùi mốc), và route comment **broadcast** để tab khác cũng cập nhật.
- **Log tương tác xong cột Event trống.** RPC trả dòng `leads` thô không có tên
  event, client thay cả dòng bằng nó. Route interactions nay trả kèm
  `event_name` (đọc chung truy vấn kiểm quyền sẵn có, không thêm round-trip).

## 2026-09-29 — Lead có thêm product Life và Unknown

Lead trước đây chỉ có P&C và Health, và "không có product" (mảng rỗng) là trạng
thái riêng, bị Distribute bỏ qua. Nay có bốn product: **P&C, Health, Life,
Unknown**.

**Unknown thay chỗ "không có product"** (chốt với user): chỉ còn một cách nói
"chưa biết khách quan tâm gì".

- Trigger `lead_sync_primary_product` ghi mảng rỗng / `product` null thành
  `['unknown']`. Mọi lead đang rỗng được backfill sang Unknown.
- **Unknown đứng một mình**: có product thật thì Unknown bị bỏ; chọn Unknown ở
  ô Product là bỏ mọi product khác; bỏ tick product cuối thì về Unknown. Luật
  này có ở cả trigger lẫn TS (`normalizeLeadProducts` / `toggleLeadProduct`
  trong `lib/leads/types.ts`), để UI hiện đúng thứ DB sẽ lưu.
- Import không chọn product → Unknown, và **chia tự động được** nếu Unknown
  bật auto-assign (trước đây trả "Pick a product to auto-assign").
- Trigger giờ **chặn** giá trị product lạ (`LEAD_PRODUCT_INVALID`) thay vì lặng
  lẽ bỏ đi.

**Distribute pool** có 4 tab product + Agent config (thêm cột tick Life/Unknown).
Life và Unknown có vòng xoay, cờ auto-assign và ngưỡng cảnh báo riêng như P&C và
Health. Chưa ai được tick nhận hai product này; auto-assign mặc định tắt.

**Hệ quả cần biết:** lead Unknown đã có người nhận giờ **bắt đầu có cảnh báo**
(no-contact / stale / max attempts) theo ngưỡng của Unknown (mặc định 24h / 3
ngày / 4 lần). Trước đây lead không có product không bị chấm cảnh báo.

Rollout: `supabase/rollouts/2026-09-29-lead-life-unknown-products.sql` — **chạy
trước khi deploy code** (code mới ghi `life`/`unknown`, CHECK cũ sẽ chặn).

## 2026-09-25 — Thông báo tới trễ khi realtime lỡ ping

CS phản ánh nhận thông báo assign trễ 15–20 phút dù đang mở portal.

**Đo trên production (14 ngày): backend không chậm.** Từ lúc hành động xảy ra
tới lúc ghi dòng thông báo — `assigned` trung vị **0,84s**, `task_created` trung
vị **1,22s**, không một ca nào chạm 60 giây. Toàn bộ độ trễ nằm ở khâu giao tới
trình duyệt.

**Vì sao đúng tầm 15–20 phút:** khi realtime lỡ ping, thứ kéo thông báo ra là
lần nạp đầy đủ kế tiếp — thường do **thông báo kế tiếp** của chính người đó kích
hoạt. Khoảng cách giữa hai thông báo liên tiếp của cùng một người: trung vị 1,8
phút, p90 38 phút, **20% vượt 15 phút**.

**Lỗ hổng:** vòng lặp nền chỉ gọi `loadSummary`, mà hàm đó chỉ đổi con số trên
chuông — không dựng toast, không kêu chuông, không tạo popup. Chỉ `load()` mới
làm. Nên số nhảy mà không có gì báo.

**Sửa:** `mode=summary` trả thêm `latestAt` (thời điểm thông báo mới nhất trong
cả ba bảng). Vòng lặp nền so mốc, mới hơn thì nạp đầy đủ.

Ba quyết định thiết kế, đều do review của codex chỉ ra chỗ sai trong bản đầu:

- **Mốc là THỜI ĐIỂM, không phải số chưa đọc.** `unread` là tổng của ba bảng và
  lên xuống hai chiều: một cái mới tới (+1) đúng lúc một cái cũ được đọc ở tab
  khác (−1) thì tổng không đổi và vòng lặp bỏ lỡ hẳn.
- **Mốc chỉ tiến SAU khi nạp thành công.** `load()` nay trả `boolean`. Tiến mốc
  trước là request hỏng một lần thì mọi lượt sau thấy mốc bằng nhau rồi thôi —
  mất thông báo vĩnh viễn.
- **Chặn chồng lượt summary.** Một lượt chậm trả về sau lượt mới hơn sẽ ghi đè
  mốc bằng dữ liệu cũ.

Đã cân nhắc và **bỏ** hai hướng từng định làm: hạ nhịp poll theo "im lặng quá 5
phút" (im lặng với một CS đang rảnh là bình thường, không phải realtime chết), và
thêm log khi broadcast hỏng (`sendBroadcastMessages` đã `console.error` sẵn, phủ
cả enrollment lẫn time-off).

Ba truy vấn `latestAt` chạy song song với bốn truy vấn đếm sẵn có nên không cộng
dồn độ trễ: đo thật `counts ≈ 420ms` cho cả bảy.

## 2026-09-25 — Nút Assign ở CS Workload Overview phải bấm hai lần

Bấm Assign lần đầu trượt, bấm lại mới được.

RPC `assign_unassigned_task` kiểm `updated_at` **trước** ba điều kiện thật của
việc nhận (còn `backlog`, chưa có `assignee_email`, chưa có dòng
`task_assignees`), và cả hai cùng ném `ASSIGN_CONFLICT`. Mà `updated_at` bị đổi
bởi những việc chẳng liên quan tới quyền nhận — ai đó vừa bình luận là đủ.

**Đo trên production:** một task `backlog` chưa ai nhận có `updated_at` mới hơn
`created_at` đúng **54 giây**; gọi RPC với timestamp cũ trả `ASSIGN_CONFLICT`.
Và task đã có người nhận thì gọi với `p_expected_updated_at = null` **vẫn** trả
`ASSIGN_CONFLICT` — tức row lock cộng ba điều kiện kia mới là thứ bảo vệ thật.

**Sửa:** route truyền `null` thay vì timestamp. Không sửa RPC nên **không cần
rollout**, và người gọi sau vẫn dùng được kiểm tra đó nếu thật sự cần. Bỏ luôn
`expectedUpdatedAt` khỏi client và thân request.

Không đụng CAS của sửa bình luận và Enrollment — chúng ghi dữ liệu tổng quát
hơn, cần đánh giá riêng.

## 2026-09-24 — Sửa cơ chế phóng to / kéo ảnh trong ô xem trước tệp đính kèm

Phóng to xong thì không kéo ảnh sang trái phải được. **Ba nguyên nhân chồng
nhau**, sửa một cái không đủ:

1. `transform: scale()` **không làm phần tử chiếm thêm chỗ**, nên khung
   `overflow-auto` không thấy có gì tràn và thanh cuộn không bao giờ hiện.
2. Kể cả có thanh cuộn: `items-center` trên một khung cuộn thì phần tràn ở mép
   TRÁI/TRÊN nằm ngoài vùng cuộn được — không với tới được nửa bên trái.
3. Không hề có cơ chế kéo. Ảnh nằm trong một `<button>` chỉ biết phóng to.

**Sửa:** khung chuyển sang `overflow-hidden`, ảnh kéo bằng `translate` với
pointer events. Kéo dưới 4px vẫn tính là một cú bấm để nút phóng-khi-bấm không
mất; kéo quá thì không phóng nữa, nếu không mỗi lần kéo xong ảnh lại nhảy thêm
một nấc.

Thêm: lăn chuột để phóng **quanh vị trí con trỏ** (chỗ đang xem đứng yên thay vì
trôi đi sau mỗi nấc), phím mũi tên để kéo bằng bàn phím, và giới hạn kéo để
không lôi được ảnh ra khỏi khung. Mức phóng tối đa 3x → 6x vì 3x không đủ đọc
chữ trên ảnh chụp màn hình.

Toán kéo/phóng tách sang `src/lib/tasks/preview-pan.ts` để test được — sai ở đó
thì người dùng lôi ảnh ra khỏi khung rồi không biết đường lấy lại, một lỗi rất
khó thấy khi chỉ đọc JSX. Hai bài test đầu tiên bắt được hai lỗi thật: `-0` lọt
ra từ `Math.max`, và khung chưa đo được (rộng 0) thì công thức cho phép kéo đi
đâu cũng được.

**Bổ sung 25/09:** hai lỗi còn sót. Một là đo kích thước ảnh ngay trong `onLoad`
— lúc đó ảnh vẫn mang class `hidden` của lần render trước nên `offsetWidth` trả
về 0, hộp bao thành 0, và không bao giờ coi là tràn khung: không có bàn tay,
kéo hướng nào cũng vô hiệu, dù zoom 150%. Đã chuyển sang `ResizeObserver` gắn
trên thẻ ảnh. Hai là giới hạn kéo quá chặt — chỉ cho kéo bằng nửa phần tràn nên
không thể đưa một góc ảnh vào giữa khung; nay cho kéo gần như tự do, chỉ chừa
lại 80px để ảnh không biến mất hẳn.

Kích thước ảnh và khung để trong state, không đọc ref lúc render: vừa sai luật
React vừa không đáng tin — lần render đầu ref còn null, và đổi cỡ cửa sổ thì
không ai vẽ lại. Cỡ khung theo dõi bằng `ResizeObserver`.

## 2026-09-24 — Sửa lỗi không sửa/xoá được bình luận trên hồ sơ Enrollment

**Triệu chứng:** bấm Save khi sửa bình luận thì hiện lỗi Postgres thô
`new row for relation "enrollment_activity" violates check constraint
"enrollment_activity_type_check"` và bình luận không được lưu. Xoá bình luận
cũng hỏng y hệt, chỉ là chưa ai thử.

**Nguyên nhân:** hai RPC `edit_enrollment_comment` và `delete_enrollment_comment`
ghi hoạt động kiểu `comment_edited` / `comment_deleted`. `schema.sql` CÓ khai hai
giá trị đó, nhưng bảng được tạo bằng `create table if not exists` — câu đó không
đụng tới bảng đã tồn tại, nên constraint trên production vẫn là bản cũ. Code đi
trước, constraint ở lại phía sau, và không có gì báo cho ai biết.

**Sửa:** rollout `2026-09-22-fix-enrollment-activity-comment-types.sql` (đã chạy),
cộng một khối tự-sửa constraint trong `schema.sql` để lần sau thêm loại hoạt động
mới thì schema tự hội tụ — đúng cách `task_activity` và `task_notifications` đã
làm từ trước, và cũng là lý do hai bảng đó không dính.

**Đã rà toàn bộ database** xem còn chỗ nào lệch tương tự không: 16 check
constraint kiểu danh-sách-giá-trị trên 67 bảng, **chỉ đúng một chỗ lệch là chỗ
này**. Ghi lại ở `docs/db-constraint-audit-2026-09-22.md`, kèm hai việc đáng
theo dõi: 12 constraint khác chưa có khối tự sửa nên đi được đúng con đường này,
và hai bảng `import_request` / `import_request_row` rỗng mà không dòng code nào
nhắc tới.

Cũng ghi lại một khe hở: `scripts/check-schema-drift.mjs` dò bảng, cột, RPC và
quyền nhưng KHÔNG dò check constraint — đó chính là đường để lỗi này ra
production mà không ai chặn được.

## 2026-09-21 — Quyền `task.import` tách riêng khỏi `task.export`

**Quyền mới `task.import`.** Export chỉ ĐỌC; Import GHI ĐÈ hàng loạt — một file
sai sửa hàng trăm dòng trong một lượt. Cho người ta quyền kéo dữ liệu ra không
có nghĩa là cho quyền đẩy dữ liệu vào, nên hai thứ này là hai quyền, không suy
ra từ nhau và cũng không suy ra từ vai trò quản lý. Có test khoá lại cả hai
chiều.

**Lỗ đang có trước thay đổi này:** Export và Import của Provider List chỉ gác
bằng `automation.provider_finder` — tức ai vào được màn hình đó là kéo được cả
bảng ra file và ghi đè được toàn bộ. Nay đòi THÊM `task.export` / `task.import`
(thêm chứ không thay: người không được vào Provider List thì vẫn không được
đụng dữ liệu của nó).

**Enrollment Import** đổi từ `actor.isManager` sang `task.import`. Đây vừa là
siết vừa là nới: admin không tự động có quyền nhập nữa, nhưng người không phải
admin có thể được cấp quyền này mà không phải cho luôn cả quyền quản lý.

Nút Export/Import trên màn hình gác cùng điều kiện với API.

**Rollout bắt buộc chạy TRƯỚC khi deploy code:**
`supabase/rollouts/2026-09-21-task-import-permission.sql`. `role_permissions.permission_key`
có khoá ngoại tới `permissions(key)`, nên thiếu dòng quyền thì màn Role Manager
lưu quyền sẽ hỏng với lỗi khoá ngoại. Rollout cấp sẵn quyền cho vai trò Admin,
vì schema dựng Admin bằng `cross join permissions` — không cấp thì chính admin
cũng không thấy nút Import.

Mô tả `task.export` cập nhật cho đúng: nay phủ cả bảng Provider chứ không chỉ
task và enrollment.

## 2026-09-19 — Enrollment: Import Excel cho ACA / Medicare / Medicaid

Export đã có sẵn; nay thêm **cột `ID` đứng đầu file** để vòng Xuất → sửa trong
Excel → Nhập lại thành CẬP NHẬT thay vì tạo thêm bản ghi trùng.

**Import khớp cột theo tên, không có bước map** — cùng luật với Provider List.
Khác chỗ khó hơn: bảng này lưu **id** cho Stage/Carrier/Payment… và **email**
cho Agent/Caller/Responsible, trong khi file xuất ra ghi **nhãn** và **tên
người**. Nên đọc file xong còn phải dịch ngược, và **dịch không ra thì BỎ DÒNG**
chứ không ghi null đè lên giá trị đang đúng — gõ sai chính tả một nhãn mà xoá
mất Stage của hồ sơ là hỏng dữ liệu một cách im lặng.

Kiểm trên file xuất thật của ACA: **18/18 tiêu đề khớp, 34/34 dòng đọc lại
được, 0 dòng bị bỏ**, nhãn đã dịch đúng về id và tên người về email.

**Tên trùng nhau thì bỏ dòng, không chọn bừa.** Gán nhầm hồ sơ cho đồng nghiệp
trùng tên là lỗi không ai phát hiện cho tới khi có người đi hỏi vì sao mình có
hồ sơ lạ.

**Cột không nhận giá trị từ file:** `Key` (số hiệu do database sinh), `QC` (chỉ
tick được ở stage có `triggers_qc`, nhập từ file chỉ tạo một loạt lỗi khó hiểu)
và nhóm Created/Last edited (lịch sử, một file Excel không được viết lại).

**Cột tuỳ chỉnh ép về đúng kiểu.** Cột `number` nhận số chứ không nhận chuỗi —
bỏ bước này là API trả "Invalid custom value", đúng lỗi gặp khi thử nhập thật
lần đầu. Dropdown/multiselect tuỳ chỉnh cũng dịch nhãn sang id lựa chọn.

Ngày nhận cả ba kiểu Excel trả về: chuỗi ISO, chuỗi kiểu Mỹ, và **số sê-ri**
(`46118`). API chỉ nhận `YYYY-MM-DD` nên phải quy về trước khi gửi.

Hai khác biệt CÓ Ý so với tạo/sửa từng hồ sơ trên màn hình:

- **Chỉ manager nhập được.** Sửa hàng loạt là thao tác cấp quản trị, và kiểm
  phạm vi theo từng agent cho vài trăm dòng thì vừa chậm vừa dễ lọt.
- **Không bắn thông báo cho từng dòng.** Một file 300 dòng mà mỗi dòng gửi một
  thông báo "hồ sơ mới được giao" là làm ngập hộp thông báo của cả đội vì một
  lần nạp dữ liệu. Cuối lượt phát MỘT tín hiệu realtime để bảng đang mở tự nạp
  lại.

Dòng thêm mới không khai Stage thì rơi về stage đầu quy trình, giống hệt màn
hình tạo hồ sơ — để null thì hồ sơ vừa nhập không xuất hiện ở cột stage nào.

**File mẫu dựng từ CẤU HÌNH CỘT THẬT**, không cắm cứng như bên Provider List:
mỗi chương trình một bộ cột khác nhau và admin còn thêm/đổi cột tuỳ chỉnh trong
/config, nên cắm cứng là file mẫu sai ngay lần admin sửa cột đầu tiên. Dòng ví
dụ lấy NHÃN thật của lựa chọn đầu tiên chứ không lấy id — người dùng gõ
"1-Need quote", không ai gõ uuid. Thực tế sinh ra: ACA 19 cột, Medicare 8,
Medicaid 9, mỗi bộ đúng nhãn riêng của chương trình đó.

File mẫu không có cột `ID` (để THÊM mới); muốn sửa thì Export, file đó có sẵn ID.

Mọi luật kiểm tra vẫn là luật cũ: `assertEnrollmentOptionSet`,
`parseEnrollmentDate`, `validateCustomValues`, `findMissingRequiredFieldsFromContext`,
`validateEnrollmentOwnership`, `sanitizeEnrollmentPatchForProgram`. Trần an
toàn 1.000 dòng, thấp hơn Provider List vì mỗi dòng ở đây tốn nhiều lượt kiểm
hơn hẳn.

## 2026-09-19 — Provider List: Export/Import Excel, khớp cột theo tên nên không có bước map

**Export** (`POST /api/automation/provider-list/export`) xuất `.xlsx` đúng những
cột đang hiện và đúng thứ tự dòng người dùng đang thấy sau khi lọc. Gửi `ids`
trong thân request chứ không trên URL: 458 id trong query string là vượt giới
hạn độ dài và server trả 431.

**Cột `ID` luôn đứng đầu file.** Đây là thứ làm cho vòng Xuất → sửa trong Excel
→ Nhập lại thành CẬP NHẬT thay vì nhân đôi cả bảng, và cũng là lý do màn hình
nhập không phải hỏi map cột.

**Import** khớp tiêu đề theo `label` của cột (bỏ hoa thường, khoảng trắng, dấu
gạch), khớp cả theo `key` và vài alias hay gặp (`Doctors`, `Zip Code`,
`Obamacare`). Kiểm trên file xuất thật: **15/15 tiêu đề khớp, 458/458 dòng đọc
lại được, 0 dòng bị bỏ**.

Luật ghi:
- Dòng có `ID` hợp lệ → **cập nhật**; không có `ID` → **thêm mới**.
- `ID` sai định dạng → **bỏ dòng và báo ra**, không lặng lẽ biến thành dòng mới;
  nếu không người dùng gõ hỏng một ô sẽ có hai bản ghi trùng nhau.
- `ID` không tìm thấy (dòng đã archive sau lúc xuất) → báo lỗi dòng đó, cũng
  không biến thành dòng mới.
- Tiêu đề không khớp cột nào → hiện ra ở bản xem trước. Bỏ im lặng là người dùng
  tưởng đã nhập xong.
- Cột siêu dữ liệu (`created_at`, `updated_by_email`…) không nhận giá trị nhập
  vào — một file Excel không được viết lại lịch sử ai tạo dòng nào lúc nào.

**`providerImportPayload` CHỈ gửi những cột có trong file** — khác hẳn
`providerFormPayload` của form sửa, vốn gửi mọi cột nên ô trống nghĩa là xoá.
Dùng nhầm hàm kia ở đây thì một file hai cột sẽ xoá sạch phần còn lại của mọi
dòng nó chạm vào.

Đường ghi vẫn là hai đường cũ: `parseCreateProviderInput` cho dòng mới,
`buildProviderPatch` cho dòng cũ — không mở đường ghi thứ ba, để một luật kiểm
tra chỉ sống ở một chỗ. Hệ quả có lợi: sửa địa chỉ qua file nhập cũng tự xoá
toạ độ đã geocode, giống hệt sửa tay trên màn hình.

**`Verified by` và `Verified date` do LƯỢT NHẬP đặt, không lấy từ file.** Nhập
một dòng từ file là một lần xác nhận dữ liệu, y như bấm tay vào ô Reviewed trên
form — nên người nhập là người xác nhận và ngày nhập là ngày xác nhận. Để file
tự khai hai ô này thì cột "ai đã kiểm dòng này" chỉ còn là thứ chép đi chép lại
từ lần xuất trước.

Máy chủ tự đặt lại hai ô đó, KHÔNG tin giá trị client gửi lên — đã thử gửi
`verified_by: "KE GIA MAO"` và bị bỏ đúng như mong đợi. Màn hình cũng đặt cùng
giá trị để bản xem trước nói đúng thứ sắp xảy ra. Cả lượt nhập dùng chung một
mốc thời gian, không để dòng đầu và dòng cuối lệch nhau vì file to.

Việc này cũng dọn luôn một lỗi thật: Excel trả ô ngày về dưới dạng **số sê-ri**
(`46118.0003472`), nên nhận ngày từ file là sớm muộn có dòng mang một con số
như vậy trong cột Verified date.

**File mẫu dùng đúng tên và thứ tự header của Google Sheet đội đang dùng**
(`Facility, Doctors, NPI, Practices As, Accepting New Patients, Business Hours,
Phone, Street, City, State, Zip Code, ObamaCare, Medicare, Other Plans`) để dán
dữ liệu từ đó sang là chạy được ngay. Có test khoá lại: đổi cách đặt tên cột
trong /config mà quên bộ alias thì file mẫu im lặng hỏng.

File mẫu KHÔNG có cột `ID` — nó để THÊM dòng mới. Muốn sửa dòng có sẵn thì bấm
Export, file xuất ra luôn mang sẵn ID.

Trần an toàn: 2.000 dòng và 5 MB mỗi lần nhập.

## 2026-09-19 — Provider Finder: chọn ứng viên bằng khoảng cách thật thay vì so chuỗi

**Vấn đề.** `buildCandidates` chọn 20 nhà gửi sang Maps bằng `scoreProvider`:
+50 trùng ZIP, +20 trùng thành phố, +10 trùng bang, so bằng `includes()` trên
chuỗi địa chỉ khách nhập. Đo thật (khách Houston 77036, lọc UHC, 75 nhà khớp
hợp đồng): 3 nhà được 80 điểm, 18 nhà được 30, **52 nhà chỉ được 10** — hệ
thống không biết gì về vị trí của chúng. 20 suất bị 20 nhà đầu lấp kín nên 52
nhà đó **không bao giờ được tính khoảng cách**. Hệ quả: phòng khám Bellaire
cách 3 dặm bị loại, phòng khám "cùng Houston" cách 30 dặm chắc chắn lọt.

**Sửa.** `provider_directory` có thêm `latitude`/`longitude`/`geocode_source`/
`geocoded_at`/`geocode_key` (rollout `2026-09-19-provider-geocode-columns.sql`),
backfill bằng US Census Geocoder qua `scripts/geocode-providers.mjs`. Khi định
vị được khách, 20 suất chọn theo khoảng cách Haversine thật.

**Vị trí khách suy từ ZIP, không geocode địa chỉ khách.** `customerOriginFromZip`
lấy trung bình toạ độ các phòng khám cùng ZIP với khách, từ dữ liệu đã nạp sẵn
trong bộ nhớ. Địa chỉ khách là dữ liệu khách hàng, không gửi sang máy chủ bên
thứ ba nào để geocode; Maps vẫn nhận nó như trước để tính quãng đường lái xe,
và quãng đường hiển thị vẫn là con số của Maps chứ không phải Haversine.

**Hạn ngạch `noCoordinateQuota = 3`.** Đây là phần dễ bỏ sót nhất: nếu chỉ xếp
nhà không toạ độ ra sau nhóm có toạ độ thì nhóm có toạ độ lấp kín 20 suất trước
khi chạm tới dòng đầu tiên của nhóm kia, và ~29 dòng không geocode được sẽ biến
mất khỏi mọi kết quả — mất đúng lúc quan trọng nhất, là khi khách ở cùng ZIP với
chúng (hôm nay chúng lọt được chính vì lý do đó). 20 suất = 17 gần nhất + 3 suất
dành riêng, chọn bằng điểm chuỗi cũ. Suất không dùng đến trả lại cho nhóm khoảng
cách nên khi mọi dòng đã có toạ độ thì hằng số này không lấy đi của ai cái gì.

Vì sao ~29 dòng đó không lấp được: 69/143 ZIP chỉ có đúng 1 nhà, nên nhà đó
Census trượt là không có anh em nào để suy tâm ZIP. Đã thử geocode ZIP đơn lẻ và
thành phố đơn lẻ (`"77036"`, `"Houston, TX"`) — Census trả 0 match, nó chỉ khớp
địa chỉ có số nhà.

**Phá thế hoà bằng điểm chuỗi, không bằng `source_row_number`.** Tối đa 13 nhà
trong cùng một ZIP dùng chung toạ độ tâm ZIP nên khoảng cách bằng nhau tuyệt
đối; phá hoà bằng số dòng cố định thì luôn là đúng mấy nhà cuối thua, mọi lần
tìm.

**Lọc địa chỉ dùng `isProviderAddressUsable` thay cho "chuỗi địa chỉ không
rỗng".** Loại 23 dòng không có số nhà ("Baptist's Locations") và dòng ZIP bị che
("78xxx"). Trước đây chúng vẫn chiếm một suất trong 20 rồi trả về ô Distance
trống. Đây cũng là đúng hàm đang tô nền cảnh báo trên bảng Provider List — người
dùng thấy dòng tô cam "địa chỉ không dùng được" mà Finder vẫn gửi nó sang Maps
là hai màn hình nói hai chuyện khác nhau về cùng một dòng.

**Sửa địa chỉ thì xoá toạ độ cũ.** `buildProviderPatch` hễ thấy
`street`/`city`/`state`/`zip_code` trong patch thì set cả năm cột geocode về
`null`. Không có bước này thì giữa hai lần chạy script backfill, Finder tính
khoảng cách tới ĐỊA CHỈ CŨ và không có gì trên màn hình nói ra điều đó. Dòng bị
xoá toạ độ rơi về nhóm hạn ngạch nên vẫn vào được kết quả.

Backfill chạy TAY sau mỗi đợt nhập liệu lớn, cố ý không dựng cron: bảng này sửa
tay vài dòng mỗi tuần.

## 2026-09-19 — Provider: bật Reviewed tự ghi người soát + ngày soát; hai form dùng chung một thân

**Logic mới.** Bật ô `Reviewed` trong form provider giờ vá luôn hai ô khác:
`verified_by` = tên người đang đăng nhập, `date` = ngày bấm. Trước đó hai ô này
phải gõ tay nên gần như không ai gõ — 6/458 dòng có `verified_by`.

Hai quyết định đi kèm, cả hai đều có thể sai với ý người dùng nên ghi rõ ở đây:

- **Ghi đè giá trị cũ**, không phải "chỉ điền khi trống". Bấm Reviewed là một
  lần xác nhận mới; người xác nhận mới nhất mới là người chịu trách nhiệm.
- **Bỏ tick thì KHÔNG xoá** hai ô kia. Nhiều dòng mang sẵn tên người soát từ
  Google Sheet; bỏ tick nghĩa là "cần soát lại", không phải "xoá lịch sử".

Ngày ghi theo kiểu cột: cột `date` đang là text nên ghi `MM/DD/YYYY` cho khớp
dữ liệu sẵn có; admin đổi cột sang kiểu `date` trong /config thì ghi ISO, vì
`<input type="date">` chỉ nhận ISO.

**Form Thêm và form Sửa nay dùng chung một thân** (`ProviderFormBody`). Hệ quả
về dữ liệu, không chỉ về giao diện:

- Form Thêm trước đây gửi `practices_as`, `obamacare`, `medicare` dưới dạng
  chuỗi thô gõ tay; nay gửi mảng như form Sửa. `parseCreateProviderInput` được
  nới để nhận mảng cho cả Specialty (trước chỉ nhận cho hai cột plan).
- Form Thêm trước đây bỏ qua cột `hidden_default`; nay hiện đủ mọi cột, kể cả
  cột tuỳ chỉnh do admin thêm (khối "Other details").
- Form Thêm có ô `Reviewed`, mặc định BẬT, và gửi `needs_review` lên server.
  `buildProviderRow` nay theo cờ đó thay vì luôn ghi `false`. Mặc định không
  đổi: thiếu khoá thì vẫn là `false`.
- `accepting_new_patients` ở form Thêm từ ô chữ tự do thành ô tick, nên dòng
  mới luôn có giá trị `"Yes"` hoặc `"No"` thay vì để trống.

## 2026-09-19 — Provider List: dồn bộ lọc về một hàng, bỏ nút Clear

Hàng lọc bỏ `flex-wrap`, chuyển sang cuộn ngang khi chật — chiều cao thanh lọc
không nhảy nữa khi thu hẹp cửa sổ. Thu nhỏ từng ô: tổng bề rộng 56rem -> 46,5rem.

**Bỏ nút Clear.** Ghi lại vì đây là mất một thao tác người dùng từng có: muốn
xoá bộ lọc thì nay chọn lại "All" ở từng ô. Kéo theo `active`,
`EMPTY_PROVIDER_FILTERS` và icon `X` không còn ai dùng trong file này — đã dọn.

## 2026-09-19 — Provider List: bộ lọc địa chỉ dùng được / thiếu

Thêm ô chọn `address` trên thanh lọc: All addresses / Address OK / Address
missing. Dùng chung `isProviderAddressUsable` với phần tô nền cảnh báo, nên
màu trên bảng và kết quả lọc luôn nói cùng một chuyện.

Ô chọn ĐƠN chứ không multi: ba trạng thái loại trừ nhau, chọn cả "OK" lẫn
"missing" thì bằng không lọc gì.

Đây là câu hỏi KHÁC `needs_review`: một dòng có thể địa chỉ hoàn hảo mà vẫn cần
người soát vì lý do khác, nên hai bộ lọc tồn tại song song chứ không thay nhau.

Hiện trạng: 435 dòng địa chỉ dùng được, 23 dòng thiếu (7 chuỗi nhà thuốc + 16
mục tổng hệ thống bệnh viện vừa khôi phục).

## 2026-09-19 — Provider List: tô nền cảnh báo cho địa chỉ không dùng được

Dòng nào có địa chỉ Provider Finder không tra cứu được thì nền chuyển hồng cam
nhạt (`#fdecef`, hover `#fbdde3`) — dùng đúng màu và đúng lối của dòng task quá
hạn bên CS Task, để hai bảng nói cùng một ngôn ngữ cảnh báo.

`isProviderAddressUsable` trả false khi: không có `street`; `street` không chứa
chữ số nào ("Baptist's Locations", "Locations"); hoặc ZIP bị che ("78xxx").
Thiếu ZIP thì VẪN tính là dùng được — phố + thành phố là đủ để tìm.

Ô ghim cũng phải đổi nền theo: chúng tự đặt `bg-white` để che nội dung cuộn bên
dưới, không sửa thì cột Doctor/Facility trắng trong khi phần còn lại của dòng đã
đỏ.

Hiện có 23/458 dòng sẽ sáng: 7 chuỗi nhà thuốc (HEB, Kroger, Costco, Walgreen,
Walmart, CVS, Randalls — cố ý không có địa chỉ cụ thể) và 16 mục tổng hệ thống
bệnh viện. Cả hai nhóm đều đúng nghĩa "không dùng được trong Finder".

## 2026-09-19 — Dọn mã chết: bán kính và providerLocationOptions

Ô nhập bán kính đã bị gỡ khỏi giao diện, nên toàn bộ phần xử lý phía sau thành
mã không bao giờ chạy tới: `parseRadiusMiles`, nhánh trả 400 khi bán kính sai,
bước lọc kết quả theo bán kính, câu "No provider found within N miles", trường
`radius` trong `SearchRequest`, và hai bài test của chúng. Đã gỡ hết.

Hệ quả: gửi kèm `radius` vào API giờ **không báo lỗi nữa mà bị bỏ qua**. Không
ảnh hưởng ai vì chỉ ứng dụng này gọi endpoint đó, và nó không còn gửi tham số ấy.

Xoá `providerLocationOptions` cùng kiểu `ProviderLocationRow` và bài test: nơi
duy nhất từng gọi là trang `/automation/provider-finder`, mà trang đó nay chỉ
còn chuyển hướng.

Đã kiểm bằng cách gọi thật: tìm theo hãng bảo hiểm vẫn trả 10 kết quả.

KHÔNG xoá `PROVIDER_PLAN_FIELDS`, `normalizeProviderSpecialty`, `routeCandidateCap`,
`buildCandidates` — phép quét ban đầu báo chúng chết vì bỏ qua cách dùng trong
chính file; kiểm lại thì cả bốn đều còn được gọi.

## 2026-09-19 — Comment không còn bắt mọi board nạp lại cả danh sách

Đăng một comment trước đây bắn vào topic toàn cục `tasks-stream`. Mọi board đang
mở nhận được là `clearCachedTaskDetails()` rồi nạp lại toàn bộ `/api/tasks` —
**400 KB, 1,5–2,5 giây** mỗi lần. Với **~186 comment/ngày** (15/09: 368), đó là
hàng trăm lượt nạp lại mỗi ngày cho MỖI tab đang mở, phần lớn cho những task
người xem không quan tâm.

Nay đường comment chỉ bắn vào room của đúng task đó (`taskRoomTopic`), thứ vốn
đã được bắn song song từ trước.

**Không mất gì ở drawer**: `TaskDetailDrawer` và `CommentThread` đều đã subscribe
room riêng, nên comment mới vẫn hiện tức thì cho người đang mở task đó.

**Thứ duy nhất chậm đi**: cột "Last activity" trên bảng cập nhật trong vòng 60
giây thay vì tức thì, nhờ vòng làm tươi định kỳ có sẵn (`taskLivePollInterval`
-> `TASK_LIVE_RECONCILE_MS`). Số comment/đính kèm KHÔNG bị ảnh hưởng vì scope
`cs` không có hai cột đó.

Đường sửa/xoá comment vẫn giữ ping toàn cục — khối lượng nhỏ hơn nhiều và việc
xoá có đổi số đếm.

## 2026-09-19 — Gộp `auth()` trùng lặp trong lượt dựng trang

Layout và `rbac/server.ts` đều gọi `auth()`, nên mỗi lượt dựng trang giải mã
phiên hai lần. Thêm `src/lib/auth/session.ts` bọc `cache()` của React để gộp
trong phạm vi MỘT request.

**Đo được: gần như không đổi** — `/tasks` với token quá hạn 2487 ms -> 2473 ms,
token còn hạn 2252 ms -> 2242 ms. Nằm trong nhiễu.

Ghi lại để người sau khỏi thử lại: plan dự đoán tiết kiệm ~300 ms vì cho rằng
lần gọi thứ hai cũng làm mới quyền từ database. Thực tế NextAuth đã tự gộp trong
một request nên lần hai gần như miễn phí. Vẫn giữ thay đổi vì gộp phiên là đúng
nguyên tắc và không tốn gì, nhưng ĐỪNG coi đây là một khoản tối ưu latency.

## 2026-09-19 — Middleware không còn kéo cả NextAuth

`src/proxy.ts` (middleware của Next 16) export thẳng `auth` từ `@/auth`, nên mọi
trang và mọi `/api/*` đều kéo theo bcryptjs + supabase-js + lớp RBAC, và chạy cả
nhánh làm mới quyền trong callback `jwt`. Tách `src/auth.config.ts` không
provider, không callback chạm database; middleware dựng instance từ đó.

Đo trên dev, token đã quá hạn 5 phút (trung vị 6 lượt, đã làm nóng):

| | trước | sau |
| --- | ---: | ---: |
| chuông — phần trước khi vào route | 451 ms | **26 ms** |
| /api/tasks — phần trước khi vào route | 320 ms | **22 ms** |
| chuông — tổng wall | 1204 ms | 879 ms |

Với token còn hạn thì phần đó vốn đã rẻ (36 ms), nay còn 19 ms. Nên đây là cú
xóc mỗi 5 phút mỗi người, KHÔNG phải chi phí thường trực — bản plan đầu ghi
"480–660 ms trên mọi request" là đo nhầm lúc dev server còn đang biên dịch.

Không đổi hành vi bảo mật: middleware vẫn chỉ chặn người chưa đăng nhập, quyền
theo màn vẫn do `requirePermission`/`requireAnyPermission` gác. Đã kiểm: chưa
đăng nhập và cookie rác đều bị đẩy về `/signin`, đã đăng nhập vào được.

## 2026-09-18 — Event Leads: FUB link

Thêm cột `leads.fub_link` (cùng tên với `tasks.fub_link` — hai màn hình mở cùng
một loại hồ sơ). Sửa được tại chỗ qua API patch, và có mặt ở form thêm lead lẫn
drawer chi tiết.

Trên bảng, FUB **cố ý không phải một cột riêng**: nó là mũi tên xanh đứng sát
tên, giống hệt CS Task (scope `cs` cũng không có cột `fub`). `fub` nằm trong
`LEAD_LIST_INLINE_COLUMN_KEYS` nên bị loại khỏi danh sách cột và không bật lại
được trong Table settings — tránh hai chỗ hiển thị cùng một giá trị.

Link lưu ĐÚNG chuỗi người dùng dán, không tự thêm `https://`; tiền tố chỉ được
thêm lúc hiển thị. Chuẩn hoá lúc lưu sẽ khiến cùng một đường link nằm trong
database ở hai dạng khác nhau tuỳ nó được nhập từ màn nào.

⚠ `2026-09-18-lead-fub-link.sql` phải chạy TRƯỚC khi deploy: câu SELECT của
Leads đã gồm `fub_link`, thiếu cột là PostgREST trả 42703 và cả trang Leads
không tải được lead nào.

## 2026-09-18 — Đo và rollback tối ưu latency Provider Finder

Provider Finder API nay đo riêng `auth`, parse body, DB query, candidate filter,
Maps route và tổng request; response có `Server-Timing`, còn server log dòng
`[perf:provider-finder-search:stages]` để đối chiếu với log Apps Script.

Thử chia 20 route thành 4 request Apps Script chạy song song làm wall time tăng
lên **26.9s** vì mỗi execution geocode lại cùng một origin và Apps Script có thể
xếp hàng execution. Đã rollback về một POST cho toàn bộ candidate set. Source
Apps Script được tối ưu thêm để lấy origin từ `start_location` của route đầu tiên,
fallback geocode chỉ khi thiếu tọa độ; cần redeploy Web App trước khi đo lại.

Live probe còn phát hiện ContentService redirect làm server-side POST nhận body
health-check từ `doGet()` (200 giả, không có `results`), còn cố giữ POST qua URL
echo trả 405. Client nay validate response shape và Apps Script source dùng
`HtmlOutput` JSON để deployment mới trả trực tiếp, tránh redirect method đổi.

## 2026-09-18 — Tối ưu Provider Finder không cần Google Maps API key

Provider Finder tiếp tục dùng Apps Script built-in Maps service làm provider
chính. Khi người dùng chỉ lọc theo contract/carrier mà không nhập địa chỉ, hệ
thống không còn gọi geocode cho 20 provider — kết quả trả ngay mà không tiêu
quota Maps. Apps Script proxy thêm `CacheService` 6 giờ cho geocode và directions
để các lần tìm lại cùng địa chỉ không gọi Maps lặp lại; cold batch vẫn được giữ
đúng contract và có log timing riêng.

## 2026-09-18 — Tắt sync legacy `provider_address`

Provider List và Provider Finder đã dùng `provider_directory` làm nguồn chính,
nên bỏ `provider-address` khỏi danh sách sync, khỏi `config=all`, và khỏi các
script sync thủ công. Giữ nguyên bảng `provider_address` làm snapshot lịch sử
để đối chiếu/rollback; không xoá dữ liệu và không tác động đến sync Health/P&C.

Provider List page/API có structured performance timing cho auth, table config,
provider query và các mutation; API trả `Server-Timing` để đo tiếp trên Vercel.

## 2026-09-17 — Provider List + Finder đọc bảng sạch `provider_directory`

**Vì sao tách bảng:** `provider_address` bị `promote_sheet_sync_run` xoá theo cặp
`(source_sheet_id, source_gid)` rồi chèn lại từ Google Sheet mỗi đêm, nên mọi
chỉnh sửa tay trên đó sống không quá một đêm. Bảng mới nằm ngoài tầm với của
sync, nên vừa sửa được vừa không phải tắt sync ngay.

**Dữ liệu đã làm sạch khi chuyển sang:** bỏ 437 dòng rỗng hoàn toàn (đuôi trống
của Sheet, chỉ có "Yes" ở cột Accepting new patients); tách 6 dòng nhiều cơ sở
thành 13 bản ghi theo địa chỉ/điện thoại/ZIP khớp số; gộp 10 dòng nhiều số điện
thoại về một ô; chuẩn hoá điện thoại về `(XXX) XXX-XXXX` (60 ô đổi, gồm 2 ô dùng
dấu gạch nối lạ U+2011), bang về mã 2 chữ, ZIP+4 còn 5 số. **451 dòng thật → 458
bản ghi**, trong đó 24 dòng máy không tự sửa được nên đánh cờ `needs_review`.

Một ô trong database vốn đã mất ký tự xuống dòng ngay từ lượt kéo dữ liệu
(`facility` và `business_hours` của dòng Sheet 2 dính thành một chuỗi, trong khi
`street`/`phone` cùng dòng vẫn còn) — sửa tay trong rollout, gán đúng tên cơ sở
cho từng chi nhánh.

**Cột `Source` bị thay bằng `Needs review`.** Một bảng một nguồn thì "đến từ
Sheet hay thêm tay" không còn nghĩa; thứ người dùng cần lọc ra là 24 dòng còn
phải sửa. Bộ lọc trên toolbar đổi theo: All rows / Needs review / Reviewed.

**Provider Finder cũng chuyển sang bảng này.** Hai tab nằm trên cùng một màn
hình — đọc hai bảng khác nhau là thấy dữ liệu vênh nhau ngay tại chỗ. Finder
đổi khoá phân trang sang `id` (vì `source_row_number` nay cho phép trống, mà giá
trị rỗng thì Postgres xếp cuối và không phân định được thứ tự, làm các trang
trùng/sót dòng) và loại dòng đã archive.

**Đường thêm dòng bỏ vòng truy vấn "số dòng kế tiếp"** cùng nhánh xử lý trùng
khoá 23505: bảng mới dùng uuid do database sinh nên hai người thêm cùng lúc
không còn giành nhau con số nào. Dòng gõ tay để trống `source_row_number` thay
vì bịa số — bịa số sẽ khiến người tra nguồn mở nhầm dòng Sheet của người khác.

Hai cột plan `obamacare`/`medicare` vẫn lưu chuỗi nhãn, nay nằm trong
`provider_directory`. Chưa xoá `provider_address` và chưa tắt sync.

⚠ Thứ tự chạy rollout: `2026-09-16-provider-list.sql` (mở scope `provider` cho
hệ table-config) **trước**, rồi `2026-09-17-provider-directory-temp.sql`, sau đó
`notify pgrst, 'reload schema';`

## 2026-09-17 — Table config: kiểu Multi dropdown cho plan của Provider List

Thêm kiểu cột `multiselect` dùng chung: cột tuỳ chỉnh lưu mảng option id trong
`custom_values`, còn `provider:obamacare` và `provider:medicare` lưu chuỗi nhãn
phân tách bằng dấu phẩy trong `provider_address` để luồng Google Sheet hiện tại
vẫn đọc/ghi được. Nhãn từ Sheet chưa có trong danh sách cấu hình không bị xoá;
UI giữ chúng thành chip "Not in the list".

Chỉ đúng hai system column provider này được mở quản lý options. Các system
column khác vẫn bị chặn ở cả API lẫn database RPC. Rollout phải chạy sau
`2026-09-16-provider-list.sql`, rồi reload PostgREST schema. Chưa làm bộ lọc
insurer trên toolbar và chưa đổi `other_plans` sang multiselect.

## 2026-09-16 — Provider List: bảng provider trong Automation Tool, thêm được địa chỉ

**Mục đích:** để portal dần thay chỗ luồng sync từ Google Sheet. Đây là bước đầu —
xem được, sửa được, thêm được ngay trong app.

**Màn mới** `/automation/provider-list`, nằm trong nhóm Automation Tool, dùng
**chung quyền** `automation.provider_finder` với Provider Finder. Không role nào
phải sửa.

**Bảng theo đúng lối List của Health CS:** cột cấu hình được ở `/config` (scope
mới `provider`), ẩn/hiện theo từng người qua `user_table_layout`, tìm kiếm trên
mọi cột văn bản lẫn cột tuỳ chỉnh, bấm tiêu đề để sắp xếp (ô trống luôn xuống
cuối ở cả hai chiều — dữ liệu provider rỗng gần một nửa), và sửa ô tại chỗ bằng
chính `EditableCustomCell` mà Task List và Event Leads đang dùng.

**ACA plans, Medicare plans và Business hours hiện mặc định.** Ba cột này ban
đầu bị ẩn vì dữ liệu thưa, nhưng "provider nhận hãng bảo hiểm nào" chính là câu
hỏi nghiệp vụ của cả màn hình — thưa là do chưa nhập đủ, không phải vì ít ai
cần, và giấu đi thì không ai biết là đang thiếu. Số liệu 889 dòng: Business
hours 38% (cao hơn Specialty đang hiện), Medicare 22%, ACA 14%. Vẫn ẩn mặc
định: Other plans (**0/889 dòng có dữ liệu**), Verified by (1%), Verified date
(21%), và nhóm siêu dữ liệu.

**Menu Table settings của Provider List cho bật lại cả cột ẩn mặc định** — khác
Task List và Event Leads. Bảng này có nhiều cột thưa nên mặc định ẩn; nếu menu
cá nhân cũng không bật lại được thì người cần tới chúng bế tắc, phải nhờ admin
vào `/config`. Cột định danh và cột admin ghim vẫn không tắt được.

**Gộp Provider Finder vào cùng trang.** Provider List có hai tab: **List** (bảng)
và **Find nearby** (tìm theo địa chỉ khách — đúng phần Provider Finder đang chạy).
Tab thứ hai dựng lại **chính** `ProviderFinderClient`, không chép code sang: sửa
một chỗ thì cả hai nơi cùng đổi. Trang `/automation/provider-finder` **giữ
nguyên**, không xoá, mục sidebar của nó cũng vậy. Tab nằm trong state chứ không
phải điều hướng — đổi tab mà chạy lại server component thì phải nạp lại cả 889
dòng chỉ để xem ô tìm theo địa chỉ. Nút Table settings và Add address chỉ hiện ở
tab List.

**Thanh lọc giống Health CS task:** ô tìm kiếm cộng năm dropdown — **State, City,
Specialty, Accepting patients** và **Source** (Sheet / thêm tay) — dựng bằng chính
`TaskSelect` của Task board, nên thao tác và hình thức y hệt. Provider không có
cột dropdown nào (mọi cột là văn bản tự do từ Sheet), nên danh sách lựa chọn
**rút từ chính dữ liệu đang có**: gộp theo bản chữ thường để "TX" và "tx" không
thành hai mục, nhưng hiển thị theo cách viết gặp đầu tiên. Nhiều giá trị trong
một dropdown là HOẶC, hai dropdown khác nhau là VÀ. Có nút Clear và số dòng còn
lại khi đang lọc.

**Dòng thêm tay không bị sync xoá.** `promote_sheet_sync_run` xoá theo đúng cặp
`(source_sheet_id, source_gid)` của Sheet rồi chèn lại; dòng thêm trong portal
mang phân vùng riêng `('portal','manual')` nên nằm ngoài vùng đó. Dòng từ Sheet
vẫn bị ghi đè lúc 02:00 CT, nhưng không còn hiện cảnh báo lúc lưu; cột `Source`
vẫn đánh dấu từng dòng là `Sheet` hay `Manual`.

**Đủ cột:** 16 cột dữ liệu của `provider_address` đều có mặt và cấu hình được.
Thêm 5 cột siêu dữ liệu **chỉ đọc, ẩn mặc định** — Added on, Added by, Last
updated, Updated by, Last synced — để tra "ai thêm/sửa dòng này" và "bản Sheet
cũ tới đâu". Cố ý KHÔNG phơi ra: `raw_row`, `source_row_hash`, `id`,
`source_gid`, `source_row_number` (ruột máy); `source_sheet_id` đã hiện gián
tiếp qua cột `Source`.

**Dữ liệu:** `provider_address` được thêm `id uuid` (khoá tra cứu của API — bảng
này chưa từng có khoá ổn định; `source_row_number` chỉ là vị trí dòng trong
Sheet), `custom_values`, `archived_at` và cột kiểm toán. `'provider'` được mở
trong CHECK của **cả** `table_column` lẫn `user_table_layout`, cùng
`is_table_scope`.

**Phải chạy trên production:** `supabase/rollouts/2026-09-16-provider-list.sql`
(idempotent), rồi `notify pgrst, 'reload schema';`. Kỳ vọng 4 cột `ok`.

**Chưa làm:** tắt luồng sync (người dùng quyết thời điểm), gộp dòng trùng và
chuẩn hoá bác sĩ/cơ sở/mạng lưới bảo hiểm, và Provider Finder vẫn đọc bảng cũ —
nó tự thấy dòng thêm tay vì dùng chung bảng. Xoá vĩnh viễn chưa có; hiện chỉ
archive.

## 2026-09-16 — Agent thôi nhận thông báo tự động của task

**Quyết định của đội (16/09/2026)**, dựa trên số liệu 14 ngày: mọi agent đọc **0%**
những gì họ nhận với tư cách agent của task — `commented` 2.019 dòng, QC 152 dòng,
`task_created` 83 dòng (đọc 1%). Đây là luồng ồn nhất hệ thống mà không ai đọc.

**Agent không còn nhận:** `commented`, `task_created`, `backlog_attention`,
`attachment_added`, `qc_needed`, `qc_stale`, `sla_escalated`, `overdue_unlocked`.

**Agent vẫn nhận:** khi bị **@ đích danh**; khi là **participant** của task (đã từng
được nhắc tên hoặc được thêm vào); khi là **người được giao**; và **thông báo quá
Due Date** — đội chốt giữ nguyên báo cho cả bốn nhóm mỗi 24 giờ.

**Không đổi theo quyết định của đội:** `task_created` vẫn báo cho cả 9 người có
`task.manage`; người bị @ một lần vẫn nhận mọi bình luận sau đó của task; **không
dọn** 9.198 dòng chưa đọc và không tự xoá thông báo cũ.

**Cách làm:** thêm `fetchAgentAssistantEmails` (chỉ phụ tá) bên cạnh
`fetchAgentOwnerAndAssistantEmails` (agent + phụ tá, nay chỉ còn đường Due Date
dùng). Phụ tá **không** bị đụng tới — họ đọc ~50%. `resolveCommentRecipients` bỏ
`agent_email` khỏi danh sách nhận.

**File**: `src/lib/tasks/membership.ts`, `src/lib/tasks/notifications.ts`,
`src/app/api/tasks/route.ts`, `src/app/api/tasks/[id]/route.ts`,
`src/app/api/tasks/[id]/comments/route.ts`,
`src/app/api/tasks/[id]/attachments/route.ts`,
`src/app/api/tasks/[id]/overdue-unlock/route.ts`,
`src/app/api/cron/check-overdue/route.ts`.

**Không đụng database.**

## 2026-09-16 — Thông báo Task CS: mỗi việc chỉ báo một lần

**Tạo task không còn ra hai thông báo cho cùng người.** Task Backlog Urgent/High
chưa ai nhận từng bắn cả `task_created` lẫn `backlog_attention`; ai có `task.manage`
và là admin cũ, hoặc là agent của task, nhận cả hai (CS-237: 4/12 người; 47 lần
trong 21 ngày). Giờ loại cụ thể hơn thắng — được giao > `backlog_attention` >
`task_created` — qua `buildCreateTaskNotificationRows`.

**Một thông báo chỉ kêu và bật popup một lần cho cả trình duyệt.** Mỗi tab portal
có một cái chuông, và tab nào cũng tự kêu + tự bật popup hệ điều hành, kể cả tab
đang focus. Giờ các tab giành quyền qua Web Locks theo id thông báo; toast vẫn
hiện ở mọi tab vì nó nằm trong trang. Chuông chỉ bật popup khi cửa sổ **không
focus** VÀ máy **chưa đăng ký Web Push** — chỉ 6/30 người nhận có push, nên bỏ hẳn
popup của chuông là 24 người mất cảnh báo. Ping realtime liền nhau gom thành một
lần tải sau 1,5 giây (có lượt cron ping 12 lần cho cùng một người).

**Service worker xét `focused` thay `visible`**, nên cửa sổ portal mở ở màn hình
phụ mà không focus vẫn nhận được push. Tag chia hai họ: `<kind>:<id>:direct`
(mentioned, assigned, unassigned, reopened — `renotify`, kêu lại khi thay thế) và
`<kind>:<id>:activity` (thay im lặng). Trước đây mọi thứ chung tag `task:<id>` nên
bị @ ngay sau một bình luận cùng task là không có tiếng nào. Áp cho cả thông báo
enrollment và time off vì dùng chung chuông và service worker. `SW_VERSION` tăng
lên `2026-09-16.1`.

**`stale` chỉ nhắc task In Progress chưa quá hạn SLA.** To Do, Waiting, Billing đã
có lời nhắc riêng; In Progress quá hạn đã có `overdue_reminder`. Hết cảnh một task
nhận hai lời nhắc trong cùng lượt cron (stale + waiting_reminder 28 lần,
stale + todo_reminder 3 lần trong 14 ngày).

**Mở task là đánh dấu đã đọc mọi thông báo của task đó**, không riêng `assigned`,
và chuông cập nhật số ngay trong tab qua sự kiện `notifications-read`. Toàn hệ
thống đang có 9.198 dòng chưa đọc, riêng khang 2.575.

**Câu chữ:** hai loại Due Date được nhận là thông báo hệ thống (hết "system Task
passed its due date"); bình luận ghi "commented on a task" thay vì khẳng định sai
là task được giao cho người nhận; lời nhắc của Billing ghi "Task is still in
Billing — reminder" nhờ cron ghi `detail = "billing"` — không thêm loại mới nên
không cần rollout CHECK constraint.

**Rollout `2026-09-04-task-due-date-overdue.sql`** được bổ sung `'task_created'`
vào danh sách CHECK: bản cũ dựng lại constraint mà thiếu giá trị này, chạy lại là
mọi insert thông báo tạo task nổ.

**Không đụng database.** Không có SQL nào phải chạy.

**Chưa làm, để sau**: gom thông báo theo task trong chuông (đang chỉ tải 30 dòng
mới nhất), tự dọn dòng cũ, tắt từng loại thông báo, và xem lại danh sách người
nhận (agent + 3 admin cũ đang đọc ~0% nhưng nhận nhiều nhất).

## 2026-09-16 — Thêm cột trùng tên một cột đã archive: hết ngõ cụt

**Triệu chứng.** Thêm cột `Year` ở Health ACA thì hiện hộp thoại `Restore "Year"?`,
không có cách nào tạo một cột mới. Chọn kiểu khác kiểu cột cũ thì còn tệ hơn:
chỉ hiện một câu lỗi thô, không khôi phục được mà cũng không tạo mới được.

**Hộp thoại còn nói sai.** Nó hứa khôi phục "options and settings" và doạ reset
layout của mọi người — trong khi cột Year cũ là text (không có option nào), không
hồ sơ ACA nào còn giá trị ở key `year`, và scope đó **không ai lưu layout** (toàn
hệ thống chỉ có 2 dòng `user_table_layout`, thuộc CS và Lead).

**Sửa.**
- Hộp thoại nay có **ba lối**: khôi phục cột cũ, **tạo cột mới cùng tên**, hoặc huỷ.
  Lối tạo mới gửi cờ `create_new` để bỏ qua bước kiểm cột archive; server dùng luôn
  `uniqueKey` sẵn có nên key mới là `year_2`, còn cột cũ nằm yên trong kho.
- **Sai kiểu không còn là ngõ cụt**: cùng hộp thoại đó, "Restore as text" hoặc
  tạo cột mới theo kiểu vừa chọn. Kiểu cột tự thêm sửa được sau khi khôi phục.
- **Câu chữ nói thật**: server đếm tại chỗ số option còn dùng được và số layout sẽ
  bị reset, hộp thoại nêu đúng con số cùng ngày archive; chỉ nhắc option khi cột là
  dropdown, và chỉ cảnh báo reset layout khi thật sự có layout.

**File**: `src/lib/table-config/archived-column-copy.ts` (mới, thuần + test),
`src/lib/table-config/mutation-errors.ts`, `src/app/api/config/columns/route.ts`,
`src/app/(authed)/config/_components/ConfigClient.tsx`.

**Không đụng database.** Không có rollout nào phải chạy.

**Chưa làm, để sau**: cột đã archive vẫn vô hình trong tab Columns (37 cột trên
toàn hệ thống), nên cách duy nhất để biết cột cũ tồn tại vẫn là gõ trúng tên nó.
Mục "Archived columns" có nút Restore sẽ là bản sửa gốc rễ.

## 2026-09-16 — Unlock task quá hạn hỏng lần thứ hai: `overdue_at` mơ hồ (42702)

**Triệu chứng.** Bấm Unlock trên một task quá hạn thì hiện toast
`column reference "overdue_at" is ambiguous`, task không mở khoá được.

**Nguyên nhân.** `patch_task_atomic` khai biến cục bộ `overdue_at` (và `due_at`)
trong khi truy vấn `task_overdue_events` — bảng có cột cùng tên. PL/pgSQL mặc
định `variable_conflict = error` nên câu `select id, overdue_at into open_overdue
... order by overdue_at desc` không phân giải được và cả hàm bị huỷ. Nhánh này
chỉ chạy khi có `p_overdue`, tức chỉ từ `POST /api/tasks/[id]/overdue-unlock` và
từ PATCH khi task rời In Progress lúc đang quá hạn — nên mọi lời gọi khác của
RPC vẫn chạy và lỗi nằm im.

**Vì sao tái diễn.** Lỗi sinh ra 08/08, đã sửa 27/08 (commit ff648b4) — nhưng bản
sửa nằm trên nhánh `fix/patch-task-atomic-ambiguity` **không bao giờ được merge**.
`schema.sql` trên main vẫn giữ thân hàm hỏng; production lành vì file SQL của
nhánh đó đã được chạy tay. Ngày 12/09 rollout billing-stage chép thân hàm từ
chính `schema.sql` và `create or replace` đè lên production, xoá mất bản sửa chỉ
còn sống trong database. Bằng chứng: sự kiện quá hạn cuối cùng được resolve là
10/09 lúc 14:27Z; tới 16/09 có 51 sự kiện còn mở và 0 lần mở khoá thành công.

**Sửa.** Đổi tên biến thành `overdue_at_value` / `due_at_value` (theo đúng quy ước
sẵn có của `resolved_at_value`, `overdue_seconds_value`) **và** đặt bí danh
`task_overdue_events as event` để tham chiếu cột tường minh. Áp vào cả
`supabase/schema.sql` lẫn bản chép trong `supabase/rollouts/2026-09-12-billing-stage.sql`,
để chạy lại rollout cũ không dựng lại bug. Thân hàm lấy từ bản SAU billing-stage
nên giữ nguyên `billing_started_at` / `billing_seconds` / nhánh `'billing'`.

**Phải chạy trên production:** `supabase/rollouts/2026-09-16-fix-patch-task-atomic-overdue-ambiguity.sql`
(forward-only, chạy lại được). Code ứng dụng không cần deploy cho riêng lỗi này —
hàm nằm trong database. File có sẵn truy vấn kiểm chứng: bốn cột phải ra `ok`,
trong đó một cột khẳng định Billing còn nguyên.

**Chặn tái diễn lần ba:** `src/lib/tasks/patch-task-atomic-shadowing.test.ts` quét
**mọi** file `.sql` trong `supabase/` và bắt buộc từng bản chép của hàm phải đổi
tên biến và có bí danh. Bản sửa chỉ sống trong database thì mong manh — bất kỳ
file SQL nào chép lại thân hàm cũng ghi đè được nó.

## 2026-09-15 — Distribute pool: tick agent thì hệ số luôn bằng 1, ô tick xanh ngay

**Hệ số luôn bắt đầu từ 1.** Trước đây chỉ agent chưa từng có dòng mới được gán
1; agent từng có dòng cũ rồi bị tắt thì tick lại giữ nguyên hệ số cũ (thiết kế cũ:
"người nghỉ phép quay lại về đúng tỉ lệ cũ"). Đội chốt đổi luật: tick vào — dù mới
hay tick lại — thì hệ số về **1** và con trỏ vòng xoay về **0**. Tắt thì vẫn chỉ
lật `is_active`, không xoá dòng. Áp ở cả PATCH /api/leads/assignment-weights lẫn
cập nhật optimistic phía hộp thoại, nên màn hình và database không lệch nhau.
Trên production lúc sửa có đúng một dòng dính: Ann Strambler (Health), đang tắt
với hệ số 2.

`draftRowAfterSave` nay chỉ giữ hệ số đang gõ dở khi agent đang bật ở CẢ trước lẫn
sau cú tick — tab tỉ lệ chỉ hiện dòng đang bật, nên dòng đang tắt không thể có số
gõ dở; giữ lại số cũ ở đó là hiện lại đúng con số đội muốn bỏ.

**Ô tick không còn xám một giây rồi mới xanh.** Ô đã đổi ngay (optimistic), nhưng
đang lưu thì bị `disabled`, và class `disabled:opacity-50` làm nó mờ thành xám
suốt thời gian gọi API. Bỏ `disabled`; bấm thêm trong lúc chờ vẫn bị chặn vì
`toggleAgentProduct` tự bỏ qua, và ô là controlled nên không đổi theo.

## 2026-09-15 — Distribute pool: tick agent ở Agent config là tab tỉ lệ đổi ngay

**Triệu chứng:** trong hộp thoại *Distribute pool by ratio*, tick một agent ở tab
Agent config thì rất lâu sau tab tỉ lệ mới thấy — với P&C là không bao giờ, tới
khi đóng mở lại hộp thoại.

**Nguyên nhân gốc:** sau khi lưu, code chỉ nạp lại tỉ lệ khi `forProduct ===
product`, mà `product = tab === "agents" ? "health" : tab`. Đang đứng ở tab
Agent config thì `product` luôn là `"health"`, nên tick agent cho P&C không bao
giờ nạp lại tab P&C. Tick cho Health thì có, nhưng tốn hai vòng mạng nối tiếp
(PATCH rồi GET).

Sửa kèm hai lỗi ngầm sẽ lộ ra ngay khi sửa lỗi trên:
* **Bộ đếm request dùng chung cho cả hai product.** Nạp lại Health làm rơi mất
  response P&C đang bay, và tab P&C kẹt số cũ. Nay mỗi product một bộ đếm.
* **`loadWeights` ghi đè cả bản nháp**, nên đang sửa dở tỉ lệ mà sang tick agent
  là mất phần đang sửa. Nay chỉ ghép đúng dòng của agent vừa tick
  (`draftRowAfterSave` giữ trọng số đang gõ).

Cách làm mới: cập nhật optimistic cả tab Agent config lẫn tab tỉ lệ của đúng
product vừa tick; PATCH trả về dòng vừa ghi để đối chiếu tại chỗ — không còn GET
lại cả danh sách. Tab tỉ lệ vốn tự tính share, hàng chờ lead và `dirty` từ bản
nháp, nên sửa một dòng là màn hình đổi ngay. Một lượt GET đang bay lúc tick thì bị
bỏ (nó mang dữ liệu trước khi ghi) và được nạp lại sau khi ghi. Lưu hỏng thì trả
lại đúng dòng cũ. Phía server, câu đọc dòng hiện có và câu đếm chạy song song.

Các thao tác trên dòng tách vào `src/lib/leads/assignment-weight-rows.ts`, có test.

## 2026-09-15 — Ảnh đại diện người dùng, đổi được ở Settings

Mỗi người tự tải ảnh ở `/settings`; ảnh thay hai chữ viết tắt ở mọi nơi đang hiện
người — bảng task, thẻ board, comment, ô chọn người, danh sách lead, TopBar.
Admin **không** đổi hộ được: API lấy email từ phiên, không nhận tham số email.

**Cả 34 chỗ hiện avatar đi qua một component `Initials`**, và cả 15 file dùng nó
đều ở cây client. Nên ảnh đi qua React context nạp ở layout (`AvatarProvider`)
thay vì nới mọi `labelByEmail` thành object — không call site nào phải đổi.

**Latency:** danh bạ avatar chạy trên mọi trang, nên đi `Promise.all` cùng `auth()`
vốn đã phải đợi một vòng tới database. Lỗi truy vấn (hoặc cột chưa migrate) thì
trả rỗng, mọi người về chữ viết tắt, không làm chết layout.

**Bucket `avatars` công khai**, ngược với `task-attachments`: signed URL là ký lại
từng ảnh ở mọi dòng mọi danh sách mỗi giờ. Đường dẫn chứa UUID nên không đoán
được. Ảnh thu về 256×256 ở trình duyệt trước khi gửi; server kiểm chữ ký byte và
chặn 512KB. Mỗi lần đổi ghi UUID mới rồi xoá ảnh cũ — sau khi cột đã cập nhật.

Sửa khi rà trước lúc merge:
* **Safari không tải lên được.** `canvas.toBlob(..., "image/webp")` trên Safari âm
  thầm trả PNG, mà tên tệp đặt cứng `avatar.webp` → server kiểm chữ ký byte và từ
  chối. Nay đặt tên theo kiểu thật của blob (`avatarUploadFileName`), có test khoá.
* **Ảnh lỗi một lần là kẹt ở chữ viết tắt vĩnh viễn**, kể cả sau khi tải ảnh mới.
  `Initials`, TopBar và Settings giờ nhớ URL NÀO đã hỏng thay vì một cờ boolean.
* **Chặn tệp lớn chỉ là trên giấy.** `request.formData()` đọc hết body vào bộ nhớ
  rồi mới tới bước kiểm `file.size`. Nay chặn thô bằng `Content-Length` trước khi
  parse.
* Chữ trên giao diện và thông báo lỗi chuyển sang tiếng Anh cho khớp trang Settings.

Rollout `supabase/rollouts/2026-09-13-user-avatar.sql` — **CHƯA CHẠY**, phải chạy
trước khi deploy.

## 2026-09-12 — Time Off: chọn người nhận tin khi nộp đơn, và báo cho họ

Modal xin nghỉ có thêm ô **Send to**: chọn một đồng nghiệp để báo tin về đơn
này. **Không có giá trị mặc định** — hệ thống không biết ai là quản lý của ai.
Từng có ý định dựng sơ đồ tổ chức để suy ra, nhưng đội đã bỏ hướng đó, nên
người nộp tự chọn mỗi lần. Để trống vẫn gửi được: khi đó chỉ những người có
quyền duyệt nhận tin.

`manager_id` lưu thành **bản chụp trên chính đơn**, không tra lại lúc hiển thị:
người đó có thể đổi vai trò hoặc rời công ty, nhưng đơn cũ phải mãi mãi cho
thấy nó đã gửi cho ai.

Theo quyết định của đội: chọn người nhận là để **BÁO TIN, không giới hạn ai
được duyệt**. Người nhận = người được chọn + mọi người có `timeoff.admin`.
Quyền duyệt giữ nguyên toàn cục như trước.

Thông báo đi **bảng riêng `time_off_notifications`**, đúng khuôn
`enrollment_notifications`: mỗi module một bảng, chuông đọc hết rồi trộn.
Không nhồi vào `task_notifications` vì bảng đó có `task_id not null references
tasks(id)` — dùng chung phải nới cột thành nullable, tức đụng vào đường thông
báo bận nhất của ứng dụng để phục vụ một module phụ.

Ba chỗ dễ sót đã xử:
* `isMissingEnrollmentTableError` đổi thành `isMissingOptionalTableError` và
  nhận thêm tên bảng mới. Luôn có quãng giữa lúc code lên và lúc rollout chạy;
  không bỏ qua lỗi này thì một bảng còn thiếu làm **chết cả cái chuông** của
  mọi người, kể cả thông báo task bình thường.
* "Đánh dấu đã đọc tất cả" phải quét đủ **ba** bảng. Phần đếm đã cộng ba nguồn,
  nên phần ghi bỏ sót một bảng là chuông không bao giờ về 0.
* Gộp trùng theo (đơn, người nhận, loại): người vừa được chọn vừa có quyền
  duyệt sẽ lọt vào cả hai danh sách người nhận, và index duy nhất dưới database
  sẽ làm cả lượt insert thất bại.

`resolveNotificationInvalidation` nới kiểu để nhận `time_off` nhưng vẫn lọc bỏ
— thông báo nghỉ phép không được làm mới drawer task đang mở.

`fetchEmailsWithPermission` tách ra dùng chung. `fetchTaskManagerEmails` làm
đúng việc này nhưng viết cứng cho `task.manage` — đáng gộp, nhưng đó là việc
dọn dẹp bên bảng task.

Rollout `supabase/rollouts/2026-09-12-time-off-manager-notifications.sql` — CHƯA CHẠY.

## 2026-09-12 — Ngưng loại nghỉ Sick Leave

Đội không dùng Sick Leave nữa. Không tạo đơn Sick mới được, và loại này biến
mất khỏi ô chọn lẫn bảng quỹ ngày.

**Ngưng hoạt động chứ KHÔNG xoá**, đúng khuôn đã dùng cho 'personal' trước đây.
`time_off_requests.policy_code` và `time_off_balances.policy_code` tham chiếu
dòng policy bằng `on delete restrict`, nên xoá vừa bị database chặn, vừa là xoá
1.505 đơn trong lịch sử.

Chặn ở hai lớp: cờ `is_active` dưới database, và danh sách cứng trong
`POST /api/time-off`. Hai lớp phải cùng đồng ý thì một loại nghỉ mới dùng được.

**Hệ quả cần biết: 43 đơn Sick đang chờ duyệt nay KHÔNG duyệt được nữa.**
`approve_time_off_request` tra policy kèm điều kiện `and is_active` và ném
TIME_OFF_POLICY_NOT_FOUND nếu không thấy. Từ chối và huỷ vẫn chạy bình thường
(hai thao tác đó là UPDATE thẳng, không qua RPC), nên admin vẫn dọn được và
không ai kẹt vĩnh viễn. Rollout cố ý KHÔNG tự huỷ 43 đơn đó — đóng đơn của
người khác hàng loạt là quyết định của đội, câu lệnh để sẵn dạng ghi chú.

Icon của Sick trong `TimeOffClient` được giữ lại: đơn cũ vẫn phải hiện đúng
biểu tượng khi xem lịch sử.

Rollout `supabase/rollouts/2026-09-12-time-off-remove-sick-leave.sql` — đã chạy.

## 2026-09-12 — Bỏ phụ tá khỏi bảng CS workload overview

Phụ tá (`agent_members.is_assistant`) không còn là một dòng trên bảng workload
CS. Khối lượng của họ thuộc về agent mà họ phụ giúp, không phải hàng đợi CS
chung, nên để lẫn thì cột tải việc đọc ra sai.

**Phải lọc ở HAI chỗ, không phải một.** `buildOutOfPool` gom task của mọi người
ngoài pool vào khung cảnh báo "Assignments outside the CS pool". Nếu chỉ bỏ phụ
tá khỏi pool thì họ không biến mất — cả 11 người trên production sẽ đổ vào khung
cảnh báo đó, biến công việc bình thường thành một đống báo động giả. Nên phụ tá
bị loại khỏi cả pool lẫn khung ngoại lệ. Agent thì VẪN nằm trong khung ngoại lệ,
vì task giao thẳng cho agent mới thật sự là bất thường.

**Hệ quả ngoài phạm vi yêu cầu:** panel gợi ý giao việc (`rankRecommendation`)
chạy trên `csRows`, nên phụ tá cũng không còn được gợi ý khi giao task. Điều này
nhất quán với quyết định trên — ai không thuộc hàng đợi CS thì không nên được
gợi ý nhận việc từ hàng đợi đó — nhưng là thay đổi hành vi thật, cần biết. Cơ
chế xoay vòng phía server (`task_assignment_rotation`) KHÔNG bị ảnh hưởng:
`rankRecommendation` chỉ dùng cho gợi ý trên giao diện.

`csPoolCount` và "N of M CS shown" sẽ giảm tương ứng.

Đảo ngược một quyết định cũ: có sẵn test tên "keeps assistants in the workload
pool but excludes agent owners" khoá đúng hành vi ngược lại. Test đó đã được
viết lại theo hành vi mới, kèm một test riêng cho vế khung ngoại lệ.

## 2026-09-12 — Trần đính kèm mỗi bình luận: 10 tệp / 50MB → 50 tệp / 250MB

Yêu cầu là "cho đính kèm 50 ảnh trong một bình luận". Nâng mỗi `maxFiles` thì
KHÔNG đủ: `maxAggregateBytes` được kiểm **trước** `maxFiles` (thứ tự cố ý, vì
mười tệp cỡ tối đa vượt trần tổng gấp ba lần). Để 50 tệp mà giữ trần tổng 50MB
thì mỗi tệp chỉ còn trung bình 1MB — ảnh điện thoại 2-5MB sẽ bị chặn ở khoảng
10-25 tấm, kèm thông báo "quá dung lượng" thay vì "quá số lượng", và con số 50
thành vô nghĩa. Nên nâng cả hai: 250MB = 50 × 5MB.

Trần MỖI TỆP giữ nguyên 15MB, nên vẫn không ai tải nổi 50 × 15MB. Tải lên là
mỗi tệp một request và server kiểm lại tổng của những tệp đã lưu cho bình luận
đó, nên nâng trần tổng không tạo ra request khổng lồ nào.

Trần áp cho **mọi loại tệp đính kèm**, không riêng ảnh — giới hạn này vốn không
phân biệt loại.

`LIMITS` là nguồn sự thật duy nhất cho cả client lẫn server, và mọi thông báo
lỗi đều sinh ra từ nó, nên không có chỗ nào viết cứng số cũ cần sửa theo.

## 2026-09-12 — Thêm stage Billing, bỏ cột Cancel khỏi board

Task nay có thêm một chặng **Billing**, nằm giữa Waiting và Done. Đây là chặng
**tuỳ chọn** — In Progress → Done thẳng vẫn hợp lệ như cũ — và nó là việc **đang
chạy chưa xong**, không phải trạng thái kết thúc.

**Billing dừng SLA y hệt Waiting.** Đây là quyết định chi phối gần như mọi thay
đổi bên dưới. SLA chỉ chạy trong chặng In Progress ĐẦU TIÊN, trước khi task từng
bị "đỗ" lần nào. Trước đây chỉ Waiting mới đỗ được; giờ Waiting và Billing là hai
chặng đỗ ngang hàng, nên `hasEnteredWaiting` đổi tên thành `hasBeenParked` và đọc
cả hai. Task đi In Progress → Billing → In Progress sẽ KHÔNG mở lại đồng hồ SLA,
đúng như khi nó đi qua Waiting.

Cron quá hạn cũng nạp hai dấu Billing này trước khi gọi quy tắc SLA. Nếu thiếu
`billing_started_at` / `billing_seconds` trong câu `select`, task đã đi qua
Billing rồi quay lại In Progress sẽ trông như chưa từng bị đỗ và có thể bị gắn
quá hạn oan trên server, dù UI hiển thị đúng.

**Đồng hồ mới.** `billing_started_at` (chỉ khác null khi task đang ở Billing) +
`billing_seconds` (cộng dồn mọi lượt đã đóng), đúng khuôn todo/in_progress/waiting.
`billing_seconds` còn kiêm việc làm dấu "đã từng đỗ" mà quy tắc SLA đọc, nên nó
luôn ≥ 1 kể cả khi task vào rồi ra ngay — y như `waiting_seconds`.

**Chỗ suýt mất dữ liệu âm thầm.** `patch_task_atomic` liệt kê từng cột một trong
khối SET, và `PATCH /api/tasks/[id]` cũng liệt kê từng cột khi dựng `currentForPatch`.
Nếu chỉ sửa TypeScript, patch vẫn mang `billing_seconds` nhưng SQL lặng lẽ vứt đi
— không lỗi, không cảnh báo, chỉ là giờ Billing mãi mãi bằng 0. Cả hai nơi đều đã
được bổ sung, và rollout có sẵn câu truy vấn đọc ngược thân hàm trên database để
xác nhận.

**Cancel vẫn là stage hợp lệ, chỉ rời board.** Cột Cancel luôn rỗng nên bị bỏ khỏi
Kanban (Billing thế đúng chỗ đó, board vẫn 5 cột). Cancel vẫn chọn được ở ô Stage,
vẫn có lịch sử chặng riêng, vẫn lọc được ở list. `columnOf()` nay trả
`BoardColumn | null` thay vì mặc định về To Do, để compiler bắt mọi nơi phải tự
nói nó xử lý task không-có-cột thế nào — thay vì thẻ Cancel lặng lẽ hiện ra ở To Do.

**Sửa kèm một lỗi đồng hồ có sẵn từ trước.** Gỡ hết người khỏi task sẽ đẩy task về
Backlog, nhưng đường đó không hạ đồng hồ chặng: task đang Waiting bị gỡ người sẽ
giữ nguyên `waiting_started_at` dù đã rời Waiting, và mọi màn hình cộng thêm "lượt
đang mở" nên số giờ Waiting cứ thế phình mãi. Nay cả hai route assignee đều gọi
`bankParkedStageOnLeave` — sửa cho cả Waiting lẫn Billing, vì thả chặng mới vào
đúng cái bẫy cũ thì vô lý.

**Nhắc task ì (stale) nay quét cả Billing.** `isStale()` vốn đã tính Billing là có
thể ì (nó chỉ loại done/cancel/backlog), nhưng query của cron lại không kéo task
Billing về — hai bên nói ngược nhau. Đã cho khớp lại ở **cả hai** chỗ: câu lấy
danh sách và câu UPDATE đóng dấu `stale_reminded_at`. Chỉ sửa một trong hai thì
cron sẽ nhắc lại vô hạn vì dấu không bao giờ được đóng.

`billing_reminded_at` đã thêm sẵn vào database nhưng **chưa nối cron** — loại nhắc
riêng kiểu "nằm Billing quá N giờ" còn chờ chốt, cột có sẵn để khỏi migrate lần nữa.

**Cập nhật sau review:** Billing nay dùng đúng ngưỡng nhắc Waiting, loại thông báo
`waiting_reminder` và mức cảnh báo workload như Waiting. Mỗi stage vẫn có marker
nhắc riêng (`waiting_reminded_at` / `billing_reminded_at`), để chuyển giữa hai
stage mở một chu kỳ nhắc mới mà không gửi trùng.

Rollout: `supabase/rollouts/2026-09-12-billing-stage.sql` (chưa chạy).

## 2026-09-11 — SLA Times: nút bật/tắt cho từng tổ hợp Category × Priority

Đội cần "loại việc này không được đặt mức ưu tiên kia" — ví dụ *Order Physical ID
card* thì không được Urgent. Hệ thống chưa có chỗ khai, nên admin mượn ô SLA: đặt
ĐÚNG 5 phút để ngầm hiểu là cấm (2h05, tức 125 phút, vẫn là SLA thật).

**Quy ước ngầm ấy không chặn được gì.** 5 phút vẫn là một SLA đang chạy, nên task
tạo bằng tổ hợp "cấm" sẽ quá hạn thật sau 5 phút: bắn thông báo, bôi đỏ bảng,
đếm vào KPI. Nó chỉ đẻ thêm cảnh báo giả. Nay mỗi ô có một nút bật/tắt thật:

- **Bật** → tổ hợp dùng được, và đặt được thời hạn.
- **Tắt** → ô nhập thời hạn bị khoá, và mức ưu tiên đó biến mất khỏi danh sách
  khi tạo/sửa task của loại việc đó.

**Chặn ở server, không chỉ ẩn trên giao diện.** Cả `POST /api/tasks` lẫn
`PATCH /api/tasks/[id]` đều kiểm — ẩn một lựa chọn không phải là ràng buộc, và
đổi *category* cũng có thể làm priority đang có trở thành không hợp lệ, nên phải
kiểm cả hai vế sau khi sửa.

**Thứ tự tra giống hệt `resolveSlaMinutes`**: dòng riêng của category → dòng mặc
định → không có gì thì coi như bật. Hai hàm phải tra cùng cách, nếu không sẽ có
tổ hợp vừa bật vừa tắt tuỳ chỗ nào hỏi. Dòng riêng thắng dòng mặc định kể cả khi
nó bật còn mặc định tắt — đó là cách một loại việc xin ngoại lệ.

Vài quyết định nhỏ: mức đang chọn luôn hiện trong danh sách kể cả khi vừa bị tắt
(task cũ phải đọc được đúng thứ nó mang); đổi loại việc thì mức ưu tiên tự lùi
xuống mức hợp lệ gần nhất, **không bao giờ tự nâng lên** vì nâng là làm sai lệch
mức độ khẩn thật sự.

Rollout `supabase/rollouts/2026-09-11-sla-enabled-toggle.sql` (chưa chạy) thêm cột
`is_enabled`, chuyển 8 tổ hợp đang để 5 phút sang trạng thái tắt, và đặt lại thời
hạn của chúng theo mặc định từng mức — giữ số 5 là để lại cái bẫy cho ngày ai đó
bật lại mà không nhớ con số ấy vốn chỉ là dấu hiệu.

Kiểm chứng: `npx tsc --noEmit` sạch, `npx vitest run` 1235 pass / 0 fail (10 test
mới), `npm run build` thành công, eslint 0 error.

## 2026-09-11 — Provider Finder: cập nhật danh sách hãng bảo hiểm

Ô Carrier chỉ có 9 hãng viết cứng từ ngày dựng trang. Nay 24 hãng theo danh sách
nghiệp vụ mới, viết hoa toàn bộ cho khớp với ô nhập (vốn đã tự viết hoa).

Danh sách gốc đưa vào 28 mục nhưng BCBS, CHC, Imperial và Molina lặp ở cả hai
nhóm (Medicare và ACA) — bán cả hai loại — nên còn 24 sau khi bỏ trùng. Cả 9 hãng
cũ đều nằm trong danh sách mới, không mất lựa chọn nào đang dùng.

Viết hoa KHÔNG ảnh hưởng việc lọc: `normalize()` trong lib/provider-finder/search.ts
hạ cả hai vế về chữ thường rồi mới so, nên "Harbor Health" trong dữ liệu vẫn khớp
"HARBOR HEALTH" trong danh sách.

Vẫn để một danh sách chung cho mọi Insurance Type, không tách theo Medicare/ACA —
người dùng chốt như vậy.

## 2026-09-11 — Alert settings chuyển về Table Configuration, dọn trang Settings

`/settings` là trang CÁ NHÂN — đổi tên, đổi mật khẩu, bật thông báo cho máy mình.
Nhưng nó đang chứa hai thứ không thuộc về đó, và người dùng mở lên không hiểu
chúng là gì.

**Lead alerts → `/config` → tab "Alert Settings"** (chỉ hiện ở bảng Event Leads).
Ba ngưỡng no-contact / stale / max-attempts là chính sách áp cho cả công ty, nên
nằm cạnh các cấu hình toàn cục khác thì đúng chỗ và dễ tìm hơn. Logic và API giữ
nguyên; chỉ đổi nơi đặt, nên không ai mất quyền hay mất dữ liệu.

**Xoá khối "Lead vocabulary"** khỏi Settings — nó chỉ là một tấm biển chỉ đường
ghi "statuses và interaction types giờ nằm ở Table Configuration". Một đoạn chữ
không làm được gì thì không đáng chiếm chỗ trong trang.

Nhân tiện dọn: `canManageLeads` không còn ai dùng ở Settings nên bỏ khỏi cả
component lẫn page, kèm truy vấn `lead_alert_settings` nay đã chuyển sang
`/config/page.tsx`.

**Ngôn ngữ giao diện về lại tiếng Anh** cho thẻ Desktop notifications và tab
Alert Settings — phần còn lại của portal đều tiếng Anh, hai khối này lệch ra.
Ghi chú trong mã nguồn vẫn giữ tiếng Việt như quy ước của repo.

Kiểm chứng: `npx tsc --noEmit` sạch, `npx vitest run` 1225 pass / 0 fail,
`npm run build` thành công, eslint 0 error.

## 2026-09-10 — Web Push: thông báo đẩy ra ngoài trình duyệt

Trước đây thông báo chỉ tồn tại khi tab đang mở: `broadcastNotif` bắn tín hiệu
realtime, chuông kêu, toast hiện. Đóng tab là không ai biết gì cho tới lần mở
sau. Nay thông báo đẩy ra màn hình hệ điều hành kể cả khi đã đóng portal.

Phạm vi đã chốt: **máy tính** (Chrome/Edge trên Mac & Windows); đẩy **mọi loại**
thông báo nhưng **chỉ khi người nhận không mở tab**. Điện thoại tách đợt sau vì
iPhone bắt buộc phải "Add to Home Screen" mới nhận được push.

**Móc vào đúng hai chỗ.** Mọi thông báo trong hệ thống đi qua `insertNotifications`
(task) và `insertEnrollmentNotifications` (enrollment). Thêm push ở hai hàm đó là
toàn bộ 24 loại thông báo có push cùng lúc — không phải sửa 13 route đang gọi.

**"Chỉ khi không mở tab" do service worker tự quyết**, không dùng presence. Cách
kia phải dựng heartbeat, xử lý mất kết nối, và vẫn sai khi người dùng vừa đóng
máy. Nay cứ gửi, `public/sw.js` kiểm `clients.matchAll()` ngay trước khi hiện —
có tab đang `visible` thì im, vì chuông trong web đã báo rồi.

**Câu chữ chuyển lên `src/lib/notifications/copy.ts`.** `actionText()` vốn nằm
trong `NotificationBell.tsx` (client), mà push cần title/body lúc GỬI ở server.
Chép bản thứ hai là chữ trong web và chữ ngoài màn hình sẽ trôi lệch nhau.

**Gửi push nằm ngoài đường request.** Một bình luận sinh 10 thông báo = 10 lượt
gọi tới Google. Dùng `after()` của Next 16 — cố ý KHÔNG thả promise trôi, vì
serverless giết tiến trình ngay sau response và người nhận sẽ mất thông báo một
cách ngẫu nhiên.

**Ba chỗ fail mềm, đều có chủ đích:** thiếu khoá VAPID (dev chưa cấu hình) thì
push im lặng bỏ qua; đọc `notification_preferences` hỏng thì vẫn gửi (thà gửi
thừa hơn nuốt mất thông báo của cả công ty); và mọi lỗi trong `push-server` đều
bị nuốt, vì chúng chạy sau khi thông báo đã ghi xong.

**Dọn đăng ký chết:** dịch vụ đẩy trả 404/410 nghĩa là trình duyệt đã huỷ đăng ký
— xoá dòng ngay. Không xoá thì mỗi lần gửi tốn một request lỗi và bảng phình dần.

Hai lỗi tự bắt được khi review: `sw.js` trỏ vào hai file icon không tồn tại (đã
bỏ, dùng icon mặc định của trình duyệt), và hàm gom nhóm lấy người thực hiện
bằng `find` theo bản ghi — sai khi hai người cùng tác động lên một task trong
cùng lượt ghi, khiến một nửa người nhận thấy sai tên. Đã tách `groupPushRows` ra
để test riêng.

Rollout `supabase/rollouts/2026-09-10-web-push.sql` (chưa chạy): hai bảng
`push_subscriptions` (khoá chính là `endpoint`, nên một người dùng nhiều máy vẫn
đúng) và `notification_preferences` (gộp luôn cờ bật/tắt ÂM THANH — cùng một yêu
cầu trong đợt feedback, và hai cờ luôn đọc cùng nhau).

Chưa làm, để đợt sau: màn quản trị cho admin bật/tắt hộ từng người (bảng đã có),
và nối cờ `sound_enabled` vào chuông trong web.

Kiểm chứng: `npx tsc --noEmit` sạch, `npx vitest run` 1225 pass / 0 fail (15 test
mới cho câu chữ và gom nhóm), `npm run build` thành công, eslint 0 error.

## 2026-09-09 — Nhớ bộ lọc qua lần tải trang (CS Task, 3 Enrollment, Leads)

Agent lọc Status + Agent + People rồi F5, hoặc mở một hồ sơ rồi bấm back, là mất
sạch bộ lọc và phải chọn lại. Nay bộ lọc được nhớ trên máy đó.

**Vì sao là localStorage chứ không phải URL.** Bộ lọc của Task/Enrollment/Leads
chạy hoàn toàn ở client — server trả cả trang rồi client mới lọc. Đẩy filter vào
URL nghĩa là mỗi lần tick một ô, Next chạy lại server component (`page.tsx` đọc
`searchParams`) và nạp lại dữ liệu. Đổi một tiện ích nhỏ lấy một loạt round-trip
là không đáng. Muốn chia sẻ link kèm filter thì làm riêng sau bằng
`history.replaceState`, không đụng đường chính.

**`src/lib/ui/persisted-filters.ts`** — helper dùng chung cho cả 5 bảng. Phần khó
không ở lúc GHI mà ở lúc ĐỌC LẠI: giá trị lưu hôm nay có thể vô nghĩa ngày mai —
một Stage bị archive, một người nghỉ việc, một category bị xoá. Khôi phục nguyên
xi thì agent mở lên thấy danh sách trống mà không hiểu vì sao, nên mọi id/email
đều được đối chiếu với dữ liệu đang có trước khi nhận lại (cùng cách
`readHiddenTaskListColumns` làm với cột). Mọi truy cập storage đều bọc try/catch:
Safari riêng tư và trình duyệt chặn site data đều NÉM lỗi chứ không trả null.

**Khoá tách theo từng bảng**, vì stage id của ACA không tồn tại ở Medicaid:
`eps.enrollment.filters.{aca,medicare,medicaid}.v1`, `eps.tasks.filters.v1`,
`eps.leads.filters.v1`.

**Hai quyết định nghiệp vụ**

- Ô tìm kiếm KHÔNG được nhớ. Gõ tìm một khách hàng là việc nhất thời; khôi phục
  lại thường gây khó hiểu hơn là giúp.
- Bộ nhớ THẮNG mặc định "chỉ việc của tôi" (plain-CS ở cả Task lẫn Enrollment).
  Người dùng đã chủ động đổi thì lần sau phải thấy đúng thứ họ để lại; chỉ khi
  chưa lưu gì mới rơi về mặc định cũ.

**Sửa ngay sau đó: lỗi hydration.** Bản đầu đọc localStorage trong
`useState(() => …)`, nên HTML server (bộ lọc mặc định) khác lần render đầu của
client (bộ lọc đã nhớ) — React báo *"server rendered text didn't match"*. Nay
khôi phục trong `useEffect` sau khi mount, và effect GHI bỏ qua cho tới khi khôi
phục xong; thiếu chốt này thì lần ghi đầu tiên đè bộ lọc mặc định lên đúng thứ
vừa định đọc ra. Cái giá là một nhịp nháy: trang hiện mặc định rồi mới nhảy sang
bộ lọc đã nhớ.

Kiểm chứng: `npx tsc --noEmit` sạch, `npx vitest run` 1210 pass / 0 fail (12 test
mới cho helper, gồm JSON hỏng, storage ném lỗi, và id đã biến mất), `npm run build`
thành công, eslint 0 error.

## 2026-09-09 — Medicaid: gỡ hết chỗ còn thừa hưởng ACA

Review lại toàn bộ đường đi của Medicaid. Gốc của mọi lỗi dưới đây là **một giả
định duy nhất**: code chỉ biết "Medicare bị lọc bớt", còn mọi chương trình khác
mặc nhiên là ACA. Nay từng chương trình phải tự khai, và `Record<EnrollmentProgram, …>`
bắt TypeScript báo lỗi nếu chương trình mới quên khai.

**Bảng danh sách hiện cột của ACA.** `enrollmentColumnsForProgram` kết thúc bằng
một vòng "thêm lại mọi cột base chưa dùng", mà base của Medicaid đang là bộ ACA —
nên Carrier, Platform, Consent, Payment, AC, PCP 2025/2026, Caller đều bị nhét
vào cuối bảng. Thay `MEDICARE_HIDDEN_COLUMNS` bằng `PROGRAM_HIDDEN_COLUMNS` khai
cho cả ba chương trình.

**Mọi hồ sơ Medicaid bị gắn cờ "cần chú ý".** Ba chỗ viết
`program !== "medicare"` để suy ra "chương trình này có Caller", nên Medicaid —
vốn không có vai trò Caller — luôn bị tính là thiếu Caller: hiện cảnh báo, cộng
400 điểm attention, và lọt vào bộ lọc "chưa ai nhận". Nay hỏi
`isEnrollmentFieldApplicable(program, "caller_email")`.

**Bộ lọc Carrier vẫn hiện** ở bảng không có Carrier — đã ẩn theo chương trình.

**Bề rộng cột.** Bộ số của ACA cân cho bảng 19 cột; Medicaid chỉ có 10 nên
Name chiếm 300px trong khi Renewal Date 110px không đủ hiện hết tiêu đề. Thêm
`PROGRAM_COLUMN_WIDTHS`, và cột tuỳ chỉnh nay lấy bề rộng theo KIỂU dữ liệu
(`customColumnWidth`) thay vì 180px cho tất cả — cải thiện cho mọi bảng, không
riêng Medicaid.

**Lớp chặn cuối ở database.** Thêm `enrollment_records_medicaid_fields_check`:
Medicaid không được có Carrier/Platform/Consent/Payment/AC/PCP/Caller. Ứng dụng
đã xoá các trường này khỏi payload, nhưng constraint chặn cả request gửi thẳng
vào API lẫn sửa tay trong Studio. Kèm lệnh dọn dữ liệu trước khi ràng buộc.

**Hai bảng phụ bị sót trong rollout** — `enrollment_stage_cycles` (trigger ghi
mỗi lần đổi Stage) và `enrollment_queue_members`. Thiếu chúng thì đổi Stage một
hồ sơ Medicaid là lỗi ngay; đây đúng là thứ truy vấn kiểm chứng (f) được viết ra
để bắt.

Còn tồn: dashboard Overview có cột "Caller" cứng, luôn trống với Medicaid — và
với cả Medicare từ trước. Không sai dữ liệu nên để lại, sửa cùng đợt Overview.

Kiểm chứng: `npx tsc --noEmit` sạch, `npx vitest run` 1198 pass / 0 fail.

## 2026-09-09 — Enrollment: thứ tự option theo position, và Config nhận Medicaid

Ba sửa lỗi phát hiện khi dựng bảng Medicaid thật.

**1. `/config` không hiển thị gì cho Medicaid.** ConfigClient còn 9 nhánh viết
cứng `scope === "aca" || scope === "medicare"`, nên scope medicaid rơi ra ngoài:
tab Dropdown Values trống, không nạp/refresh được option, không sửa được cột
tuỳ chỉnh. Thay bằng `isEnrollmentProgram(scope)` — chương trình thứ tư sau này
không phải sửa lại.

**2. Option sắp theo NHÃN, không theo `position`.** Đây là lỗi nghiêm trọng
nhất: stage mặc định khi tạo hồ sơ là phần tử đầu danh sách, nên với Medicaid
(nhãn "URGENT", "Hold", "Approved"… không có tiền tố số) hồ sơ mới sẽ mặc định
là **Approved** — tức vừa tạo đã thành đã duyệt.

ACA và Medicare không lộ ra vì admin tự đánh số vào nhãn ("1-Need quote",
"2-Quoted"…) và collator bật `numeric`; thứ tự đúng là nhờ quy ước đặt tên, không
phải nhờ dữ liệu. Nay `compareEnrollmentOptions` so `position` trước, nhãn sau.
Đã đối chiếu production: position của ACA (10→120) và Medicare (10→110) khớp sẵn
số trong nhãn, nên **thứ tự và stage mặc định của hai chương trình đó không đổi**.

**3. Bộ Status của Medicaid thiếu 3 giá trị.** Bổ sung `To Do` (position 5 → là
stage mặc định lúc tạo), `Need Apply` và `Expired`. Tổng 12 trạng thái. Kết thúc
hồ sơ: Approved, Denied, Cancelled, Expired — "Need to renewal" thì không, đó vẫn
là việc phải làm. Chỉ Approved bật ô Complete.

Rollout `2026-09-09-medicaid-enrollment.sql` cập nhật theo, idempotent nên chạy
lại chỉ thêm ba trạng thái mới. Thêm truy vấn kiểm chứng (b2): stage mặc định
lúc tạo phải trả về "To Do".

Kiểm chứng: `npx tsc --noEmit` sạch, `npx vitest run` 1194 pass / 0 fail.

## 2026-09-09 — Health Medicaid Enrollment: chương trình enrollment thứ ba

Thêm `medicaid` bên cạnh `aca` và `medicare`. **Backend dùng chung hoàn toàn** —
quyền, scope, realtime, comment, attachment, activity, Overview, export,
notification đều là code sẵn có, không nhánh riêng nào cho Medicaid. Khác duy
nhất là **data schema**.

**Data schema (khác ACA, không phải bản sao)**

Bảng nghiệp vụ: Name · Who need? · Renewal Date · End Date · Status · Program ·
Link · People · Agent · Complete.

Ánh xạ vào cột sẵn có, **không thêm cột nào vào `enrollment_records`**:

| Cột nghiệp vụ | Đi vào |
|---|---|
| Name | `client_name` |
| Renewal Date | `due_date` — nhờ vậy ăn theo nhắc sắp đến hạn / quá hạn |
| Status | `stage_id` — có lịch sử chuyển stage, đóng hồ sơ, lên Overview |
| Link | `fub_link` |
| People | `responsible_enroll_email` |
| Agent | `agent_email` |
| Complete | QC |

Ba cột còn lại — **Who need?**, **Program**, **End Date** — là cột *tuỳ chỉnh*,
giá trị nằm trong `custom_values`. Đó là đường mà list, detail, create, export và
activity đã xử lý sẵn, nên backend không phải biết Medicaid khác ACA ở đâu, và
admin sửa được ngay trong `/config` mà không cần rollout mới.

Status là 9 giá trị Stage: URGENT, Hold, In processing, Need Upload, Waiting for
collect document, Need to renewal, Approved, Denied, Cancelled. Ba trạng thái
cuối đánh dấu kết thúc (hết đếm quá hạn); Approved bật ô Complete để soát.

**Thay đổi diện rộng, tất cả theo hướng bớt liệt kê tay**

- `ENROLLMENT_PROGRAMS` thêm `medicaid`; `isEnrollmentProgram` nay đọc từ chính
  danh sách đó thay vì so tay từng chuỗi.
- `TABLE_SCOPES`, `configScopesFor`, prefix mã hồ sơ (`MCD-*`), Sidebar.
- `/config`: bốn chỗ liệt kê tay từng chương trình gộp lại thành một vòng lặp
  theo `ENROLLMENT_PROGRAMS` (nạp option, trạng thái lỗi, dữ liệu ban đầu, ô
  rỗng). Thêm chương trình lần sau không phải sửa file này nữa.
- `broadcastEnrollmentChanged` phát theo `ENROLLMENT_PROGRAMS` thay vì hai topic
  viết cứng — một chương trình mới không thể lặng lẽ mất realtime.
- Hai chỗ còn khai `program: "aca" | "medicare"` đổi sang `EnrollmentProgram`.

**Rollout `supabase/rollouts/2026-09-09-medicaid-enrollment.sql`** (chưa chạy)

Phần A nới khung: 5 constraint (`enrollment_records`, `enrollment_option_sets`,
`table_column`, `user_table_layout`, `import_request`), hàm `is_table_scope`,
sequence `MCD` riêng và thêm nhánh vào trigger cấp số — thiếu nhánh này thì hồ sơ
Medicaid lấy số của ACA và hai bên đụng số. Phần B khai báo data schema ở trên.

Kèm 6 truy vấn kiểm chứng, trong đó một truy vấn dò constraint còn nhắc
`medicare` mà thiếu `medicaid` — bắt trường hợp `drop constraint if exists` trượt
tên và constraint cũ vẫn âm thầm chặn.

⚠ Chạy rollout **trước** khi deploy: code mới gửi `program = 'medicaid'` mà
constraint cũ sẽ từ chối.

Kiểm chứng: `npx tsc --noEmit` sạch, `npx vitest run` 1190 pass / 0 fail, eslint
0 error, `node scripts/check-schema-drift.mjs` ok.

## 2026-09-04 — CS Tasks: ai xem được task thì đổi được Due Date

**Trước:** Due Date là quyền HẸP NHẤT trên task — chỉ admin, agent của task và
assistant của agent đó (`canEditTaskDueDate` chỉ đọc cờ `isAgentOwner`). Người mở
task sửa được title/description/priority/agent nhưng không dời được hạn; người
được giao task cũng không.

**Sau:** `canEditTaskDueDate(actor, task, flags)` = `canViewTask(...)`. Ai mở được
task lên thì dời được hạn: admin, agent, assistant, người mở task, người được
giao, và CS thường thấy task qua hàng đợi company-wide (`seesAllTasks`). Người
không xem được task vẫn không đổi được.

Kéo theo:

- `PATCH /api/tasks/[id]`: `custom_values` được xét theo hai nửa. `due_date` đi
  theo `canEditDueDate`; mọi custom value khác vẫn đòi `canEditContent`. Trước
  đây `custom_values` nằm trọn trong `CONTENT_PATCH_KEYS`, nên một patch chỉ đổi
  due date của người được giao sẽ bị chặn bằng "You cannot edit this task." —
  đúng thứ mà việc mở rộng quyền này muốn bỏ. Thông báo lỗi due date đổi thành
  "You cannot change this task's due date."
- `resolveTaskAccess` trả thêm `seesAllTasks`, và PATCH truyền cờ đó vào
  `resolveTaskCapabilities`. Thiếu nó thì CS nhìn hàng đợi company-wide bị 403
  khi dời hạn dù luật mới cho phép.
- Client nhận prop `seesAllTasks` (page.tsx → TaskBoardClient → TaskListView) để
  ô nhập Due Date trên List/Board/Drawer mở đúng bằng server, thay vì tự suy ra.

## 2026-09-04 — Tasks: mọi phép tính ngày về giờ Texas

- **Loại**: fix (toàn vẹn dữ liệu / báo cáo).
- Cùng một task đang rơi vào **ba ngày khác nhau** tuỳ ai hỏi:
  bộ lọc trên board dùng múi giờ **trình duyệt người xem** (CS ở VN là UTC+7),
  Overview/KPI dùng múi giờ **server** (Vercel là UTC), còn cron vỡ hạn Due Date
  đã dùng đúng **America/Chicago**. Task đóng lúc 20h ngày 3 giờ Texas là 8h
  sáng ngày 4 ở VN — không con số nào cộng lại khớp con số nào.
- Nguyên nhân: `getLocalDateKey` được viết **hai bản giống hệt nhau** ở
  `lib/tasks/filtering.ts` (chạy ở trình duyệt) và `lib/tasks/overview-data.ts`
  (chạy ở server), cả hai lấy ngày bằng `date.getFullYear()/getMonth()/getDate()`
  tức theo múi giờ của MÁY đang chạy. Bảng preset khoảng ngày còn có **bản thứ
  ba** ở `TaskToolbar` bên cạnh bản ở `TaskBoardClient`.
- Nay có `lib/tasks/business-date.ts` dùng chung: `businessDateKey` xếp một
  timestamp vào ngày theo `TASK_DUE_DATE_TIMEZONE` (America/Chicago — hằng đã có
  sẵn, không dựng cái thứ hai), `shiftBusinessDateKey` và
  `firstDayOfBusinessMonth` làm phép ngày **trong không gian date-key** thay vì
  trên `Date` giờ địa phương: `new Date(y, m, 1)` dựng nửa đêm theo múi giờ máy,
  nên với người xem ở UTC+7 thì preset "This month" bắt đầu sai một ngày.
- Cả ba bản sao đều chuyển sang hàm dùng chung. Có test cho ranh giới CST/CDT,
  qua tháng, qua năm, ngày nhuận và ngày đổi giờ.
- **KHÔNG đụng** `time-off`, `sales-dashboard`, `enrollment`: những chỗ đó dùng
  `timeZone: "UTC"` cho giá trị **chỉ-có-ngày** (`YYYY-MM-DD`), và format
  date-only theo UTC là ĐÚNG — ép sang Texas sẽ lùi chúng lại một ngày.

## 2026-09-04 — Tasks: bảng task hết sập khi vượt 1.000 dòng (Phase A)

- **Loại**: fix (bảng không tải được) + perf. **Không đổi hành vi nhìn thấy được.**
- `fetchTasksForActor` gọi MỘT `.select()` không phân trang. PostgREST của dự án
  cắt mọi phản hồi ở 1.000 dòng (đo trên production 2026-09-04), và
  `assertTaskListComplete` cố ý `throw` khi số dòng nhận về ít hơn `count`. Ở
  task active thứ 1.001: `/tasks` chết ngay trong server component — không ai mở
  được bảng — và export trả 500. Đo được: 141 task active, 9,4 task/ngày →
  chạm mốc sau khoảng 92 ngày.
- Nay phân trang bằng **KEYSET** (`id > lastSeenId`), **tuần tự**, không phải
  OFFSET song song. Sắp theo `id` bất biến chỉ bỏ được race do kéo-thả (đổi
  `position`); nó KHÔNG bỏ được race do insert/delete: một UUID chèn vào trước
  biên trang đẩy mọi dòng sau sang trang kế, một dòng bị xoá kéo dòng sau lùi
  qua biên và BỎ SÓT, còn một cặp insert+delete bù nhau thì để
  `rows.length === total` nên đếm cộng khử trùng không phát hiện được. Con trỏ
  keyset là một DÒNG cụ thể nên chèn/xoá chỗ khác không dịch được nó.
- Sắp xếp đổi từ `(position, created_at, id)` sang **chỉ `id`**. Thứ tự SQL chưa
  bao giờ là thứ người dùng thấy: `TaskListView` luôn xếp lại bằng
  `rankTasks`/`rankTasksForManager`/`sortTasks`.
- Trần `TASK_MAX_ROWS = 5.000` tính theo DÒNG chứ không theo TRANG (trần theo
  trang thực chất là "N × trần server", đổi theo cấu hình server). Chạm trần thì
  hiện banner chứ không sập; export **từ chối xuất**, vì một file CSV thiếu dòng
  rời khỏi toà nhà và không ai biết là nó thiếu.
- Chỉ thử lại lỗi TẠM THỜI (mạng/timeout/5xx/connection), đúng một lần. Lỗi
  quyền, thiếu cột hay truy vấn sai là vĩnh viễn — thử lại chỉ nhân đôi tải.
- **Phạm vi quá lớn thì hỏng TO, không âm thầm.** `assignedIds` +
  `participantIds` được nhét vào query string dạng `id.in.(...)`, lớn dần theo
  lịch sử làm việc và không có trần; quá 6 KB thì ném `TaskScopeTooLargeError`
  (API trả 503 `TASK_SCOPE_TOO_LARGE`). Cố ý KHÔNG rơi về truy vấn không phạm
  vi: trần 5.000 áp lên tập toàn công ty TRƯỚC khi `canViewTask` chạy ở Node,
  nên task người ta được phép xem có thể nằm ngoài 5.000 dòng đầu và không bao
  giờ tới lớp kiểm quyền — một bảng thiếu dòng mà không ai biết là thiếu.
- Chặn fan-out ở 5 chỗ từng `Promise.all` trên TOÀN BỘ chùm: `task_list_metadata`
  RPC, ba helper legacy, và `fetchTaskAssigneeRowsForTaskIds`. Ở 141 task là 3
  truy vấn song song; ở 5.000 task là 100 mỗi loại, vào một pool 10 kết nối.
- **Đây là Phase A — chống sập, KHÔNG phải mục tiêu "mượt ở 5.000".** Bảng vẫn
  nạp toàn bộ task active và vẫn mount mọi dòng. Phase B (cửa sổ dữ liệu theo
  khoảng ngày, virtualization List + Kanban, bỏ đếm lại comment/attachment mỗi
  lượt) mới đạt mục tiêu đó. Xem
  `docs/superpowers/plans/2026-09-04-task-list-pagination.md` §12.

## 2026-09-04 — Leads: chuẩn bị cho quy mô ~2.000 lead

- **Loại**: perf (server + client) + fix (cắt cụt im lặng).
- **Phân trang song song.** `fetchAllLeads` kéo từng trang 200 dòng NỐI ĐUÔI
  nhau cho tới hết. Đo ở 2.000 lead: 10 lượt đi-về tuần tự, khoảng một giây thời
  gian database thuần tuý chặn server component trước khi trang kịp render. Nay
  trang đầu đi một mình (nó giữ `count: exact` và cho biết `total`), các trang
  còn lại đi song song theo chùm 4, và `MAX_PAGE_SIZE` lên 1000 — trần của
  PostgREST, đúng con số `overview/route.ts` đã dùng. Còn 2 lượt đi-về.
  Bước nhảy tính theo số dòng trang đầu THỰC SỰ trả về chứ không theo con số ta
  yêu cầu: nếu server có trần thấp hơn, kế hoạch song song dựng theo con số yêu
  cầu sẽ bỏ lọt im lặng cả một khoảng dòng. Mỗi trang thử lại một lần, và kết
  quả khử trùng theo id vì phân trang theo offset trên bảng đang được ghi có thể
  trả cùng một dòng hai lần.
- **Trần một lượt nạp tính theo DÒNG, và chạm trần thì phải nói ra.**
  `LEAD_MAX_ROWS = 20.000`. Bản nháp đầu chặn theo TRANG — thực chất là
  "N × trần server", tức chỉ 2.600 dòng nếu server trả 200/trang, thấp hơn cả
  quy mô đang nhắm tới. `fetchAllLeads` nay trả cờ `truncated`, `/api/leads`
  chuyển tiếp, server ghi `console.error`, và danh sách hiện banner cảnh báo.
  Theo đúng tiền lệ `/api/leads/overview`: cắt cụt mà im lặng còn tệ hơn báo
  lỗi, vì tiêu đề đọc `total` chưa cắt còn thanh công cụ đếm mảng đã cắt — hai
  con số cãi nhau và không ai đoán ra vì sao.
- **Bảng chỉ dựng dòng đang nhìn thấy.** Ở 2.000 lead × ~15 cột là 30.000
  component; windowing (`@tanstack/react-virtual`) giữ con số đó ở khoảng 450.
  Đo lại chiều cao từng dòng thay vì cố định, vì lead mang hai product xếp badge
  dọc nên cao hơn dòng thường. Đặt dòng bằng `top` chứ không `transform`: mọi ô
  ghim là `position: sticky`, và sticky trong một tổ tiên có transform là lỗi
  layout kinh điển của bảng virtualized. Header dính và cột ghim giữ nguyên.
  Đánh đổi đã chấp nhận: Ctrl/Cmd+F của trình duyệt không còn tìm được dòng
  ngoài màn hình — màn hình có ô Search riêng, tìm trên toàn bộ lead đã nạp.
- **KHÔNG chuyển lọc sang server.** Ở 2.000 lead một lượt nạp đầy là 2,77 MB thô
  / ~0,8 MB gzip. Không phải một lần: mỗi tab đang mở kéo lại toàn bộ mỗi 5 phút
  (`FALLBACK_POLL_MS`), cộng mỗi broadcast realtime không kèm `leadIds` (import,
  hoặc tab quay lại từ trạng thái ẩn). Vẫn chưa đáng để viết lại `/api/leads` +
  state của `LeadsClient` + đường realtime patch, và đổi lấy việc mất
  search/filter/sort tức thì. Xem lại khi vượt ~10.000 lead. Hai cách giảm rẻ
  hơn nhiều, chưa làm: nới `FALLBACK_POLL_MS`, hoặc cho đường reload không kèm
  id chỉ lấy delta theo `updated_at`.

## 2026-09-04 — Leads: chuẩn hoá tên sự kiện, hết tách đôi vì khoảng trắng

- **Loại**: fix (toàn vẹn dữ liệu) — cần chạy rollout
  `2026-09-04-lead-event-name-normalize.sql`.
- `resolveEventByName` tìm bằng `ilike` (so khớp cả chuỗi) trong khi index duy
  nhất key theo `lower(btrim(name))`. "Health Fair" và "Health  Fair" thành hai
  sự kiện; báo cáo theo sự kiện tách đôi con số. Nay có `normalizeEventName` gộp
  khoảng trắng ở route, một trigger làm việc đó ở DB, và rollout gộp các sự kiện
  đã bị tách (chuyển lead về dòng cũ hơn, archive dòng mới).

## 2026-09-04 — Leads: gán lead không còn trả 500 sau khi đã commit

- **Loại**: fix (mã lỗi HTTP).
- `POST /api/leads/assign` đọc lại các dòng vừa gán để client vá tại chỗ. Nếu
  lượt đọc lại đó lỗi, RPC `assign_leads_manual` vốn ĐÃ commit và broadcast đã
  lên lịch — nhưng route trả 500, client báo lỗi rồi thử lại, lần thử lại không
  còn gì để gán nên trả 404 "No active leads were found". Nay trả 200 với
  `leads: []`; client rơi về `reload()` như đường đã có sẵn.

## 2026-09-04 — Leads: bảng danh sách bỏ render thừa

- **Loại**: perf (client) — không đổi hành vi.
- Các phép suy diễn của danh sách (`alertsByLeadId`, `healthByLeadId`,
  `displayedLeads`, `eventNames`, các mảng `*FilterOptions`) tách sang
  `src/lib/leads/list-derivations.ts` (test được ở môi trường node) và bọc
  `useMemo`; badge chỉ phụ thuộc `leads` + `alertSettings`, không phụ thuộc
  filters, nên không còn tính lại mỗi phím gõ vào Search.
- Ô Search vẫn hiện ký tự tức thì; việc LỌC + sắp xếp + render lại bảng hoãn
  200ms sau phím cuối (`useDebouncedValue`).
- `LeadRow` / `LeadDataCell` bọc `memo`; các map tra cứu trong `LeadTable`
  (`statusById`, `optionsByColumn`, `assigneeChoices`, `pinnedOffsetByKey`…)
  chuyển sang `useMemo`; handler truyền xuống bảng bọc `useCallback` (đọc `leads`
  / `activeAlert` / `displayedLeads` qua ref để giữ danh tính). Trước đây mỗi
  phím gõ render lại toàn bộ N dòng × ~15 ô; giờ chỉ dòng có dữ liệu đổi.
- Chưa thêm windowing: ở ~120 lead số node DOM chưa phải nút thắt. Xem lại khi
  vượt ~500 lead hoạt động.

## 2026-09-04 — Leads: index cho danh sách mặc định và bộ lọc Status

- **Loại**: perf (chỉ số plan truy vấn) — cần chạy rollout
  `2026-09-04-lead-list-indexes.sql` trên production.
- `leads_active_created_idx (created_at desc, id) where archived_at is null` cho
  danh sách khi không lọc product; `leads_status_active_idx (status_id) where
  archived_at is null` cho bộ lọc Status và mệnh đề `status_id not in (...)` của
  truy vấn cảnh báo. Ở dữ liệu hiện tại (~120 lead) khác biệt chưa đo được; đây
  là chuẩn bị cho quy mô một đợt event.

## 2026-09-04 — Leads: schema.sql bắt kịp 4 rollout đã deploy

- **Loại**: chore (đồng bộ schema canonical) — không đổi hành vi production.
- `supabase/schema.sql` thiếu toàn bộ mặt DDL của lead sau 2026-08-31: bảng
  `lead_assignment_weights`, cột `lead_alert_settings.auto_assign_enabled`, index
  `leads_products_idx` (GIN) / `leads_creator_request_unique_idx` /
  `leads_phone_no_event_unique_idx` / `lead_assignment_weights_active_idx`, ràng
  buộc có tên `leads_products_valid`, các hàm `assign_leads_manual` /
  `assign_leads_round_robin` (bản multi-product) / `save_lead_assignment_weights`
  (bản atomic) / `lead_sync_primary_product` và trigger của nó.
- Production đã có đủ qua rollout; đây là trả nợ cho nguyên tắc "schema.sql là
  nguồn sự thật" đã chốt sau sự cố time-off 2026-09-03. Dựng lại DB từ schema.sql
  trước thay đổi này sẽ thiếu bảng Distribute, RPC gán, trigger đồng bộ
  `product`, và mọi ràng buộc chống trùng.

## 2026-09-03 — Tasks: báo cho Task Admin + agent khi có task mới; cron Due Date hết nổ 500

- **Loại**: feat (thông báo) + fix (cron) + schema.

**Thông báo `task_created`.** Assistant của agent thường là người tạo task, nhưng người có quyền *assign* task đó lại là Task Admin (`task.manage`) và chính agent của task. Nay khi một task được tạo, hệ thống ghi một thông báo `task_created` vào hộp thư của toàn bộ người đang giữ `task.manage` (giải qua RBAC `role_permissions → roles → user_roles → portal_account`, **không** dựa `portal_account.role = admin`) cộng với `agent_email` của task, trừ chính người tạo. Không ai khác nhận. Họ mở thẳng task từ chuông để giao việc.

**Cron nhắc Due Date hết trả HTTP 500.** RPC `mark_task_due_date_overdue_atomic` ghi `due_date_overdue` vào `task_activity`, nhưng `task_activity_type_check` ở production chưa cho giá trị này → RPC rollback và cả lượt cron nhắc hạn trả 500 mỗi khi gặp một task quá Due Date. Rollout `2026-09-03-fix-task-activity-due-date-overdue.sql` (idempotent, giữ `not valid`) thêm giá trị.

**Schema đồng bộ lại với vocab trong code.** `supabase/schema.sql` được cập nhật để `task_activity_type_check` và `task_notifications_type_check` khớp đúng danh sách hằng trong `activity-events.ts` / `notifications.ts` (`due_date_overdue`, `due_date_overdue_reminder`, `task_created`). Thêm test đọc `schema.sql` và so trực tiếp với hằng để lần sau lệch là fail ngay. Rollout `2026-09-03-task-manage-created-task-notification.sql` cho DB nhận `task_created`.

## 2026-09-03 — Time Off: gộp tab quản trị, địa chỉ `?tab=` đổi theo

- **Loại**: refactor (điều hướng).
- "Administration" không còn là một tab chứa năm tab con ở hàng thứ hai. Tất cả nằm chung **một hàng**: My leave · Balances · Monthly accruals · Approvals · Leave history · Company days off.
- **`?tab=admin` là địa chỉ cũ** — người dùng đã lưu link dạng đó. Nó nay đưa về **Balances** (mục đầu của nhóm quản trị) thay vì im lặng rơi về "My leave", vốn là màn hình hoàn toàn khác với thứ họ đã lưu.
- Sau khi duyệt/từ chối, màn hình quay về tab **Approvals** thay vì "admin" — id đó không còn tồn tại.
- Nút **Request time off** chỉ hiện ở tab của chính người dùng; ở các tab quản trị nó không liên quan.
- Ba danh sách dài (Balances, Approvals, Leave history) nay lấp đúng chiều cao khung và **chỉ danh sách bên trong cuộn**, kèm ô tìm theo tên agent. Dùng `max-h-[60vh]` là không đủ: nó giới hạn danh sách nhưng phần header và thanh tab phía trên vẫn cộng thêm chiều cao, nên tổng vẫn vượt màn hình.

## 2026-09-03 — Time Off: rà soát logic đầu-cuối

- **Loại**: fix (độ bền + luật nghiệp vụ) + test.

**Một truy vấn phụ hỏng không còn giết cả trang.** `fetchTimeOffDashboard` chạy 14 truy vấn song song rồi `throw` nếu **bất kỳ** cái nào lỗi. Sáng nay chuyện đó xảy ra thật: bảng lịch sử điều chỉnh quỹ thiếu cột `source` (code lên trước khi rollout được chạy), và **mọi người** — kể cả người không phải admin, không bao giờ mở tab đó — đều nhận trang trắng, vì server component throw. Nay chỉ **hai** truy vấn được phép giết trang (danh sách loại nghỉ, quỹ của chính người xem); phần còn lại hỏng thì trả rỗng và báo tên khu vực lên `section_errors`, giao diện hiện một banner nói rõ chỗ nào đang thiếu. Cùng cách `/config` dùng `loadOptional()`.

**Chặn code lên trước rollout.** Thêm `scripts/check-schema-drift.mjs`: đối chiếu bảng, cột, RPC và quyền mà code đang cần với DB thật. Chạy trước khi push thì sự cố trên không lặp lại. Script ghi rõ cái bẫy đã mất thời gian hôm nay: PostgREST phục vụ theo schema đã cache, nên "thiếu thật" và "cache cũ" trông giống hệt nhau — vừa chạy rollout xong mà báo thiếu thì `notify pgrst, 'reload schema';` rồi thử lại.

**Lịch sử điều chỉnh quỹ lấy theo NGƯỜI ở tầng truy vấn.** Trước đây trang nạp 200 dòng mới nhất của **toàn công ty** rồi mới lọc ở trình duyệt. Nhưng tích luỹ hằng tháng ghi **một dòng cho mỗi nhân viên** — 43 dòng mỗi tháng — nên chưa tới **5 tháng** là cửa sổ 200 dòng chỉ còn toàn tích luỹ gần đây, và một lần chỉnh tay từ nửa năm trước **biến mất** khỏi màn hình của chính người bị chỉnh. Một sổ audit không được phép làm thế. Thêm `GET /api/time-off/balances/adjustments` lọc theo account + policy + năm.

**Giới hạn 60 ngày làm việc cho một đơn.** Trước đây không có trần nào, và `unpaid` **không bị kiểm quỹ** — nên một đơn nghỉ không lương kéo dài nhiều năm vẫn qua cửa và chiếm chỗ trong mọi truy vấn theo khoảng ngày.

**Vượt quỹ thì chặn và chỉ lối thoát, không cho nợ ngày.** Không có khái niệm âm ngày phép. Ô xem trước nay nói thiếu bao nhiêu ngày và có nút chuyển thẳng sang loại nghỉ không trừ quỹ; thông báo phía server cũng nói cùng một lối thoát thay vì chỉ báo từ chối.

**Ba phép tính quan trọng nhất nay có test.** `availableLeaveDays`, `leaveRequestRejection`, `leaveRangesOverlap` tách ra `src/lib/time-off/balance.ts` và **được route thật gọi tới**, không phải bản sao. Cộng test cho `countLeaveBusinessDays`, `isDateKey`, `monthBounds`. Tổng **34 test mới** cho phần tính ngày phép và quỹ — trước đó cả tính năng chỉ có 3 test (ngày lễ liên bang). Sai ở đây là trừ sai ngày phép của nhân viên, nên nó cần lưới an toàn hơn bất cứ phần nào khác.

**Duyệt xong đơn không còn nằm lại trong hàng đợi.** Hàng đợi đọc thẳng dữ liệu server và chỉ dựa vào `router.refresh()` — mà refresh là bất đồng bộ, không đảm bảo về kịp lần render kế. Trong khoảng đó bấm lại lần nữa thì nhận *"This request has already been decided."* Nay đơn vừa quyết bị bỏ khỏi danh sách ngay tại client; refresh chỉ còn là bước xác nhận. Nút **Cancel request** ở "My requests" cũng cùng lỗi, gác luôn.

**Loại nghỉ không tính quỹ hiện số ngày đã dùng thay vì "No limit"** (3 chỗ: thẻ số dư, bảng quỹ nhóm, ô xem trước). "Còn lại" vô nghĩa với thứ vô hạn; thứ có nghĩa là đã nghỉ bao nhiêu.

**Nút "View full history"** ở My requests nay luôn hiện khi có ít nhất một đơn. Trước đó nó chỉ hiện khi **quá 3 đơn**, nên với người có 1–3 đơn thì lối vào lịch sử đầy đủ **không tồn tại**.

- Thêm 4 file dữ liệu mẫu trong `supabase/samples/` (lịch sử số lượng lớn + hàng đợi chờ duyệt), nhãn tách riêng nên hai bộ không xoá đè nhau. **Chỉ dùng để thử**, dọn bằng file cleanup tương ứng.

## 2026-09-03 — Time Off: tích luỹ ngày phép hằng tháng + điều chỉnh cả nhóm

- **Loại**: feature (Time Off admin) + fix (lint).
- Thêm quy tắc **tích luỹ hằng tháng**: mỗi policy cấu hình được số ngày cộng thêm mỗi tháng, có tháng bắt đầu và cờ bật/tắt. Cron `/api/cron/time-off-monthly-accrual` chạy **7:15 hằng ngày** và gọi `apply_time_off_monthly_accruals`. Chạy hằng ngày chứ không phải mỗi tháng một lần vì routine SQL **idempotent theo policy + tháng** — lặp lại hay retry đều không cộng đôi, mà chạy mỗi ngày thì lỡ một ngày cũng tự bù.
- Tháng được tính theo **giờ Central** (`America/Chicago`), không theo giờ máy chủ: mốc sang tháng phải trùng với mốc mà nhân viên cảm nhận.
- Thêm **điều chỉnh hàng loạt** (`bulk_adjust_time_off_balances`): một lần áp cho toàn bộ nhân viên đang hoạt động, nhưng **mỗi người vẫn nhận một dòng audit riêng** — gộp thành một dòng thì sau này không truy được ai đã được cộng gì.
- Rollout: `supabase/rollouts/2026-09-04-time-off-monthly-accruals.sql` (đã chạy). Lưu ý file này **không** kết thúc bằng `notify pgrst, 'reload schema'`, nên PostgREST có thể còn phục vụ schema cũ một lúc sau khi chạy.
- **Sửa 2 lỗi lint** trong `TimeOffClient.tsx` khiến `npm run lint` đang đỏ:
  - `react-hooks/set-state-in-effect`: nhánh "chưa đủ dữ liệu để hỏi" của ô xem trước số ngày phép chuyển từ thân effect vào trong callback debounce. Hệ quả phụ có lợi: đang gõ dở ngày thì ô xem trước không còn chớp tắt theo từng ký tự.
  - `react/jsx-no-duplicate-props`: ô nhập của modal "Adjust all team balances" viết `required` hai lần.

## 2026-09-03 — Approval nằm trong Leave history

- **Loại**: refactor (Time Off admin workflow).
- Bỏ tab Approval riêng. Các request chờ duyệt nay nằm ngay đầu `Administration → Leave history`, phía trên log theo nhân viên — admin review và xem lịch sử của cùng một người ở cùng một chỗ.
- Thêm sample data Time Off riêng, có pending / approved / rejected / cancelled requests. File chỉ dùng cho local/demo, tự dọn và tạo lại đúng các dòng được gắn nhãn `[Sample time off]` khi chạy lại; không nhét dữ liệu minh hoạ vào migration production.

## 2026-09-03 — Gộp nhóm Lead Management vào Task Management

- **Loại**: refactor (điều hướng).
- Sidebar còn một nhóm **Task Management** với 5 mục: Health CS, ACA, Medicare, **Event Leads**, Table Configuration. Nhóm "Lead Management" bị xoá.
- **Điều kiện hiện nhóm nới sang cả quyền lead.** Hai tài khoản trên production **chỉ** có quyền lead; giữ nguyên điều kiện cũ là họ mất luôn màn hình dùng hằng ngày — và mất **im lặng**, vì menu chỉ đơn giản không hiện.
- Từng mục con vẫn giữ quyền riêng của nó: nhóm chỉ quyết việc nhóm có hiện hay không. Người chỉ có quyền lead thấy đúng hai mục — Event Leads và Table Configuration.
- Event Leads đặt sau ba mục Health, trước Table Configuration — cấu hình luôn là mục cuối, giống ba nhóm khác trong menu.
- `/tasks/leads` **lồng dưới** `/tasks`, nên hai mục dùng chung tiền tố và luật `startsWith` khớp cả hai. Luật "khớp cụ thể nhất thắng" sẵn có xử lý đúng chuyện này; thêm một ca test khoá lại, vì mục đang active render thành `<span>` trơn — nếu Health Customer Service cũng sáng theo thì nó mất khả năng bấm.

## 2026-09-03 — `/api/config/*` mở cho scope lead

- **Loại**: fix (quyền).
- Mọi handler cấu hình đều gác bằng `loadConfigAdmin` (đòi `task.manage` **và** vai trò task-admin), còn đường đọc gác bằng `loadConfigActor` (đòi `task.work`). Người chỉ có quyền lead **nhìn thấy** màn hình cấu hình nhưng 403 ở mọi lượt đọc lại và mọi lượt ghi — `ConfigClient` gọi lại `GET /api/config/columns?scope=…` sau mỗi lần sửa cột, nên hỏng ngay ở thao tác đầu tiên.
- Chuyện này **đã đúng từ trước** với `/leads/config`: hai tài khoản chỉ-có-quyền-lead chưa bao giờ sửa được cấu hình bảng lead trên chính màn hình dựng cho họ. Gộp màn hình chỉ làm nó lộ ra.
- Cùng lỗi đó còn nằm ở `/api/config/layout`: `LeadsClient` gọi `?scope=lead` mỗi lần mở bảng để nạp layout cột **của riêng từng người**, mà route đòi `task.work` — nên với hai tài khoản kia, layout không nạp và không lưu được, im lặng.
- Thêm `loadConfigAdminForScope` / `loadConfigActorForScope`: scope `lead` gác bằng `canManageLeads` / `canWorkLeads`, ba scope Health giữ **nguyên** luật cũ. Handler thuần task (`agents`, `assistants`) không đổi.
- Handler định danh theo `id` (cột, option) phải **đọc dòng ra để biết scope trước khi gác** — scope không có trong URL. Gác vẫn chạy trước mọi phản hồi kể cả 409 "không tìm thấy", nên người ngoài không dò được id nào có thật; id không tồn tại thì rơi về cổng Health cũ.
- Hệ quả có chủ ý: task-admin **không còn** ghi được cấu hình bảng lead qua API nếu không có `lead.manage`. Trước đây API cho phép, nhưng không có màn hình nào mở đường đó (`/leads/config` vốn gác `LEAD_MANAGE`), nên đây là siết cho khớp với UI chứ không mất chức năng.

## 2026-09-03 — Gộp Lead Table Config vào Health Table Config

- **Loại**: refactor (điều hướng + quyền).
- Một màn hình `/config` phục vụ cả bốn bảng: Health CS, ACA, Medicare, Event Leads. `/leads/config` cũ chuyển hướng sang đó. Tiêu đề đổi thành "Table Configuration" — nó không còn chỉ là Health.
- **Quyền vẫn TÁCH.** `/config` giữ nguyên cổng cũ `loadConfigAdmin()` (đòi `task.manage` **VÀ** vai trò task-admin) và **thêm** một cổng lead song song bằng `canManageLeads`. `configScopesFor` cắt danh sách bảng theo quyền của **chính người đang xem**, ở server chứ không ở UI. Gộp hai cổng làm một là hoặc nới quyền Health cho mọi agent giữ `task.manage`, hoặc chặn mất hai tài khoản trên production chỉ có quyền lead — cả hai đều sai.
- **`columnsReady` tách thành một cờ cho MỖI scope.** Bản cũ là một cờ chung, và chính nó đã khoá trình sửa cột của Health CS, ACA, Medicare cùng lúc chỉ vì scope Lead chưa materialise. Bốn scope trên một trang thì cờ chung là chuyện **chắc chắn** xảy ra lại, không còn là rủi ro.
- Cờ per-scope nối vào **cả hai** tab Columns và Dropdown Values. Chỉ khoá tab Columns là scope chưa materialise vẫn sửa được ở tab bên cạnh, mỗi lượt ghi gửi lên một id giả `system-*` và hỏng với lỗi invalid-uuid — đúng loại lỗi cần chặn, chỉ dời sang chỗ khác.
- **Tab theo scope đang chọn**, không theo trang: Lead không có Categories, Assistant membership hay SLA. Đổi sang bảng không có tab đang mở thì kéo về tab đầu — không có bước này thì chọn Event Leads khi đang ở tab SLA cho ra màn hình trắng.
- **Payload cắt theo quyền.** Trang nạp `fetchTaskAgentCandidates()` (đọc **mọi** tài khoản đang hoạt động), `fetchTaskAgents`, `fetchTaskAssignees`, `agent_members`, categories, SLA và enrollment options rồi truyền hết xuống client. Ẩn tab **không** ẩn payload, nên người chỉ có quyền lead sẽ nhận nguyên danh bạ công ty. Nay các lượt nạp đó chỉ chạy khi người dùng thật sự quản một bảng Health — đúng mức mà `/leads/config` gửi cho họ trước đây.
- Ngược lại, `fetchLeadVocabulary` nay được nạp khi người dùng quản bảng lead. `/config` trước không nạp nó, nên gộp mà quên là tab Values hiện "Lead status (0)" trong khi Settings vẫn trỏ người dùng tới đúng chỗ đó để sửa.

## 2026-09-03 — Event Leads chuyển sang /tasks/leads

- **Loại**: refactor (điều hướng).
- Event Leads nay nằm trong nhóm Task Management, địa chỉ `/tasks/leads`.
- **`/leads` cũ vẫn sống** — chuyển hướng sang địa chỉ mới và **giữ nguyên query**, vì Overview sinh liên kết sâu dạng `?alert=stale` và người dùng đã lưu link. Một link chết ở đây là một người bấm vào rồi thấy 404 mà không hiểu vì sao.
- Chuyển bằng `git mv` chứ không copy: copy thì lịch sử của mười file component đứt và `git log --follow` không lần được nữa.
- Thêm `/tasks/leads` vào `ACCESSIBLE_ROUTES`, đặt **sau** `/tasks` — danh sách này quyết trang đích sau khi đăng nhập theo thứ tự, và người có cả hai quyền nên hạ cánh ở Health CS như cũ. Trước đây bảng này **không có mục nào cho lead**, nên hai tài khoản chỉ-có-quyền-lead bị đẩy thẳng vào `/unauthorized` khi đăng nhập.

## 2026-09-02 — Mở lead không còn chớp qua "No interactions yet"

- **Loại**: fix (UX).
- **Triệu chứng**: mở một lead đã có tương tác thì thấy "No interactions yet.", rồi mới thấy trạng thái đang tải, rồi danh sách hiện ra.
- **Nguyên nhân**: `InteractionLog` quyết định hiện ô rỗng chỉ dựa vào `interactions.length === 0`, **không biết đang tải hay không**. Trong khi đó thông báo "Loading interaction history..." lại nằm ở chỗ khác trong drawer — nên cả hai hiện cùng lúc.
- **Sửa**: truyền `loading` xuống. Chưa tải xong thì hiện "Loading interactions…" ngay tại vị trí danh sách; chỉ khi đã tải xong mà vẫn rỗng mới nói "No interactions yet." Bỏ thông báo tải trùng lặp ở phần notice — nay danh sách tự nói.
- Nói "chưa có tương tác nào" khi chưa biết là nói một điều **chưa chắc đúng**, rồi một nhịp sau lại thay bằng danh sách — người đọc tưởng mình nhìn nhầm.

## 2026-09-02 — Đổi sang status cần ngày hẹn thì hỏi ngày ngay, không báo lỗi

- **Loại**: fix (UX).
- Đổi status inline sang một status kiểu `scheduled` (ví dụ "Call back") trên lead chưa có ngày hẹn thì nhận lỗi *"That status needs a follow-up date. Open the lead to log it."* — tức bắt người dùng **làm lại việc vừa làm ở một màn hình khác**.
- Nay bảng chặn ngay tại chỗ: mở hộp nhỏ hỏi ngày giờ, rồi gửi **status và ngày hẹn trong CÙNG một request**. Hai thứ đó là một cặp bất khả phân — gửi riêng thì lần gửi đầu đã vi phạm luật `checkFollowUpInvariant`.
- Chặn ở lớp bọc `onPatch` của dòng chứ không ở riêng ô Status: mọi đường ghi `status_id` từ bảng đều đi qua đó.
- Luật phía server **không đổi** — nó vẫn là nơi quyết định. Đây chỉ là hỏi trước cho đủ dữ kiện thay vì đoán rồi bị từ chối.

## 2026-09-02 — Lead hai product: hai badge xếp dọc

- **Loại**: fix (UI).
- Lead mang hai product nay hiện **mỗi product một dòng**, xếp dọc trong ô. Bản trước xếp ngang (`flex-nowrap`) nên hai badge tranh nhau bề rộng cột và badge dài bị cắt.
- `items-start` chứ không `items-center`: dòng có hai badge đứng cạnh dòng chỉ có một, canh giữa làm badge đơn lẻ trôi xuống giữa ô và không thẳng hàng với các cột khác.
- **Cột Product hẹp lại 156 → 112px.** 156 là bề rộng dựng cho bản xếp ngang ("P&C" + "HEALTH" cùng hàng); xếp dọc rồi thì chỉ cần đủ cho badge rộng nhất, và giữ 156 là chiếm chỗ vô ích của Client Name với Assignee.

## 2026-09-02 — Đổi tab List/Overview không còn nạp lại cả trang

- **Loại**: fix (hiệu năng cảm nhận được).
- **Triệu chứng**: chuyển giữa List và Overview trong Event Leads giật, trong khi Task board đổi tab tức thì.
- **Nguyên nhân — hai lần chờ chồng lên nhau:**
  1. `changeView` gọi `router.replace`, tức Next chạy lại **toàn bộ server component**: `fetchAllLeads` (phân trang **tuần tự** 200 dòng/lượt, kèm embed lịch sử tương tác cho mọi dòng) cộng `fetchTableColumnsWithOptions`, `fetchLeadVocabulary`, `fetchLeadAlertSettings`, `fetchLeadAssignees` — **năm truy vấn chỉ để đổi một tab**. Task board đổi bằng `useState` nên không có request nào.
  2. Vẽ xong rồi `LeadOverview` mới gọi tiếp `/api/leads/overview`, mà route đó quét offset 1.000 dòng/trang tuần tự, tối đa 20.000 lead.
- **Sửa (1)**: `view` thành state trong trình duyệt. URL vẫn cập nhật bằng `history.pushState` — link chia sẻ được, nút Back vẫn chạy — nhưng `pushState` **không** kích hoạt điều hướng của Next. Thêm listener `popstate` để Back/Forward đồng bộ ngược lại state, giữ đúng tính chất mà bản "derived from URL" trước đây bảo vệ.
- **Sửa (2)**: cache kết quả Overview theo product ở phạm vi module. Lần thứ hai vào tab là hiện ngay, và vẫn **làm mới ở nền** — chặn bằng `state` thì bản cache hiện ra rồi đứng im mãi và người dùng đọc số cũ mà không biết. Lượt làm mới hỏng mà đã có cache thì **giữ số cũ**, không thay bằng màn hình lỗi: số hơi cũ vẫn dùng được, một trang lỗi thì không.
- **Bộ lọc cảnh báo vẫn là điều hướng thật** — nó đổi câu truy vấn phía server nên trang phải được dựng lại. Khác hẳn đổi tab, vốn chỉ đổi thứ đang hiển thị từ dữ liệu đã có.
- **Chưa làm**: `/api/leads/overview` vẫn quét offset ở Node. Đó là mục C10 hoãn từ trước, cần plan riêng và số đo trước/sau.

## 2026-09-02 — Sửa tỉ lệ xong vẫn bấm Distribute được

- **Loại**: fix (UX).
- **Triệu chứng người dùng gặp**: để weight = 1 cho tất cả thì chia được; đổi một người thành 2 thì "không chia được nữa".
- **Nguyên nhân**: sửa tỉ lệ làm form thành "chưa lưu", và nút Distribute bị chặn với lý do *"Save your changes before distributing."* — nhưng lý do đó **chỉ nằm trong `title` tooltip**, phải rê chuột và chờ mới thấy. Người dùng gõ 2 rồi bấm Distribute, **không có gì xảy ra và không có gì giải thích**. Ngõ cụt.
- **Đã kiểm để loại trừ**: gọi thẳng RPC `save_lead_assignment_weights` trên DB thật với weight = 2 → lưu bình thường (đã trả dữ liệu về nguyên trạng). Lỗi không nằm ở DB hay ở route.
- **Sửa**: nút nay là **"Save and distribute"** khi đang có sửa — một cú bấm làm cả hai việc. Và **mọi lý do chặn hiện thành chữ** cạnh nút, không nấp trong tooltip.
- **Vẫn không chia bằng tỉ lệ chưa lưu**: lưu trước, chia sau. Chia bằng con số trên màn hình trong khi DB giữ con số khác là hai sự thật cho một lượt chia. `save()` nay trả về kết quả để lượt chia dừng lại khi lưu hỏng.

## 2026-09-02 — Import và Add lead dùng chung một bộ mặc định

- **Loại**: fix (business rule).
- **Triệu chứng**: lead import không có status, trong khi lead tạo tay được đặt "New". Đo trên DB: **91/121 lead không có `status_id`** — cột Status trống, và bộ lọc theo status không tìm thấy chúng.
- Không chỉ status. Đối chiếu hai payload insert còn thấy Import bỏ quên **`updated_by_email`** và **`updated_at`**.
- **Sửa bằng cách gom về một hàm `buildNewLeadRow`**, không vá từng trường: vá từng trường thì lần thêm cột sau lại lệch. Nay một trường thêm vào là thêm cho **cả hai cửa**, không phải nhớ sửa hai nơi.
- Status mặc định cũng gom vào `fetchDefaultLeadStatusId` — status `open` có `position` nhỏ nhất, tức "New" trong bộ từ vựng đang chạy. Trả null khi admin archive hết status `open`; đó là cấu hình hợp lệ nhưng hiếm, và lead không status vẫn hiện được.
- `assigned_*` cố ý luôn null trong hàm dựng: **cả hai** đường đều gán SAU khi insert — Create qua `assign_leads_manual`, Import qua vòng xoay chia tự động. Set sẵn thì RPC đọc chính người đó làm "chủ cũ" và ghi lịch sử "từ X sang X".
- 6 test cho `buildNewLeadRow`.
- **CHƯA làm**: 91 lead cũ vẫn đang thiếu status. Đó là sửa dữ liệu production, cần người dùng quyết.

## 2026-09-02 — Import xong: báo bằng toast và tự đóng modal

- **Loại**: fix (UX).
- Import xong nhưng modal ở lại với một bảng kết quả chỉ có mấy con số, người dùng phải tự bấm đóng. Nay lượt import **sạch** thì modal **tự đóng** và một toast xanh báo `Imported 42 leads.`
- **Modal chỉ ở lại khi có thứ đáng đọc** — có dòng bị bỏ, số trùng, hoặc cột bị bỏ qua. Đóng đi lúc đó là vứt mất lý do từng dòng cùng số dòng Excel để đối chiếu; đó chính là thứ người ta cần để sửa file rồi nhập lại.
- Toast dùng component `Toast` sẵn có (đã phục vụ Task board, Config, Enrollment, Account manager), không dựng cái mới.
- Toast vẫn tóm tắt cả phần không sạch (`Imported 40 leads · 2 duplicate · 1 skipped.`) để người dùng biết ngay con số mà không phải đọc bảng.

## 2026-09-02 — Sửa lỗi import trả 400 sau khi mapping đổi sang mảng

- **Loại**: fix (hồi quy do chính đợt ghép cột gây ra).
- **Triệu chứng**: `POST /api/leads/import` trả **400** liên tục, thông báo "Choose which column holds the phone number" dù người dùng đã chọn cột Phone.
- **Nguyên nhân**: mapping đổi từ `Record<string, string>` sang `Record<string, string[]>`, nhưng bộ lọc ở route vẫn là `typeof value === "string"`. Mọi cặp bị vứt **lặng lẽ** → `mapping = {}` → `!mapping.phone` → 400. Typecheck không bắt được vì `Object.fromEntries` trả `any` rồi bị ép kiểu bằng `as`.
- **Sửa**: tách thành `parseMappingPayload` trong `src/lib/leads/import-mapping.ts`, nhận cả chuỗi lẫn mảng chuỗi, **kèm 4 test**. Nằm trong lib thì lần đổi kiểu sau sẽ làm test đỏ chứ không làm người dùng đỏ mắt.
- Điều kiện chặn đổi từ `!mapping.phone` sang `!mapping.phone?.length` — một mảng rỗng vẫn là truthy.

## 2026-09-02 — Import: dọn UI bước chọn file, Event thành tuỳ chọn

- **Loại**: fix (UI) + business rule.
- **Event không còn bắt buộc.** Lead không thuộc sự kiện nào là trạng thái hợp lệ, và `leads_phone_no_event_unique_idx` đã lo phần chặn trùng số cho nhánh đó. Route vốn đã nhận `event_id` rỗng thành `null`; chỉ có client đang chặn.
- **Dấu `*` chỉ còn ở chỗ thật sự bắt buộc**: file, và cột Phone trong bảng map. Bỏ chữ "(optional)" khỏi Product — có `*` rồi thì không cần nói ngược lại ở chỗ khác.
- **Nút Import mờ nay nói rõ còn thiếu gì** ("Still need a file, a phone column."). Một cái nút mờ mà không giải thích là bắt người dùng đi dò từng ô; danh sách xếp theo đúng thứ tự các bước trên màn hình để họ biết quay lên chỗ nào.
- **Trường bắt buộc chưa map thì nền dòng đỏ nhạt** trong bảng map, cùng lý do trên.
- **Chọn file xong thì vùng thả file thu lại thành một dòng** kèm tên file, số dòng và số cột. Phần đáng nhìn lúc đó là bảng map bên dưới, không phải cái nút vừa bấm xong.
- **Ô "Add column" cao bằng chip cột đã chọn** (26px). Trước đó nó dùng chung lớp select 40px nên đứng cạnh chip trông như hai thứ khác cấp bậc, trong khi chúng là hai trạng thái của cùng một việc. Viền đứt để phân biệt "thêm" với "đã chọn".
- Bảng map đóng khung, có đường kẻ giữa các dòng; chip cột đã chọn dùng màu xanh nhạt và cắt bớt tên dài thay vì đẩy dòng.

## 2026-09-02 — Import: ghép nhiều cột vào một trường, và bảng xem trước hiện đúng giá trị

- **Loại**: fix + feature, nối tiếp bảng map cột.
- **Ghép cột**: file hay tách `First Name` / `Last Name` trong khi đích chỉ có một ô Name — không ghép được thì phải **vứt một nửa dữ liệu**. Nay một trường nhận **nhiều cột nguồn**, nối bằng một dấu cách, bỏ phần rỗng (không để lại `"An "` với dấu cách thừa).
  - **Chỉ trường CHỮ mới ghép được**: `name` và cột custom kiểu `text`. **Phone và Email không** — `normalizePhone` bỏ hết ký tự không phải số, nên ghép hai cột điện thoại ra một chuỗi 20 chữ số vô nghĩa; email ghép lại thì không còn là email. Ghép ở đó là làm hỏng dữ liệu chứ không phải tiện lợi.
  - Cột đã dùng cho trường khác **không cho chọn lại**: một cột nguồn chảy vào hai đích là dữ liệu nhân đôi mà không ai cố ý làm.
  - Một cột nguồn thì **giữ nguyên kiểu gốc** (số Excel vẫn là số, để `validateCustomValues` nhận cột kiểu number); nhiều cột thì buộc phải ghép thành chuỗi.
  - Kiểu mapping đổi thành `Record<string, string[]>` — luôn là mảng kể cả khi một phần tử. Kiểu `string | string[]` thì mọi nơi đọc đều phải nhớ kiểm hai nhánh, và chỗ nào quên là một lỗi im lặng.
- **Bảng xem trước sai, đã sửa**: nó cứng bốn cột và ô cuối in `Object.keys(custom_values)` — tức tên **KHOÁ**, không phải giá trị. Người dùng thấy chữ `secondary_phone` nằm trong ô dữ liệu và tưởng đó là thứ sắp được import. Nay mỗi trường đã map là **một cột riêng mang đúng nhãn của nó** (`Name | Phone | Email | Secondary Phone`), ô hiện **giá trị thật**.

## 2026-09-02 — Import lead: bảng map cột cố định + AI gợi ý

- **Loại**: feature.
- Màn hình Import nay hiện **danh sách cột đích cố định** dựng từ Lead Table Config, mỗi cột chọn nguồn từ file. Trước đó chỉ có ba dropdown Name/Phone/Email, còn cột khác thì tự rơi vào `custom_values` **theo tên đã slugify** — một phỏng đoán, không phải lựa chọn của người dùng.
- **Danh sách đích được LỌC, không lấy nguyên 14 cột trong Table Config.** Bỏ `product`/`event`/`assignee`/`status` (đã chọn một lần cho cả file, đưa vào đây là hỏi hai lần một câu) và bỏ `attempts`/`lastContact`/`interactionHistory`/`createdAt`/`key` (do hệ thống tự sinh — cho map vào là mở đường ghi đè dữ liệu vận hành bằng một file Excel: `attempts` do việc ghi tương tác cộng lên, `lastContact` do lần liên hệ gần nhất quyết định).
- **Sonnet 5 đọc tiêu đề + 10 dòng đầu rồi điền sẵn mapping**, chạy ngay khi chọn file. Người dùng đã cân nhắc và chấp nhận việc dữ liệu khách được gửi tới Anthropic.
- **Không bao giờ tin thẳng output của model.** `sanitizeSuggestedMapping` chặn bốn thứ: bịa tên cột không có trong file, trả khoá đích lạ, map hai trường vào cùng một nguồn, và JSON hỏng. Không phải để chống kẻ xấu — mà vì một bảng map trỏ vào cột không tồn tại sẽ hỏng ở bước parse với thông báo chẳng ai hiểu.
- **Cột đích dựng ở server**, không nhận từ client: client gửi một danh sách bịa thì model sẽ ngoan ngoãn map vào đó.
- **Gợi ý AI chỉ điền chỗ trống**, không đè lên lựa chọn người dùng đã sửa. Ô nào AI điền có nhãn **AI** — không có nhãn thì một gợi ý sai trông y hệt lựa chọn của chính họ.
- **Gợi ý hỏng không làm hỏng việc import**: rơi về đoán theo tên (tức thì, không tốn tiền), map tay vẫn chạy.
- **Đổi hành vi có sẵn**: nay **chỉ cột được map** mới vào `custom_values`, và vào đúng khoá cột đích. Cột không map bị bỏ hẳn. Giữ cả hai cơ chế là để chúng cùng quyết một chuyện rồi mâu thuẫn nhau.
- Model dùng hằng riêng, **không đụng** `AI_MODEL` của dashboard chat — đổi hằng kia là đổi hành vi của một tính năng khác.

## 2026-09-02 — Nút "Chia pool" đổi sang tiếng Anh

- **Loại**: fix (chuỗi hiển thị).
- Nút mở hộp thoại chia lead ghi **"Chia pool"** — chuỗi tiếng Việt duy nhất còn sót trên giao diện. Đổi thành **"Distribute pool"**, khớp đúng tiêu đề hộp thoại (`Distribute pool by ratio`) để người dùng nối được nút với thứ nó mở ra. Tooltip cũng đổi sang tiếng Anh.
- **Cách tìm ra, ghi lại vì bộ quét theo dấu tiếng Việt KHÔNG bắt được chỗ này**: "Chia pool" không có dấu nào. Quét toàn bộ `src/` theo ký tự có dấu chỉ ra 2 kết quả, và cả hai đều không phải chỗ này. Phải liệt kê **mọi chuỗi hiển thị** trong module rồi soi bằng mắt mới thấy.
- Đã kiểm và **không còn chỗ nào khác**: dữ liệu trong DB (`table_column` 95 dòng, `lead_statuses` 7, `lead_interaction_types` 4, `lead_events` 1) đều tiếng Anh sạch; 67 chuỗi hiển thị khác trong module lead cũng vậy.

## 2026-09-02 — Dán ảnh thẳng vào comment (Ctrl+V)

- **Loại**: feature.
- Trước đây không dùng được vì **chưa từng có** handler nào: tìm khắp `src/` không có một chỗ nào đọc `clipboardData`. Trình duyệt chỉ đính kèm ảnh khi trang tự bắt sự kiện `paste`; không có handler thì Ctrl+V vào `<textarea>` chỉ dán được chữ.
- **Ảnh dán phải được ĐẶT TÊN LẠI**, và đây là chỗ dễ làm hỏng nhất: cổng client nhận file theo `file.type`, nhưng `validateAttachmentFile` phía **server tra MIME theo ĐUÔI FILE**. Ảnh chụp màn hình tuỳ trình duyệt có tên `"image.png"`, `""`, hoặc không đuôi — trường hợp không đuôi thì qua cổng client rồi **chết ở server**, và người dùng chỉ biết sau khi đã bấm gửi.
- Tên có mốc thời gian còn giải quyết chuyện chống trùng: `addFiles` so `name + size + lastModified`, mà mọi ảnh dán đều tên `"image.png"` — hai ảnh chụp cùng kích thước sẽ bị từ chối oan.
- **File copy từ máy thì giữ nguyên tên** — tên đó có ý nghĩa với người dùng. Chỉ đặt tên hộ khi trình duyệt không cho cái tên nào dùng được.
- **Dán chữ hoạt động y như cũ**: chỉ chặn sự kiện khi clipboard thật sự có file.
- Kiểu file không cho phép thì **im lặng bỏ qua**, không báo lỗi đỏ — người ta thường chỉ định dán chữ, và một hộp lỗi cho thao tác không cố ý là phiền vô cớ.
- Đọc qua `clipboardData.files`, lùi về `items` cho trình duyệt cũ.
- Placeholder đổi thành "Add a comment… or paste a screenshot": một tính năng không ai biết là có thì cũng như không có.
- Phần quyết định ở `src/lib/tasks/clipboard-files.ts` + 8 test; `.tsx` ở repo này không test được nên để trong component là không có lưới an toàn.
- Khung soạn comment dùng chung nên **Enrollment được luôn**.

## 2026-09-02 — Xoay ảnh không còn làm ảnh nhảy to nhỏ

- **Loại**: fix (UI).
- Bản trước đổi chỗ hai giới hạn kích thước theo góc xoay, nên mỗi lần bấm xoay là ảnh nhảy to nhỏ — vừa giật mắt vừa làm mất chỗ đang nhìn.
- Nay chặn **cả hai chiều bằng cùng một số** (`min(100%, calc(100vh - 12rem))`), tức một khung vuông giữ nguyên ở cả bốn góc xoay. Cạnh dài sau khi xoay vẫn nằm trong khung nên kích thước bất động.
- **Đánh đổi, nói rõ**: ảnh nằm ngang hiển thị nhỏ hơn mức tối đa nó có thể đạt. Đó là cái giá của việc xoay không nhảy — và đã có nút phóng to cho ai cần nhìn kỹ.

## 2026-09-02 — Ảnh trong comment dùng chung khung xem trước (nên mới xoay được)

- **Loại**: fix + dọn trùng lặp.
- **Triệu chứng người dùng gặp**: thêm nút xoay xong mà bấm vào ảnh trong comment vẫn không xoay được.
- **Nguyên nhân**: `CommentThread` có **bản sao riêng** của cả khung xem trước — 258 dòng chép nguyên xi, gồm cả kiểu `AttachmentPreview`, hai helper `isPreviewableImage`/`isInlinePreview`, phần khoá cuộn nền, effect bàn phím/tiêu điểm, và **đúng cái nút `RotateCcw` reset-zoom gây hiểu nhầm**. Ảnh trong comment đi qua bản sao đó, còn nút xoay thì được thêm vào `AttachmentPreviewDialog` — nơi chỉ phục vụ đính kèm cấp task và Enrollment.
- Người dùng bấm đúng vị trí nút xoay, nhưng đó là nút của bản sao: nó gọi `setPreviewZoom(1)`, mà zoom đang là 100% nên **không có gì xảy ra**.
- **Sửa bằng cách xoá bản sao**, không phải thêm nút xoay lần thứ hai. `CommentThread` nay gọi `AttachmentPreviewDialog`; kiểu và helper cũng lấy từ đó. Bớt **258 dòng**.
- Đây đúng là kiểu lỗi mà việc chép code sinh ra: hai bản trôi khỏi nhau, và chúng chỉ lộ ra đúng lúc có người cần sửa một trong hai.

## 2026-09-02 — Xoay ảnh trong khung xem trước đính kèm

- **Loại**: feature (UI).
- Nút xoay 90° theo chiều kim đồng hồ, phím tắt **R**. Ảnh chụp bằng điện thoại hay bị nằm ngang; bốn nấc 90° là đủ để dựng lại.
- **Sửa luôn một chỗ gây hiểu nhầm có sẵn**: toolbar đang có nút mang biểu tượng `RotateCcw` (mũi tên xoay) nhưng lại làm nhiệm vụ **reset zoom** — trùng việc với nút phần trăm ngay bên cạnh. Nay biểu tượng xoay làm đúng việc xoay; nút phần trăm giữ vai trò reset và reset cả góc xoay.
- **CSS transform không đổi ô chiếm chỗ của ảnh**, nên xoay 90° xong thì cạnh dài đâm ra ngoài khung và bị cắt. Khi ảnh nằm ngang thì đổi chỗ hai giới hạn: giới hạn chiều **rộng** bằng chiều **cao** khả dụng, để sau khi xoay nó vừa đúng khung.
- **Mở ảnh khác thì trả zoom/góc xoay/trạng thái tải về mặc định.** Đây là lỗi có sẵn: phóng to ảnh A rồi mở ảnh B là B hiện ở 300% — người dùng không hiểu vì sao vì họ đâu chạm nút nào. Chỉnh ngay trong render theo mẫu "điều chỉnh state khi prop đổi" của React, không dùng `useEffect` (React Compiler cấm gọi `setState` trong thân effect, và làm trong render còn tránh được một nhịp vẽ ảnh mới bằng zoom cũ).
- Dùng chung cho khung xem trước của **cả Task lẫn Enrollment**.

## 2026-09-02 — Task vỡ hạn Due Date: thông báo, nền hồng, và vết trong activity

- **Loại**: feature + fix.
- Đây là **hạn cứng do admin đặt**, người dùng chốt nó quan trọng hơn overdue SLA. Hai cơ chế chạy song song, cố ý: viền trái cam = vỡ SLA (nằm In Progress quá lâu), nền hồng = vỡ Due Date. Gộp làm một là mất một trong hai tín hiệu.

**Múi giờ — sửa một lỗi của bản hôm qua.** `isTaskDueDateOverdue` dựng `new Date(...)` rồi so theo **giờ máy đang chạy**. Trên trình duyệt của agent đó là giờ Texas (đúng), nhưng trong cron trên Vercel đó là **UTC** — sớm hơn 5–6 tiếng. Task hạn "Oct 9" sẽ bị cron coi là quá hạn từ **7 giờ tối Oct 9 giờ Texas**, tức thông báo bay đi khi agent vẫn đang trong ngày làm việc. Cùng một hàm mà server và browser cho hai câu trả lời khác nhau. Nay chốt `America/Chicago` (người dùng chọn Texas) và **so chuỗi `"YYYY-MM-DD"`** thay vì làm toán trên `Date`: chuỗi ISO so từ điển đã đúng thứ tự thời gian, và không kéo múi giờ vào phép so sánh vốn chỉ cần biết "ngày nào". Card trên Board tự hưởng luật mới vì dùng chung hàm.

**Nền hồng đỏ nhạt trong bảng.** Task quá hạn mà **chưa xong** thì cả dòng đổi nền `#fdecef`, hover `#fbdde3`. Hồng nhạt chứ không đỏ gắt: phải đọc được là "cần chú ý" khi liếc qua cả bảng mà chữ đen vẫn rõ. **Không phân quyền — ai cũng thấy**, đây là tín hiệu về tình trạng công việc chứ không phải dữ liệu riêng của ai. `done` và `cancel` đều trả nền về trắng: huỷ là một kết cục hợp lệ, tô đỏ task đã huỷ là đòi người ta làm việc đã quyết định không làm.

**Thông báo.** Người nhận: **người được giao, agent của task, assistant của agent đó, và admin**. Khác SLA — SLA chỉ leo thang lên agent/admin khi priority `urgent`/`high`; Due Date luôn báo cả bốn nhóm. Ai vừa là agent vừa là người được giao chỉ nhận **một** thông báo. **Nhắc lại mỗi 24 giờ** tới khi task xong.

**Chống bắn trùng ở hai chỗ**: lần đầu qua RPC `mark_task_due_date_overdue_atomic` (cập nhật có điều kiện rồi đếm dòng đã đổi — trả `false` nghĩa là lượt cron khác đã thắng); lần nhắc bằng cách chốt `due_overdue_reminded_at` **trước** khi gửi và chỉ ghi khi giá trị chưa đổi. Gửi trước rồi mới ghi dấu thì một lượt cron chồng lên sẽ gửi lần hai.

**Đổi Due Date thì xoá dấu đã-báo**, làm bằng **trigger DB** chứ không ở route: due_date sửa được qua PATCH inline, qua modal chi tiết, và qua `patch_task_atomic` — ba đường thì sớm muộn cũng có một đường quên, và lỗi đó im lặng (task vỡ hạn lần hai mà không ai được báo). Người dùng chốt: dời hạn là một cam kết mới, vỡ cam kết mới thì phải báo lại.

**Ghi vào `task_activity`** loại `due_date_overdue`. `task_activity.type` là `text` không ràng buộc CHECK nên chỉ sửa TypeScript; ngược lại `task_notifications.type` **có** CHECK constraint nên hai loại thông báo mới phải sửa **cả DB lẫn TypeScript** — thiếu một bên là insert nổ lúc chạy, mà nổ trong cron thì không ai thấy cho tới khi có người hỏi vì sao không nhận được thông báo.

- **Cần chạy** `supabase/rollouts/2026-09-04-task-due-date-overdue.sql`.

## 2026-09-02 — Lưu cấu hình chia pool trong một giao dịch

- **Loại**: fix (toàn vẹn dữ liệu).
- `PUT /api/leads/assignment-weights` chạy **bốn** bước rời: đọc bản hiện có → xoá agent bị bỏ → upsert phần còn lại → cập nhật cờ auto-assign. Một bước hỏng giữa chừng để lại cấu hình **nửa vời**: agent đã bị xoá nhưng trọng số mới chưa ghi. Hai admin lưu cùng lúc thì người sau xoá mất agent người trước vừa thêm.
- Đây là bảng quyết định lead của ai, nên nửa vời ở đây nghĩa là **chia lead sai cho tới khi có người phát hiện**.
- Nay đi qua RPC `save_lead_assignment_weights`, khoá mọi dòng của product **trước** khi đụng vào bất cứ thứ gì: hai admin lưu cùng lúc thì người thứ hai **chờ** thay vì ghi đè lên nửa chừng.
- `current_weight` vẫn không nằm trong payload: nó là con trỏ vòng xoay, đặt lại nó khi admin chỉ sửa tỉ lệ sẽ trao mấy lead kế tiếp cho người đang tụt xa nhất.
- **Cần chạy** `supabase/rollouts/2026-09-03-lead-weights-atomic.sql`.

## 2026-09-02 — Lead nhiều product chấm theo ngưỡng chặt nhất

- **Loại**: fix (business rule).
- `settingsForLead` nhận cột **scalar** `lead.product`, mà trigger đặt `product = products[0]` theo thứ tự cố định `['pc','health']`. Lead mang cả hai product **vĩnh viễn** là "pc" và **vĩnh viễn** bị chấm theo ngưỡng P&C — kể cả khi đang xem trong bộ lọc Health.
- Nay nhận cả đối tượng lead và lấy ngưỡng **chặt nhất** trong các product nó mang: lead nằm trong pool của mọi product nó mang nên phải đạt tiêu chuẩn của bên khắt khe nhất. Chọn bên lỏng hơn là để một nửa số người theo dõi nó không bao giờ thấy cờ đỏ.
- Lead cũ chưa có mảng `products` vẫn rơi về cột scalar — im lặng bỏ cảnh báo tệ hơn hẳn cảnh báo hơi rộng.
- Chưa cắn vì hai bộ ngưỡng đang giống hệt nhau (24 giờ / 3 ngày / 4 lần).

## 2026-09-02 — Vá theo id giữ đúng lịch sử; gán xong không kéo lại cả danh sách

- **Loại**: fix (hồi quy + hiệu năng) + **đính chính changelog**.
- **Lịch sử tương tác bị nuốt** — hồi quy do chính đợt tối ưu luồng dữ liệu 2026-09-01 gây ra. `patchLeadsById` cố ý giữ `interaction_history` **cũ** khi vá dòng, nhưng `LEAD_LIST_COLUMNS` **có** kèm embed `lead_interactions` nên server đã trả về bản mới. Agent B ghi một tương tác → dòng của A được vá → bộ đếm cập nhật còn **chip lịch sử vẫn là ảnh chụp cũ**: hai phần của cùng một dòng nói ngược nhau. Nay lịch sử từ server thắng; chỉ rơi về bản cũ khi server thật sự không trả về.
- **Đính chính**: mục ngày 2026-09-01 viết *"gán xong là vá tại chỗ thay vì tải lại"*. Route **có** trả về dòng đã cập nhật, nhưng client **không** dùng — `assignLead` và `assignSelected` vẫn kết thúc bằng `reload()`. Mục đó **sai sự thật**; đây là lần sửa để nó thành đúng.
- Nay dùng chính phản hồi qua `applyReturnedLeads`. Sau đó vẫn hỏi lại theo id với bộ lọc đang bật, vì người xem có phạm vi hẹp có thể vừa mất quyền nhìn thấy dòng đó — gán lead cho người khác là đúng cái làm nó rời phạm vi của một agent.
- Hàm mới đặt **sau** `patchLeadsByIdRef` để không dính TDZ như vụ `healthCounts` hôm 2026-09-01.

## 2026-09-02 — Import chia lô truy vấn số điện thoại

- **Loại**: fix (độ tin cậy).
- `MAX_ROWS = 2000` nhưng `findExistingPhones` nhét toàn bộ số vào một `.in(...)`. PostgREST đặt bộ lọc trên query string; 2.000 số ≈ 24 KB, vượt giới hạn URL phổ biến của proxy (8–16 KB). Hàm còn được gọi **hai** lần mỗi lượt import.
- Một lượt import đúng giới hạn UI mà hỏng ở tầng mạng thì thông báo lỗi chẳng nói được gì hữu ích — đó mới là phần tệ nhất.
- Chia lô 200. Chưa đo được ngưỡng thật trên hạ tầng hiện tại; chia nhỏ là thay đổi rẻ và không có mặt trái.

## 2026-09-02 — Auto-assign: tài khoản tắt rời pool, cờ đọc và hiện đúng product

- **Loại**: fix (business rule).
- **Tắt tài khoản không gỡ người đó khỏi pool.** `autoAssignLeads` lấy người nhận chỉ từ `lead_assignment_weights`, không kiểm tài khoản còn hoạt động. Nhân viên nghỉ việc → admin tắt tài khoản → họ **vẫn nhận lead** theo vòng xoay, lead nằm im ở một người không đăng nhập được. Trong khi gán **tay** cho đúng người đó lại bị chặn (`canBeAssignedLead` có kiểm `isActive`) — hai đường gán, hai câu trả lời. Không mâu thuẫn với luật "danh sách chia pool là nguồn quyết duy nhất": luật đó nói về **quyền**, đây là **tài khoản còn tồn tại hay không**.
- Câu "cấu hình rồi nhưng tài khoản đã tắt" tách khỏi "chưa cấu hình ai": gộp làm một là bắt admin đi tìm trong màn hình chia pool một thứ không nằm ở đó.
- **Cờ auto-assign đọc không lọc product.** `isAutoAssignEnabled` dùng `.limit(1)` không `.eq("product", …)`, trong khi dialog ghi theo từng product. Bật cho Health thôi thì import P&C có tự chia hay không phụ thuộc thứ tự dòng Postgres trả — lỗi không tái hiện được theo ý muốn. Hàm nay bắt buộc nhận `product`; đổi chữ ký chứ không thêm tham số tuỳ chọn, vì tham số tuỳ chọn để lại đúng cái bẫy cũ cho người gọi tiếp theo.
- **Ô tick dùng chung một state cho hai tab.** Khởi tạo từ `weightsCache.health`, và lượt nạp sẵn chỉ áp cho Health. Tab P&C hiện giá trị Health, `dirty` tự bật, bấm Save ghi giá trị Health sang P&C **mà không ai chạm vào ô tick**. Nay là `Record<LeadProduct, boolean>`; lượt nạp dùng `forProduct`/`key` chứ không dùng `product` trong closure — lượt nạp có thể trả về sau khi người dùng đã chuyển tab.
- Hai lỗi cờ chưa cắn vì hai product đều đang tắt.

## 2026-09-02 — Một bộ luật trường lead cho Create, PATCH và Import

- **Loại**: fix (business rule).
- **Import bỏ qua toàn bộ validation** mà PATCH đang chạy: chèn thẳng `custom_values`, không kiểm kiểu, không kiểm trường bắt buộc. Cái admin đánh dấu "Required" chỉ có tác dụng ở một nửa số cửa vào lead.
- **Cái bẫy phải tránh, và bản plan đầu đã dính** (peer review chỉ ra): `parseLeadRows` nhét **mọi** header Excel không map vào `custom_values`, còn `validateCustomValues` từ chối key lạ bằng `unknown-column`. Nối thẳng hai thứ đó là một file bình thường có cột "Notes" **mất sạch dòng**. Chính sách chốt: **bỏ qua header không có trong cấu hình, và nói cho người import biết cột nào bị bỏ** — im lặng bỏ dữ liệu là cách nhanh nhất để mất niềm tin.
- **PATCH lỏng hơn Create**: `create.ts` có regex email và giới hạn độ dài; `patch.ts` chỉ `String(value).trim()` không giới hạn, email kiểm bằng `includes("@")` nên `"@"` cũng qua. Cùng một giá trị, màn hình Add từ chối còn sửa inline ghi được — và cái ghi được đó mới là thứ nằm lại trong DB. Nay cả hai dùng chung `lead-fields.ts`.
- Bỏ `String(value)`: một object lọt qua sẽ nằm trong DB dưới dạng `"[object Object]"`, không ai truy ngược được từ đâu ra. Giới hạn khớp Create: tên 200, trường chữ khác 500.
- **Ghi lại hành vi thật của `validateCustomValues`** để người sau không tưởng là bỏ sót: cột `date` chỉ đòi **chuỗi**, không kiểm định dạng; cột `number` đòi **số thật**, không ép `"42"` thành `42`. Siết định dạng ngày riêng ở Import mà không siết ở Create là tạo lại đúng cái lệch mà mục này đang xoá bỏ.
- Hàng hỏng rơi vào `skipped` kèm số dòng Excel, không làm hỏng cả lượt import. `duplicates` nay đếm trên số hàng đã qua validation.

## 2026-09-02 — Status đã archive nhìn thấy được ở mọi màn hình

- **Loại**: fix.
- `resolveLeadAlerts` coi status `null` là **còn mở** (cố ý, để lead không im lặng biến mất khỏi màn hình manager). Nhưng **ba** nơi đưa `null` vào nó vì đã lọc mất status đã archive — một nguyên nhân, ba biểu hiện:
  - **Danh sách**: lead đã chốt Won sáng cờ đỏ.
  - **Overview**: đếm lead Won vào nhóm còn mở và cộng thêm cảnh báo.
  - **Drawer**: hiện "No status" dù DB còn `status_id` hợp lệ.
- Ngược lại `fetchLeadStatusMap` phía server **không** lọc archived, nên đường `?alert=` lại đúng — hai bên nói ngược nhau về cùng một lead.
- Nguyên tắc nay viết thành code: *danh sách chọn* chỉ có status đang dùng; *bảng tra để hiển thị* có cả archived. `buildStatusById` là chỗ duy nhất dựng bảng tra, dùng chung cho list và drawer.
- `fetchLeadVocabulary` lấy hết trong **một** truy vấn rồi tách ở Node: hai truy vấn cho hai nửa của cùng một bảng là hai cơ hội để chúng lệch nhau. Route `/api/leads/vocabulary` nay gọi chung hàm đó thay vì giữ bản sao truy vấn riêng.
- Chưa cắn vì hiện không có status nào bị archive.

## 2026-09-02 — Tạo lead: idempotency thật, và chặn trùng cả khi không có event

- **Loại**: fix (toàn vẹn dữ liệu).
- `POST /api/leads` tra `client_request_id` **trước** rồi mới insert, mà cột đó **không có unique index**. Hai request cùng token chạy song song đều "chưa thấy" gì và cùng insert → hai lead. Nay có index `(created_by_email, client_request_id)`.
- Lượt tra nay giới hạn theo **người tạo**: token do client sinh; không giới hạn thì hai người trùng token sẽ nhận về lead **của người khác**.
- `leads_event_phone_unique_idx` là `(event_id, phone)`, mà PostgreSQL coi mỗi NULL là **khác nhau** — nên nó không chặn được gì khi lead không thuộc event nào, một trạng thái hợp lệ ở cả Create lẫn Import. Thêm `leads_phone_no_event_unique_idx` cho nhánh đó.
- Route nay dịch `23505` thành câu người đọc hiểu: cùng token cùng người thì **trả về lead đã có** (đúng điều idempotency hứa hẹn), trùng số thì 409. Import báo là trùng thay vì 500.
- Kiểm trước khi tạo index: 0 lead trùng số không-event, 0 cặp (người tạo, token) trùng — hai index sẽ dựng sạch.
- Hiện 0/30 lead có `event_id` NULL nên chưa cắn.
- **Cần chạy** `supabase/rollouts/2026-09-02-lead-write-integrity.sql`.

## 2026-09-02 — PATCH lead không còn âm thầm đè lên nhau

- **Loại**: fix (toàn vẹn dữ liệu).
- Route đọc lead ở đầu request rồi ghi ở cuối, không có gì chặn giữa hai thời điểm. Hai người sửa cùng một lead thì người ghi sau đè người ghi trước và **không ai biết**. Riêng `custom_values` còn tệ hơn: nó được merge từ bản đọc ở đầu request, nên một giá trị người kia **vừa xoá** sẽ sống lại.
- Nay ghi kèm `.eq("updated_at", <giá trị lúc đọc>)`. Ai ghi trước thắng; người sau nhận **409** và màn hình kéo bản thật về.
- 409 phân biệt với 404: lead vừa bị archive là chuyện khác, và lời khuyên cho người dùng cũng khác.
- Phía client, việc kéo bản thật chạy **sau** phần khôi phục dòng cũ — làm ngược thứ tự thì khôi phục sẽ đè mất bản vừa lấy.

## 2026-09-02 — Mọi đường gán lead đều nguyên tử

- **Loại**: fix (toàn vẹn dữ liệu).
- Hai đường gán — gán tay, và tạo lead có sẵn người nhận — đều ghi hai bảng bằng hai câu lệnh rời, và lỗi ở câu thứ hai **chỉ được `console.error`**. Lead đổi chủ mà bảng lịch sử không có dòng nào, trong khi đó là bảng duy nhất trả lời được "ai giao việc này".
- Đường gán tay còn một lỗi nữa: `from_email` đọc ở truy vấn **trước**, dùng ở truy vấn **sau**, nên có người gán chen vào giữa thì lịch sử ghi **sai người chủ cũ**.
- Cả hai nay đi qua RPC `assign_leads_manual`: `for update` khoá đúng những dòng sắp sửa nên chủ cũ được đọc **dưới khoá**; hàm là một giao dịch nên không còn trạng thái "đã gán nhưng chưa có lịch sử".
- **Create nay insert lead CHƯA GÁN** rồi mới gọi RPC, kể cả khi người dùng đã chọn người nhận. Set sẵn `assigned_to_email` lúc insert thì RPC sẽ đọc chính người đó làm "chủ cũ" và ghi lịch sử "từ X sang X".
- **Không** gộp việc tạo lead vào RPC: tạo lead còn kéo theo kiểm event, kiểm status, kiểm trùng phone — gộp hết vào PL/pgSQL là chuyển một đống logic đã có test sang chỗ không test được. Khe còn lại giữa insert và gán chỉ để lại lead **chưa gán**: trạng thái hợp lệ, thấy được trên màn hình, sửa bằng một cú bấm. Khác hẳn một lead đã gán mà không có lịch sử.
- **Cần chạy** `supabase/rollouts/2026-09-02-lead-write-integrity.sql` (kèm hai unique index của mục idempotency bên dưới).

## 2026-09-02 — Badge "Interactions 3" mà danh sách nói "No interactions yet"

- **Loại**: fix (bug hiển thị).
- **Triệu chứng** (LD36 — Benjamin Truong): tab ghi `Interactions 3`, ngay dưới lại ghi `No interactions yet.` Dữ liệu trong DB đủ 3 dòng, API trả đúng — hai phần của cùng một drawer đọc **hai nguồn khác nhau**.
- **Nguyên nhân**: `LeadDetailDrawer` giữ danh sách, còn `InteractionLog` tạo **bản sao thứ hai** bằng `useState(initialInteractions)`. React chỉ dùng đối số đó ở lần mount đầu; lúc ấy prop còn là `[]`. Fetch xong, cha cập nhật → badge đọc nguồn cha nên hiện 3, còn danh sách vẫn đọc bản sao rỗng. `key={lead.id}` không cứu được vì nó chỉ remount khi ĐỔI lead, mà đây là dữ liệu về muộn của **cùng** một lead.
- **Có từ trước**, không phải do cache interaction thêm hôm qua — cache chỉ làm nó thưa đi (cache hit thì mount đã có dữ liệu). Cũng vì vậy mà đóng/mở lại lead trông như "tự hết".
- **Sửa: một nguồn sự thật.** `InteractionLog` không giữ danh sách nữa, render thẳng từ prop; prop đổi tên `initialInteractions` → **`interactions`**, vì chính cái tên đã mời gọi việc "chỉ lấy lúc đầu". Ghi xong thì báo lên cha qua `onInteractionSaved`, cha thêm dòng rồi truyền xuống.
- **`onInteractionSaved` dựng từ `visibleInteractions`, không phải từ state `interactions`**: khi lượt tải đầu chưa về, state còn giữ lịch sử của lead TRƯỚC, ghép dòng mới vào đó là trộn hai lead. Đồng thời chốt `loadedLeadId` sang lead đang mở, nếu không dòng vừa ghi sẽ biến mất cho tới khi lượt tải đầu về.
- Gộp luôn hai chỗ ghi cache về một: trước đó `saveInteraction` và `onInteractionSaved` cùng ghi một danh sách, hai nơi thì sớm muộn cũng lệch.
- Phần quyết định tách ra `src/lib/leads/interaction-log-state.ts` + 6 test (gồm đúng kịch bản LD36 và kịch bản lịch sử lead A lọt sang lead B). `.tsx` ở repo này không test được nên để trong component là không có lưới an toàn — đây là bug thứ tư trong tuần rơi vào đúng khoảng trống đó.

## 2026-09-02 — Bấm header cột custom để sắp xếp (Due Date là cột đầu tiên cần)

- **Loại**: feature.
- Cột custom trước đây luôn render header tĩnh vì không có `sortKey`. Nay `taskListColumnsFromConfig` cấp `sortKey` cho chúng; header vốn đã tự chọn `SortTh` khi cột có khoá sắp xếp nên không phải sửa gì thêm ở lớp giao diện.
- **Khoá có tiền tố `custom:`** (`custom:due_date`). Tiền tố là thứ ngăn một cột custom tên `status`/`title` cướp phép so sánh của cột hệ thống trùng tên — admin đặt tên cột thì không biết gì về danh sách khoá hệ thống. Có test cho đúng tình huống này.
- **Chỉ những kiểu mà giá trị THÔ sắp ra đúng thứ tự người ta nhìn thấy** mới bấm được: `date`, `number`, `text`, `link`, `checkbox`. **`dropdown` và `person` cố ý đứng ngoài** — giá trị lưu là option id / email trong khi màn hình hiện nhãn và tên người, sắp theo id ra một thứ tự không ai giải thích được. Thà không cho bấm còn hơn cho bấm rồi sai.
- Ngày lưu `YYYY-MM-DD` nên so chuỗi đã đúng thứ tự thời gian; không dựng `Date`, tránh kéo múi giờ vào một phép so sánh không cần biết đến nó. Số so theo số, không theo chuỗi ("10" < "9").
- Ô trống xuống cuối ở **cả hai chiều**, theo đúng quy ước nulls-last sẵn có của `sortTasks`: đảo chiều mà lôi ô trống lên đầu thì lần bấm thứ hai biến cột thành danh sách ô trống.

## 2026-09-01 — Due Date: cột hẹp ở List, dòng hạn chót trên card Board, chỉ agent/assistant/admin sửa được

- **Loại**: feature (UI) + business rule.
- **Bối cảnh**: Due Date là **custom column** của scope `cs` (`key: due_date`, type `date`, `pinned`, `required`), nằm trong `tasks.custom_values.due_date` — không phải cột trên bảng `tasks`.
- **List — cột hẹp lại 180 → 120px.** Quy tắc gắn vào **KIỂU `date`**, không vào riêng `due_date`: cột ngày hiển thị "Oct 9", 180px là gần một nửa để trống, và chỗ trống đó lấy đi từ Client Name / Assignee / Category. Cột ngày tiếp theo ai tạo ra cũng được hưởng mà không phải sửa lại chỗ này.
  - Thêm `taskListColumnWidthPx(column)` và dùng nó trong phép tính offset của cột ghim. Due Date **đang được ghim**, nên lấy sai bề rộng của nó là mọi cột ghim đứng sau bị lệch — header và ô bên dưới rời nhau.
  - Ô trống hiện **"—"** thay vì "-": cột hẹp nên gạch ngắn dễ bị đọc nhầm thành một phần của giá trị.
  - Định dạng "Oct 9" vốn đã đúng sẵn từ `formatCustomValue`; không viết bản thứ hai.
- **Board — dòng "Due Oct 9" ngay dưới Client Name**, icon lịch nhỏ. Quá hạn màu đỏ `#bf2600`, sắp tới màu chữ phụ `#6b778c` — cùng thang màu với các dấu cảnh báo sẵn có nên không lấn át tên khách và trạng thái.
  - **Chưa đặt hạn thì không render dòng nào.** Một dòng "Due —" trên mỗi card là nhiễu đúng bằng số card mà không nói thêm gì.
  - Theo `visibleColumnKeys` như priority/category: admin ẩn cột Due Date thì Board cũng im.
- **Quá hạn = hạn TRƯỚC hôm nay**, so theo ngày lịch địa phương. "Đến hạn hôm nay" cố ý **không** tính là quá hạn — còn cả ngày để làm, tô đỏ lúc đó là báo động sai. Cắt theo ngày chứ không theo mốc giờ để card không đổi màu vào giữa trưa.
- **Quyền `canEditDueDate` = admin | agent của task | assistant của agent đó.** Hẹp hơn `canEditContent` đúng **một** người: **người mở task**. Ai cũng mở được task cho CS, nhưng hạn chót là cam kết vận hành, người mở task không được tự dời deadline của người khác. `isAgentOwner` đã gộp sẵn assistant (`isAgentOwnerOrAssistant`) nên không cần cờ mới.
  - Chặn ở **server** (`PATCH /api/tasks/[id]`, kiểm `custom_values.due_date`), không chỉ ẩn nút — ẩn nút không phải là quyền. Giao diện List và modal chi tiết cùng đọc một capability.
  - **Lúc TẠO task thì không chặn**: cột đang `required`, chặn ở đó là người không phải agent không tạo nổi task. Người mở task đề xuất hạn khi mở; từ đó về sau chỉ agent/assistant/admin đổi được.
- Logic ngày tách ra `src/lib/tasks/due-date.ts` + 11 test; 3 test mới cho quyền. `.tsx` ở repo này không test được nên phần quyết định phải nằm ngoài component.

## 2026-09-01 — Pool chia lead đọc theo `products`, không còn theo cột scalar

- **Loại**: fix (business rule) — nối tiếp `2026-09-03-lead-multi-product.sql` (đã chạy trên production).
- **Lỗi**: `fetchPool` trong `/api/leads/distribute` vẫn lọc `.eq("product", product)`. Trigger đặt `product = products[0]`, nên một lead `[pc, health]` có `product = "pc"` và **tab Health không bao giờ thấy nó** — ngược đúng luật đã chốt: *lead nằm trong pool của MỌI product nó mang*. Danh sách lead và overview đã chuyển sang `.contains("products", …)` từ trước; chỉ riêng đường chia lead bị bỏ lại.
- Đổi sang `.contains("products", [product])` (dùng index GIN `leads_products_idx`).
- **`groupLeadIdsByProduct` nhận thêm `scopedTo`.** Đổi mỗi bộ lọc là chưa đủ: lead lọt vào pool Health nhưng gom theo `lead.product = "pc"` thì bấm Distribute ở **Health** lại tiêu **cursor của P&C** — bấm một bên, bên kia bị trừ.
  - Lượt chia có product cụ thể → mọi lead vào đúng nhóm **tab đó**.
  - Chia tất cả → gom theo product **đầu tiên** nó mang (thứ tự `LEAD_PRODUCTS`, không theo thứ tự mảng trong DB, để hai lần chạy cho cùng kết quả). Lead multi-product chỉ được tính **một** lần: RPC dời cursor **trước** khi update, nên một lead đã có chủ vẫn đốt mất một lượt của người khác nếu bị đếm hai lần.
  - Lead chưa phân loại product (`products = {}`) không thuộc pool nào — bỏ qua, không đoán.
- **Hệ quả cố ý**: tổng `pending` của hai tab có thể lớn hơn số lead đang chờ, vì lead multi-product thật sự nằm ở cả hai pool và ai bấm trước thì lấy. Dòng tóm tắt đầu dialog vẫn đếm mỗi lead một lần nên vẫn cộng đúng.
- Kiểm trên DB thật: 30 lead, backfill đủ, `product` khớp `products[0]` 30/30, 1 lead `pc+health`. 5 test mới cho `groupLeadIdsByProduct`.

## 2026-09-01 — Comment rỗng không còn ở lại khi mọi tệp upload đều hỏng

- **Loại**: fix (business rule).
- **Triệu chứng**: task CS-119 có những comment chỉ hiện avatar + tên + giờ, không nội dung, không đính kèm. Người dùng tưởng hệ thống nhân bản comment; thật ra là **6 dòng khác nhau**, mỗi dòng một `client_request_id` riêng — 3 dòng hợp lệ (chỉ-đính-kèm) và **3 dòng mồ côi**.
- **Nguyên nhân**: luồng gửi cố ý tạo comment **trước** rồi mới upload từng tệp (để comment chỉ-đính-kèm hoạt động được). API cho `body` rỗng đi qua chỉ dựa vào cờ `hasAttachments` do client gửi, lúc đó **chưa có đính kèm nào tồn tại**. Khi mọi tệp đều hỏng, `uploadedAny === false` được tính ra nhưng **không có nhánh nào xoá comment** — dòng rỗng ở lại vĩnh viễn, và sau khi reload thì dấu vết upload-hỏng cũng biến mất.
- **Sửa**: sau khi cả lượt upload kết thúc, nếu **không tệp nào** thành công **và** body không có chữ nào → `DELETE /api/tasks/[id]/comments/[cid]` (soft-delete có sẵn, giữ audit trail), báo `onCommitted` để số đếm ở các view khác trả về, và đánh dấu dòng optimistic là `failed` kèm lý do.
  - **Chỉ dọn khi KHÔNG tệp nào thành công.** Một comment giữ được dù chỉ một tệp là lịch sử hợp lệ, kể cả khi tệp khác trong cùng lượt hỏng.
  - **Bỏ `realId`** khỏi dòng optimistic: `retryFile` dừng sớm khi thiếu nó, nên không còn đường nào trỏ vào một comment không còn tồn tại.
  - **Xoá không được thì đi tiếp luồng cũ** — dòng kia vẫn còn thật, người dùng cần giữ nút retry từng tệp.
- **Quyết định được kiểm chứng, không suy đoán**: `client_request_id` **không** cần thu hồi. Replay ở `create_task_comment_atomic` tìm theo `(task, author, client_request_id)` mà không lọc `deleted_at`, nên thoạt nhìn retry sẽ resurrect dòng vừa xoá — nhưng `finishSubmission()` (đặt `requestId: null`) đã chạy **trước** khi upload bắt đầu, nên lần gửi sau đã mint id mới.
- **Logic tách thành `shouldDiscardEmptyComment`** trong `src/lib/tasks/comment-submission.ts` + 5 test. Vitest ở repo này chỉ chạy `src/**/*.test.ts`, `.tsx` không test được — nên phần quyết định phải nằm ngoài component mới có lưới an toàn.
- **Dữ liệu cũ**: `supabase/rollouts/2026-09-01-empty-comment-audit.sql` **chỉ báo cáo**, không xoá. Comment chỉ-đính-kèm không nằm trong danh sách.
- **Chưa làm** (ngoài phạm vi lần này): guard phía server cho bất biến "có chữ HOẶC có ít nhất một đính kèm đang hoạt động". Nó là ràng buộc liên bảng nên phải làm bằng RPC/transaction, không phải `CHECK`.

## 2026-09-01 — Sửa một lead không còn kéo lại cả danh sách

- **Loại**: tối ưu (luồng dữ liệu).
- **Vấn đề đo được**: một dòng lead nặng ~1065 B, nên danh sách 5.000 lead là **~5,1 MB mỗi lần tải lại** — và có **9 chỗ** gọi `reload()`, phần lớn là sau khi sửa **một** trường của **một** lead. Đổi status một lead làm cả bảng của mọi người đang mở màn hình đó tải lại từ đầu.
- **Realtime mang theo id**: `broadcastLeadsChanged(sourceId, leadIds?)` gửi kèm danh sách id vừa đổi (`PATCH /api/leads/[id]`, POST interactions, `/api/leads/assign`). Máy nhận chỉ hỏi lại đúng những dòng đó.
  - **Chặn ở 25 id**: quá số đó thì vá từng dòng không còn rẻ hơn tải lại. Import cố ý **không** gửi id — nó là thao tác hàng loạt.
  - Thiếu id (bản cũ, hoặc import) → `pendingIds = null` → tải lại đầy đủ. Mất kết nối rồi quay lại tab cũng tải lại đầy đủ.
- **`GET /api/leads?ids=a,b,c`**: lọc **trong truy vấn** (`.in("id", ids)`), không phải lọc lại ở Node sau khi đã tải hết — bản nháp đầu làm vậy và mất sạch ý nghĩa của việc tối ưu.
- **`patchLeadsById(ids)`** ở `LeadsClient`: cập nhật dòng khớp, **gỡ** dòng server không trả về nữa (lead vừa rời tầm nhìn của người này), và **chèn lên đầu** lead mới được gán vào. Truy vấn mang theo `product` + `alert` đang bật, vì **server** mới là nơi quyết một lead còn thuộc màn hình này hay không — thiếu nó thì lead vừa chuyển sang Won vẫn nằm lại trong danh sách "quá hạn".
- **`/api/leads/assign` trả về dòng đã cập nhật**, nên gán xong là vá tại chỗ thay vì tải lại.
- **Còn giữ tải lại đầy đủ** ở: import, distribute, gán hàng loạt — đúng những chỗ số dòng thay đổi lớn và không đoán trước được.
- **Cache lịch sử tương tác theo lead id** (50 lead gần nhất, phạm vi module vì drawer bị gỡ khỏi cây mỗi lần đóng): mở lại lead vừa xem hiện ngay, tải lại ở nền. Effect nay phụ thuộc **`lead.id`** thay vì cả object `lead` — trước đó sửa status ngay trong drawer là tải lại toàn bộ lịch sử chỉ vì một trường không liên quan vừa đổi.
- **Danh sách sự kiện dùng chung** (`src/lib/leads/events-cache.ts`) cho dialog Add và Import: một request thay vì hai, hai dialog mở gần nhau chờ chung một promise, và sự kiện vừa tạo trong Import **hiện ngay** bên Add — trước đó phải tải lại trang mới thấy.

## 2026-09-01 — Ô Product khớp với cột Status, và đủ rộng cho hai badge

- **Loại**: fix (UI).
- **Trong bảng**: badge trần, **không khung viền, không mũi tên** — giống hệt cột Status ngay bên cạnh. Mỗi dòng đã chật; thêm một khung và một mũi tên cho mỗi dòng là thêm nhiễu.
- **Trong modal chi tiết**: bật cả hai lên, dùng đúng `RAIL_SELECT_BUTTON_CLASS` mà trường Status ở đó dùng.
- Hai badge nằm cùng **một hàng** (`flex-nowrap`) để cái thứ hai không rơi xuống dòng dưới và đội cao cả dòng bảng.
- **Nới cột Product 108 → 156px**: 108 chỉ vừa một badge, nên lead mang hai product bị cắt mất cái thứ hai. 156 = "P&C" (~40) + "HEALTH" (~64) + khe 4 + padding nút 12 + padding ô 24.

## 2026-09-01 — Ô Product trở lại dáng dropdown, nhưng chọn được cả hai

- **Loại**: fix (UI).
- Bỏ menu tự dựng riêng ở bản trước. Ô Product dùng lại **`LeadChoiceField`** — cùng nút, cùng chevron, cùng panel với Status và Assignee — chỉ thêm **chế độ multi**. Một trường chọn giá trị mà trông khác mọi trường chọn giá trị khác trong cùng màn hình là thứ người dùng phải học lại từ đầu.
- **`LeadChoiceField` thêm `multi`** thay vì đẻ component thứ hai: cùng một hình dáng thì phải là cùng một component, nếu không hai bên sẽ trôi khỏi nhau.
- **Menu không đóng sau mỗi lần tick** khi ở chế độ multi — chọn nhiều thì người ta bấm liên tiếp, đóng lại sau mỗi lần là bắt mở lại đúng chỗ vừa bấm.
- **Trông như một ô nhập**: nền trắng, có viền. Chọn cả hai product thì **hai badge nằm trong cùng một ô, cùng một hàng** (`flex-nowrap`) — để badge thứ hai không rơi xuống dòng dưới và đội cao cả dòng của bảng.
- Modal chi tiết dùng đúng component đó, không đè style riêng.

## 2026-09-01 — Ô Product: chọn nhiều theo đúng kiểu gán nhiều worker cho task

- **Loại**: fix (UI sai hình dạng).
- **Sai ở đâu**: bản đầu làm hai **nút bật/tắt** cạnh nhau. Logic đúng nhưng không giống thứ gì khác trong app, và không phải cái user hình dung.
- **Nay**: `ProductMenu` dựng theo đúng `AssigneeMenu` bên Task board — nút hiện các **chip đã chọn**, bấm ra **menu tick nhiều**, có dấu ✓ ở mục đang chọn. Chưa chọn gì thì nút là **viền đứt "Set product"**, giống hệt nút "Assign" của task chưa ai nhận.
- **Không có ô tìm kiếm**: chỉ có hai lựa chọn; thêm ô tìm là thêm một thứ để bấm nhầm.
- **Modal chi tiết dùng CHUNG component đó**, thay `LeadChoiceField` chọn-một. Hai màn hình, một cách bấm — trước đó bảng và modal sẽ cho hai trải nghiệm khác nhau cho cùng một trường.
- Dọn `PRODUCT_CHOICES`, `optionBadgeStyle` và `productOption` đã chết theo.

## 2026-09-01 — Một lead có thể thuộc nhiều product

- **Loại**: schema + logic. Cần chạy `supabase/rollouts/2026-09-03-lead-multi-product.sql`.

### Luật (do user chốt)
> "nó là 1 lead nếu có ai nhận thì cho cả 2 product và chỉ tính cho bên bấm distribute, bên còn lại kh ảnh hưởng queue"

- Vẫn là **một lead, một người nhận**; người đó nhận cho cả hai product.
- Lead nằm trong pool của **mọi** product nó mang.
- Bấm Distribute ở product nào thì **chỉ vòng xoay của product đó** nhúc nhích; con trỏ product còn lại **không bị đụng**.
- Gán xong lead rời khỏi pool của cả hai — vì nó chỉ có một chủ.

### Di trú không đập vỡ 33 chỗ đang đọc `lead.product`
`products text[]` là nguồn sự thật; cột `product` cũ được **trigger** giữ đồng bộ bằng phần tử đầu (thứ tự chuẩn hoá `pc` trước `health`, nên nó không đổi chỉ vì mảng được ghi khác thứ tự). Đổi schema **cùng lúc** với đổi toàn bộ đường đọc là hai rủi ro cộng vào nhau; trigger tách chúng ra. Ghi kiểu cũ (chỉ set `product`) vẫn hợp lệ — trigger suy ngược ra mảng.

### Hoà với thay đổi song song của phiên khác
Giữa lúc làm, một phiên khác đổi `product` thành **nullable** ("chưa phân loại"). Hai mô hình chồng nhau, nên `CHECK` **cho phép mảng rỗng** thay vì bắt buộc ≥1 product: lead chưa phân loại không khớp pool nào nên không bị chia — đúng nghĩa "chưa biết", không phải trạng thái lỗi cần chặn. Import không chọn product thì báo rõ *"Pick a product to auto-assign these leads"* thay vì tự đoán.

### Đã sửa
- `leads.products text[]` + `CHECK` + **index GIN** (đường đọc nóng nhất là "pool của product X").
- RPC đổi đúng một mệnh đề: `l.product = p_product` → `p_product = any(l.products)`. Phần con trỏ **không đụng gì** — nó vốn chỉ ghi `lead_assignment_weights` của `p_product`.
- Truy vấn danh sách lọc bằng `contains("products", [...])` để dùng index; `filterLeads` lọc theo **thành viên mảng**. So bằng cột `product` sẽ **giấu lead đa product khỏi bộ lọc còn lại** — nó có `product = "pc"` nên biến mất khỏi lọc Health.
- Ô Product trong bảng: từ dropdown chọn-một thành **hai nút bật/tắt**, hiện mọi product của lead, nét đứt = chưa mang.
- Overview nạp thêm `products` để tính đúng theo từng lead.

### Kiểm chứng trên PostgreSQL 16 thật
Lead mang `{pc,health}`: hiện trong pool P&C **và** Health · chia từ P&C thì nó **biến khỏi pool Health luôn** · và sau khi chia 3 lead P&C, con trỏ Health vẫn **nguyên 25/-25** — đúng "bên còn lại không ảnh hưởng queue". Rollout chạy lại là no-op, 4 cột `ok`.

- `npm run test:run` 131 files / **962 tests**; typecheck, lint, build sạch.

## 2026-09-01 — Chia pool: tick agent phản hồi tức thì, đổi tab không chờ, có cache

- **Loại**: fix (hiệu năng cảm nhận).

### Tick một agent: 3 vòng mạng và khoá cả bảng → 1 vòng, không khoá
- **Trước**: mỗi cú tick chạy `GET cả danh sách` → `PUT cả danh sách` → `GET lại`, và `savingAgents` **khoá toàn bộ bảng** suốt thời gian đó. Bật năm agent là ngồi chờ năm lượt.
- **Nay**: endpoint mới `PATCH /api/leads/assignment-weights` sửa **đúng một dòng**. Ô tick đổi **ngay** (optimistic), request chạy nền, hỏng thì trả lại kèm lý do. Chỉ **đúng dòng đang lưu** bị khoá, các dòng khác tick tiếp được.
- PATCH **không xoá dòng** khi tắt và không đụng `weight`/`current_weight` — nghỉ phép quay lại vẫn đúng tỉ lệ, đúng vị trí vòng xoay.

### Đổi tab: hết chờ
- Chỉ có hai product, nên nạp **cả hai** (trọng số + pool) **song song ngay lúc mở**. Đổi tab sau đó không tốn request nào. Trước đây mỗi lần bấm tab là một vòng mạng nữa và bảng trắng trong lúc chờ.
- **Draft giữ riêng từng product**: sửa dở bên P&C, sang xem Health, quay lại vẫn còn nguyên.

### Cache
- Cache ở tầng module, sống suốt phiên. Dialog vốn luôn mounted nên state đã sống qua đóng/mở; cache lo phần state không lo được — điều hướng sang trang khác rồi quay lại, hay bất kỳ lần remount nào: mở ra thấy ngay số cũ thay vì bảng trắng, rồi dữ liệu mới đè lên khi request về.
- **Không đặt thời hạn**: mọi đường ghi trong màn này đều cập nhật cache ngay sau khi ghi, và mỗi lần mở đều làm mới nền. Cache tự hết hạn chỉ thêm một trạng thái nữa để sai.

### Sửa kèm
- **Khoá cuộn nền bị rơi mất** khi dựng lại effect ở bước trước — modal này đang không khoá nữa. Đã khôi phục (lint bắt được: `useBodyScrollLock` khai báo mà không dùng).
- Dãy xem trước đổi tên thành **"Lead waiting queue"** và **bỏ dòng đếm** ("Ann 2 · Jennifer 2 · …") — thứ tự đã nói đủ, dòng đếm chỉ lặp lại cùng thông tin.

- **Kiểm chứng**: 131 files / 958 tests; typecheck, lint, build sạch.

## 2026-09-01 — Danh sách agent trong Agent config không cuộn được

- **Loại**: fix (do chính đợt sửa scroll hôm nay gây ra).
- **Nguyên nhân, hai tầng cộng lại:**
  1. Thân modal là một khối **block** có `overflow-y-auto`, không phải flex column. Nên `flex-1 min-h-0` trên khung danh sách **vô tác dụng** — nó cao đúng bằng nội dung, và `overflow-y-auto` của nó **không bao giờ kích hoạt**.
  2. Một phần tử `overflow-y-auto` **không hề tràn** vẫn là một scroll container. Cái `overscroll-contain` tao vừa quét vào nó **chặn cuộn lan** sang thân modal. Kết quả: cuộn trên danh sách thì nó không cuộn được, mà thân cũng không được phép cuộn thay.
- **Sửa**: thân modal thành `flex flex-col` + `overflow-hidden`, mọi con trực tiếp đặt `shrink-0` trừ khung danh sách. Giờ khung danh sách mới thật sự bị chặn chiều cao và **nó** là vùng cuộn duy nhất — header bảng đứng yên, footer đứng yên.
- **Gỡ `overscroll-contain` khỏi 10 file đã quét mù.** Khoá cuộn nền (`useBodyScrollLock`) **đã đủ** cho vấn đề gốc; `overscroll-contain` chỉ là lớp phòng thủ thêm, mà thêm mù thì đúng một cái bẫy này đang nằm ở 7 file khác có `overflow-y-auto` lồng nhau — và repo không test được `.tsx` để biết chỗ nào dính. Chỉ giữ lại ở hai vùng danh sách của dialog Chia pool, nơi đã chắc chắn bị chặn chiều cao thật.

- **Kiểm chứng**: 131 files / 958 tests; typecheck, lint, build sạch.

## 2026-09-01 — Chia pool: dọn lại mô hình, một điều khiển một ý nghĩa

- **Loại**: fix (mô hình sai, sinh ra ba lỗi người dùng gặp).

### Gốc của cả ba lỗi: **ba thứ cùng nói "người này không nhận lead"**
Dòng có tồn tại không · `is_active` · `weight > 0`. Ba cờ, hai màn hình đọc theo hai kiểu khác nhau — nên chúng nói ngược nhau.

### Lỗi 1 — Tab P&C mà nút ghi "Distribute 4" cho 4 lead Health
Nút dùng con số **tổng** của cả pool, và `POST /api/leads/distribute` chia **mọi product** bất kể đang đứng ở tab nào. Bấm ở tab P&C là chia thật số lead Health.
**Sửa**: `fetchPool` nhận product; GET và POST đều nhận `product`; nút lấy số của **đúng tab** và chỉ chia product đó. Phần tóm tắt đầu dialog vẫn hiện tổng cả pool.

### Lỗi 2 — Agent config bảo 13 người phụ trách Health, tab Health bảo không ai nhận
Roster đếm theo "**có dòng**", còn tab Health tính theo "**đang nhận**". 13 dòng seed của Health có `is_active = false` nên hiện thành **đã tick** mà thực tế không ai nhận.
**Sửa**: roster chỉ đếm dòng `is_active` và `weight > 0`. Hai màn hình đọc cùng một định nghĩa.

### Lỗi 3 (tự tìm ra) — nghỉ phép là mất tỉ lệ
Bỏ tick ở Agent config **xoá hẳn dòng**; tick lại tạo dòng mới `weight = 1`. Người nghỉ hai tuần quay lại mất cả trọng số lẫn vị trí trong vòng xoay.
**Sửa**: bỏ tick chỉ đặt `is_active = false`, **không xoá dòng** — trọng số và con trỏ giữ nguyên, bật lại là về đúng chỗ cũ.

### Mô hình sau khi dọn
| Thứ cần quyết | Điều khiển duy nhất | Lưu ở |
|---|---|---|
| Ai nhận lead của product này | Tick trong **Agent config** | `is_active` |
| Nhận bao nhiêu | Ô trọng số trong **tab product** | `weight` |

- **Bỏ hẳn cột "Receiving"** khỏi tab product: nó là cờ thứ hai cho cùng một câu hỏi mà tick ở Agent config đã trả lời.
- **Tab product chỉ liệt kê người đang bật.** Trọng số 0 nghĩa là "tạm không chia phần nào", vẫn thuộc product.
- **Nút Distribute nói trước vì sao không bấm được** (chưa lưu / không ai nhận / không còn lead), thay vì cho bấm rồi trả về `assigned 0`. Một nút bấm được mà chắc chắn không làm gì là một cái bẫy.
- Dịch nốt chuỗi `"Chưa có agent nào đang nhận lead Health."` bị lọt tiếng Việt trong `auto-assign.ts`.

- **Kiểm chứng**: `npm run test:run` 131 files / 958 tests; typecheck, lint, build sạch.

## 2026-09-01 — Mở modal thì trang nền không cuộn theo nữa (toàn app)

- **Loại**: fix (UX), áp cho **tất cả** modal của app.
- **Triệu chứng**: cuộn hết nội dung trong modal thì trang phía sau ăn tiếp phần cuộn còn lại (scroll chaining). Đóng modal ra là thấy mình đang ở một chỗ khác trên trang.
- **Hook dùng chung** `src/app/(authed)/_shared/useBodyScrollLock.ts`, áp cho **17 file có overlay** — tính cả những modal không thuộc Lead: Task, Enrollment, Config, Account Manager, Role Manager, Customer Registration, Provider Finder.
- **Đếm số modal đang mở, không chỉ set/restore**: modal lồng nhau là chuyện bình thường ở đây (hộp xác nhận trong Config, xem trước ảnh trong TaskDetailDrawer). Hai bản **tự viết sẵn có** trong `AttachmentPreviewDialog` và `CommentThread` lưu `overflow` cũ rồi khôi phục khi đóng — nên **đóng cái bên trong là mở khoá nền trong khi cái bên ngoài còn mở**. Đã thay bằng hook.
- **Bù bề rộng thanh cuộn**: không bù thì cả trang nhích ngang một nhịp đúng lúc modal mở, rồi nhích lại khi đóng.
- **Thêm `overscroll-contain`** cho mọi vùng cuộn bên trong modal (10 file): khoá nền đã đủ cho trường hợp thường, nhưng cái này chặn cả việc cuộn lan sang vùng cuộn cha khi có nhiều lớp lồng nhau.

- **Kiểm chứng**: 17/17 file có overlay đều đã khoá. `npm run test:run` 131 files / 958 tests; typecheck, lint, build sạch.

## 2026-09-01 — Dãy round-robin cập nhật theo tỉ lệ đang gõ

- **Loại**: fix (UI nói dối / thiếu phản hồi).
- **Trước**: sửa trọng số thì dãy biến mất, thay bằng dòng "Save to see the order". Người ta gõ 70/30 rồi phải lưu mới biết nó ra dãy gì — mà lưu là đã ghi vào DB rồi.
- **Nay**: dãy dựng **ngay tại client** từ trọng số đang gõ, dùng **chính hàm `pickWeighted`** mà RPC bên DB làm theo. Gõ tới đâu thấy tới đó.
- **Con trỏ lấy từ bản đã lưu, không reset về 0.** Đây là phần dễ làm sai nhất: lượt chia trước **chưa bao giờ dừng đúng ranh giới một chu kỳ** — lead không chia đều tuyệt đối bao giờ — nên bắt đầu lại từ 0 sẽ vẽ một dãy **khác** với dãy mà việc chia thật sẽ chạy. API trả thêm `current_weight` để màn hình dựng đúng từ tình trạng hiện tại.
- **Chưa lưu thì ghi rõ "Preview only — save to make this the real order."** thay vì giấu dãy đi: người ta cần thấy hệ quả *trước* khi quyết định lưu.
- **Test hồi quy** `rr-cursor.test.ts`: cùng tỉ lệ 70/30, con trỏ giữa chu kỳ cho dãy khác con trỏ 0 — và người kế tiếp là người đang bị nợ, không phải người có trọng số cao nhất.

## 2026-09-01 — Agent config lấy nhầm bảng: 6 thay vì 17 agent

- **Loại**: fix (chọn sai nguồn dữ liệu).
- **Sai ở đâu**: màn Config → Assistant membership có **hai view**. View **"Agents"** đọc bảng **`task_agents`**; view **"Assistant membership"** đọc `agent_members` (các **cặp** agent↔assistant). Tao lấy phía `agent_email` của `agent_members`, tức chỉ ra những agent **tình cờ có assistant** — **6 trên 17** trên production. Một agent chưa có assistant vẫn là agent.
- **Sửa**: đọc `task_agents` qua **chính hàm `fetchTaskAgents()`** mà màn Config dùng, thay vì tự viết truy vấn. Một roster, hai màn hình, không có bản sao thứ hai — và nó vốn đã lọc sẵn tài khoản còn hoạt động cùng tên hiển thị.
- **Kiểm trên dữ liệu thật**: `task_agents` **17 dòng, cả 17 đang hoạt động**; `agent_members` phía agent chỉ 6. Không có agent nào có assistant mà lại nằm ngoài `task_agents`, nên đổi sang `task_agents` là tập cha, không mất ai.

- **Kiểm chứng**: `npm run test:run` 130 files / 957 tests; typecheck, lint, build sạch.

## 2026-09-01 — Chia pool: ba tab, tách "ai" khỏi "bao nhiêu"

- **Loại**: feature (cấu trúc lại màn Chia pool).
- **Ba tab**: `P&C` · `Health` · **`Agent config`**.
  - Hai tab product chỉ còn trả lời **"mỗi người nhận bao nhiêu"** — trọng số, tỉ lệ, tạm dừng.
  - Tab **Agent config** trả lời **"ai phụ trách product nào"** — mỗi agent một dòng, hai ô tick P&C / Health.
- **Vì sao tách**: trước đó cả hai câu hỏi nằm chung một bảng, nên phải có nút "Add agent" trong từng tab và cùng một người phải thêm hai lần cho hai product. Tách ra thì phân công làm một lần, tỉ lệ chỉnh riêng.
- **Danh sách agent lấy từ phía AGENT của Assistant membership** (`agent_members.agent_email`), **không lấy assistant**: assistant hỗ trợ công việc của agent nhưng không phải người mà một lead thuộc về. Sáu agent, đọc từ chính bảng mà `/config` ghi — không có bảng thứ hai.
- **Lọc bỏ agent không còn tài khoản**: một dòng sót lại của người đã đi sẽ nằm mãi trong picker mà không có cách nào biết.
- **Tick là lưu ngay**, không phải bấm Lưu sau: "người này có làm Health không" là một việc dứt khoát, không phải một con số cần cân đi cân lại. Tick xong tab tỉ lệ tương ứng nạp lại luôn để thấy người mới.
- Bỏ nút "Add agent" và nút thùng rác khỏi hai tab product — việc đó giờ thuộc Agent config.

- **Kiểm chứng**: `npm run test:run` 130 files / 957 tests; typecheck, lint, build sạch.

## 2026-09-01 — Chia pool: ô "Add agent" dùng picker chung, chọn là thêm

- **Loại**: fix (UI).
- **Vấn đề**: nó là `<select>` thuần liệt kê **toàn bộ 43 tài khoản** đang hoạt động — không gõ tìm được, phải cuộn; chỉ hiện tên nên hai người trùng tên không phân biệt được; và nó là picker duy nhất trong app không giống những cái còn lại.
- **Sửa**: dùng `TaskSelect` như mọi chỗ khác — có ô tìm kiếm, và **email nằm trong `keywords`** nên gõ email cũng ra.
- **Bỏ nút "Add" đi kèm**: chọn **là** thêm. Một select đã chọn xong mà vẫn phải bấm thêm một nút nữa là bước thừa, và là đúng chỗ người ta quên bấm rồi tưởng đã thêm rồi.
- Chặn thêm trùng một người hai lần.

## 2026-09-01 — Modal Chia pool: to hơn, bảng agent gọn hơn, và hiện thứ tự nhận

- **Loại**: UI + một chút API.

### Hiện thứ tự nhận, không chỉ con số
- Trước đó chỉ có `"A 7 · B 3"`. Nó nói được **tỉ lệ** nhưng không nói được **ai nhận lead ngay sau đây** — mà đó mới là câu người đang đứng trước nút Distribute hỏi.
- API trả thêm `sequence`: dãy 10 lượt kế tiếp **theo đúng thứ tự** (`pickWeighted(...).picks`, chính hàm mà việc chia thật dùng). UI vẽ thành dải chip đánh số 1→10, chip đầu viền đậm là người nhận kế tiếp.
- **Đang sửa dở thì không vẽ dãy.** Dãy hiện có là của tỉ lệ **đã lưu**; vẽ nó cạnh mấy con số vừa gõ mà chưa lưu là nói dối. Lúc đó hiện một dòng nhắc lưu.

### Bảng agent
- Mỗi dòng: **avatar + tên + email** (dùng `Initials` chung với bảng lead), ô trọng số, **thanh tỉ lệ + số %**, ô tick, nút xoá. Thanh cho thấy chênh lệch giữa các dòng nhanh hơn con số.
- Người đang tạm dừng (bỏ tick hoặc trọng số 0) làm mờ cả dòng, nên nhìn lướt là biết ai đang không nhận.
- Đổi từ `<table>` sang grid: các cột thẳng hàng giữa header và các dòng mà không cần `table-fixed`, và dòng cao thoáng hơn.
- Vùng danh sách dùng `flex-1` nên **ăn hết chỗ trống còn lại** của modal thay vì cố định 256px.

### Kích thước
- Modal `h-[calc(100vh-4rem)] max-h-[860px] max-w-3xl` — cao hơn và rộng hơn trước (`680px` / `max-w-2xl`), vẫn **cố định** nên footer không nhảy khi thêm/xoá agent hay khi hiện lỗi.

- **Kiểm chứng**: `npm run test:run` 130 files / 957 tests; typecheck, lint, build sạch.

## 2026-09-01 — Modal Chia pool: tiếng Anh và kích thước cố định

- **Loại**: fix (UI).
- **Tiếng Anh**: toàn bộ chữ trên màn hình của modal Chia pool, cộng những đoạn tao thêm vào dialog Import (ô tự chia, dòng xem trước, kết quả, cảnh báo cắt danh sách sự kiện). Phần còn lại của app vốn là tiếng Anh; chỗ tao viết bị lệch. Comment trong code vẫn giữ tiếng Việt, đồng bộ với các file khác của module.
- **Modal cao cố định** `h-[680px]`: thêm/xoá agent, hiện lỗi, hay đổi product đều không được làm modal co giãn dưới tay người đang bấm — nút "Chia" nhảy chỗ ngay lúc sắp bấm là cách làm người ta bấm nhầm. Vẫn giữ `max-h` để màn hình thấp không tràn.
- **Vùng danh sách agent cao cố định** `h-64`, tự cuộn, header dính: danh sách 2 người hay 13 người thì phần còn lại của modal vẫn nằm nguyên chỗ cũ.

## 2026-09-01 — Chia pool: danh sách agent lúc hiện lúc không

- **Loại**: fix (bug tải dữ liệu). Bốn lỗi cùng nằm trong một effect.

1. **Không có trạng thái loading.** Trong lúc fetch, `draft` là `[]` nên bảng render "Chưa có agent nào cho X" — **trông y hệt dữ liệu rỗng thật**. Đây chính là triệu chứng "lúc hiện lúc không": mạng nhanh thì kịp thấy, mạng chậm thì đọc thành "không có ai".
2. **Ba fetch chạy tuần tự trong một effect** (pool → roster → weights). Bảng agent phải đợi **cả pool lẫn roster** xong mới hiện, dù nó không cần cái nào trong hai. Tách thành hai effect: pool + roster nạp **một lần khi mở**, weights nạp theo product.
3. **Không có hàng rào chống response về trễ.** Đổi product khi request cũ còn bay thì response cũ về sau ghi đè response mới — bảng hiện tỉ lệ của product vừa rời khỏi. Thêm số thứ tự request.
4. **Roster hỏng im lặng.** `if (rosterResponse.ok)` — hỏng thì `roster` rỗng, `notListed` rỗng, và **cả ô "Thêm agent" biến mất không dấu vết**, trông y hệt "đã thêm hết mọi người rồi". Nay báo rõ.

- **Trạng thái loading là suy ra, không lưu**: payload từ API vốn mang theo `product` của chính nó, nên "chưa có payload của product đang xem" **chính là** đang tải. Một cờ `loading` riêng vừa phải set đồng bộ trong effect (React Compiler chặn), vừa là thêm một thứ nữa có thể lệch khỏi sự thật.
- **Fetch inline với `.then()`** theo đúng pattern `LeadAddDialog`/`LeadImportDialog`: React Compiler chặn việc gọi một hàm có `setState` thẳng trong thân effect, kể cả khi `setState` nằm sau `await`.
- Khoá nút **Lưu** và **Chia** khi đang tải, để không thao tác trên dữ liệu chưa về.

- **Kiểm chứng**: `npm run test:run` 130 files / 957 tests; typecheck, lint, build sạch.

## 2026-09-01 — Ai nhận lead do danh sách Chia pool quyết, không do RBAC

- **Loại**: fix (sai mô hình).
- **Sai ở đâu**: bản đầu tao đối chiếu danh sách chia với `canBeAssignedLead()` (tài khoản còn hoạt động + có `lead.work`/`lead.manage`). Nghĩa là admin bật một người trong Chia pool nhưng **Role Manager mới là nơi quyết định thật** — người đó vẫn bị loại, kèm một dòng đỏ bảo đi chỗ khác mà sửa. Đúng ra chỉ được có một nơi quyết.
- **Nay**: danh sách trong **Chia pool là nguồn duy nhất**. Ai nhận lead = dòng nào đang tick **"Đang nhận"** và có trọng số > 0. Không có phiếu thứ hai từ bảng quyền.
- **Bỏ hẳn**: hàm `resolveEligibleAssignees`, cột `eligible` trong API, và dòng cảnh báo đỏ trong dialog.
- **Ô "Thêm agent" mở ra mọi tài khoản đang hoạt động** qua route mới `/api/leads/assignment-roster`, thay vì `fetchLeadAssignees()` (vốn lọc theo quyền lead). Lấy danh sách từ bảng quyền là lại đẩy quyết định về Role Manager — đúng cái vừa bỏ.
- **Hệ quả cần biết**: gán lead cho một tài khoản không có quyền lead thì họ **không mở được `/leads`** để làm việc trên lead đó. Cơ chế chia không còn chặn việc này nữa — đó là lựa chọn có chủ đích, và người cấu hình chịu trách nhiệm.

- **Kiểm chứng**: `npm run test:run` 130 files / 957 tests; typecheck, lint, build sạch.

## 2026-09-01 — Chia pool: xoá được agent khỏi danh sách

- **Loại**: fix (thiếu chức năng).
- Dialog cho **thêm** agent nhưng không cho **xoá** — API `PUT` vốn đã hiểu "dòng nào không có trong danh sách gửi lên thì bỏ", nhưng UI không có cách nào diễn đạt điều đó. Thêm nút thùng rác mỗi dòng.
- **Tách rõ hai việc dễ lẫn**, có ghi ngay trên bảng: bỏ tick **Đang nhận** là *tạm dừng* — dòng còn đó, con trỏ vòng xoay của người đó giữ nguyên, bật lại là chạy tiếp; **thùng rác** là bỏ hẳn khỏi danh sách. Đổi tên cột `Nhận` thành `Đang nhận` cho khớp nghĩa.

## 2026-09-01 — UI chia pool: đặt tỉ lệ ngay tại chỗ chia

- **Loại**: feature (UI cho cơ chế tự chia đã có).
- **Đặt ở đâu và vì sao**: không làm tab riêng trong Lead Config mà gộp vào đúng nút **"Chia pool"**. Con số tỉ lệ chỉ có nghĩa khi đứng cạnh đám lead nó sắp điều đi: mở dialog là thấy còn bao nhiêu lead chưa gán, chỉnh tỉ lệ, xem phân bổ đổi theo, rồi mới chia.
- **Thay `window.confirm` bằng dialog thật.** Trước đó nút này chỉ hỏi một câu rồi chạy — không sửa được gì, không thấy gì.
- **Có gì trong dialog**: số lead đang ở pool tách theo product · chuyển P&C ↔ Health · bật/tắt "tự chia khi import" · bảng agent với trọng số, **tỉ lệ % tính lại theo từng ký tự gõ vào** · thêm agent từ roster · xem trước "trong 10 lead kế tiếp" · nút đặt lại vòng xoay · nút chia.
- **Agent không nhận được lead vẫn hiện, kèm cảnh báo đỏ** thay vì bị ẩn: một dòng biến mất im lặng làm tỉ lệ trên màn hình không cộng lại thành cái admin vừa gõ.
- **Chưa lưu thì không cho chia.** Chia khi đang có sửa dở sẽ dùng tỉ lệ *đã lưu*, không phải tỉ lệ đang hiện trên màn hình — tức là làm ngược lại điều người ta vừa đọc.
- **Đặt lại vòng xoay hỏi trước**: nó bỏ phần dư của chu kỳ hiện tại và đổi người kế tiếp, không lùi được.
- **Thêm agent lấy từ roster** (`assignees`), nên P&C — vốn không có ai do role `P&C Agent` rỗng — cấu hình được mà không cần chạy SQL tay.

- **Kiểm chứng**: `npm run test:run` 130 files / 957 tests; typecheck, lint, build sạch.

## 2026-09-01 — Tự chia lead theo tỉ lệ (weighted round-robin)

- **Loại**: feature. Plan: `docs/superpowers/plans/2026-09-01-lead-auto-assign.md`.
- **Cái gì**: lead import vào để trống người nhận, rồi được chia cho agent **theo tỉ lệ cấu hình được**, **xen kẽ**, và **tách theo product**.

### Thuật toán: vì sao là smooth weighted round-robin
Yêu cầu "xen kẽ" loại bỏ hai cách hiển nhiên hơn:
- **Chia khối** (70 lead đầu cho A, 30 sau cho B): A nhận hết lead buổi sáng, B nhận hết buổi chiều — hai loại đó không cùng chất lượng.
- **Random theo trọng số**: đúng tỉ lệ về lâu dài, nhưng một lượt import 10 lead vẫn có thể ra 10 A. "Về lâu dài" không an ủi được người tháng này không nhận được gì.

Smooth WRR (thuật toán nginx dùng cho upstream) cho cả hai. A=70/B=30 ra `A B A A A B A A B A` — đúng 7/3 và rải đều; sau đúng một chu kỳ trạng thái về 0 nên tỉ lệ không trôi.

### Hai thứ bắt buộc phải nằm trong DB
- **Con trỏ `current_weight`**: nếu mỗi lượt import khởi tạo lại từ 0 thì **mười lần import mỗi lần một lead sẽ cùng rơi vào người đầu tiên**. Lưu lại thì import 3 rồi 7 cho ra đúng phân bố như một lần import 10. Có test riêng cho đúng điều này.
- **Khoá hàng (`for update`)**: không khoá thì hai lượt import song song cùng đọc một `current_weight` và **tỉ lệ hỏng im lặng** — không có lỗi nào để nhìn thấy, chỉ có phân bổ sai.

### Quyết định thiết kế đáng nói
- **Trọng số là số nguyên, không phải phần trăm.** Lưu phần trăm thì tổng phải luôn bằng 100, nên thêm agent thứ ba là buộc phải sửa hai dòng kia. Phần trăm là **tính ra**.
- **Danh sách và tỉ lệ là dữ liệu admin khai, không suy từ role.** Đã kiểm production: `Health Agent` 13 người nhưng **`P&C Agent` RỖNG** — suy từ role là chia lead P&C cho không ai. Rollout chỉ seed Health làm gợi ý, và seed với `is_active = false`.
- **Điều kiện được nhận vẫn ở TS.** RPC nhận danh sách đã lọc bằng `canBeAssignedLead()`. Module này đã trôi lệch bốn lần vì chép luật sang chỗ khác; không chép lần thứ năm sang SQL.
- **Không ai hợp lệ thì lead ở lại pool, không làm hỏng import.** Làm fail cả lượt 2.000 dòng vì thiếu cấu hình tỉ lệ là hỏng việc lớn vì việc nhỏ. Kết quả import nói rõ **vì sao** còn lead ở pool.
- **Gán và ghi lịch sử trong cùng một transaction** — khác `/api/leads/assign` hiện tại (update trước, insert history sau, hỏng thì chỉ `console.error`). Đây cũng là chỗ sửa **C5** cho đường tự chia.
- **Mặc định TẮT, và cần hai lớp bật**: cờ toàn cục cộng ô tick trong dialog import, kèm **xem trước** ("trong 10 lead kế tiếp: A 7, B 3") ngay cạnh ô tick.
- **Import dùng chính id vừa chèn**, không truy vấn lại "lead chưa gán của event này" — truy vấn như thế sẽ nuốt cả lead cũ mà lượt trước cố ý để lại pool.
- **Sửa tỉ lệ không reset con trỏ**: upsert cố tình không đụng `current_weight`, nếu không đổi một trọng số sẽ trao mấy lead kế tiếp cho người đang lùi xa nhất. Reset là endpoint riêng.
- **Nút "Chia pool"** cho lead đang tồn: tối đa 500 mỗi lượt, cũ trước, hỏi xác nhận kèm số thật ("chia 137 lead: P&C 40, Health 97?").

### Kiểm chứng
- `round-robin.test.ts` 9 test, gồm dãy `abaaabaaba` và ca "con trỏ nhớ qua nhiều lượt".
- **Kiểm RPC trên PostgreSQL 16 thật**: cùng cấu hình 70/30 ra **đúng dãy `abaaabaaba`** như bên Node — SQL và TS khớp nhau; hai lượt 10 lead cho tổng 14/6; danh sách hợp lệ rỗng trả 0 dòng và lead ở lại pool không lỗi; chạy lại rollout là no-op.
- `npm run test:run` 130 files / **957 tests**; typecheck, lint, build sạch.

### Cần chạy
`supabase/rollouts/2026-09-02-lead-auto-assign.sql` — 4 cột `ok`.

## 2026-09-01 — Audit Event Leads: sự kiện, tải dữ liệu, và cơ chế refresh

- **Loại**: fix (bug) + hiệu năng tải dữ liệu.

### Bug trong xử lý sự kiện

- **E1 — Tạo sự kiện trùng tên nổ 500.** `POST /api/leads/events` insert thẳng, mà unique index nằm trên `lower(btrim(name))`, nên trùng tên trả về lỗi 23505 thô dưới dạng 500. Trong khi đó ở màn **tạo lead**, đúng cái tên ấy lại resolve về sự kiện đã có. Một khái niệm, hai hành vi. Nay route dùng chung `resolveEventByName()`; trùng tên trả về sự kiện đang có kèm `wasCreated: false`.
- **E2 — `%` và `_` trong tên sự kiện thành ký tự đại diện.** `resolveEventByName` dùng `ilike(name)` không escape, nên một sự kiện tên `"50% Off Fair"` khớp nửa bảng và lead có thể bị nối vào **sai sự kiện**. Thêm `escapeLikePattern()` + trim đầu đuôi cho khớp với biểu thức của unique index — không trim thì một tên có dấu cách thừa **không bao giờ** tạo được: tìm thì trượt, insert thì đụng index, retry lại trượt.
- **E3 — Sự kiện thứ 201 trở đi biến mất im lặng.** GET cắt cứng ở 200 mà không báo. Nay lấy dư một dòng để biết còn nữa, trả về cờ `truncated`, và dialog Import nói rõ — kèm hướng dẫn gõ đúng tên để nối vào sự kiện cũ thay vì tạo trùng.
- **Tạo sự kiện không còn bắt mọi tab tải lại danh sách lead.** Một sự kiện mới không đổi dòng lead nào; chỉ phát tín hiệu khi thật sự tạo mới.

### Tải dữ liệu

- **L1 — Hai truy vấn lặp lại mỗi trang.** Ngưỡng cảnh báo và danh sách status kết thúc được đọc **bên trong** `fetchLeadsPage`, mà `fetchAllLeads` gọi hàm đó một lần cho mỗi trang. Danh sách 1.000 lead lọc theo cảnh báo tốn **5 lần đọc ngưỡng + 5 lần đọc status** cho cùng một câu trả lời. Gom về `fetchLeadAlertContext()`, đọc một lần cho cả lượt phân trang.
- **L2 — `count: "exact"` chạy lại mỗi trang.** Nó là một `COUNT(*)` trên toàn bộ tập đã lọc; 5 trang là trả lời cùng một câu hỏi 5 lần. Nay chỉ trang đầu xin đếm.
- **L5 — Nạp cột không dùng.** GET sự kiện trả `location`, `notes`, `created_at` trong khi hai dialog chỉ dùng `id`, `name`, `event_date`.

### Cơ chế chưa hợp lý

- **L3 — Một người sửa lead, cả công ty tải lại.** `LEADS_TOPIC` là **một kênh toàn cục**: một agent ghi một cuộc gọi → mọi tab đang mở của cả 43 người cùng gọi lại `/api/leads` và kéo **toàn bộ** danh sách của họ. Một lần gán hàng loạt 20 lead phát 20 tín hiệu, tức 20 lần tải cho mỗi tab.
  - Gộp cả chùm thành **một** lần refresh (400 ms).
  - **Bỏ qua hẳn khi tab đang ẩn** — tab nền vẽ lại thứ không ai nhìn vẫn phải trả tiền truy vấn; nó ghi nhận là đã lỡ và bắt kịp khi được focus lại.
- **L4 — Poll 60 giây tải lại tất cả, mãi mãi.** Realtime mới là tín hiệu chính, poll chỉ là lưới cho trường hợp rớt socket. Giãn về **5 phút**.

- **Kiểm chứng**: `npm run test:run` 128 files / **945 tests**; typecheck, lint, build sạch.

## 2026-09-01 — Gộp 4 chip cảnh báo thành một bộ lọc phủ 100% lead

- **Loại**: feature (thay UI lọc) — theo yêu cầu: một filter thôi, và filter đó phải có đủ 100% lead.
- **Trước**: 4 chip rời (Never called / Overdue / Stale / Max tries). Chúng chỉ đếm lead **có vấn đề**, nên cộng lại không ra tổng: lead đang ổn, lead chưa giao, lead đã đóng không nằm ở đâu cả.
- **Nay**: một dropdown **Lead health**, 7 nhóm **rời nhau**, mỗi lead thuộc **đúng một** nhóm nên các con số cộng lại bằng đúng tổng danh sách:
  - cần nhấc máy: `Never called` · `Overdue follow-up` · `Stale` · `Max attempts`
  - không ai có lỗi: `On track` · `In the pool` (chưa giao) · `Closed (won/lost)`
- **Vì sao phải có quy tắc ưu tiên**: một lead có thể trip nhiều cờ cùng lúc (vừa `stale` vừa `exhausted`). Cờ là câu trả lời cho "đang sai cái gì" và có thể nhiều; nhóm trả lời "lead này đang đứng ở đâu" và bắt buộc **đơn trị**, nếu không thì đếm sẽ trùng và tổng vượt quá 100%. Ưu tiên lấy cờ **hành động được nhất**: never_contacted → follow_up_overdue → stale → exhausted.
- **`classifyLeadHealth` lặp lại đúng thứ tự thoát sớm của `resolveLeadAlerts`** (closed → unassigned → cờ → on_track), nên một lead không bao giờ bị xếp nhóm "cần gọi" trong khi badge của chính nó nói ngược lại.
- **Badge trên bảng giữ nguyên**: vẫn hiện **mọi** cờ của dòng đó. Chỉ bộ lọc là đơn trị.
- **Nhóm rỗng thì ẩn — trừ nhóm đang được chọn**: nếu ẩn nó đi thì ô select rơi về "All leads" trong khi bộ lọc vẫn đang chạy và danh sách vẫn rỗng, tức màn hình nói dối về trạng thái của chính nó.
- **Test phủ đúng điều đang hứa**: một test duyệt mọi lead qua `classifyLeadHealth` rồi khẳng định **tổng các nhóm bằng số dòng**. `filterLeads` cũng fail closed như trước: không có map nhóm thì không dòng nào khớp.

- **Kiểm chứng**: `npm run test:run` 127 files / **942 tests**; typecheck, lint, build sạch.

## 2026-09-01 — Cảnh báo lead lên bảng (O1 + O2)

- **Loại**: feature — khoảng trống lớn nhất trong audit, và không đụng DB.
- **Vấn đề**: `resolveLeadAlerts` viết xong, test xong, nhưng **chỉ được gọi từ Overview** — mà Overview là manager-only. Agent mở `/leads` không thấy lead nào của mình quá hạn, chưa gọi bao giờ, hay đã thử đủ số lần. Module này sinh ra vì "có agent nhận leads nhưng có agent lại không call": cơ chế phát hiện đã có, nhưng **người duy nhất hành động được thì không nhìn thấy nó**.
- **Badge cạnh tên lead**: mỗi dòng hiện cờ của nó — `Never called` / `Overdue` / `Stale` / `Max tries`. Giữ nguyên hai bậc màu của `ALERT_SEVERITY`: đỏ = agent chưa làm phần việc của mình, vàng = đã làm và lead khó. Gộp một màu là đổ lỗi cho người gọi bốn lần không ai nghe máy giống hệt người chưa bấm số bao giờ.
- **Chip đếm trên toolbar**, bấm để lọc: agent thấy ngay "3 lead chưa gọi" của **chính mình**. Đây là câu trả lời cho O2 mà không cần mở Overview cho agent — chip đếm trên đúng những dòng người đó đã được phép thấy, nên không cần thêm quyền nào.
- **Tính ở client, không thêm request nào**: `resolveLeadAlerts` là hàm thuần đọc bốn cột đã lưu sẵn cộng ngưỡng cộng thời điểm hiện tại. Trang server nạp sẵn hai dòng ngưỡng; badge tự đúng khi đồng hồ chạy mà không cần refresh. Đây cũng chính là lý do module này không cần cron quét lead quá hạn.
- **Lọc theo cảnh báo là lọc cục bộ**, khác `?alert=` trên URL (đó là hỏi server một trang khác, và là đường Overview link sang). `filterLeads` nhận thêm map alert và **fail closed**: không có map thì không dòng nào khớp, thay vì âm thầm bỏ qua bộ lọc và hiện tất cả.
- **Dọn kèm**: gom `fetchLeadAlertSettings()` về `queries.ts`. Ba nơi cần "nạp hai dòng ngưỡng, điền mặc định khi thiếu" và mỗi nơi đang mọc một bản sao của bộ mặc định.

- **Kiểm chứng**: `npm run test:run` 126 files / **935 tests**; typecheck, lint, build sạch.

## 2026-09-01 — Sửa đợt 2 theo audit Lead (B5, B6, C10)

- **Loại**: fix (state phía client). Ba lỗi người dùng gặp hằng ngày, cùng nằm trong `LeadsClient`.
- **Ba quy tắc tách thành hàm thuần** ở `src/lib/leads/list-state.ts` kèm 9 test. Vitest ở repo này chạy `environment: "node"` và chỉ nhận `src/**/*.test.ts`, nên logic đáng ghim **phải** nằm ngoài `.tsx` mới test được — để trong component là không có lưới nào cả.

### B5 — Đang chọn nhiều lead thì cứ 60 giây bị bỏ chọn
- `reload()` gọi `setSelected(new Set())`, mà `reload()` chạy theo **đồng hồ 60 giây** và theo **mọi tín hiệu realtime của người khác**. Manager tick 20 lead, dừng đọc một dòng, quay ra mất sạch. Tái hiện 100%.
- **Sửa**: bỏ khỏi `reload()`. Xoá lựa chọn là việc của `assignSelected()` sau khi **chính mình** gán xong — chỗ đó vốn đã gọi sẵn, nên hành vi đúng không mất.
- **Vẫn phải bỏ những dòng đã biến mất** (`retainSelection`): lead bị archive hoặc gán ra ngoài phạm vi mà còn nằm trong `selected` thì lần bấm Assign sau thất bại một phần, không có gì trên màn hình giải thích vì sao.

### B6 — Sửa một cột tuỳ biến làm các cột tuỳ biến khác nháy về "—"
- `custom_values` gửi lên là **một phần** (đúng một khoá đang sửa), nhưng optimistic update spread thẳng nên **thay nguyên** object. Mọi cột tuỳ biến khác của dòng đó về `—` cho tới khi server trả lời.
- **Sửa**: `mergeLeadPatch()` merge `custom_values` thay vì thay thế. Tự lành sau response nên không mất dữ liệu, nhưng trên mạng chậm thì nhìn thấy rõ và đọc như mất dữ liệu.

### C10 — State URL và drawer bị cũ
- **Drawer giữ bản sao cũ**: `find(...) ?? current` làm modal tiếp tục mở trên một lead đã archive hoặc đã ra ngoài phạm vi của người xem. Nó trông vẫn sửa được, và chỉ đến lần lưu sau mới lòi ra 403/404. `syncSelectedLead()` trả `null` khi dòng biến mất → drawer tự đóng.
- **Tab không theo Back/Forward**: `view` đọc search params **đúng một lần lúc khởi tạo**, nên nút Back đổi thanh địa chỉ mà tab đứng yên. Nay `view` **suy ra** từ `searchParams` mỗi lần render, `changeView`/`selectAlert` chỉ đẩy URL. Kèm luôn: `?view=overview` của người không phải manager rơi về list thay vì render một tab họ không có quyền.

- **Kiểm chứng**: `npm run test:run` 126 files / **932 tests**; typecheck, lint, build sạch.

## 2026-09-01 — Sửa đợt 1 theo audit Lead (P0 + B1/B3/B4)

- **Loại**: fix (integrity + phân loại dữ liệu) — theo `docs/superpowers/plans/2026-09-01-lead-audit.md`, gồm cả phần review bổ sung của Codex.
- **Lưu ý**: đợt này xây tiếp trên WIP chưa commit của phiên khác (`LeadChoiceField.tsx` tách từ `LeadChoiceCell`, modal sửa được tại chỗ). Không đè, chỉ bổ sung.

### C2 ⛔ Add/Import từ màn "All products" âm thầm ghi thành Health
- Hai dialog nhận `productFilter ?? "health"`. Trên màn gộp thì `productFilter` luôn null → mọi lead tạo/import từ đó bị xếp vào Health, kể cả khi chiến dịch là P&C. **Lỗi phân loại dữ liệu**, không phải lỗi UI.
- **Sửa**: `resolveDialogProduct(productFilter, chosen)` trả `null` khi chưa biết; dialog **bắt buộc chọn** product, chặn cả ở nút lẫn trong hàm submit. Khi URL đã lọc product thì giữ nguyên badge như cũ.

### C1 ⛔ `flattenAccess` vứt bỏ `portal_account.role`
- Hàm tính `legacyRole` từ cột `role` rồi **chỉ dùng cho nhánh inactive**; account active luôn lấy `getLegacyRoleFromRoleNames(roleNames)`. Một dòng sửa thẳng trong DB sẽ âm thầm không được coi là admin ở đâu cả.
- **Đo blast radius trước khi sửa**: 3 tài khoản `role='admin'`, **cả 3 đều có role RBAC Admin** → hai nguồn đang khớp 100%, và `/api/admin/users` vốn ghi cột đó **từ** role RBAC. Nên đây là bẫy tiềm ẩn, **không phải nguyên nhân** của bất kỳ lỗi "admin không sửa được" nào. Sửa thành OR: không đổi hành vi hôm nay, bỏ được bẫy.

### C3 ⛔ Dropdown tuỳ biến có hai hợp đồng
- Add dialog gửi `option.label`; inline edit và `EditableCustomCell` nói `option.id`. Lead tạo bằng dialog sẽ hiện ô dropdown rỗng.
- **Kiểm dữ liệu thật: chưa hỏng** — scope lead hiện chưa có cột dropdown tuỳ biến nào (chỉ `secondary_phone` dạng text). Nhưng chỉ cách một thao tác "thêm cột" ở Lead Config.
- **Sửa**: dialog gửi `option.id` (chuẩn chung với Task/Enrollment); PATCH truyền thêm `optionIdByLabel` để giá trị cũ dạng label **tự chuyển sang id** thay vì bị từ chối; bảng đọc theo id trước, label sau.

### C4 ⛔ PATCH yếu hơn Create
- **Phone**: PATCH lưu thô, Create dùng `normalizePhone`. Một inline edit ghi `(714) 555-0123` cạnh một bản tạo `7145550123` — mà cả bộ chống trùng lẫn tìm kiếm theo chữ số đều so chuỗi thô. Nay PATCH dùng chung `normalizePhone`.
- **Required**: PATCH không chạy kiểm bắt buộc, nên inline edit xoá trắng được một cột admin đánh dấu Required. Nay dùng `findMissingRequiredFieldsFromContext(..., { partial: true })` — chế độ này vốn được viết sẵn cho PATCH.
- **custom_values**: chuyển sang `fetchWriteValidationContext` + `validateCustomValues` — đúng RPC mà Task và Enrollment dùng, nên Create / Import / inline edit không còn ba hợp đồng khác nhau cho cùng một cột. Bỏ luôn khả năng ghi một **system key** vào `custom_values` (dữ liệu bóng).
- **status/follow-up**: trước đây chỉ kiểm khi request có gửi `status_id`, nên một request chỉ chứa `next_follow_up_at` treo được ngày hẹn lên lead status Open — mà `resolveLeadAlerts` đọc ngày đó bất kể status, tức lead sẽ báo quá hạn cho một cuộc gọi không ai hứa. Nay tách thành `checkFollowUpInvariant()` chạy khi **một trong hai** phía đổi, và vẫn xoá ngày còn treo khi rời khỏi status "call back".

### B2 + O5 — một luật người nhận duy nhất
- `POST /api/leads` vẫn tự dựng `targetActor` thiếu cờ `isAdmin` (bản sao thứ hai của lỗi đã sửa ở assign route sáng nay). Nay dùng `canBeAssignedLead()`.
- **Test chặn tái diễn**: quét mọi `src/app/api/leads/**/route.ts`, fail nếu file nào gọi `buildLeadActor(targetAccess.permissions...)`. Test này **đã fail đúng chỗ** trước khi sửa.

### B1 + B4 — Overview trắng, và ngưỡng cảnh báo sai product
- `toLeadProduct(null)` → `"pc"`, mà **30/30 lead đang hoạt động đều là health** → tab Overview trả 0 dòng cho mọi manager. Thêm `parseOverviewProduct()` (không fallback) và cho truy vấn chỉ lọc product khi có giá trị.
- Ngưỡng cảnh báo nay là **map theo product**; `summarizeLeads` chọn theo `lead.product` của từng dòng qua `settingsForLead()`. Trước đó một danh sách trộn product bị đo bằng đúng một bộ ngưỡng.

### B3 — một định nghĩa "quá hạn follow-up"
- SQL không diễn đạt được vế "đã liên hệ sau giờ đã hẹn", nên danh sách `?alert=follow_up_overdue` hiện cả lead mà engine coi là ổn.
- **Sửa**: SQL còn là bộ lọc **thô và là tập cha** (dùng ngưỡng lỏng nhất trong các product đang xem — lấy ngưỡng chặt hơn sẽ âm thầm giấu mất lead), rồi `resolveLeadAlerts` chốt lại ở Node. `total` tính lại theo kết quả đã lọc, vì con số PostgREST trả về thuộc về truy vấn lỏng hơn và "X of Y" không được nói dối.

- **Kiểm chứng**: `npm run test:run` 125 files / **921 tests**; typecheck, lint, build sạch.

## 2026-09-01 — Xoá quyền chết `lead.export`, cho manager ghi tương tác

- **Loại**: chore (xoá quyền chết) + fix (nới quyền ghi)

### `lead.export` — xoá
- Quyền này chưa bao giờ có code đọc: `grep` chỉ ra đúng hai chỗ, khai báo hằng số và test của chính hằng số đó. Module Lead không có tính năng export. Giữ nó trong Role Manager là mời người ta cấp rồi tưởng đã bật được thứ gì.
- **Gỡ khỏi 5 chỗ**: `PERMISSIONS`, `PERMISSION_DEFINITIONS`, `permissions.test.ts`, `supabase/schema.sql` (cả dòng seed lẫn dòng cấp cho Admin), và `2026-08-31-lead-final.sql` (seed + lệnh cấp + cột kiểm chứng `= 3` thành `= 2`).
- **Gỡ khỏi rollout là bắt buộc chứ không phải dọn dẹp**: file đó **chưa chạy**, để nguyên thì chạy nó sẽ tạo lại đúng cái quyền vừa xoá.
- Lệnh xoá khỏi DB gộp vào `2026-09-01-lead-role-grants.sql` (mục 4) để số file phải chạy vẫn là 2, kèm cột kiểm chứng `export_dropped`.

### `canLogInteraction` — manager ghi được trên mọi lead
- **Trước**: kể cả admin cũng không ghi được tương tác lên lead không phải của mình.
- **Sau**: thêm nhánh `if (actor.isManager) return true`, ngang tầm `canEditLead`.
- **Lo ngại ban đầu không đứng vững**: `contact_attempt_count` và `last_contacted_at` là của **LEAD**, không phải của người — chúng trả lời "đã có ai gọi người này chưa", đúng thứ engine cảnh báo cần. Và mỗi dòng `lead_interactions` đều lưu `actor_email` nên ai thật sự gọi không bao giờ mất. Manager gọi thay agent đang nghỉ là việc bình thường; cấm nó chỉ đẩy cuộc gọi ra ngoài hệ thống.
- **Không phải sửa RPC**: `log_lead_interaction_atomic` chưa bao giờ kiểm chủ lead — nó nhận `p_actor_email` rồi ghi thẳng. Cổng duy nhất là hàm TS.
- **Giữ `canLog` tách khỏi `canEdit`** dù hai cái hiện cho cùng kết quả: ghi lại một cuộc trò chuyện và sửa một ô dữ liệu là hai việc khác nhau, và RPC áp thêm ràng buộc lên việc ghi. Thêm một test quét mọi tổ hợp actor × lead khẳng định hai cái đang bằng nhau — lệch là fail chứ không âm thầm.
- **Dọn kèm**: `LeadDetailDrawer` không còn cần `currentEmail` (nó chỉ dùng để thu hẹp scope của manager), đã gỡ khỏi cả chuỗi truyền props từ `page.tsx` xuống.

- **Kiểm chứng**: rollout grants chạy lại trên PostgreSQL 16 với bản sao hiện trạng — 4 cột `ok`, chạy lần hai no-op, bảng `permissions` còn đúng `lead.manage` + `lead.work`. `npm run test:run` 125 files / **902 tests**; typecheck, lint, build sạch.

## 2026-09-01 — Lead RBAC: fix bug phân quyền + gộp luật về một nơi

- **Loại**: fix (bug phân quyền) + chore (chống trôi lệch)
- **Plan**: `docs/superpowers/plans/2026-09-01-lead-rbac.md` — ma trận "ai thấy gì, ai sửa gì".

### Bug: account-role admin quản lý được lead nhưng không NHẬN được lead
- **Nguyên nhân**: hôm nay `buildLeadActor` được thêm cờ `isAdmin`, nhưng route assign kiểm người nhận thì gọi `buildLeadActor(targetAccess.permissions, parsed.toEmail)` — **không truyền cờ đó**. Một admin chưa được cấp `lead.work` thành manager ở mọi màn hình nhưng bị route assign từ chối với "That person cannot be assigned leads."
- **Sửa**: tách thành `canBeAssignedLead(target)` trong `src/lib/leads/assign-target.ts`, đọc cờ admin y hệt mọi chỗ khác. 5 test, gồm đúng ca gây lỗi.
- **Lưu ý về hình dạng dữ liệu**: `UserAccess` trả `legacyRole`, không phải `role` — hàm nhận thẳng kiểu đó thay vì bắt route tự map, để không có lớp chuyển đổi nào để làm sai.

### Gộp luật năng lực về một nơi
- **Vấn đề**: `LeadTable.tsx` tự viết lại luật "lead này sửa được không" — bản chép tay thứ hai của cùng một quy tắc. Module này đã trôi lệch vì copy helper ít nhất ba lần (scope table config, find-or-create event, truy vấn từ vựng).
- **Sửa**: `src/lib/leads/capabilities.ts` với `resolveLeadCapabilities(actor, lead, flags)` → `{ canView, canEdit, canLog, canAssign }`. Hai route per-lead và cả client cùng gọi. Đúng cách Task làm với `resolveTaskCapabilities`.
- **Client không dựng được `LeadActor`** (nó chỉ có danh sách owner đã giải sẵn từ server), nên có thêm `leadIsInScope(lead, ownerEmails)` **đặt cạnh** resolver, kèm test khẳng định hai đường cho **cùng kết quả**. Lệch nhau là fail, không phải âm thầm.

### Rollout cấp quyền (CHƯA CHẠY — cần chạy tay)
- `supabase/rollouts/2026-09-01-lead-role-grants.sql`: chỉ `Admin` giữ `lead.manage`; **mọi role còn lại** nhận `lead.work`. Cấp theo "trừ Admin" chứ không liệt kê tên role, để role thêm sau này không âm thầm bị bỏ sót.
- Cũng **thu lại** `lead.manage` ở role nào bị cấp nhầm, và cấp thêm `lead.work` cho `Admin` — vì `fetchLeadAssignees()` đọc thẳng `role_permissions`, thiếu dòng đó thì một admin không xuất hiện trong dropdown gán của chính mình.
- **Đã kiểm trên PostgreSQL 16 thật** với bản sao hiện trạng production (chỉ Admin có quyền) cộng một role bị cấp nhầm `lead.manage`: chạy lần 1 ra 3 cột `ok`, `Sub Admin` bị thu `lead.manage` và nhận `lead.work`, chạy lần 2 là no-op.
- **Đã kiểm dữ liệu thật**: 11 tài khoản assistant đều có role và đang hoạt động (10 × `Task CS`, 1 × `Admin Health Task`), 6 tài khoản agent cũng vậy. Sau khi chạy rollout **không ai bị kẹt ngoài cổng** vì thiếu role.
- **Trước khi chạy**: đúng 3 người dùng được module và dropdown gán chỉ có 3 lựa chọn.

### Còn treo
- `lead.export` vẫn là **quyền chết** — chỉ xuất hiện ở khai báo hằng số và test hằng số, không route nào đọc, module Lead không có tính năng export. Bỏ hay làm thật là hai đường ngược nhau nên chưa tự quyết (Task 3 trong plan).
- `canLogInteraction` vẫn không cho admin ghi tương tác lên lead không phải của mình — cố ý, vì bộ đếm liên hệ thuộc về agent được gán (QĐ4 trong plan).

- **Kiểm chứng**: `npm run test:run` 125 files / **901 tests** (thêm 5 test assign-target, 9 test capabilities); typecheck, lint, build sạch.

## 2026-09-01 — Sửa giá trị ngay trên bảng Lead + RBAC theo assistant membership

- **Loại**: feature + fix (RBAC)

### Sửa tại chỗ trong bảng
- **Cái gì**: ô trong bảng Lead nay sửa được trực tiếp như bên Task: Phone, Email, Event, Follow up, Product, Status, Assigned to, và **mọi cột tuỳ biến** (text/number/date/checkbox/dropdown/link/person).
- **Dùng lại `EditableCustomCell`** ở `_shared/` — đúng component Task đang dùng cho cột tuỳ biến. Không viết bản thứ hai.
- **Name vẫn là link mở lead**, không sửa tại chỗ — giống cột summary bên Task: tiêu đề dòng là chỗ để mở bản ghi.
- **Không sửa được**: Key, Attempts, Last contact, Imported, Interaction history. Bốn cột đếm liên hệ chỉ do `log_lead_interaction_atomic` ghi; sửa tay là phá đúng cái mà engine cảnh báo đọc.
- **Endpoint mới `PATCH /api/leads/[id]`** — trước đây **không hề có** route sửa lead. Nhận đúng 6 cột cộng `event_name` và `custom_values`; **key lạ thì từ chối** chứ không bỏ qua, vì bỏ qua sẽ làm một cái gõ nhầm trông như đã lưu thành công.
- **Status inline giữ đúng ràng buộc của RPC**: chọn một status `scheduled` mà lead chưa có ngày follow-up thì bị từ chối kèm lời nhắc mở lead ra ghi; chọn status không phải `scheduled` thì **xoá** follow-up đang treo — nếu không, một lead đã Won vẫn nằm trong cảnh báo "quá hạn gọi lại" cho một cuộc gọi không ai còn nợ.
- **Assign inline đi qua `/api/leads/assign`** để vẫn ghi lịch sử giao việc, không ghi thẳng cột.
- **Optimistic + rollback**: ô đổi ngay, hỏng thì trả lại giá trị cũ **và** hiện lý do. Revert im lặng trông như app tự ý vứt cái người ta vừa gõ.

### Sửa kèm — cột Event đang hiện UUID
- `leads.event_id` là uuid trỏ sang `lead_events`, nhưng bảng render thẳng `lead.event_id`. Nghĩa là **cột Event hiện UUID thô**, và bộ lọc Event tao làm hôm qua liệt kê UUID làm lựa chọn, sort Event thì sort theo UUID.
- Sửa: nhúng `lead_events(name)` vào truy vấn danh sách, thêm `event_name` vào `LeadRow`; bảng, sort và filter đều dùng tên. `LeadFilters.eventId` đổi thành `eventName`.

### RBAC — trả lời thẳng: trước đó **chưa có**
- **Trạng thái cũ**: manager (`lead.manage`) thấy và sửa tất cả; worker chỉ thấy và sửa lead gán **đúng email mình**. Assistant membership **không được nhắc tới ở đâu** trong module Lead, và account-role admin không có đường nào ngoài việc được cấp `lead.manage`.
- **Nay**: một lead thuộc về agent được gán, và **assistant của agent đó** làm việc trên lead của họ — đúng cặp agent/assistant mà Task đang dùng, đọc từ **cùng bảng `agent_members`**, qua chính `isAgentOwnerOrAssistant` và `fetchAssistantAgentsForCs` của Task. Không tạo bảng thứ hai, không chép lại truy vấn: một sơ đồ tổ chức, hai module đọc.
- **Account-role admin** (`role = 'admin'` hoặc role RBAC Admin/Super Admin) nay là lead manager mà không cần cấp riêng `lead.manage`. Cổng route vẫn đòi một trong hai quyền lead, nên đây là mở rộng *làm được gì sau khi vào*, không phải mở rộng *ai được vào*.
- **Danh sách cũng theo scope đó**: `buildLeadListFilter.assignedTo` (một email, `.eq`) đổi thành `ownerEmails` (danh sách, `.in`) — một assistant thấy hàng của agent mình. `null` = manager, không lọc; mảng rỗng sẽ có nghĩa là "không dòng nào", nên hai thứ không thể dùng chung một biểu diễn.
- **Fail-closed**: `fetchAssistantAgentsForCs` cố tình *throw* khi query hỏng (Task đã học bài này: nuốt lỗi ở đây từng biến một assistant thành người thấy toàn bộ task công ty). Lead dùng lại nguyên hành vi đó. Và cờ membership **chỉ nới ra**: người không có quyền lead nào thì cờ bật cũng vẫn bị chặn — có test.
- **Client đọc cùng một kết quả**: server giải `ownerEmails` một lần rồi truyền xuống, bảng và modal dùng nó để quyết ô nào sửa được. Vẽ một ô sửa được mà API sẽ từ chối còn tệ hơn để read-only: lưu hỏng *sau khi* giá trị đã trông như đã đổi.
- **Ghi tương tác**: assistant ghi được trên lead của agent mình. Quyền sở hữu không đổi, nên bộ đếm liên hệ vẫn thuộc về agent được gán.

- **Kiểm chứng**: `npm run test:run` 123 files / **887 tests** (thêm 7 test `buildLeadPatch`, 6 test RBAC/assistant, 3 test scope danh sách); typecheck, lint, build sạch.

## 2026-09-01 — Sidebar: vào /leads/config là mất đường quay lại danh sách

- **Loại**: fix (bug điều hướng)
- **Triệu chứng**: đứng ở `/leads/config` thì không bấm lại được vào Event Leads.
- **Nguyên nhân**: `isActiveItem` coi một mục là active khi `pathname === activePath` **hoặc** `pathname.startsWith(activePath + "/")`. Ở `/leads/config`, điều kiện thứ hai làm **Event Leads** (`activePath: "/leads"`) cũng thành active. Mà mục active được render bằng `<span>` chứ không phải `<Link>` — nên nó thành chữ chết. Sidebar mất luôn đường về danh sách.
- **Vì sao chỉ Lead dính**: đây là cặp menu duy nhất có một route **lồng dưới** route của mục khác. `/tasks` và `/config` là hai tiền tố rời; hai mục Enrollment cùng `activePath: "/enrollment"` và phân biệt bằng `activeQuery`.
- **Sửa**: mục nào khớp **cụ thể hơn** thì thắng. Trước khi coi một mục là active, kiểm xem có mục lá nào khác có `activePath` dài hơn mà cũng khớp `pathname` không; có thì mục hiện tại nhường. Quy tắc chung, không cần bôi riêng cho Lead.
- **Test hồi quy**: `src/app/(authed)/_components/sidebar-active.test.ts` — 4 test, gồm ca "đứng ở /leads/config thì Event Leads vẫn phải là link". Viết dưới dạng hàm thuần vì suite chạy môi trường node, không có DOM để render `.tsx`.
- **Kiểm chứng**: `npm run test:run` 122 files / **872 tests**; typecheck, lint, build sạch.

## 2026-09-01 — Gộp hai bộ status của Lead thành một

- **Loại**: schema + fix (bug hiển thị)
- **Vì sao**: `lead_statuses` tách theo product, nhưng cả hai bộ được seed **đúng bảy nhãn giống hệt nhau** và chưa bao giờ có gì làm chúng khác đi. Một status là một giai đoạn của cuộc gọi điện — nó không đổi vì hợp đồng phía sau là Health hay P&C.
- **Bug đi kèm**: ô chọn status trong khung ghi tương tác render **toàn bộ** `statuses` chứ không lọc theo product của lead, nên mỗi lead hiện 14 lựa chọn với hai "New", hai "Working"... Bộ lọc Status ngoài danh sách cũng phải gắn hậu tố `(P&C)` / `(Health)` để phân biệt hai dòng trùng chữ. Gộp lại là hết cả hai.
- **Migration** (mục **2b** trong `2026-08-31-lead-final.sql`): gom các nhãn trùng về dòng có `position` nhỏ nhất, trỏ lại `leads.status_id` **và** `lead_interactions.status_id`, xoá dòng thừa, rồi `drop column product`. Chỉ gom các dòng đang active — status đã archive nằm ngoài unique index từng phần và vẫn còn lead cũ trỏ vào, nên để nguyên. FK là `ON DELETE RESTRICT` nên nếu sót một tham chiếu thì lỗi nổ ngay chứ không âm thầm mồ côi.
- **Nếu admin đã đổi tên riêng một bên** (ví dụ đổi "New" của P&C thành "New PC") thì hai nhãn khác nhau, không gom — cả hai cùng tồn tại trong một danh sách. Đúng: lúc đó chúng thật sự là hai status khác nhau.
- **Đã kiểm trên PostgreSQL 16 thật**, ba kịch bản: (1) DB trắng → 9 cột verify đều `ok`; (2) DB dựng lại từ schema + rollout **cũ** rồi chạy rollout mới → 14 status còn 7, lead Health đang ở "Working" và interaction P&C đang ở "Won" đều trỏ đúng sang dòng còn lại, status đã archive vẫn nguyên; (3) chạy lại lần hai → no-op. Sau đó `lead-sample-data.sql` (có gọi RPC ghi tương tác) chạy sạch, ra 30 lead đúng status.
- **RPC cũng phải sửa**: `log_lead_interaction_atomic` có `and st.product = lead_value.product` khi kiểm status — bỏ đi, nếu không mọi lần ghi tương tác đều `LEAD_STATUS_NOT_FOUND`. Chỗ này chỉ lộ ra khi chạy sample data trên DB đã gộp, không phải từ đọc code.
- **Code**: bỏ `product` khỏi type `LeadStatus`, khỏi mọi câu `select`, khỏi `validateStatusInput`, khỏi hai truy vấn status trong route tạo lead và route overview. Config còn **một** nhóm `Status` thay vì `Status (P&C)` + `Status (Health)`.
- **Tương thích ngược**: `validateStatusInput` giờ **bỏ qua** field `product` thừa thay vì báo lỗi, để client cũ gửi kèm vẫn chạy. Test cũ khẳng định ngược lại đã được thay kèm ghi chú.
- **Cần chạy lại `supabase/rollouts/2026-08-31-lead-final.sql`**.
- **Kiểm chứng**: typecheck, lint, `npm run build`, `npm run test:run` 121 files / 868 tests — sạch.

## 2026-09-01 — Modal chi tiết Lead: bổ sung các trường bị thiếu

- **Loại**: fix (thiếu thông tin) + UI
- **Vấn đề**: modal chi tiết chỉ hiện Status, Assigned to, Attempts, Last contact, Follow-up. Số điện thoại và email bị nhồi vào một dòng phụ màu xám, và **9 trường có thật trong `LeadRow` không hiện ở đâu cả**.
- **Đã thêm — cột trái**: Phone và Email thành field có nhãn (bấm được: `tel:` / `mailto:`), và **Event** — modal trước đó không nói lead này đến từ sự kiện nào, trong khi đó là lý do tồn tại của bảng.
- **Đã thêm — rail phải**: **Product** (badge, lấy màu từ config như ngoài bảng), **Assigned by** + **Assigned at** (ai giao và giao lúc nào — module này sinh ra để quy trách nhiệm giao lead, mà trước đó modal chỉ hiện người nhận), **First contact**, **Closed** (chỉ hiện khi lead đã đóng), **Imported by** + **Imported at**, **Last edited by** + **Last edited at**.
- **Chia nhóm bằng đường kẻ**: workflow (product/status/người) — tiến trình liên hệ — lịch sử bản ghi. Mười mấy field xếp thẳng một cột thì không ai đọc.
- **Tên người thay vì email**: modal nhận `nameByEmail` từ danh sách và truyền vào `personLabel(email, nameByEmail)`. Trước đó nó gọi `personLabel(email)` không map nên luôn rơi về bản suy ra từ email, kể cả khi tài khoản đã có tên thật.
- **Kiểm chứng**: typecheck, lint, `npm run build`, `npm run test:run` 121 files / 868 tests — sạch.

## 2026-09-01 — Mọi dropdown value của Lead về chung một chỗ: Lead Table Config → Values

- **Loại**: feature + chore (dọn chỗ ở của dữ liệu cấu hình)
- **Vấn đề**: "dropdown value" của Lead nằm ở ba nơi khác nhau. Status và Interaction type có CRUD đầy đủ nhưng ở màn **Settings**, với `<input type="color">` trần. Product là dropdown nhưng **không có giá trị nào cả**. Còn tab Values của Lead Table Config thì rỗng. Một admin muốn đổi màu một badge không có cách nào đoán ra phải mở màn nào.
- **Cái gì**: tab **Values** của Lead Table Config nay có đủ 4 nhóm — `Status (P&C)`, `Status (Health)`, `Interaction type`, `Product` — dùng đúng bảng, đúng ô chọn màu và đúng luồng archive như CS/Enrollment.
- **Settings không còn editor thứ hai**: hai UI cùng ghi một bảng chính là cách hai danh sách trôi khỏi nhau. Chỗ cũ giờ là một dòng trỏ sang Lead Table Config.
- **Status giữ trường `kind`** (Open/Scheduled/Won/Lost) và **Interaction type giữ `counts_as_contact`** ngay trong bảng — chúng không phải trang trí: Won/Lost tắt engine nhắc việc, và `counts_as_contact` quyết định một lần ghi nhật ký có xoá cảnh báo "chưa liên hệ" hay không.
- **Product: màu sửa được, tập giá trị thì không**. Rollout seed hai `table_column_option` cho cột `product` ("P&C" #4c9aff, "Health" #36b37e) và ô Product trong bảng lead nay là badge lấy màu từ đó. Nhưng tập giá trị bị ghim bởi CHECK `leads.product`, nên màn Config **khoá label và không cho thêm/archive**: label chính là khoá mà ô badge join vào để tìm màu, đổi tên là badge âm thầm rơi về màu băm; thêm giá trị thứ ba thì không lead nào khớp được. Đây đúng cách Enrollment đang bảo vệ Stage/Consent.
- **Sửa kèm — cột Product hiện "—" ở mọi dòng**: `leadColumnValue` không có nhánh cho key `product` nên rơi vào `default:` đọc `custom_values.product` (không tồn tại). Nay render `P&C` / `Health`.
- **Một hàm đọc từ vựng duy nhất**: `fetchLeadVocabulary()` trong `src/lib/leads/queries.ts`. Trước đó ba nơi (trang list, route API, giờ thêm trang config) mỗi nơi tự chép danh sách cột và thứ tự sắp — đúng kiểu trôi lệch mà module này đã dính vài lần.
- **DB**: `2026-08-31-lead-final.sql` thêm mục **8b** seed hai giá trị Product (idempotent, không ghi đè lựa chọn của admin) và một cột kiểm chứng `product_values`. **Cần chạy lại file này** thì badge Product mới có màu từ config; chưa chạy thì badge vẫn hiện, dùng màu băm dự phòng.
- **Kiểm chứng**: typecheck, lint, `npm run build`, `npm run test:run` 121 files / 868 tests — tất cả sạch.

## 2026-09-01 — Lead: tìm kiếm, bộ lọc và sắp xếp theo header

- **Loại**: feature
- **Cái gì**: danh sách Event Leads nay có ô tìm kiếm, 4 bộ lọc (Assignee / Status / Product / Event) và bấm header cột để sắp xếp — cùng cách làm với Task Management.
- **Lọc và sắp xếp chạy ở client**: `fetchAllLeads` vốn đã phân trang cho tới hết, nên trình duyệt đang giữ **toàn bộ** lead. Gọi lại server chỉ để lọc một tập đã nằm trong bộ nhớ là thêm một vòng mạng cho một câu trả lời đã có sẵn. Đây cũng đúng cách `sortTasks` làm bên Task.
- **Tìm kiếm** (`matchesLeadSearch`): khớp tên, email, và số điện thoại **theo chữ số** — gõ `714-555` tìm được số lưu là `7145550123`, vì số điện thoại là thứ người ta dán vào theo đủ mọi định dạng. Gõ `unassigned` tìm được lead chưa giao. Yêu cầu tối thiểu 3 chữ số để một query chữ không vô tình quét cả bảng số.
- **`""` là sentinel "chưa giao", không phải "không lọc"**: `filterLeads` so `assignedTo !== null` chứ không dùng truthiness. Một `if (filters.assignedTo)` sẽ im lặng bỏ qua lựa chọn "Unassigned" — lỗi này đã bị test bắt trước khi lên UI. Vì `TaskSelect` là single-value nên UI dùng `"__all__"` cho "không lọc", tránh đụng sentinel đó.
- **Status có gắn hậu tố sản phẩm khi trùng tên**: status là per-product, hai sản phẩm cùng có "New". Để trần thì chọn một cái sẽ âm thầm giấu hết lead của sản phẩm kia dưới đúng một chữ. Hậu tố chỉ hiện ở chỗ va chạm thật.
- **Sắp xếp** (`sortLeads`): 12 cột. So sánh theo **chữ hiển thị** (tên người, nhãn status, tên event) chứ không theo id thô — sắp xếp mà không khớp thứ tự mắt đọc thì vô nghĩa. Ô trống luôn **xuống cuối ở cả hai chiều**, giống `sortTasks`: lý do người ta sort theo "Last contact" là để tìm lead *có* liên hệ, không phải để lật một khối trống lên đầu. Hoà thì phá hoà bằng `display_number` nên thứ tự không nhảy giữa các lần render.
- **Cột tuỳ biến không sort được**: chỉ 12 key mà `sortValue()` biết cách so mới thành nút; cột do admin thêm chứa thứ gì tuỳ họ, không có thứ tự nào để hứa.
- **Checkbox "chọn tất cả" theo danh sách đang thấy**: trước đây nó chọn `leads` (toàn bộ dữ liệu). Sau khi có lọc, "tất cả" phải là những dòng trên màn hình, nếu không một cú bấm sẽ giao cả những lead người dùng vừa lọc ra ngoài.
- **Sửa kèm — cột Product hiện "—" ở mọi dòng**: khi gộp hai màn hình, cột `product` được thêm vào cấu hình nhưng `leadColumnValue` không có nhánh nào cho nó, nên rơi vào `default:` đọc `custom_values.product` (không tồn tại). Nay render `P&C` / `Health`.
- **Kiểm chứng**: 18 test mới (`sorting.test.ts` 7, `filtering.test.ts` 11); `npm run test:run` 121 files / **868 tests**; typecheck, lint, `npm run build` sạch.

## 2026-08-31 — Gộp toàn bộ rollout Lead thành một file final
- **Loại**: chore (dọn dẹp), không đổi hành vi
- **Vì sao**: Lead Management đã tích 9 file rollout rời trong 4 ngày. Khó biết file nào đã chạy, dễ chạy sót, và thứ tự giữa chúng có ràng buộc ngầm (file 8 định nghĩa lại hàm mà file 6 tạo ra). Đó là cách sinh lỗi chứ không phải cách quản lý schema.
- **Cái gì**: một file duy nhất `supabase/rollouts/2026-08-31-lead-final.sql` mô tả **trạng thái cuối** của toàn bộ hệ Lead: bảng, index, từ vựng seed, index tên sự kiện, RPC ghi tương tác, `is_table_scope` + hai RPC ghi của table-config, ràng buộc scope, retire hai scope lead cũ, seed 14 cột của scope `lead`, permission, và màu badge. Kèm một khối kiểm chứng 8 cột, tất cả phải đọc `ok`.
- **Idempotent và hội tụ từ mọi trạng thái**: đã kiểm ba kịch bản trên PostgreSQL 16 — (1) DB chưa từng biết Lead, (2) chạy lại lần hai, (3) DB dở dang giống production: scope cũ chưa archive, từ vựng chưa màu, `event` còn là `dropdown`, hai sự kiện trùng tên. Cả ba đều ra 8 cột `ok`, và sau đó `reorder_table_columns_atomic('lead', ...)` chạy được, hai sự kiện trùng gom còn một.
- **Không còn phụ thuộc vào việc mở trang**: trước đây 14 cột của scope `lead` do `ensureTableColumns()` tạo khi ai đó vào `/leads`. Nay file SQL tự seed — một database không nên cần người mở màn hình mới trở nên đúng.
- **Đã xoá 9 file bị thay thế**, liệt kê ngay trong header của file final để còn tra được.
- **Giữ riêng**: `2026-08-27-fix-patch-task-atomic-ambiguity.sql` (nhánh `fix/...`) vì đó là lỗi của Task, không thuộc hệ Lead.
- **Kiểm chứng**: `npm run test:run` 119 files / 850 tests; typecheck + lint sạch; `schema.sql` nạp 0 lỗi.

## 2026-08-31 — "No leads match the current filters" sau khi gộp màn hình
- **Loại**: fix (bug)
- **Cái gì**: `buildLeadListFilter` dùng `toLeadProduct(params.product)`. Helper đó **rơi về `"pc"`** cho mọi giá trị không nhận diện được — đúng cho một URL có nêu product, nhưng sai ở đây, nơi "không nêu product" nghĩa là "cho xem hết". Sau khi gộp thành một màn, trang không truyền product nữa → lọc thành P&C → 30 lead pilot đều là Health → danh sách rỗng.
- **Sửa**: `filter.product` thành `LeadProduct | null`, dùng `isLeadProduct` (không có fallback) thay `toLeadProduct`, và `.eq("product", ...)` chỉ áp khi có giá trị. Truy vấn status kết thúc cũng bỏ lọc theo product vì danh sách giờ trộn cả hai.
- **Test hồi quy**: không truyền product / truyền chuỗi rỗng / truyền giá trị lạ đều phải cho `null`. Test cũ khẳng định ngược lại (`"banana"` → `"pc"`) đã được thay, kèm ghi chú vì sao nó bị thay.
- **Dữ liệu không mất**: 30 lead vẫn nguyên trong DB, không cái nào archived. Đây thuần là lỗi lọc.
- **Kiểm chứng**: `npm run test:run` 119 files / **850 tests**; typecheck + lint sạch.

## 2026-08-31 — Gộp Health Leads + P&C Leads thành một màn Event Leads
- **Loại**: feature
- **Cái gì**: hai màn hình tách theo sản phẩm nay là **một danh sách Event Leads** với **cột Product** dạng badge. Sidebar còn một mục. `?product=` trở thành **bộ lọc** người dùng bỏ được, không còn là hai màn riêng.
- **Dữ liệu không phải di trú**: `leads` vốn luôn là một bảng có cột `product` — chỉ giao diện và scope config bị tách. Đúng phương án đề xuất ban đầu ngày 27/08, khi đó chọn tách; nay gộp lại.
- **Hai scope `lead_pc`/`lead_health` gộp thành `lead`.** Cấu hình cột cũ được **archive chứ không xoá** — đó là dấu vết cách hai màn từng được cấu hình, và không màn nào đọc cột đã archive. `custom_values` độc lập với scope nên giá trị nhập dưới `lead_pc` vẫn đọc lại được dưới scope mới. Ràng buộc CHECK giữ lại giá trị cũ để các dòng đã archive còn hợp lệ; chỉ ứng dụng và `is_table_scope` ngừng chấp nhận chúng.
- **Status vẫn tách theo product** — luồng P&C và Health khác nhau thật. Client chọn đúng danh sách theo product của từng lead.
- **Màu Product cố định, không cấu hình được**: product là dữ kiện hệ thống chứ không phải từ vựng do admin soạn, nên hai giá trị phải trông giống nhau ở mọi cài đặt.
- **Sửa kèm hai chỗ dễ lệch**: hai mảng scope chép tay trong `queries.ts` nay lấy thẳng từ `TABLE_SCOPES` — đó chính là cách `lead_pc`/`lead_health` từng lệch khỏi nguồn gốc. Và khôi phục cột `interactionHistory` mà em vô tình xoá khi gộp.
- **Kiểm chứng**: rollout chạy trên PostgreSQL 16 — 0 cột hoạt động còn trên scope cũ, `is_table_scope('lead')` đúng, hai scope cũ bị từ chối, **đổi thứ tự cột trên scope `lead` chạy được**, chạy lần hai 0 lỗi, `schema.sql` nạp 0 lỗi. `npm run test:run` 119 files / 848 tests.

## 2026-08-31 — Lịch sử tương tác: mỗi loại một badge màu
- **Loại**: fix (UI)
- **Cái gì**: dòng lịch sử trước đây là chữ thuần `[Call] · No answer · email · 2h ago`. Nay loại tương tác và kết quả đều là **badge chữ nhật có nền màu**, lấy màu qua `taskCategoryBadgePalette` — cùng bảng màu và cùng công thức chọn màu chữ dễ đọc mà category của Task đang dùng. Người thực hiện hiện tên thay vì email thô.
- **Màu đặt có chủ đích, không để hash ngẫu nhiên**: cả hai bảng từ vựng vốn seed `color = NULL`, khiến badge rơi vào nhánh dự phòng băm từ uuid — ổn định nhưng tuỳ tiện, hai loại có thể trùng màu và `Note` có khi trông gấp gáp hơn `Call`. Rollout gán: Call xanh dương, Text xanh lá, Email tím, **Note xám** — xám có lý do: đây là loại duy nhất không tính là đã liên hệ, nên không nên trông giống việc đã đẩy lead tiến lên.
- **Không ghi đè lựa chọn của admin**: rollout chỉ điền vào ô còn `NULL`. Đã kiểm bằng cách đặt sẵn `#123456` cho một status rồi chạy — giá trị đó giữ nguyên.
- **Kiểm chứng**: `npm run test:run` 119 files / **849 tests**; typecheck + lint sạch.

## 2026-08-31 — "Invalid column order": hai RPC vẫn chốt cứng 3 scope cũ
- **Loại**: fix (bug)
- **Cái gì**: đổi vị trí cột ở Lead Table Configuration luôn báo `Invalid column order`. Nguyên nhân: `reorder_table_columns_atomic` mở đầu bằng `if p_scope not in ('cs','aca','medicare') then raise COLUMN_ORDER_INVALID`. Thứ tự cột hoàn toàn hợp lệ — **scope mới bị từ chối**, nhưng thông báo lại nói về thứ tự nên rất khó lần ra.
- **Cùng bệnh ở `table_config_write_context`** (`WRITE_CONTEXT_SCOPE_INVALID`). Hàm này gác luồng ghi của tasks và enrollment nên chưa ảnh hưởng lead, nhưng là cùng cái bẫy nên sửa luôn.
- **Sửa tận gốc**: thêm `is_table_scope(text)` — **một** danh sách scope duy nhất, cả hai RPC gọi vào đó. Thêm scope lần sau chỉ sửa một chỗ, thay vì phải lùng mọi hàm tình cờ có tự kiểm tra scope. Đây là lần thứ hai cùng loại lỗi: lần trước là ba ràng buộc CHECK, lần này là hai RPC.
- **Kiểm chứng**: dựng PostgreSQL 16, nạp schema **cũ**, đổi thứ tự cột scope `lead_pc` → tái hiện đúng `COLUMN_ORDER_INVALID`; chạy rollout → đổi được, vị trí thật sự hoán đổi; chạy lần hai 0 lỗi; `schema.sql` nạp 0 lỗi. `npm run test:run` 119 files / 847 tests.

## 2026-08-31 — Ô ghi tương tác bị khoá nói rõ lý do thay vì trông như hỏng
- **Loại**: fix (UX)
- **Cái gì**: khi người xem không phải người đang giữ lead, `InteractionLog` trước đây vẫn vẽ đủ form nhưng `disabled` cả hai dropdown, kèm một dòng chữ xám nhỏ ở góc. Nhìn y hệt màn hình hỏng — và đã bị báo là hỏng. Nay thay hẳn form bằng câu giải thích: ai đang giữ lead, và làm gì tiếp (manager chuyển tay từ danh sách Leads; hoặc lead chưa giao thì giao trước).
- **Luật không đổi**: chỉ người đang giữ lead mới ghi được tương tác. Nhật ký là lời khai của người đã gọi; nó nuôi `contact_attempt_count` và mọi đồng hồ cảnh báo, nên người khác ghi hộ sẽ làm sai căn cứ đánh giá.
- **Kiểm chứng**: `npm run test:run` 119 files / 847 tests; typecheck + lint sạch.

## 2026-08-31 — Đồng bộ giao diện Lead với Task Management
- **Loại**: fix (UI)
- **Cái gì**:
  - **Modal chi tiết lead dùng đúng khung của `TaskDetailDrawer`**: hộp thoại giữa màn hình (`max-w-4xl`, `max-h-[760px]`), hai cột `[minmax(0,1fr)_280px]` — nội dung bên trái, thông tin phụ ở rail phải nền `#f7f8fa` — thay cho panel trượt phải `max-w-2xl` trước đó. Mỗi cột tự cuộn trên màn rộng, đúng lý do Task làm vậy: giữ ô soạn tương tác luôn đứng đáy dù lịch sử dài bao nhiêu. Nhấp nền để đóng, `role="dialog"`, `aria-modal`.
  - **Người phụ trách hiện avatar chữ cái + tên** (`Initials` dùng chung của board Task, màu nền băm từ email nên mỗi người một màu cố định) thay vì email thô. Áp cho bảng Leads, modal chi tiết và bảng Agent trong Overview.
  - **Status là badge có màu nền**, lấy màu qua `taskCategoryBadgePalette` — cùng bảng màu và cùng công thức chọn màu chữ dễ đọc mà category của Task đang dùng. Màu do admin đặt trong `lead_statuses.color`.
  - **Key đổi từ `#1` thành `LD1`**, có helper `leadDisplayKey` riêng, đặt cạnh `taskDisplayKey` (`CS-123`) và `enrollmentDisplayKey` (`ACA-123`). Lưu ý: không có dấu gạch nối, theo đúng dạng đã yêu cầu.
- **Kiểm chứng**: `npm run test:run` 119 files / **847 tests**; typecheck + lint sạch.

## 2026-08-31 — Event gõ tự do (tự tạo sự kiện), Status khoá ở New khi tạo lead
- **Loại**: feature, fix
- **Cái gì**:
  - **Event thành ô gõ tự do, hệ thống tự tìm hoặc tạo sự kiện.** Trước đây phải tạo sự kiện trước rồi mới chọn từ danh sách. Nay gõ tên: trùng tên (không phân biệt hoa thường và khoảng trắng thừa) thì khớp vào sự kiện cũ, tên mới thì tự tạo. Ô nhập có `datalist` gợi ý các sự kiện đã có.
  - **`leads.event_id` vẫn là khoá ngoại.** Đó là thứ giữ cho báo cáo theo sự kiện ở Overview còn đúng: lead nhóm theo *một dòng*, không theo chuỗi chữ đã gõ. Nếu để text thuần thì "Health Fair" và "health fair " thành hai sự kiện khác nhau trong báo cáo.
  - **Index duy nhất `lead_events (lower(btrim(name)))`** — đây là thứ làm "tìm-hoặc-tạo" an toàn. Thiếu nó, hai người đặt tên cùng lúc sẽ tạo hai dòng và báo cáo tách một sự kiện làm đôi. Rollout gom luôn các bản trùng có sẵn về dòng sớm nhất rồi mới tạo index.
  - **Cột `event` trả về kiểu `text`**, huỷ bỏ `2026-08-31-lead-event-column-type.sql` (từng đổi sang `dropdown`). Giờ người dùng thật sự gõ vào đó nên `text` mới đúng.
  - **Status khoá ở "New" khi tạo lead**, không cho chọn. Chọn theo `kind === "open"` đầu tiên theo position chứ không theo nhãn "New", vì admin đổi tên được. Cùng nguyên tắc sếp đã chốt cho Enrollment ("stage cố định khi tạo, đổi thì sau"). Lý do: status phải dịch chuyển khi có người ghi nhận tương tác — cho phép đặt "Won" ngay lúc tạo sẽ sinh ra lead đã đóng mà không có cuộc gọi nào phía sau, làm hỏng cả bộ đếm lẫn đồng hồ cảnh báo.
- **Kiểm chứng**: rollout chạy trên PostgreSQL 16 — `schema.sql` nạp 0 lỗi, cột về `text`, index tạo được, **lead trỏ vào bản trùng được gom đúng về sự kiện gốc**, chạy lần hai 0 lỗi. `npm run test:run` 118 files / **845 tests**; typecheck + lint sạch.

## 2026-08-31 — Assign to thành dropdown agent, Event khai đúng kiểu
- **Loại**: fix
- **Cái gì**:
  - **Modal tạo lead: "Assign to" từ ô nhập email tự do thành dropdown danh sách agent**, giống cách Task Management chọn người. Danh sách lấy từ `fetchLeadAssignees()` (tài khoản đang hoạt động có `lead.work`/`lead.manage`) và chỉ nạp cho manager. Trước đó thanh giao lead hàng loạt đã là dropdown, nhưng modal tạo thì vẫn là `<input type="email">` — hai chỗ làm cùng một việc theo hai kiểu.
  - **Cột Event khai `text` nhưng render `<select>`.** `leads.event_id` là khoá ngoại tới `lead_events` nên bắt buộc chọn từ danh sách, không gõ tay được — khai `text` khiến Config Table nói sai về bản chất trường đó. Đổi thành `dropdown`, đúng tiền lệ của Enrollment: `stage`, `carrier`, `platform` đều khai `dropdown` dù lựa chọn đến từ `enrollment_options` chứ không phải `table_column_option`.
- **Audit 12 cột lead**: đã soát kiểu khai báo với control thật sự render. `event` là chỗ lệch duy nhất; `assignee` khai `person` và giờ đã là dropdown người, `status` khai `dropdown` render select, các cột `date`/`number` đều chỉ hiển thị.
- **Rollout `2026-08-31-lead-event-column-type.sql`**: `ensureTableColumns()` không ghi đè cột đã tồn tại, nên sửa mặc định trong code không đổi được cột đang chạy.
- **Kiểm chứng**: rollout chạy trên PostgreSQL 16 — `UPDATE 2`, cả hai scope thành `dropdown`, chạy lần hai 0 lỗi. `npm run test:run` 118 files / 842 tests; typecheck + lint sạch.

## 2026-08-31 — Thêm Secondary Phone và bật "In detail" cho cột lead
- **Loại**: feature, fix
- **Cái gì**:
  - **Secondary Phone** thành cột mặc định của cả `lead_pc` và `lead_health`. Cố ý để `is_system = false`: giá trị nằm trong `leads.custom_values` như mọi cột admin tự thêm, admin đổi tên hay archive được, và **modal tạo lead chỉ hiển thị cột không phải hệ thống** (`LeadAddDialog.tsx:117`). Khoá phải là `secondary_phone` — đúng `slugifyColumnKey("Secondary Phone")` — vì đó là khoá importer ghi và mọi màn hình đọc lại.
  - **`col()` nhận thêm tham số `showInDetail`.** Trước đó nó chốt cứng `show_in_detail: false` cho mọi cột của mọi scope, nên toàn bộ cột lead ra đời với cờ tắt. Nay 7 cột có ý nghĩa trong ô chi tiết (name, phone, email, assignee, status, followUp, event) mặc định bật.
  - **Drawer chi tiết lead giờ mới thật sự đọc cờ đó.** Trước đây nó không nhận prop `columns` nên `show_in_detail` là cờ vô nghĩa với lead — bật hay tắt cũng không đổi gì. Nay nhận `columns` + `columnOptions` và render các cột không phải hệ thống có cờ bật, dùng chung cách đọc `custom_values` với bảng danh sách.
  - **Rollout `2026-08-31-lead-detail-columns.sql`**: `ensureTableColumns()` chỉ **chèn** cột thiếu, không ghi đè cờ của cột đã tồn tại — nên 11 cột lead đã tạo trước đó sẽ mãi ở `false` nếu chỉ sửa mặc định trong code.
- **Kiểm chứng**: rollout chạy trên PostgreSQL 16 — cập nhật đúng 7 cột, chèn `secondary_phone` cho cả hai scope, chạy lần hai 0 lỗi. `npm run test:run` 118 files / 842 tests; typecheck + lint sạch.

## 2026-08-31 — Tách màn cấu hình bảng Lead ra riêng, sắp lại sidebar
- **Loại**: fix, feature
- **Cái gì**:
  - **Trang riêng `/leads/config`**. `ConfigClient` nhận thêm ba prop: `title`, `scopes`, `tabs`. `/config` giữ `cs`/`aca`/`medicare` và cả bốn tab; `/leads/config` chỉ có `lead_pc`/`lead_health` và hai tab Columns + Dropdown Values — lead không có Category, Assistant Membership hay SLA Times. Yêu cầu quyền `lead.manage`, không phải `task.manage`.
  - **Sửa luôn lỗi khoá chéo**: `columnsReady` trước đây quét **mọi** scope trong hệ thống, nên một scope mới chưa được tạo dữ liệu sẽ khoá ô soạn cột của **tất cả** scope khác. Đúng cái đã xảy ra: thêm scope Lead làm màn Health Table Configuration hiện "Table columns are using a migration fallback. Editing is disabled". Nay mỗi trang chỉ xét scope của chính nó.
  - **Sidebar theo thứ tự**: Task Management → Lead Management → Account Management. Nhóm "Management" đổi tên thành "Account Management". Thêm mục "Lead Table Configuration" vào nhóm Lead.
  - `emptyEnrollmentOptionData()` chuyển từ trong `/config/page.tsx` ra `config/empty-option-data.ts` để hai trang dùng chung thay vì chép lại.
- **Kiểm chứng**: `npm run test:run` 118 files / 842 tests; typecheck + lint sạch.

## 2026-08-31 — Import lead lưu cột phụ theo đúng khoá của Config Table
- **Loại**: fix (correctness)
- **Cái gì**: `parseLeadRows` lưu các cột Excel không được map vào `custom_values` theo **nguyên văn header** (`"Secondary Phone"`), trong khi cột do Config Table tạo luôn có khoá đã chuẩn hoá (`secondary_phone`) và mọi màn hình đọc `custom_values[column.key]`. Hệ quả: giá trị import vào nằm trong DB nhưng bảng hiện `—`. Nay dùng chung `slugifyColumnKey` với Config Table.
- **Vì sao gặp**: cần thêm trường "Secondary Phone". Không cần code cho bản thân trường đó — Config Table đã hỗ trợ scope `lead_pc`/`lead_health` nên admin tự thêm cột được. Nhưng nếu không sửa chỗ này thì cột thêm xong vẫn trống sau khi import.
- **Kiểm chứng**: `npm run test:run` 118 files / **842 tests** (thêm 2 test: header "Secondary Phone" phải thành `secondary_phone`, và cột đã map không được lọt vào custom_values); typecheck + lint sạch.

## 2026-08-31 — Chọn agent bằng dropdown thay vì gõ email, và hiện tên thay vì email
- **Loại**: fix (UX, data-integrity)
- **Cái gì**: thanh giao lead hàng loạt trước đây là ô nhập chữ tự do "Agent email to assign". Nay là dropdown có tìm kiếm (`TaskSelect`), nạp từ `fetchLeadAssignees()` — tài khoản đang hoạt động có `lead.work` hoặc `lead.manage`, đúng cách `fetchTaskAssignees()` bên Task lấy danh sách.
- **Vì sao**: server vốn đã chặn email không hợp lệ (`getUserAccessByEmail` + `isActive` + `isWorker`), nên gõ sai không mất lead — nhưng manager phải nhớ chính xác địa chỉ của ~50 agent rồi mới biết mình gõ sai. Dropdown làm sai sót đó không xảy ra được ngay từ đầu.
- **Chỉ manager mới nạp danh sách**: `page.tsx` gọi `fetchLeadAssignees()` có điều kiện `actor.isManager`. Agent không có nút giao lead nên nạp về là một truy vấn không dùng tới.
- **Không thêm mục "Unassigned" vào dropdown**: thanh công cụ đã có nút Unassign riêng; hai đường cho cùng một hành động khiến người dùng phân vân chúng có khác nhau không.
- **Hiện tên người, không hiện email thô**: cột Assignee trong bảng Leads và cột Agent trong Overview nay dùng `personLabel`, đúng quy ước đang áp dụng ở task board.
- **Kiểm chứng**: `npm run test:run` 118 files / 840 tests; typecheck + lint sạch.

## 2026-08-28 — Thiếu rollout nới ràng buộc scope cho table-config
- **Loại**: fix (bug production)
- **Cái gì**: `TABLE_SCOPES` trong `lib/table-config/types.ts` được thêm `lead_pc` và `lead_health`, nhưng **không rollout nào** nới ràng buộc CHECK tương ứng dưới DB. Lần đầu mở `/leads` là chết ngay ở `ensureTableColumns()`: `new row for relation "table_column" violates check constraint "table_column_scope_check"`.
- **Ba bảng cùng mang enum đó**: `table_column`, `user_table_layout`, `import_request`. Nới mỗi `table_column` thì lỗi chỉ dời sang màn hình nào ghi layout hoặc import request tiếp theo, nên sửa cả ba cùng lúc.
- **Kiểm chứng**: dựng PostgreSQL 16, nạp schema **cũ**, chèn `lead_pc` → tái hiện đúng nguyên văn lỗi; chạy rollout → chèn được; chạy rollout lần hai → 0 lỗi (idempotent).
- **Bài học**: đợt đối chiếu code với Supabase trước đó chỉ kiểm bảng, cột và RPC — **không kiểm ràng buộc CHECK**. Thêm enum ở TypeScript mà quên DB là loại lỗi typecheck không bắt được.

## 2026-08-28 — Sửa 2 lỗi và 1 bẫy trong Lead Management sau code review
- **Loại**: fix (correctness, reliability)
- **Cái gì**:
  - **Cờ "quá hẹn gọi lại" không bao giờ tắt** (`lib/leads/alerts.ts`): cờ chỉ so `next_follow_up_at < now`, trong khi RPC chỉ xoá trường đó khi lead đóng hoặc khi hẹn một giờ mới. Hệ quả: agent hứa gọi 3pm, gọi đúng hẹn, khách không bắt máy → **cờ đỏ sáng vĩnh viễn**, chỉ thoát được nếu hẹn lại hoặc đóng lead. Nay chỉ báo đỏ khi chưa có liên hệ nào **sau** giờ đã hẹn. Kiểm chứng bằng cách dựng PostgreSQL 16 và chạy đúng kịch bản đó.
  - **Overview tải toàn bộ lead không giới hạn** (`api/leads/overview/route.ts`): không `limit`, không `count`. PostgREST có trần số dòng và cắt bớt **không báo lỗi**, nên dashboard sẽ âm thầm báo thiếu — manager quyết định chuyển lead dựa trên con số đó. Nay đọc theo trang 1.000 dòng tới trần 20.000, trả cờ `truncated`, và UI hiện băng đỏ khi chạm trần. Đồng thời bỏ `custom_values` khỏi truy vấn tổng hợp (jsonb tuỳ ý × mọi lead chỉ để đếm cờ).
  - **Alias `lead` trùng tên OUT param `lead`** trong `log_lead_interaction_atomic`: chạy được chỉ vì OUT param là `jsonb` nên không phải composite. Đổi alias thành `l`. Repo vừa mất một ngày vì SQLSTATE 42702 do biến trùng tên cột (`patch_task_atomic`, 08/08) — không để lại cùng cái bẫy.
- **Không phải lỗi**: review ban đầu của em nghi route assign không kiểm email agent. **Sai** — `api/leads/assign/route.ts` đã kiểm bằng `getUserAccessByEmail` + `isActive` + `isWorker`. Chỉ còn điểm về trải nghiệm: ô nhập là chữ tự do thay vì danh sách chọn.
- **Kiểm chứng**: `npm run test:run` 117 files / **836 tests** (trước đó 834, thêm 2 test hồi quy cho cờ quá hẹn); typecheck + lint sạch. RPC nạp lại trên PostgreSQL 16 và chạy đúng: bộ đếm tăng, idempotency `t` rồi `f`.

## 2026-08-28 — Lead management: workflow hardening and complete module
- **Loại**: feature, security, data-integrity, reliability
- **Cái gì**: Hoàn thiện module Leads với RPC atomic ghi interaction và cập nhật counters/idempotency, quyền `lead.manage`/`lead.work`/`lead.export`, phân trang ghim ownership ở server, realtime và polling chỉ khi tab visible, import Excel có giới hạn/dedupe, giao lead có lịch sử, Overview/cờ theo ngưỡng product, và admin vocabulary có soft-archive. Bật RLS fail-closed cho cả 7 bảng Lead; RPC chỉ cho `service_role`, status interaction phải cùng product với lead. Alert filter của Overview chạy ở server và validation không còn nuốt UUID/date sai thành `null`.
- **Vì sao**: Lead là dữ liệu khách hàng và workflow counters phải nhất quán khi retry hoặc nhiều tab; bộ lọc manager phải trả đúng tập dữ liệu lớn mà không phụ thuộc vào lọc client; cấu hình admin không được vô tình phá engine cảnh báo hoặc mở đường truy cập trực tiếp qua Supabase.
- **Kiểm chứng**: `npm run typecheck`, `npm run lint`, `npm run test:run` (**834 tests / 117 files**), `npm run build`; PostgreSQL sạch reload `supabase/schema.sql`, xác nhận 7 bảng có RLS, `service_role` gọi được RPC, `anon` bị từ chối, idempotency và cross-product status đều pass.

## 2026-08-28 — Lead management: navigation, alert settings, and manager overview
- **Loại**: feature, workflow, RBAC
- **Cái gì**: Thêm mục Health/P&C Leads theo quyền `lead.work`/`lead.manage`; manager có thể chỉnh ngưỡng chưa liên hệ, stale và số lần thử trong Settings. Cờ cảnh báo và Overview dùng các ngưỡng theo product.
- **Vì sao**: Manager cần điều chỉnh nhịp follow-up theo thực tế từng sản phẩm mà không sửa SQL, còn agent chỉ cần thấy đúng queue Leads của mình.
- **Kiểm chứng**: `npm run typecheck`, `npm run lint`; route chặn PATCH settings nếu không có `lead.manage` và từ chối mọi ngưỡng không phải số nguyên dương.

## 2026-08-26 — Enrollment tạo mới không tự gán Caller
- **Loại**: fix, data-integrity
- **Cái gì**: Form tạo Enrollment khởi tạo `caller_email` rỗng cho cả ACA và Medicare. Caller chỉ được lưu khi người dùng chủ động chọn; mặc định hiển thị `Unassigned`.
- **Vì sao**: Trước đây ACA tự lấy tài khoản đang đăng nhập làm Caller, khiến người tạo record bị gán ownership ngoài ý muốn và làm sai các filter/quy tắc scope theo Caller.
- **Ảnh hưởng**: Không đổi `created_by_email` — hệ thống vẫn ghi nhận đúng người tạo. Không ảnh hưởng record hiện hữu hoặc Medicare vì Medicare vốn đã gửi Caller rỗng.

## 2026-08-26 — Review nhánh `feat/comment-system-review` trước khi merge
- **Loại**: fix (blocker, correctness, perf)
- **Cái gì**:
  - **[Blocker] `enrollment_attachments.deleted_at` không tồn tại.** Commit `a1418b7` thêm `.is("deleted_at", null)` vào 3 query enrollment (2 trong `detail.ts`, 1 ở GET `attachments/route.ts`). Bảng này **không có** cột đó — chỉ `task_attachments` có (`schema.sql:2150`). PostgREST trả 42703 → `loadEnrollmentComments` throw → **toàn bộ enrollment detail 500**. Đã revert cả 3, và thêm ghi chú tại chỗ giải thích vì sao Enrollment không có soft-delete file (`delete_enrollment_comment_atomic` xoá cứng) để không ai thêm lại.
  - **Bỏ `shouldAcceptMutationSource`** (`TaskBoardClient.tsx`): dedupe realtime theo `sourceId` trong cửa sổ 2.5s. Nhưng `sourceId` sinh **một lần mỗi tab** (`useState` initializer), tức nó định danh **tab** chứ không phải **mutation**. Hệ quả: một peer đổi hai thứ cách nhau <2.5s thì tab khác **mất hẳn** thay đổi thứ hai cho tới heartbeat 60s. Coalescing đã có sẵn ở `scheduleTaskReconcile` (debounce 300ms) và `canRefreshTaskData` (throttle 5s) — hai cơ chế đó **hoãn** chứ không **mất**.
  - **Trả lại critical path tối ưu cho comment** (`lib/tasks/detail.ts` + `lib/enrollment/detail.ts`): gộp display-names vào cùng `Promise.all` với fetch attachment rows nghe có vẻ song song hơn, nhưng chỉ rút ngắn nhánh vốn không nằm trên critical path. `max(t_names, t_rows) + t_sign` **luôn ≥** `max(t_names, t_rows + t_sign)`. Nay await rows trước, rồi cho names chồng lên signing. Áp cho **cả hai** module (trước đó CS cũng đang ở dạng kém hơn).
  - **Dọn code mồ côi**: xoá `lib/enrollment/comments.ts` (`resolveEnrollmentParentUpdatedAt`) và test của nó — không còn caller sau khi route comment bỏ `fetchEnrollmentRecordById`.
  - **`readTaskMutationSourceId` gọi 1 lần, hoisted khỏi `after()`** (`tasks comments/route.ts`): trước gọi 2 lần và gọi bên trong callback deferred, tức phụ thuộc `Request` sau khi response đã gửi. Khớp cách `reactions/route.ts` đang làm.
  - **Ghi lại invariant idempotency** ở đúng nơi thi hành (`CommentThread.tsx` `post()`): comment giải thích bị xoá cùng code trong `discardOptimistic`, nhưng luật vẫn sống nhờ so `intentKey`. Retry cùng draft giữ `client_request_id` để server replay; draft khác phải lấy id mới, nếu không replay sẽ trả comment cũ và **nuốt mất text mới**.
- **Không sửa (có chủ ý)**: field `warnings` giờ luôn `[]` ở 7 route và **không client nào đọc**. Bỏ hẳn khỏi contract sẽ chạm 7 file route ngay trước lúc merge, mà vẫn phải giữ field ở các route trả warning thật (assignees) → tạo bất nhất giữa các route. Để lại thành việc dọn riêng sau merge.
- **Kiểm chứng**: `npm run test:run` 108 files / **780 tests** pass (783 trước đó, giảm 3 do xoá `comments.test.ts` của helper mồ côi), `npm run typecheck`, `npm run lint` đều sạch.

## 2026-08-25 — Hardening comment realtime, attachment consistency và refresh dedupe
- **Loại**: fix, performance, reliability, live-sync
- **Cái gì**:
  - Task và Enrollment drawer giữ subscription reaction ở cấp drawer, nên reaction vẫn được nhận dù người dùng đang ở tab Activity/Overdue hoặc chưa mở tab Comments; CommentThread hydrate lại reaction bằng endpoint canonical khi nhận event.
  - Enrollment reload trả trạng thái thành công/thất bại rõ ràng. Comment optimistic không bị xoá nhầm khi request refresh lỗi; edit comment cũng báo đúng trạng thái thay vì coi lỗi refresh là đã xong.
  - Enrollment attachment loại bỏ filter `deleted_at` không tồn tại trên bảng attachment; cập nhật activity của record trước khi trả response để lần reload ngay sau upload không đọc snapshot cũ.
  - Upload nhiều file trong comment chạy tối đa 3 worker song song cho cả CS và Enrollment, thay vì chờ từng file tuần tự.
  - Task Board dedupe các invalidation cùng `sourceId`, tránh một mutation làm full refetch hai lần khi vừa đi qua DOM event vừa đi qua Supabase broadcast.
  - Plain comment của CS dùng allow-list thành viên task khi gửi notification, không còn coi mọi participant/reporter/agent là người nhận actionable mặc định.
  - Xoá mềm Enrollment comment dọn luôn reaction liên quan; thêm forward migration cho database đã chạy production.
- **Vì sao**: Hai agent review phát hiện reaction realtime bị phụ thuộc vào lifecycle của tab Comments, optimistic comment có thể biến mất sau một lần reload lỗi, upload file chậm vì tuần tự, và attachment Enrollment tham chiếu cột không tồn tại. Các lỗi này ảnh hưởng đồng thời tới CS và Enrollment hoặc làm hai flow hiển thị khác nhau.
- **Database rollout**: Apply `supabase/rollouts/2026-08-25-comment-review-fixes.sql` trên Supabase production để cập nhật RPC xoá comment hiện hữu; schema source và rollout cũ cũng đã được đồng bộ.
- **Kiểm chứng**: `npm run test:run` 109 files / 783 tests, `npm run typecheck`, `npm run lint`, `git diff --check` đều pass.

## 2026-08-23 — Đồng bộ flow tải dữ liệu giữa Enrollment và CS
- **Loại**: fix, performance, live-sync
- **Cái gì**: Enroll khởi động truy vấn scope cùng lúc với records, people, options, columns và agents thay vì chờ scope xong mới tải phần còn lại. Client list dùng single-flight refetch: nếu realtime, focus hoặc polling cùng kích hoạt trong lúc request đang chạy thì chỉ giữ một lượt refresh bù ở cuối; snapshot đang hiển thị không bị thay bằng trạng thái loading/rỗng.
- **Vì sao**: Enrollment list còn hydrate comment/attachment metadata nên mỗi request nặng hơn task list. Nhiều request chồng nhau làm Enroll hiện dữ liệu trễ, có thể nhảy giữa các snapshot và khác cảm giác tải của CS. Flow mới giữ dữ liệu cũ trong lúc tải và gộp trigger, khớp cơ chế stale-while-revalidate của CS.
- **Ảnh hưởng**: Không đổi quyền, filter hay dữ liệu trả về; chỉ giảm request trùng và rút ngắn thời gian chờ lần tải đầu. Khi có thay đổi trong lúc mutation đang chạy, guard cũ vẫn defer/retry để không ghi đè dữ liệu mới.
- **Kiểm chứng**: `npm run test:run` 108 files / 777 tests, `npm run typecheck`, `npm run lint`, `git diff --check` đều pass.

## 2026-08-23 — Chặn request metadata và overview query quá lớn cho Enrollment và CS
- **Loại**: fix, performance, test tooling
- **Cái gì**: `fetchEnrollmentRecords()` chia batch 50 cho comments/attachments; `fetchTaskListMetadata()` của CS cũng chia batch 50 cho RPC metadata, trong khi fallback CS vốn đã chia batch. Các overview Enrollment cũng chia `record_id` thành batch 50 khi đọc stage cycles (ACA/MED dùng chung code, generic overview dùng cùng giới hạn). ACA/MED overview dùng một lượt đọc stage cycles để tính cả wait-time và owner metrics, bỏ `count: exact` ở các trang overview, và chạy các batch song song. Client giữ snapshot gần nhất theo program/date range để lần quay lại Overview hiển thị ngay rồi refresh nền. Các batch vẫn gộp kết quả trước khi trả dữ liệu; thêm regression test cho helper Enrollment, payload RPC CS và helper overview.
- **Vì sao**: Với 500 ACA records, query list vẫn trả đủ, nhưng overview trước đây đưa 500 UUID vào một `.in("record_id", ...)` request cho stage cycles. URL/payload quá lớn làm `fetch` thất bại sau khoảng 9.5 giây và route trả 500. Sau khi chia batch, việc đọc stage cycles vẫn bị chậm vì cùng dữ liệu bị query hai lần và mỗi trang yêu cầu đếm chính xác; gộp còn một lần đọc, bỏ count thừa và chạy batch song song. Cache phía client giúp không phải chờ lại khi chuyển List/Overview hoặc quay lại cùng cohort. CS không tái hiện đúng lỗi request lớn vì phần task overview đã giới hạn batch assignee task ID ở 50; vẫn giữ giới hạn đồng nhất để các luồng không tái phát khi dữ liệu phình to.
- **Tool test**: Thêm `scripts/seed-enrollment-performance-samples.mjs` và `scripts/benchmark-enrollment-list.mjs`. Seed 500 dòng ACA có marker `[Perf sample enrollment]`, phân bổ trên 17 agent, thêm activity/stage cycle tối thiểu; ghi chỉ khi có `SEED_PERF_ALLOW=1`, cleanup chỉ xóa đúng marker. Benchmark đo queue đầy đủ hoặc scope agent, không ghi dữ liệu.
- **Đo được**: 503 dòng ACA, list-only p50 khoảng 373ms; hydration chia batch 50 chạy thành công khoảng 639ms ở lần đo đơn. HIGH-03 chưa cần pagination ngay vì chưa chạm truncation; HIGH-04 hiện scope agent đo được 1 agent và filter khoảng 220 bytes, chưa đủ bằng chứng để dựng visibility RPC.
- **Lệnh**: `npm run seed:enrollment-perf -- --count=500 --program=aca --dry-run`; ghi thật cần `SEED_PERF_ALLOW=1`; dọn bằng `SEED_PERF_ALLOW=1 npm run seed:enrollment-perf -- --cleanup`; benchmark `npm run benchmark:enrollment-list -- --program=aca --all`.

## 2026-08-23 — Sửa các finding correctness/security từ code review 23/08
- **Loại**: fix (security, correctness, perf)
- **Cái gì**:
  - **`seeAll` vào resolver chung** (`access.ts`): luật "plain-CS thấy toàn bộ company queue" trước đây sống ở `actorSeesAllTasks()` và bị chép lại lần hai trong `fetchTasksForActor()`, nên mỗi route đọc task phải tự nhớ OR nó vào. Comments/detail nhớ; **direct GET `/api/tasks/:id` và search thì quên**. Nay thành flag `seesAllTasks` trong `canViewTask`, và cả hai chỗ quên đã truyền vào. Flag chỉ mở **quyền đọc** — các helper mutation vẫn đọc flag riêng của chúng, có test chốt điều này.
  - **Membership fail-closed** (`membership.ts`): `fetchAssistantAgentsForCs` trả `[]` khi query lỗi, trong khi caller dùng mảng rỗng làm **bằng chứng** user là plain CS → một assistant có thể được cấp toàn bộ queue. Nay throw. Sibling `fetchSelectedAgentEmails` vốn đã throw nên sự cố DB toàn phần luôn fail-closed; lỗ hổng chỉ mở khi riêng `agent_members` lỗi (schema-cache miss, timeout, đổi RLS).
  - **Quyền assign** (`assign/route.ts`): route gác bằng `isTaskViewAdmin` — một phép thử **role**, không kiểm `task.manage`. RPC `assign_unassigned_task` là security-definer và không tự xác thực `p_actor_email`, nên route là hàng rào duy nhất. Nay dùng `buildTaskActor` + `canAssign`, khớp với route `/assignees` đã làm đúng.
  - **Comment đã xoá bị rò** (`comments/route.ts` GET): query không lọc `deleted_at` và không giới hạn. Thêm `.is("deleted_at", null)` + lấy 50 comment mới nhất, đảo lại thứ tự tăng dần để giữ contract cũ. Không client nội bộ nào gọi GET này, nhưng route vẫn reachable.
  - **Comment tạm không được release** (`CommentThread.tsx`): retry upload trước đây đọc state qua closure cũ. Nay đợi React commit trạng thái file thành công rồi mới release bằng effect, không dùng state updater như kênh trả kết quả và không tạo side effect trong updater.
  - **Gom scope membership** (`membership.ts`, `queries.ts`, `search.ts`, direct GET): dùng một resolver fail-closed cho selected-agent/assistant scope, tránh lặp query `agent_members` trong list, search và direct GET.
  - **Broadcast source cho upload lúc tạo task** (`NewTaskDialog.tsx`): upload attachment cấp task gửi cùng `x-task-client-source`, nên tab tạo task cũng bỏ qua echo tasks-only của chính nó. Source thiếu vẫn chỉ là tasks-only; comments/attachments không reload categories.
- **Vì sao**: Ba mục đầu là phân quyền — hai mục fail-open (cấp quyền không nên có), một mục thiếu kiểm tra permission. Mục 4 là rò dữ liệu đã soft-delete. Mục 5-6 là correctness + chi phí.
- **Không làm trong lượt này**: HIGH-03 (cursor pagination), HIGH-04 (visibility RPC), HIGH-05, HIGH-06, HIGH-07, MEDIUM-07/08/09/10. Sáu trong số đó là tối ưu kiến trúc mà chính report yêu cầu `EXPLAIN ANALYZE` hoặc đo production trước; số liệu Vercel cho thấy HIGH-05/06/07 gần như không xuất hiện trong top route. Chi tiết ở `docs/superpowers/plans/2026-08-23-task-review-remediation.md`.
- **Kiểm chứng**: `npm run test:run` 108 files / **772 tests** (baseline 760, thêm 12 test hồi quy), `npm run typecheck`, `npm run lint` đều pass.

## 2026-08-21 — Đặt React cạnh Reply và mở rộng bộ emoji
- **Loại**: feature, fix
- **Cái gì**: Giữ UI reaction cũ trong comment nhưng mở picker searchable/full-set; ô soạn comment dùng cùng picker, nhóm theo category và bộ 1.914 emoji RGI sinh từ dataset Unicode. Server dùng `Set` exact-match trên dataset đã sinh, chuẩn hoá variation selector trước khi lưu, thay cho allowlist 16 emoji.
- **Vì sao**: Giữ reaction comment quen thuộc theo UI cũ; phần nhập comment cần bộ emoji searchable. Regex không được dùng vì chỉ nhận diện chuỗi “giống emoji”, không bảo đảm emoji đó thuộc tập sản phẩm hỗ trợ.
- **File**: `scripts/generate-emoji-data.mjs`, `scripts/emoji-data-source.mjs`, `scripts/check-emoji-length.mjs`, `src/lib/tasks/emoji-data.ts`, `src/lib/tasks/emoji-search.ts`, `src/app/(authed)/tasks/_components/EmojiPicker.tsx`, `CommentThread.tsx`, reaction route, `package.json`
- **Ảnh hưởng**: Không thêm runtime dependency; hai package chỉ là devDependency và dataset được commit, dynamic import chỉ tải chunk khi mở picker. Max dataset hiện tại là 8 code point, vẫn nằm dưới guard RPC `char_length <= 16`. Skin-tone variants, custom emoji và edit-comment picker vẫn ngoài scope.

## 2026-08-20 — Bỏ realtime echo cục bộ và sửa notification batch nhiều task
- **Loại**: fix, performance, reliability
- **Cái gì**: Mỗi Task Board dùng một source id ngẫu nhiên theo tab cho mutation. DOM invalidation và server broadcast mang source id này để tab tạo mutation bỏ qua lượt reconcile của chính nó, trong khi tab khác vẫn refetch. Task-scoped event chỉ tải lại task rows; lượt full luôn được ưu tiên khi nhiều trigger bị gộp. Notification poll có nhiều task phát một broad invalidation thay vì chỉ lấy task đầu tiên.
- **Vì sao**: Một field edit đã có canonical row từ response nhưng vẫn tự kéo lại task list và category config; chỉ lọc DOM event chưa đủ vì server REST broadcast cũng quay lại mọi browser đang subscribe. Với notification batch, drawer có thể bỏ qua task đang mở nếu task khác đứng đầu danh sách.
- **File**: TaskBoardClient.tsx, NotificationBell.tsx, TaskDetailDrawer.tsx, src/lib/tasks/live-sync.ts, src/lib/tasks/notification-invalidation.ts, src/lib/tasks/realtime.ts và các task mutation routes
- **Ảnh hưởng**: Mutation từ chính tab giữ PATCH và refresh detail cần thiết, không tự refetch board/config khi response đã đủ dữ liệu. Cross-tab/cross-device vẫn reconcile; broadcast không có source id như category/config change vẫn chạy full refresh. Không đổi schema hay response API.

## 2026-08-20 — Task Board và Detail tự đồng bộ khi tab mở lâu
- **Loại**: fix, reliability, performance-observability
- **Cái gì**: Board/List nhận snapshot mới nhất từ server sau khi vượt qua guard của local mutation, thay vì giữ nguyên cả task vừa được sửa trong 3 giây. Mutation thành công phát invalidation qua DOM + `localStorage`, nên tab cùng trình duyệt refetch ngay; notification task mới cũng kích hoạt cùng đường này cho tab của người nhận, kể cả notification đã được tab khác mark-read. Các trigger được debounce + single-flight để chỉ giữ tối đa một lượt trailing refresh. Task Detail giữ subscription ở cấp drawer nên Comments, Files, Activity, Overdue và metadata vẫn cập nhật dù người dùng đang ở tab nào; cache đóng được invalidate và realtime refresh giữ nguyên độ sâu comment mà người dùng đã Load older.
- **Vì sao**: Cooldown theo thời gian có thể nuốt vĩnh viễn update của agent khác; subscription cũ chỉ tồn tại khi tab Comments được mount; notification và danh sách dùng hai topic khác nhau nên notification đến không chứng minh `tasks-stream` đã đến. REST broadcast cũ còn không kiểm tra HTTP status, vì vậy cả response 500 cũng bị coi là success và không log.
- **File**: `src/lib/tasks/live-sync.ts`, `src/lib/tasks/client-events.ts`, `TaskBoardClient.tsx`, `TaskDetailDrawer.tsx`, `CommentThread.tsx`, `NotificationBell.tsx`, `src/lib/tasks/realtime.ts`, `src/lib/supabase-browser.ts`, `src/app/api/tasks/route.ts`
- **Ảnh hưởng**: Realtime khỏe reconcile mỗi 60 giây; khi mất/kém realtime dùng fallback 15 giây và báo trạng thái. Tab ẩn hoặc offline không polling. Broadcast server có timeout 1.5 giây mỗi attempt, retry một lần khi lỗi mạng/non-2xx rồi trả warning + log status/count nếu vẫn hỏng; mutation đã commit không bị đổi thành 500 giả, kể cả đường overview assignment. Cross-tab storage chỉ chứa nonce, không chứa task id hay dữ liệu khách hàng. `/api/tasks` thêm `Server-Timing` và log `[perf:tasks-list]` để đo riêng auth, query tasks và tổng route; không đổi schema.

## 2026-08-20 — Emoji cho comment: nút chọn emoji và thả cảm xúc
- **Loại**: feature
- **Cái gì**: Ô soạn comment (không phải ô sửa) có nút chọn emoji với danh sách 16 emoji cố định. Comment trong CS Task drawer có thanh thả cảm xúc kiểu Slack: `PUT` để thêm, `DELETE` để bỏ, mỗi người một emoji một lần. Bảng mới `task_comment_reactions` ràng buộc duy nhất `(comment_id, reactor_email, emoji)` và chuẩn hoá email; mutation chạy trong RPC atomic cùng lock của comment, còn `delete_task_comment_atomic` dọn reaction khi xoá mềm.
- **Vì sao**: Team yêu cầu. Thả cảm xúc còn nhằm CẮT ồn: đo ngày 2026-08-18 trên production có 529 thông báo, 67% là `commented`, trung bình 2,2 thông báo mỗi comment — phần lớn là những câu "ok"/"đã nhận". Thả 👍 thay câu đó thì không bắn thông báo nào.
- **File**: `supabase/rollouts/2026-08-20-comment-reactions.sql` (+ `-test.sql`), `supabase/schema.sql`, `src/lib/tasks/emoji.ts`, `src/lib/tasks/reactions.ts`, `src/lib/tasks/reaction-access.ts`, hai reaction API routes, `src/lib/tasks/realtime.ts`, `src/lib/tasks/realtime-topics.ts`, `src/lib/tasks/detail.ts`, `src/lib/tasks/detail-cache.ts`, `CommentThread.tsx`, `TaskDetailDrawer.tsx`
- **Ảnh hưởng**: Reaction TUYỆT ĐỐI không tạo thông báo và không ghi activity — đó là lý do tồn tại của tính năng, đừng "sửa" lại sau. Dùng topic realtime RIÊNG (`reaction`) với payload rỗng, rồi tab nhận ping gọi endpoint canonical có auth; không dùng `changed` vì nó tải lại toàn bộ detail cho mỗi cú bấm, và không chở email/reaction trên public channel. Client serialize mutation theo comment, bỏ response cũ theo version và reconcile sau khi queue hết nên click nhanh không ghi đè nhau. Emoji giới hạn trong danh sách cố định phía server. `CommentThread` dùng chung với Enrollment nên reaction khoá sau prop `reactionsEnabled` mặc định TẮT; Enrollment giữ nguyên hành vi cũ. Comment render trước, reaction hydrate sau qua endpoint nhẹ nên query reaction không giữ skeleton; benchmark read-only với 34 comment đo p95 464ms khi query còn nằm trong loader và 363ms khi bỏ query đó. Snapshot/mutation reaction patch vào cache hiện có thay vì xoá toàn bộ detail, đồng thời giữ nguyên tuổi cache; background revalidate giữ reaction đã render cho tới canonical response mới nên pill không nhấp nháy hiện-mất-hiện khi mở lại task. Xoá comment là xoá MỀM nên `on delete cascade` không chạy — RPC phải tự dọn. File SQL test chỉ dùng TEMP table, không để lại object production.

## 2026-08-19 — CS: đính kèm file ngay khi tạo task
- **Loại**: feature, data-integrity
- **Cái gì**: Dialog "New task" có trường Attachments ngay dưới Description — chọn file, bỏ file chọn nhầm, y như sửa Description trước khi bấm tạo. File giữ trong bộ nhớ trình duyệt; tạo task trước rồi upload tuần tự theo id trả về. Task drawer hiển thị danh sách file dưới Description, CHỈ ĐỂ XEM: sau khi tạo thì không thêm không xoá.
- **Vì sao**: Yêu cầu nghiệp vụ — đính kèm phải là một trường của form tạo, và mở task ra phải thấy ngay file. Trước đó CS không có giao diện đính kèm cấp task nào cả.
- **File**: `src/lib/tasks/pending-attachments.ts`, `src/lib/tasks/attachments.ts`, `src/app/(authed)/tasks/_components/AttachmentStrip.tsx`, `TaskDetailDrawer.tsx`, `NewTaskDialog.tsx`, `TaskBoardClient.tsx`, `src/app/api/tasks/[id]/detail/route.ts`, `src/app/api/tasks/[id]/attachments/route.ts`
- **Ảnh hưởng**: Không đổi schema, không thêm endpoint — `comment_id` vốn cho phép NULL và route POST đã nhận trường hợp đó. Ba thay đổi hành vi phía server: (1) `includeTaskAttachments` bật lên nên `/api/tasks/[id]/detail` thêm một truy vấn và một lượt ký URL, và endpoint này còn bị gọi bởi `prefetchTaskDetail` khi rê chuột qua từng card/row; (2) cờ `silent=1` khiến upload lúc tạo KHÔNG bắn `attachment_added`, upload đường khác vẫn bắn; (3) giới hạn 10 file / 50MB trước đây CHỈ áp cho đính kèm của comment (`checkOperationLimits` nằm trong `if (commentId)`), giờ áp cho cả đính kèm cấp task. Mỗi file mang một `client_request_id` UUID riêng nên bấm Create lại sau khi upload trượt một phần sẽ không nhân đôi file. Upload chạy SAU khi tạo: task tạo xong mà file trượt thì dialog giữ nguyên, bỏ các file đã lên, nêu tên file hỏng để bấm Create lại chỉ gửi phần còn thiếu.

## 2026-08-18 — Cài staging cho sheet sync và sửa lỗi mất DEFAULT của health_raw_data.id
- **Loại**: fix, data-integrity, datasync
- **Cái gì**: Cài 2 bảng (`sheet_sync_runs`, `sheet_sync_staging`) và 3 hàm (`begin_sheet_sync`, `finalize_sheet_sync`, `purge_sheet_sync_staging`) mà commit f0b327d (2026-08-11) thêm vào file schema nhưng chưa bao giờ đưa lên database. Đồng thời sửa `finalize_sheet_sync`: thay vì `insert ... select (jsonb_populate_record(null::<bảng>, payload)).*` — cách này cấp giá trị tường minh cho MỌI cột của rowtype — giờ chỉ ghi những cột mà payload thực sự mang theo, cột generated/identity bị loại.
- **Vì sao**: Cấp tường minh NULL sẽ vô hiệu hoá DEFAULT của cột. `health_raw_data.id` là `uuid primary key default gen_random_uuid()` nên nhận NULL và vi phạm not-null (SQLSTATE 23502) → sync Health hỏng hoàn toàn, và cron `/api/cron/sync-data` cũng sẽ hỏng ở lần chạy kế tiếp. Cột `id` đó không có trong cả `datasync/schema.sql` lẫn `supabase/schema.sql` vì bảng này vốn là `health_mart` cũ được đổi tên (supabase/schema.sql dòng 5-11); `create table if not exists` sau đó không đụng tới bảng đã tồn tại.
- **File**: `datasync/schema.sql`, `supabase/rollouts/2026-08-18-install-sheet-sync-staging.sql`
- **Lỗi thứ ba (statement timeout 57014)**: bản vá đầu tiên lấy danh sách khoá bằng `array_agg(distinct jsonb_object_keys(payload))` trên TOÀN BỘ staging của lần chạy — 15.871 dòng × 27 khoá ≈ 428.000 dòng chỉ để lấy 27 cái tên cột, đo được 285ms tại chỗ và đủ để vượt giới hạn thời gian của Supabase. Đổi sang lấy khoá từ MỘT dòng (1ms): an toàn vì `rowToRecord` trong `datasync/lib/transform.js` dựng mọi record từ cùng `config.columns` và luôn gán đủ mọi target kể cả null, nên bộ khoá cố định theo config chứ không phụ thuộc dữ liệu. Đã thử và LOẠI cách đặt `set statement_timeout` trong định nghĩa hàm: bộ đếm lên cò lúc câu lệnh ngoài bắt đầu nên đổi bên trong không có tác dụng — file rollout để sẵn `alter role service_role set statement_timeout` dạng comment làm lối thoát dự phòng.
- **Ảnh hưởng**: Không mất dữ liệu — lần finalize hỏng đã tự cuộn lại, 4 bảng production còn nguyên (health_raw_data 14679, health_mart 14666, pc_raw_data 4017, pc_mart 3992). `pc_raw_data` và `provider_address` khớp schema nên vốn không dính lỗi này. Đã kiểm chứng bằng cách dựng lại đúng cấu trúc bảng production trên PostgreSQL 16.8 cục bộ: tái hiện được lỗi 23502 với bản cũ, và bản sửa qua 4 kịch bản (có id / gọi lại cùng run_id / bảng không có id / staging rỗng). Giữ nguyên hành vi cũ: sheet rỗng thì làm rỗng phân vùng tương ứng.

## 2026-08-15 — Chuẩn hoá stage Health ACA và Health Medicare Enrollment
- **Loại**: fix, data-integrity, workflow
- **Cái gì**: ACA dùng đúng 12 stage theo workflow mới; Medicare dùng đúng 11 stage, trong đó Medicare giữ bước gộp `6-Enrolled-1stpayment done`. Seed cho database mới và rollout hiện hữu dùng chung thứ tự, màu, terminal/QC semantics; stage cũ được map khi chắc chắn và archive thay vì xoá để giữ nguyên foreign key/history.
- **Vì sao**: Catalog hiện tại còn stage cũ (`9-Assigned PCP/Get ID Card`, `10-DONE`, `New`, `E- ID Card Unavailable`) và các stage ngoài workflow, khiến create/list/detail/dashboard hiển thị không nhất quán giữa hai chương trình.
- **File**: `supabase/schema.sql`, `supabase/rollouts/2026-08-15-enrollment-stage-setup.sql`, `supabase/rollouts/2026-08-15-enrollment-stage-setup-test.sql`
- **Ảnh hưởng**: Record lịch sử không bị xoá hoặc đổi ID; stage ngoài danh sách canonical không còn xuất hiện trong picker sau rollout nhưng vẫn đọc được cho record cũ. Cần apply rollout trước khi kiểm tra UI production.

## 2026-08-15 — Chỉ đếm usage option khi admin yêu cầu archive
- **Loại**: fix, performance, data-integrity
- **Cái gì**: Bỏ eager `enrollment_option_usage_counts()` khỏi `/config`; archive custom dropdown và Enrollment option giờ kiểm tra usage đúng một lần sau khi admin bấm Archive. Custom values dùng JSONB containment trên index GIN partial của các record active; lỗi kiểm tra usage chặn archive và không giả mạo số 0.
- **Vì sao**: Scan toàn bộ enrollment records khi mở `/config` làm tăng latency dù admin không archive gì; usage thất bại có thể bị hiểu nhầm là option không được dùng.
- **File**: `supabase/schema.sql`, `supabase/rollouts/2026-08-15-config-option-usage.sql`, `src/app/api/config/columns/[id]/options/[optionId]/usage/route.ts`, `src/app/api/enrollment/option-sets/[id]/usage/route.ts`, `src/app/(authed)/config/page.tsx`, `src/app/(authed)/config/_components/ConfigClient.tsx`
- **Ảnh hưởng**: Initial `/config` bớt một query scan; archive confirmation thêm một request có chủ đích. Rollout index/RPC phải được apply trước khi deploy UI.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 19

## 2026-08-15 — Chặn category inactive trong cùng transaction tạo/sửa task
- **Loại**: fix, data-integrity
- **Cái gì**: Task create/PATCH kiểm tra UUID category ở memory và map lỗi category không tồn tại/inactive thành 409 `TASK_CATEGORY_INACTIVE`. Trigger DB chỉ kiểm tra khi category được ghi hoặc thay đổi; các task lịch sử vẫn giữ category đã archive để đọc/export.
- **Vì sao**: Route pre-read không thể chống race với thao tác archive đồng thời, còn UUID sai trước đây có thể rơi thành lỗi 500 không rõ nguyên nhân.
- **File**: `supabase/schema.sql`, `supabase/rollouts/2026-08-15-task-category-active-guard.sql`, `src/lib/tasks/category-mutation.ts`, `src/app/api/tasks/route.ts`, `src/app/api/tasks/[id]/route.ts`
- **Ảnh hưởng**: Không thêm query mạng; invariant active-category được kiểm tra tại transaction boundary của RPC.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 18

## 2026-08-15 — Membership assistant ghi atomically và chặn cycle
- **Loại**: fix, security, data-integrity
- **Cái gì**: Thêm RPC service-role `create_agent_membership_atomic` để serialize membership writes, xác nhận agent/assistant còn active/eligible, chặn tự gán, duplicate và mọi cycle trong đồ thị assistant. API map lỗi thành mã 400/409 ổn định; UI loại self và membership đã tồn tại khỏi picker.
- **Vì sao**: Read-then-upsert trước đây cho phép duplicate bị coi là success, hai chiều tạo vòng quyền, hoặc account bị deactivate giữa lúc kiểm tra và ghi.
- **File**: `supabase/schema.sql`, `supabase/rollouts/2026-08-15-agent-membership-invariants.sql`, `src/app/api/config/assistants/route.ts`, `src/lib/tasks/membership-mutation.ts`, `src/lib/tasks/membership-mutation.test.ts`, `src/app/(authed)/config/_components/ConfigClient.tsx`
- **Ảnh hưởng**: Authorization vẫn one-hop/explicit như trước; function/rollout phải được apply trước khi deploy API. Không mở rộng quyền đệ quy.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 17

## 2026-08-15 — Chuẩn hóa màu dropdown ở API boundary
- **Loại**: fix, data-integrity, consistency
- **Cái gì**: Category, custom-column option và Enrollment option mutations giờ dùng cùng parser màu: giá trị hex 6 ký tự được trim/lowercase, giá trị rỗng/null có thể clear, còn input không hợp lệ trả 400 với thông báo ổn định thay vì âm thầm lưu/null. Không thay đổi semantics màu riêng của Stage.
- **Vì sao**: Màu viết hoa/định dạng sai làm các consumer render không nhất quán; silent fallback khiến admin tưởng đã lưu màu nhưng list/detail lại dùng palette khác.
- **File**: `src/lib/table-config/value-colors.ts`, `src/app/api/tasks/categories/route.ts`, `src/app/api/tasks/categories/[id]/route.ts`, `src/app/api/config/columns/[id]/options/route.ts`, `src/app/api/config/columns/[id]/options/[optionId]/route.ts`, `src/app/api/enrollment/option-sets/route.ts`, `src/app/api/enrollment/option-sets/[id]/route.ts`
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 15 (commit 1)

## 2026-08-15 — Refresh Config an toàn trước response lỗi/cũ
- **Loại**: fix, consistency, reliability
- **Cái gì**: Scope columns/options, categories, enrollment option sets, agents và assistant memberships giờ kiểm tra HTTP status trước khi dùng payload, chịu được invalid JSON, validate shape tối thiểu và dùng request sequence riêng để response cũ không ghi đè state mới. Khi refresh mới nhất lỗi, UI giữ last-good data, hiển thị lỗi endpoint-safe và khóa mutation của section tương ứng; các section độc lập không bị reset. Không thêm retry hay request tự động.
- **Vì sao**: Refresh sau mutation có thể nhận 500/HTML/JSON lỗi hoặc response out-of-order; trước đây có thể đọc payload lỗi như success, văng parser error hoặc để optimistic state/response cũ tồn tại mà không báo section stale.
- **File**: `src/lib/table-config/refresh-state.ts`, `src/lib/table-config/refresh-state.test.ts`, `src/app/(authed)/config/_components/ConfigClient.tsx`
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 14

## 2026-08-15 — Cô lập lỗi từng section của Table Config
- **Loại**: fix, reliability
- **Cái gì**: `/config` dùng settled loaders cho các section tùy chọn; chỉ coi Table Columns là load-bearing. Categories, dropdown options, agents/assistant memberships, SLA và enrollment option sets có trạng thái `available/error` riêng, giữ dữ liệu tốt cuối cùng và khóa mutation khi section không tải được. Schema readiness được suy ra từ các column id synthetic `system-*`, không thêm schema-probe query. Thêm `error.tsx` cho lỗi load cấu hình cốt lõi với Retry an toàn.
- **Vì sao**: Một lỗi schema/quyền/mạng ở một dependency trước đây có thể làm cả trang Config fail hoặc để UI tiếp tục ghi vào dữ liệu fallback không đầy đủ.
- **File**: `src/app/(authed)/config/page.tsx`, `src/app/(authed)/config/error.tsx`, `src/app/(authed)/config/_components/ConfigClient.tsx`, `src/app/(authed)/config/_components/ConfigSlaSection.tsx`
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 13

## 2026-08-15 — Báo đúng partial success khi reset layout thất bại
- **Loại**: fix, reliability
- **Cái gì**: Column PATCH và reorder trả `ok: true` cùng warning có mã ổn định khi thay đổi chính đã commit nhưng reset saved layouts thất bại. Server log chi tiết nội bộ; Config hiển thị thông báo info rằng thay đổi đã lưu nhưng layout chưa reset, không báo full success và không leak lỗi DB.
- **Vì sao**: Response trước đây có thể trả nội dung lỗi hạ tầng vào UI và client chỉ hiểu warning string, khiến partial success không có contract rõ ràng.
- **File**: `src/lib/table-config/partial-success.ts`, `src/app/api/config/columns/route.ts`, `src/app/api/config/columns/[id]/route.ts`, `src/app/api/config/columns/reorder/route.ts`, `src/app/(authed)/config/_components/ConfigClient.tsx`
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 12

## 2026-08-15 — Làm mới SLA trên Task Board đang mở
- **Loại**: fix, consistency
- **Cái gì**: Config phát broadcast invalidation riêng cho SLA sau khi save/reset reminder hoặc rule thành công; Task Board refetch rule qua API mà không reset danh sách task, tự hồi phục khi reconnect và focus. Các lần refresh trùng được gộp bằng guard in-flight/latest, lỗi refresh SLA hiển thị riêng với lỗi table config.
- **Vì sao**: Board đang mở có thể tiếp tục tính Overdue theo SLA cũ cho tới khi reload trang, và broadcast/reconnect có thể tạo nhiều request cạnh tranh.
- **File**: `src/lib/table-config/realtime-topics.ts`, `src/lib/table-config/realtime.ts`, `src/lib/table-config/realtime-client.ts`, `src/app/(authed)/config/_components/ConfigSlaSection.tsx`, `src/app/(authed)/tasks/_components/TaskBoardClient.tsx`
- **Ảnh hưởng**: Chỉ invalidation metadata rỗng được gửi; giá trị SLA vẫn đọc qua route đã xác thực. Broadcast là best-effort và không kéo dài response của mutation.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 11

## 2026-08-15 — Reminder settings partial và integer-safe
- **Loại**: fix, data-integrity
- **Cái gì**: Reminder API nhận đúng một key/value qua PATCH, chặn số fractional/non-safe/out-of-range (due-soon tối đa 7 ngày, các reminder giờ tối đa 1 năm), cập nhật một cột trong RPC có row lock và trả canonical full settings. Config serialize theo từng key, giữ pending edit của key khác khi merge response, và không cho sửa khi GET lỗi cho tới khi Retry thành công.
- **Vì sao**: PUT toàn object + `Math.round` biến input `1.5` thành giá trị hợp lệ và cho phép tab cũ ghi đè các reminder khác bằng snapshot stale.
- **File**: `src/app/api/admin/task-reminder-settings/route.ts`, `src/app/(authed)/config/_components/ConfigSlaSection.tsx`, `src/lib/tasks/reminder-settings.ts`, `supabase/schema.sql`, `supabase/rollouts/2026-08-15-reminder-partial-update.sql`
- **Ảnh hưởng**: SLA reminder cron đọc cùng singleton settings; không đổi tên field response. Client cũ dùng PUT nhận 405 có hướng dẫn nâng cấp. RPC chưa apply vào target DB trong môi trường này.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 10

## 2026-08-15 — SLA rule mutations có optimistic concurrency
- **Loại**: fix, data-integrity
- **Cái gì**: SLA GET trả `updated_at`; save/delete yêu cầu token của row hiện tại và chạy qua RPC lock-compare-write/delete. Stale token trả 409; insert đua nhau dựa trên unique index và map 23505 thành conflict. Category id được kiểm tra UUID trước khi gọi DB.
- **Vì sao**: Read-then-write và last-write-wins có thể để một tab ghi đè SLA của tab khác hoặc xoá rule mới hơn.
- **File**: `src/app/api/admin/task-sla-rules/route.ts`, `src/app/(authed)/config/_components/ConfigSlaSection.tsx`, `src/lib/tasks/types.ts`, `src/lib/tasks/sla-config.ts`, `supabase/schema.sql`, `supabase/rollouts/2026-08-15-sla-versioned-mutations.sql`
- **Ảnh hưởng**: Chỉ manager chỉnh SLA; Task Board đọc vẫn tương thích. Khi stale, Config reload rules và giữ lỗi để admin biết cần thử lại. RPC chưa apply vào target DB trong môi trường này.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 9

## 2026-08-15 — Atomic và version-aware reorder cột
- **Loại**: fix, perf
- **Cái gì**: Drag reorder gửi `expected_column_keys` cùng thứ tự mong muốn vào một RPC service-role. RPC lock active rows theo id, kiểm tra membership/duplicate sau lock, trả `COLUMN_ORDER_STALE` nếu snapshot cũ và cập nhật toàn bộ position trong một statement. Layout reset vẫn là bước hậu commit và trả warning nếu thất bại.
- **Vì sao**: N lần PATCH song song có thể để vị trí nửa cũ/nửa mới và writer đến sau âm thầm ghi đè thay đổi của writer trước.
- **File**: `src/app/api/config/columns/reorder/route.ts`, `src/app/(authed)/config/_components/ConfigClient.tsx`, `src/lib/table-config/column-order.ts`, `supabase/schema.sql`, `supabase/rollouts/2026-08-15-table-config-reorder-rpc.sql`
- **Ảnh hưởng**: Reorder của CS/ACA/Medicare; stale editor phải refresh thay vì overwrite. Không thêm request bình thường ngoài RPC + bước reset layout hiện có. Function/rollout chưa được apply vào target DB trong môi trường này.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 8

## 2026-08-15 — Xác nhận rõ ràng khi khôi phục cột đã archive
- **Loại**: fix, security
- **Cái gì**: Tạo cột trùng label/key với một cột archived nay trả 409 kèm id/label/type an toàn; UI yêu cầu admin xác nhận và gọi restore riêng để khôi phục nguyên options/settings. Restore reset saved layouts và trả cảnh báo rõ nếu việc reset không hoàn tất. Dialog dùng focus trap, Escape, backdrop close, scroll lock và trả focus về opener.
- **Vì sao**: Luồng tạo cột trước đây có thể va unique key hoặc khôi phục ngầm qua nhánh fallback, khiến admin không biết cột cũ được dùng lại và có thể làm mất layout cá nhân.
- **File**: `src/app/api/config/columns/route.ts`, `src/app/(authed)/config/_components/ConfigClient.tsx`, `src/lib/table-config/mutation-errors.ts`
- **Ảnh hưởng**: Chỉ Config admin; dữ liệu archived không bị xoá/đổi type. Restore giữ nguyên id/options/settings và không tự động chạy khi admin chỉ bấm Add.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 7

## 2026-08-15 — Chặn option label trùng trong cùng cột
- **Loại**: fix, migration
- **Cái gì**: Thêm unique partial index chuẩn hoá `lower(btrim(label))` cho active `table_column_option` theo `column_id`; các route tạo/cập nhật option dịch lỗi unique thành `CONFIG_DUPLICATE_OPTION_LABEL` (409) thay vì trả lỗi DB thô.
- **Vì sao**: Hai option active khác casing/khoảng trắng tạo ra giá trị mơ hồ, làm filter/validation và màu hiển thị không xác định.
- **File**: `supabase/schema.sql`, `supabase/rollouts/2026-08-15-table-config-option-label-unique.sql`, `src/app/api/config/columns/[id]/options/route.ts`, `src/app/api/config/columns/[id]/options/[optionId]/route.ts`, `src/lib/table-config/mutation-errors.ts`
- **Ảnh hưởng**: Chỉ option active trong cùng custom column; option archived vẫn có thể giữ lịch sử. Preflight hiện tại không phát hiện nhóm trùng (0 nhóm), nên không tự xoá hay đổi dữ liệu production. Rollout phải chạy `CREATE INDEX CONCURRENTLY` ngoài transaction sau preflight.
- **Ref**: `docs/superpowers/plans/2026-08-15-table-config-remediation.md`, Task 6

## 2026-08-11 — Add standalone display-number rollout
- **Loại**: fix, migration
- **Cái gì**: Added an idempotent transactional rollout for the sequence-backed `tasks.display_number` and `enrollment_records.display_number` columns, including exclusive table locks, deterministic backfill, sequence advancement, non-null defaults, and unique indexes.
- **Vì sao**: The application now reads canonical display numbers, but environments that have not applied the schema changes fail with a missing-column error instead of silently reverting to collision-prone UUID hashes.
- **File**: `supabase/rollouts/2026-08-11-display-number-backfill.sql`
- **Ảnh hưởng**: Run this rollout before deploying the current application; it preserves UUID routing and makes visible Task/Enrollment keys unique. It has not been executed here because no database migration authority was granted.
- **Ref**: `docs/superpowers/plans/2026-08-11-open-code-review-remediation.md`, Task 6

## 2026-08-11 — Remove dead post-commit Enrollment activity builder
- **Loại**: refactor-logic
- **Cái gì**: Removed the unused post-RPC `activityRows` construction from Enrollment PATCH. `rpcActivityRows` remains the sole activity input to `patch_enrollment_atomic`; notification fan-out, broadcasts, canonical reload, and warnings are unchanged.
- **Vì sao**: The second activity array was never persisted or read, duplicated lifecycle logic, and could mislead future changes into assuming post-commit activity was durable.
- **File**: `src/app/api/enrollment/[id]/route.ts`
- **Ảnh hưởng**: ACA and Medicare stage, reopen, QC, people, and generic field updates continue writing activity exactly once through the atomic RPC; only dead allocations were removed.
- **Ref**: `docs/superpowers/plans/2026-08-11-open-code-review-remediation.md`, Task 16

## 2026-08-11 — Require a configured realtime topic secret in production
- **Loại**: security, fix
- **Cái gì**: Per-user notification topics now use `REALTIME_TOPIC_SECRET` or `AUTH_SECRET`; missing secrets throw in production and only use the development fallback outside production with a warning. HMAC normalization and content-free broadcasts are unchanged.
- **Vì sao**: The previous public fallback `task-notify` made notification topic names guessable if production secret configuration was missing.
- **File**: `src/lib/tasks/realtime.ts`, `src/lib/tasks/realtime.test.ts`
- **Ảnh hưởng**: Production notification API/broadcast paths fail explicitly until a secret is configured; local/test environments retain deterministic fallback behavior with visible warning.
- **Ref**: `docs/superpowers/plans/2026-08-11-open-code-review-remediation.md`, Task 15

## 2026-08-11 — Expose participant lookup outages
- **Loại**: fix, security
- **Cái gì**: Participant ID/email/membership helpers now use the assignee-only fallback only for a missing `task_participants` relation (`42P01`, or its exact PostgREST schema-cache representation) and throw for permission, network, timeout, and other database failures.
- **Vì sao**: Converting every lookup error into `false`/`[]` silently changed outages into authorization misses and could hide a collaboration visibility incident.
- **File**: `src/lib/tasks/participants.ts`, `src/lib/tasks/participants.test.ts`
- **Ảnh hưởng**: Task list/search/detail/comment/attachment authorization remains fail-closed; missing-table additive rollout remains compatible, while unexpected participant DB failures become observable route errors.
- **Ref**: `docs/superpowers/plans/2026-08-11-open-code-review-remediation.md`, Task 14

## 2026-08-11 — Observe optional notification enrichment degradation
- **Loại**: fix
- **Cái gì**: Notification title, actor, and comment-body enrichment queries now report structured warnings with only stage names and database error codes. The authenticated base notification list and unread counts remain fail-soft when an optional lookup is unavailable.
- **Vì sao**: Five secondary queries ignored errors, making missing titles/names/bodies indistinguishable from valid empty data and preventing operators from detecting partial notification degradation.
- **File**: `src/app/api/tasks/notifications/route.ts`
- **Ảnh hưởng**: Task and Enrollment notification bells continue returning base notifications during enrichment failures without logging comment text, emails, or record identifiers.
- **Ref**: `docs/superpowers/plans/2026-08-11-open-code-review-remediation.md`, Task 13

## 2026-08-11 — Report attachment deletion failures per file
- **Loại**: fix
- **Cái gì**: The shared attachment panel now tracks the file being deleted, prevents duplicate delete clicks, parses API/network failures, keeps the row visible on failure, and reports a refresh failure after a successful delete without pretending the delete failed.
- **Vì sao**: A non-OK response or network error was ignored, leaving users with no explanation and encouraging repeated clicks against the same attachment.
- **File**: `src/app/(authed)/tasks/_components/AttachmentPanel.tsx`
- **Ảnh hưởng**: Enrollment attachment management (ACA and Medicare) and any future task-level consumer now expose accessible per-file feedback while preserving the existing API permission behavior.
- **Ref**: `docs/superpowers/plans/2026-08-11-open-code-review-remediation.md`, Task 11

## 2026-08-11 — Reuse one Enrollment option snapshot during create
- **Loại**: perf, fix
- **Cái gì**: Enrollment create now builds one program-scoped option snapshot and validates every option field against its in-memory ID map, while preserving set membership, archived-option rejection, and first-stage fallback behavior. The helper remains backward compatible for callers that need a standalone lookup.
- **Vì sao**: A populated create request previously reloaded the same option sets/options once per field, increasing query load and allowing validation fields to observe different configuration snapshots.
- **File**: `src/lib/enrollment/options.ts`, `src/app/api/enrollment/route.ts`, `src/lib/enrollment/options.test.ts`
- **Ảnh hưởng**: ACA and Medicare create requests now use exactly one option-set query and one option query per request; no process-global cache or stale config window was introduced.
- **Ref**: `docs/superpowers/plans/2026-08-11-open-code-review-remediation.md`, Task 10

## 2026-08-11 — Bound collaboration history and isolate enrollment file failures
- **Loại**: fix, perf
- **Cái gì**: Task and Enrollment detail loaders now fetch comments with a shared `(created_at, id)` cursor and 50-row page, include only returned-comment attachments, support older-page and deep-link loading, and preserve total comment counts from metadata. Enrollment attachment signing is isolated per file so one missing storage object renders as unavailable instead of failing the drawer.
- **Vì sao**: Unbounded comment/attachment reads and signing made detail opens scale with the entire history and allowed one storage failure to turn an Enrollment drawer into a 500.
- **File**: `src/lib/collaboration/comment-pagination.ts`, `src/lib/tasks/detail.ts`, `src/lib/enrollment/detail.ts`, `src/app/api/tasks/[id]/detail/route.ts`, `src/app/api/enrollment/[id]/detail/route.ts`, `src/app/(authed)/tasks/_components/CommentThread.tsx`, `src/app/(authed)/tasks/_components/TaskDetailDrawer.tsx`, `src/app/(authed)/enrollment/_components/EnrollmentClient.tsx`
- **Ảnh hưởng**: Health CS, ACA, and Medicare collaboration drawers load a bounded initial history, retain reply/deep-link behavior, surface older-page failures, and keep healthy files/comments visible when an individual signed URL fails.
- **Ref**: `docs/superpowers/plans/2026-08-11-open-code-review-remediation.md`, Task 9

## 2026-08-10 — Fix task actor backfill SQL correlation
- **Loại**: fix
- **Cái gì**: Replaced the invalid `UPDATE tasks ... FROM LATERAL` actor backfill with a correlated scalar subquery and an explicit `exists` guard. The latest non-system actor and deterministic timestamp ordering are unchanged.
- **Vì sao**: PostgreSQL rejects references to the `UPDATE` target alias from that `FROM` item with error `42P10`, preventing the schema script from running.
- **File**: `supabase/schema.sql`
- **Ảnh hưởng**: Schema deployment can execute the `last_activity_by_email` backfill; tasks without a human activity row remain untouched. Production execution is still required.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, Task 12, commit `a558429`

## 2026-08-10 — Final task collaboration reconciliation
- **Loại**: security, perf
- **Cái gì**: Completed the repository-level collaboration hardening pass and recorded the final verification boundary: 560 tests, typecheck, lint, and production build pass. The read-only audit command was attempted but cannot query production without Supabase service credentials; live SQL/RPC, storage-fault, concurrency, browser/accessibility, and baseline backfill checks remain explicit release gates.
- **Vì sao**: Code-level P1/P2/P3 findings are implemented, but a go-live decision must not claim production data cleanliness or migration success that was not verified in this environment.
- **File**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`
- **Ảnh hưởng**: The plan now reports **NOT READY** pending production audit/migration/manual matrix and named Security/Product acceptance of the malware-scanning residual risk; after those gates pass the code is **READY WITH RISKS**.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, Task 25

### Format 1 entry
```
## YYYY-MM-DD — <tiêu đề ngắn>
- **Loại**: feat | fix | refactor-logic | security | perf | breaking
- **Cái gì**: mô tả thay đổi logic
- **Vì sao**: lý do / quyết định nghiệp vụ
- **File**: path/to/file.ts:line (các file chính)
- **Ảnh hưởng**: role/luồng/dữ liệu nào bị tác động
- **Ref**: doc / finding / commit (nếu có)
```

## 2026-08-10 — Stabilize comment thread navigation and mutation feedback
- **Loại**: fix, perf
- **Cái gì**: Thread scrolling now follows only the bottom/own-send cases, preserves a reader's position for remote comments, and exposes a New comments affordance. Relative timestamps refresh from one shared visible-thread clock. Drawer and Enrollment comment counts exclude deleted placeholders. Edit-history failures, delete failures, and post-delete reload warnings are shown inline; delete uses a focused confirmation dialog while keeping replies visible.
- **Vì sao**: Realtime rows previously pulled readers to the bottom, counters disagreed with list metadata, timestamps went stale, and mutation/history failures were either silent or misreported as empty history.
- **File**: `src/lib/tasks/thread-view.ts`, `src/lib/tasks/thread-view.test.ts`, `src/app/(authed)/tasks/_components/CommentThread.tsx`, `src/app/(authed)/tasks/_components/TaskDetailDrawer.tsx`, `src/app/(authed)/enrollment/_components/EnrollmentClient.tsx`
- **Ảnh hưởng**: Health CS, ACA, and Medicare shared comment threads retain scroll context, keep accessible inline feedback, and preserve author-only delete semantics.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F22/F23

## 2026-08-10 — Harden attachment presentation and preview
- **Loại**: fix, security
- **Cái gì**: Attachment rows now expose safe filename/size/status information, unavailable files never expose storage paths, and the composer provides MIME hints plus duplicate/unsupported-file feedback. Image previews use a labelled dialog with focus containment/restoration, Escape/backdrop close, scroll locking, loading/error states, and Open/Download actions.
- **Vì sao**: Long names and URLs could overflow the thread, unavailable/signed-link failures were ambiguous, and the preview was mouse-only with no recovery or keyboard boundary.
- **File**: `src/app/(authed)/tasks/_components/CommentThread.tsx`
- **Ảnh hưởng**: Health CS, ACA, and Medicare shared comments remain usable at narrow widths and with slow/expired signed URLs; server attachment validation and signed-link lifetime are unchanged.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F24

## 2026-08-10 — Unify mentions across comment create, reply, and edit
- **Loại**: fix, security
- **Cái gì**: Added a positioned mention draft model shared by the Tasks/Enrollment comment composer and editor. Mention identity is preserved by email/range, search reuses normalized option filtering, and newly added mentions on edits are notified without trusting client-supplied emails.
- **Vì sao**: The editor previously saved newly typed `@Name` as plain text and could silently sever existing mentions when surrounding text changed; the picker also lacked accent-aware search, responsive sizing, and complete combobox/listbox semantics.
- **File**: `src/lib/tasks/mention-draft.ts`, `src/lib/tasks/mention-draft.test.ts`, `src/app/(authed)/tasks/_components/CommentThread.tsx`, `src/app/api/tasks/[id]/comments/[cid]/route.ts`, `src/app/api/enrollment/[id]/comments/[cid]/route.ts`
- **Ảnh hưởng**: Health CS, ACA, and Medicare create/reply/edit flows now keep mention identity stable, show canonical name chips, support keyboard/screen-reader selection, and send edit mention notifications as a warning-only post-commit side effect.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F20/F21

## 2026-08-10 — Authorize task detail before privileged reads
- **Loại**: fix, security
- **Cái gì**: Task detail now resolves all non-manager scope predicates before loading comments, activity, metadata, or signing attachment URLs. Activity is excluded at the detail query for roles that cannot view it instead of being loaded and stripped afterward.
- **Vì sao**: The previous parallel load performed privileged reads and minted signed URLs for arbitrary task IDs before returning 403 to unauthorized actors.
- **File**: `src/app/api/tasks/[id]/detail/route.ts`
- **Ảnh hưởng**: Unauthorized task-detail requests stop after authorization; manager and authorized role behavior remains unchanged while non-owner responses avoid activity queries.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F15

## 2026-08-10 — Expire and invalidate task detail cache safely
- **Loại**: fix, perf
- **Cái gì**: Added a five-minute TTL and explicit invalidation to the client task-detail cache, and changed drawer reload to return success/failure while preserving the last committed detail and showing a Retry affordance on failure.
- **Vì sao**: Detail payloads contain one-hour signed attachment URLs; an unbounded cache and swallowed reload errors could keep dead links and stale collaboration data in an open tab.
- **File**: `src/lib/tasks/detail-cache.ts`, `src/lib/tasks/detail-cache.test.ts`, `src/app/(authed)/tasks/_components/TaskDetailDrawer.tsx`, `src/app/(authed)/tasks/_components/CommentThread.tsx`
- **Ảnh hưởng**: Hover prefetch and task drawers no longer serve expired cache entries; transient reload failures remain recoverable without falsely marking committed comments/files as failed.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F16

## 2026-08-10 — Enforce comment and attachment operation limits
- **Loại**: fix, security
- **Cái gì**: Added shared operation-limit validation for 10,000-character comments, 10 files per comment, a 50MB aggregate attachment cap, and the existing per-file cap. The comment API rejects oversized text before work; attachment uploads re-check the running comment total before reading bytes; the composer mirrors the same messages before upload.
- **Vì sao**: Per-file checks alone left comment text, file count, and aggregate bytes unbounded, allowing accidental or abusive collaboration operations to consume excessive resources.
- **File**: `src/lib/tasks/attachment-limits.ts`, `src/lib/tasks/attachment-limits.test.ts`, `src/app/api/tasks/[id]/comments/route.ts`, `src/app/api/tasks/[id]/attachments/route.ts`, `src/app/(authed)/tasks/_components/CommentThread.tsx`
- **Ảnh hưởng**: Health CS comments and attachments receive deterministic boundary errors on both client and server. This is not malware scanning: magic-byte checks prevent type confusion only; authenticated Office/PDF uploads remain an accepted risk pending owner sign-off.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F17

## 2026-08-10 — Audit same-task collaboration links
- **Loại**: fix, security
- **Cái gì**: Confirmed task comment and attachment writes are routed through atomic commands that validate parent/comment task ownership, added the partial `task_attachments(comment_id)` index, and exposed a restricted read-only audit RPC/script for cross-task and nested reply links.
- **Vì sao**: Foreign-key references alone do not guarantee that a reply or attachment's `task_id` matches its linked comment's task, which could leak collaboration data across detail queries.
- **File**: `supabase/schema.sql`, `scripts/audit-task-collaboration.ts`
- **Ảnh hưởng**: Command paths retain the invariant without adding trigger overhead; operators can prove legacy data is clean before rollout. No direct non-command writer was found, so no trigger was added.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F18

## 2026-08-10 — Align task activity labels with the database vocabulary
- **Loại**: fix
- **Cái gì**: Added a testable `ACTIVITY_LABELS` map covering every allowed task activity type, including attachment and comment edit/delete events, and removed renderer branches for types that cannot exist in `task_activity`. Assignment wording continues to normalize historical removal metadata through `describeActivity`.
- **Vì sao**: Valid attachment events rendered as raw snake_case while dead branches implied unsupported lifecycle events and could drift from the SQL constraint.
- **File**: `src/app/(authed)/tasks/_components/activity-labels.ts`, `src/app/(authed)/tasks/_components/ActivityFeed.tsx`, `src/lib/tasks/activity-events.test.ts`
- **Ảnh hưởng**: Health CS task activity now has complete vocabulary coverage; unknown legacy rows remain readable via the fallback.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F14

## 2026-08-10 — Keep task last-activity actor paired with its timestamp
- **Loại**: fix, security
- **Cái gì**: Persisted `last_activity_by_email` from the same locked mutation that updates `last_activity_at`, excluded system activity from the backfill/read path, kept position-only reorder neutral, and made task archive/overview assignment preserve the human actor pair. The database trigger restores the previous actor when a stale timestamp is clamped.
- **Vì sao**: Deriving the actor from the newest activity row let cron bookkeeping show as the actor for an older human timestamp; independent writers could also split the pair or move it during a presentation-only reorder.
- **File**: `supabase/schema.sql`, `src/lib/tasks/queries.ts`, `src/lib/tasks/last-activity.ts`, `src/app/api/tasks/route.ts`, `src/app/api/tasks/[id]/route.ts`
- **Ảnh hưởng**: Task list metadata, stale/recent activity display, human PATCH/assignment/archive mutations, and legacy metadata fallback now use one deterministic pair; system overdue rows remain audit-only.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F10

## 2026-08-10 — Record assignee removals as unassigned activity
- **Loại**: fix
- **Cái gì**: Assignee removal mutations now write the `unassigned` activity type with `removed` and `next_primary` metadata. The activity renderer normalizes that event and older rows that incorrectly used `assigned` with `meta.removed`.
- **Vì sao**: The old feed described a removal as an assignment to the remaining person, hiding the actual audit action.
- **File**: `src/app/api/tasks/[id]/assignees/[email]/route.ts`, `src/lib/tasks/activity-events.ts`, `src/app/(authed)/tasks/_components/ActivityFeed.tsx`
- **Ảnh hưởng**: Task activity history in Health CS and shared task detail surfaces now communicates assignee removal accurately without rewriting historical rows.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F11

## 2026-08-10 — Create tasks atomically and idempotently
- **Loại**: fix, security
- **Cái gì**: Added `create_task_atomic` with a reporter-scoped request token. Task creation now commits the task, assignee rows, initial stage/assignment cycles, and `created` activity together; rotation, notifications, broadcasts, and display reconciliation run after commit as warning-producing side effects. The create dialog reuses one UUID across retries.
- **Vì sao**: The previous six-step create flow could return 500 after a task already existed, leaving partial history and causing a retry to create a duplicate.
- **File**: `supabase/schema.sql`, `src/app/api/tasks/route.ts`, `src/app/(authed)/tasks/_components/NewTaskDialog.tsx`
- **Ảnh hưởng**: Health CS task creation now fails before any durable row on required-state errors, and an ambiguous/retried submit returns the original task without duplicate audit/cycle rows.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F12

## 2026-08-10 — Make overdue detection atomic and idempotent
- **Loại**: fix, security
- **Cái gì**: Added `mark_task_overdue_atomic`, which conditionally flips an in-progress task, inserts its open overdue event, and records `went_overdue` in one transaction. The cron only resolves recipients and notifies when the RPC returns `true`.
- **Vì sao**: Concurrent cron runs previously ignored the conditional update row count, allowing duplicate events/notifications and leaving a flagged task without a required activity row if a later write failed.
- **File**: `supabase/schema.sql`, `src/app/api/cron/check-overdue/route.ts`
- **Ảnh hưởng**: Overdue transition history is single-writer and rollback-safe; system bookkeeping remains excluded from human last-activity metrics.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F13

## 2026-08-10 — Resolve canonical names for collaboration history
- **Loại**: fix, security
- **Cái gì**: Added a batched historical identity resolver that reads `portal_account` without filtering inactive accounts. Task and Enrollment comment/detail loaders attach `author_name`/`actor_name`, edit-history routes attach `edited_by_name`, and shared rendering uses those names or `Unknown user` instead of guessing from an email local part.
- **Vì sao**: Active mention rosters are not a historical directory; deactivated or nameless authors were previously displayed with an invented name derived from their email.
- **File**: `src/lib/people/display-names.ts`, `src/lib/tasks/detail.ts`, `src/lib/enrollment/detail.ts`, `src/app/api/tasks/[id]/comments/[cid]/edits/route.ts`, `src/app/api/enrollment/[id]/comments/[cid]/edits/route.ts`, `src/app/(authed)/tasks/_components/CommentThread.tsx`
- **Ảnh hưởng**: Health CS, ACA, and Medicare comment, deleted-placeholder, activity, overdue, and edit-history surfaces show stable canonical labels while email remains an internal identity key.
- **Ref**: `docs/superpowers/plans/2026-08-09-task-collaboration-final-plan.md`, F19

---

## 2026-08-10 — Delete task attachment metadata before storage cleanup
- **Loại**: fix, security
- **Cái gì**: Added `delete_task_attachment_atomic`, which removes metadata, records `attachment_deleted`, and bumps task activity in one transaction before best-effort storage cleanup. The DELETE route now returns warnings rather than 500 after a durable metadata commit.
- **Vì sao**: Removing the object first could leave visible metadata pointing to nothing when the database delete failed.
- **File**: `supabase/schema.sql`, `src/app/api/tasks/[id]/attachments/[aid]/route.ts`
- **Ảnh hưởng**: Attachment deletion is durable before storage cleanup; storage or realtime failures no longer turn a successful delete into a retryable error.

## 2026-08-10 — Isolate unsignable task attachments
- **Loại**: fix
- **Cái gì**: Task detail signs each attachment independently and renders unavailable files as a neutral placeholder instead of rejecting the entire comment/activity load.
- **Vì sao**: One missing storage object previously caused the whole drawer to fail with 500.
- **File**: `src/lib/tasks/detail.ts`, `src/lib/tasks/detail.test.ts`, `src/app/(authed)/tasks/_components/CommentThread.tsx`, `src/app/(authed)/tasks/_components/AttachmentPanel.tsx`
- **Ảnh hưởng**: Broken storage rows remain visible as unavailable metadata; healthy comments and files continue rendering.

## 2026-08-10 — Add typed task activity and mutation-result contracts
- **Loại**: feat
- **Cái gì**: Added the shared task activity vocabulary/metadata union and a `MutationResult`/warning helper for post-commit side effects.
- **Vì sao**: SQL writers, API routes, and the activity renderer previously drifted on allowed event names and had no common 2xx-with-warnings contract.
- **File**: `src/lib/tasks/activity-events.ts`, `src/lib/tasks/activity-events.test.ts`, `src/lib/tasks/mutation-result.ts`
- **Ảnh hưởng**: Future task collaboration mutations can share one typed event contract; unknown historical rows remain tolerated.

## 2026-08-10 — Clamp task version and activity timestamps monotonically
- **Loại**: fix, security
- **Cái gì**: Added the `tasks_updated_at_monotonic` trigger, made `touchLastActivity` return the committed `updated_at`, and returned that value from the task comment API as the optimistic-concurrency token.
- **Vì sao**: Slow comment/attachment writers could commit an older application timestamp after a newer PATCH, causing stale tokens and inconsistent last-activity display.
- **File**: `supabase/schema.sql`, `src/lib/tasks/last-activity.ts`, `src/lib/tasks/last-activity.test.ts`, `src/app/api/tasks/[id]/comments/route.ts`
- **Ảnh hưởng**: All task writers are protected at the database column; callers that patch after commenting now receive the actual committed version.

## 2026-08-10 — Add read-only task collaboration reconciliation audit
- **Loại**: chore, security
- **Cái gì**: Added a read-only `audit-task-collaboration.ts` report plus restricted Postgres audit functions for comment/activity gaps, unsignable attachments, last-activity actor mismatches, overdue gaps, and duplicate-comment candidates. Extended the task activity constraint with edit/delete event types needed by later atomic commands.
- **Vì sao**: Collaboration repairs need reproducible baseline evidence and must never infer a destructive repair from duplicate text or a partial activity trail.
- **File**: `scripts/audit-task-collaboration.ts`, `supabase/schema.sql`
- **Ảnh hưởng**: Service-role operators gain read-only reconciliation output; no user-facing mutation or automatic repair is performed.


## 2026-08-10 — Preserve initial Enrollment stage history in create RPC
- **Loại**: fix
- **Cái gì**: `create_enrollment_atomic` now writes the initial `enrollment_stage_history` row in the same transaction as the record and first stage cycle.
- **Vì sao**: Moving create out of the route removed the old best-effort history write; without this, newly created records had cycle data but no initial stage transition.
- **File**: `supabase/schema.sql`, `supabase/rollouts/2026-08-09-enrollment-stage-time-schema.sql`
- **Ảnh hưởng**: Only new Enrollment records with a stage receive the initial history row; no existing data is changed.

## 2026-08-10 — Add scoped live stage-dwell metrics to Enrollment Overview
- **Loại**: feat, perf
- **Cái gì**: Added a paginated, count-guarded stage-cycle query scoped by visible enrollment record IDs, restricted to completed live dwell cycles from the last 90 days. The Overview now shows median/p75 time-in-stage and an explicit insufficient-sample state; archived stage labels remain readable for historical rows.
- **Vì sao**: Stage dwell must respect record visibility rather than cycle owner snapshots, avoid PostgREST truncation, exclude zero-second terminal markers/backfill data, and remain distinct from existing create-to-close cycle time.
- **File**: `src/lib/enrollment/stage-metrics.ts`, `src/lib/enrollment/stage-metrics.test.ts`, `src/lib/enrollment/overview-data.ts`, `src/lib/enrollment/overview-types.ts`, `src/lib/enrollment/overview.ts`, `src/app/(authed)/enrollment/_components/EnrollmentOverview.tsx`, `src/app/api/enrollment/overview/route.ts`
- **Ảnh hưởng**: Overview adds one metrics section and extra bounded reads; list/detail behavior and existing `cycleTime` semantics are unchanged.


## 2026-08-10 — Route Enrollment mutations through atomic stage tracking RPCs
- **Loại**: feat, fix
- **Cái gì**: Enrollment create, patch, and archive now call the atomic RPCs so record updates, stage cycles, stage history, and mutation activities share one transaction. Comment and attachment mutations use `enrollment_touch_activity` and retain their existing activity/notification behavior.
- **Vì sao**: The previous routes committed the record first and wrote stage history/activity best-effort afterward, allowing stage-time invariants and audit history to drift when a side effect failed.
- **File**: `src/app/api/enrollment/route.ts`, `src/app/api/enrollment/[id]/route.ts`, `src/app/api/enrollment/[id]/comments/route.ts`, `src/app/api/enrollment/[id]/comments/[cid]/route.ts`, `src/app/api/enrollment/[id]/attachments/route.ts`, `src/app/api/enrollment/[id]/attachments/[aid]/route.ts`
- **Ảnh hưởng**: Enrollment mutation conflict/schema errors are surfaced explicitly; notifications, broadcasts, storage cleanup, and existing permission checks remain best-effort/unchanged outside the durable mutation transaction.


## 2026-08-10 — Expose Enrollment stage-time fields and fail closed on schema drift
- **Loại**: feat, fix
- **Cái gì**: Enrollment queries now select the four stage-time/activity tracking columns, shared schema-drift errors return an explicit 503, and missing-column fallbacks only apply to the specific legacy columns they name. Added pure helpers/tests for current-stage dwell and duration summaries.
- **Vì sao**: Deploying application code before the tracking rollout must not silently return records with tracking fields missing; duration calculations also need one reusable, testable contract.
- **File**: `src/lib/enrollment/schema-errors.ts`, `src/lib/enrollment/stage-time.ts`, `src/lib/enrollment/queries.ts`, `src/lib/enrollment/types.ts`, `src/lib/enrollment/overview-data.ts`, `src/lib/enrollment/overview-types.ts`
- **Ảnh hưởng**: Enrollment list/detail/overview now require the tracking schema and can report migration drift instead of masking it; legacy description/custom-values fallbacks remain narrowly scoped.


## Unreleased

## 2026-08-09 — Add idempotent Enrollment stage-time backfill
- **Loại**: chore
- **Cái gì**: Thêm backfill rollback-safe theo record watermark, khôi phục initial stage visits, materialize history source classification, seed current dwell/entry markers, normalize human activity actors và validate tracking invariants.
- **Vì sao**: Backfill phải chạy sau atomic RPC deployment để không chụp mutation hậu-commit cũ, không ghi đè live measurements và chạy lại cho cùng kết quả.
- **File**: `supabase/rollouts/2026-08-09-enrollment-stage-time-backfill.sql`
- **Ảnh hưởng**: Historical Enrollment ACA/Medicare stage cycles và denormalized tracking fields; production script cần chạy sau code rollout.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-stage-time-tracking.md`, CODEX-06/CODEX-07

## 2026-08-09 — Add Enrollment stage-time RPC scratch assertions
- **Loại**: test
- **Cái gì**: Thêm rollback-only PostgreSQL assertions cho create/PATCH/archive, terminal markers, owner snapshot, monotonic timestamps, invalid activity/fields, idempotent archive và database invariants.
- **Vì sao**: SQL RPC correctness không được chứng minh bằng TypeScript tests; fixture dùng stage set ACA đã seed và không để lại dữ liệu.
- **File**: `supabase/rollouts/2026-08-09-enrollment-stage-time-test.sql`
- **Ảnh hưởng**: Chỉ scratch database; production data không bị ghi.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-stage-time-tracking.md`, CODEX-08/CODEX-16

## 2026-08-09 — Add atomic Enrollment stage mutation RPCs
- **Loại**: feat, security
- **Cái gì**: Thêm `patch_enrollment_atomic`, `create_enrollment_atomic`, `archive_enrollment_atomic` và `enrollment_touch_activity`; các RPC khóa record, enforce monotonic `updated_at`, normalize email, ghi cycle/history/activity trong cùng transaction và fail closed với unknown fields/invalid activity.
- **Vì sao**: Ngăn stale overwrite, thiếu stage history/cycle, terminal/archive tracking gap và actor/email scope drift.
- **File**: `supabase/schema.sql`, `supabase/rollouts/2026-08-09-enrollment-stage-time-schema.sql`
- **Ảnh hưởng**: Enrollment ACA/Medicare mutation paths; routes chưa chuyển sang RPC cho tới Task 5.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-stage-time-tracking.md`, CODEX-03/CODEX-05/CODEX-10/CODEX-11/CODEX-13/CODEX-16

## 2026-08-09 — Add Enrollment stage-time tracking schema
- **Loại**: feat
- **Cái gì**: Thêm các mốc stage/activity trên `enrollment_records` và bảng `enrollment_stage_cycles` với unique open-cycle invariant, source tracking, terminal-marker distinction, index và RLS.
- **Vì sao**: Tạo nền schema cho stage dwell/revisit metrics mà không tách cycle khi chỉ đổi owner và không làm thay đổi semantics usage count của Config archive.
- **File**: `supabase/schema.sql`, `supabase/rollouts/2026-08-09-enrollment-stage-time-schema.sql`
- **Ảnh hưởng**: Enrollment ACA/Medicare; chưa có route nào đọc/ghi cycle cho tới các task tiếp theo.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-stage-time-tracking.md`, CODEX-02/CODEX-03/CODEX-04

## 2026-08-09 — Prevent comment mention menu from covering composer actions
- **Loại**: fix
- **Cái gì**: Menu gợi ý khi gõ `@` được portal ra ngoài drawer, neo theo vị trí caret và tự chọn hướng mở. Composer docked ở đáy luôn mở menu lên trên; reply composer tự chọn phía còn đủ chỗ. Menu tự đo lại khi textarea resize, viewport resize hoặc vùng comment scroll.
- **Vì sao**: Menu cũ render absolute bên trong khung `overflow-hidden`, nên ở đáy Enrollment/CS drawer nó mở xuống, bị cắt và đè lên Attach/Clear/Send.
- **File**: `src/app/(authed)/tasks/_components/CommentThread.tsx`
- **Ảnh hưởng**: Mention picker dùng chung trong comment của Health CS, ACA và Medicare; logic lưu mention và gửi comment không đổi.
- **Ref**: user screenshot 2026-08-09

## 2026-08-09 — Backfill Agent for generated Enrollment QA samples
- **Loại**: fix, data
- **Cái gì**: Mở rộng `--backfill-agents` từ 27 fixture hardcode sang cả bộ generated QA, nhưng chỉ nhận record đồng thời có Client Name bắt đầu bằng `[Sample QA]` và FUB thuộc đúng `https://sample.qa/enrollment-{program}/...`. Có thêm `--dry-run`; assignment round-robin dùng toàn bộ tập QA đã sort để rerun sau partial write không làm lệch mapping.
- **Vì sao**: Audit cũ nhầm 640 generated QA records là non-sample vì chúng không nằm trong mảng fixture hardcode. Do đó backfill báo xong 27 record nhưng list vẫn còn 320 ACA + 320 Medicare hiển thị `Assign` ở cột Agent.
- **File**: `scripts/seed-enrollment-samples.mjs`
- **Ảnh hưởng**: Chỉ sample Enrollment có hai marker QA nghiêm ngặt và `agent_email IS NULL`; record khách thật và Agent đã có sẵn không bị thay đổi.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-permission-final.md`, post-rollout correction

## 2026-08-09 — Recommend colors for new dropdown values
- **Loại**: fix
- **Cái gì**: Config automatically assigns the least-used color from the shared dropdown palette when an admin adds a Category, custom dropdown option, or Enrollment option without manually choosing a color. The Config color cell previews the same softened/tinted badge treatment used by its consumer while retaining a small raw-color picker for overrides. The visible `Auto` button cycles through the remaining recommendations and stays available after a manual override.
- **Vì sao**: The native picker displayed the stored saturated hex while List/Detail rendered a transformed badge, so admins could not see the actual result; Category/custom creation could also submit `null` despite showing a gray picker.
- **File**: `src/app/(authed)/config/_components/ConfigClient.tsx`, `src/lib/table-config/value-colors.ts`
- **Ảnh hưởng**: Dropdown-value creation and color editing in Health CS, ACA, and Medicare Config. Existing List/Detail/Create badge colors and stored existing values are unchanged.
- **Ref**: user request 2026-08-09

## 2026-08-09 — Searchable custom dropdown/person selection lifecycle
- **Loại**: refactor-logic, fix
- **Cái gì**: Custom dropdown/person cells now use the same anchored searchable selection flow as system fields. Selection still commits only on an existing option, supports the original clear row, closes before saving, skips normalized-equal values, and preserves save-error feedback.
- **Vì sao**: Replacing the native select must not introduce free-form values, blur-triggered saves, duplicate commits, or accidental resets while users search long configured lists.
- **File**: `src/app/(authed)/_shared/EditableCustomCell.tsx`, `src/app/(authed)/_shared/SearchableListboxPanel.tsx`, `src/lib/table-config/values.ts`
- **Ảnh hưởng**: CS custom dropdown/person fields in list/detail and Enrollment custom fields; text/number/date/link/checkbox behavior remains unchanged.
- **Ref**: `docs/superpowers/plans/2026-08-09-searchable-dynamic-dropdowns.md`, Task 7

## 2026-08-09 — Khóa nội dung chính Enrollment đối với CS worker
- **Loại**: fix, security
- **Cái gì**: Tách capability `canEditContent` cho Client Name, FUB Link và Description. Manager, agent-owner/assistant và creator được sửa; Caller/Responsible chỉ làm workflow nên ba field này read-only. API PATCH áp cùng guard và trả 403, không chỉ disable UI.
- **Vì sao**: Enrollment trước đây dùng `canEditFields` cho cả nội dung chính lẫn dữ liệu vận hành, khiến CS worker sửa được thông tin mà bên Health CS chỉ manager/agent-owner/reporter được sửa.
- **File**: `src/lib/enrollment/access.ts`, `src/app/api/enrollment/[id]/route.ts`, `src/app/(authed)/enrollment/_components/EnrollmentClient.tsx`, `src/lib/enrollment/capabilities.test.ts`
- **Ảnh hưởng**: ACA và Medicare detail drawer. Caller/Responsible vẫn đổi Stage/Reopen và các field vận hành Enrollment theo matrix hiện tại; quyền create, QC, archive, assign và transfer agent không đổi.
- **Ref**: user request 2026-08-09; Health CS `canEditContent` precedent

## 2026-08-09 — Chỉ default Enrollment Assignee filter cho plain worker
- **Loại**: fix
- **Cái gì**: Filter mặc định `Responsible/Assignee = current user` chỉ được khởi tạo cho plain worker. Manager mở toàn bộ dữ liệu; agent và assistant mở toàn bộ record đã được server giới hạn trong agent scope của họ, không bị lọc tiếp theo tên cá nhân.
- **Vì sao**: Điều kiện cũ dùng `!canManageOptions`, nên vô tình áp default cá nhân cho mọi non-manager và che mất record hợp lệ của agent/assistant trong cùng scope.
- **File**: `src/app/(authed)/enrollment/page.tsx`, `src/app/(authed)/enrollment/_components/EnrollmentClient.tsx`
- **Ảnh hưởng**: ACA và Medicare initial list filters; không đổi server visibility, quyền mutation hoặc hành vi khi người dùng tự chọn/reset filter.
- **Ref**: user request 2026-08-09

## 2026-08-09 — Enforce Enrollment agent scope and explicit export permission
- **Loại**: security, breaking
- **Cái gì**: ACA/Medicare now enforce the same agent/assistant scope on list, overview, export, deep links and every record-by-ID API. Mutation rights are split by action: agent-owner/assistant controls QC, people assignment and archive; caller/responsible can edit workflow fields and change/reopen stage; creator can edit fields; managers retain all actions. Agent transfer is reserved for manager, agent-owner/assistant or creator. Creating a record requires manager access or ownership/assistant scope for the selected agent. Task and Enrollment exports now require the independent `task.export` permission in both UI and API.
- **Vì sao**: Service-role reads previously allowed out-of-scope UUID access, a single broad client predicate exposed controls the server should reject, and manager status alone was an implicit data-export entitlement.
- **File**: `src/lib/enrollment/access.ts`, `src/lib/enrollment/scope.ts`, `src/app/api/enrollment/**`, `src/app/(authed)/enrollment/**`, `src/lib/table-config/export-access.ts`, `src/app/api/tasks/export/route.ts`, `src/lib/rbac/permissions.ts`, `supabase/schema.sql`
- **Ảnh hưởng**: Scoped agents/assistants only see records for agents they cover; null-agent records fail closed for scoped viewers. Plain task workers keep the shared queue view but cannot create unless they have agent scope. Existing managers without `task.export` lose Export until the permission is granted. Health CS permission behavior was verified and intentionally not changed.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-permission-final.md`; commits `1e5a763`…`ff12606`

## 2026-08-09 — Thêm chế độ seed assistant có guard
- **Loại**: feat, security
- **Cái gì**: Seed script chỉ tạo assistant membership khi người chạy truyền explicit `cs:agent` allow-list, bật `SEED_ALLOW_ASSISTANTS=1`; hỗ trợ `--dry-run`, in target database và toàn bộ pair trước khi ghi.
- **Vì sao**: Assistant có quyền ngang agent-owner; tự chọn active account hoặc chạy nhầm production có thể cấp quyền truy cập dữ liệu ngoài ý muốn.
- **File**: `scripts/seed-enrollment-samples.mjs`
- **Ảnh hưởng**: Không có write mặc định; chỉ các pair hợp lệ trên môi trường được xác nhận mới được upsert vào `agent_members`.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-permission-final.md`; Phase 0 Task 0.2

## 2026-08-09 — Gán agent hợp lệ cho enrollment sample
- **Loại**: feat
- **Cái gì**: Enrollment sample seed lấy roster từ giao của `task_agents` và active `portal_account`, phân bổ agent round-robin ổn định với cùng roster, ghi `agent_email` cho record mới và hỗ trợ `--backfill-agents` cho sample cũ.
- **Vì sao**: Sample cũ không có agent nên không thể kiểm thử permission/scope agent-assistant; chỉ đọc `task_agents` có thể chọn account inactive mà API Enrollment từ chối.
- **File**: `scripts/seed-enrollment-samples.mjs`
- **Ảnh hưởng**: Chỉ sample records có FUB link nằm trong fixture; backfill chỉ cập nhật `agent_email` đang null và không tải/chạm record ngoài sample.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-permission-final.md`; Phase 0 Task 0.1

## 2026-08-09 — Làm drift test SLA kiểm tra mọi khai báo SQL
- **Loại**: test, refactor-logic
- **Cái gì**: Các test đồng bộ SLA đọc toàn bộ SQL matches bằng `matchAll`, thay vì chỉ kiểm tra match đầu tiên; mọi khai báo default tìm được phải khớp với TypeScript constant.
- **Vì sao**: `task_reminder_settings.todo_hours` có cả CREATE và ALTER declaration, nên đọc một match có thể bỏ sót drift ở declaration còn lại.
- **File**: `src/lib/tasks/sla-config.test.ts`
- **Ảnh hưởng**: Chỉ tăng độ tin cậy verification; không thay đổi runtime/API.
- **Ref**: `docs/superpowers/plans/2026-08-07-sla-config-section.md`; finding B-02

## 2026-08-09 — Rollback SLA editor sau save lỗi và Reset
- **Loại**: fix
- **Cái gì**: SLA row đồng bộ lại hour/minute khi rule prop thay đổi (bao gồm Reset), và khôi phục giá trị trước đó nếu POST save thất bại; các commit UI cũ hơn bị bỏ qua khi đã có commit mới.
- **Vì sao**: trước đây local state chỉ khởi tạo một lần, nên Reset thành công vẫn hiển thị override cũ; network/API failure cũng để UI hiển thị giá trị chưa được lưu.
- **File**: `src/app/(authed)/config/_components/ConfigSlaSection.tsx`
- **Ảnh hưởng**: Chỉ hiển thị/trạng thái SLA admin editor; không đổi giá trị đã lưu hoặc API contract.
- **Ref**: `docs/superpowers/plans/2026-08-07-sla-config-section.md`; findings stale Reset/save failure

## 2026-08-09 — Serialize SLA rule saves per row
- **Loại**: fix
- **Cái gì**: SLA rule dropdowns và Reset bị khóa theo từng row trong lúc request đang bay; parent dùng functional state update để các row khác nhau không ghi đè lẫn nhau khi save đồng thời.
- **Vì sao**: trước đây `savingKey` chỉ theo dõi một row và callback save dùng snapshot `rules` cũ, nên thao tác nhanh hoặc save hai row cùng lúc có thể để response cũ xoá mất thay đổi mới.
- **File**: `src/app/(authed)/config/_components/ConfigSlaSection.tsx`
- **Ảnh hưởng**: Chỉ SLA admin editor; mỗi row vẫn có thể save độc lập, không đổi API/storage.
- **Ref**: `docs/superpowers/plans/2026-08-07-sla-config-section.md`; finding SLA save race

## 2026-08-09 — Giới hạn lựa chọn phút theo bounds SLA
- **Loại**: fix
- **Cái gì**: SLA editor lọc minute options theo hour selection, không còn offer `0h 0m` hoặc các tổ hợp vượt quá `168h`; khi đổi giờ, phút hiện tại được clamp về lựa chọn hợp lệ gần nhất.
- **Vì sao**: UI trước đó cho chọn `168h 55m` dù API từ chối trên 10,080 phút, khiến giá trị hiển thị khác giá trị lưu.
- **File**: `src/lib/tasks/sla-config.ts`, `src/lib/tasks/sla-config.test.ts`, `src/app/(authed)/config/_components/ConfigSlaSection.tsx`
- **Ảnh hưởng**: Chỉ SLA admin editor; API bounds, storage và overdue computation không đổi.
- **Ref**: `docs/superpowers/plans/2026-08-07-sla-config-section.md`; finding B-01

## 2026-08-09 — Hiển thị neutral state cho option Enrollment chưa chọn
- **Loại**: fix
- **Cái gì**: Các identity option badge chưa có giá trị trong Enrollment List dùng neutral background `#f4f5f7` và foreground `#5e6c84`, thay vì bị JSX ghi đè thành nền trong suốt.
- **Vì sao**: Helper palette đã có empty-state trung tính nhưng render path bỏ qua nó khi `option` là `null`, khiến empty value không đồng nhất với badge đã chọn.
- **File**: `src/app/(authed)/enrollment/_components/EnrollmentClient.tsx`
- **Ảnh hưởng**: Chỉ hiển thị List; không đổi option value, payload, permission hay validation.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-task-ui-standardization.md`; source commit `b86ffbb`

## 2026-08-09 — Đồng bộ badge option Enrollment theo hai ngôn ngữ của Health CS
- **Loại**: fix, refactor-logic
- **Cái gì**: Enrollment List phân biệt hai loại badge: Carrier / Payment / AC / Platform / Consent dùng identity badge solid theo màu option, chữ uppercase và không có chevron; Stage giữ workflow-state badge nền tint 0.14 và chỉ hiện chevron khi record editable. Palette và contrast logic dùng `src/lib/enrollment/option-badge.ts`, tái sử dụng `readableTextColor` của CS.
- **Vì sao**: Enrollment option chip nhạt 0.08, chữ thường và chevron luôn hiện nên không cùng design language với CS `CategoryBadge`; Stage lại bị hiển thị affordance dù read-only.
- **File**: `src/lib/enrollment/option-badge.ts`, `src/lib/enrollment/option-badge.test.ts`, `src/lib/tasks/category-colors.ts`, `src/app/(authed)/enrollment/_components/EnrollmentClient.tsx`
- **Ảnh hưởng**: chỉ thay đổi List presentation/affordance; Detail form controls, payload, permission, validation và program-specific fields không đổi. ACA và Medicare dùng chung implementation.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-task-ui-standardization.md`; source commits `f20392e`, `912bb00`

## 2026-08-09 — Chuẩn hóa empty state person field trong Enrollment Create
- **Loại**: fix
- **Cái gì**: `EnrollmentPersonMenu` đổi từ boolean `field` sang surface union `list | form-bare | form-field`. ACA và Medicare Create dùng `form-bare`, nên Agent / Caller / Responsible không còn render pill `Assign` nét đứt của List bên trong border của `CreatePropertyField`; List vẫn giữ CTA `Assign`, Detail vẫn giữ control có border và chevron.
- **Vì sao**: một prop boolean đang gộp hai trách nhiệm khác nhau: surface và border chrome. Empty state List đúng nhưng bị dùng nhầm trong Create.
- **File**: `src/app/(authed)/enrollment/_components/EnrollmentClient.tsx`
- **Ảnh hưởng**: chỉ thay đổi presentation/affordance của person fields; không đổi payload, permission, required validation hoặc cardinality. `agent_email`, `caller_email`, `responsible_enroll_email` vẫn là single-person text fields.
- **Ref**: `docs/superpowers/plans/2026-08-09-enrollment-task-ui-standardization.md`; source commit `c51691f`

## 2026-08-09 — Di chuyển cấu hình SLA vào Health Table Configuration
- **Loại**: feat, fix, refactor-logic, breaking
- **Cái gì**: Chuyển giao diện quản trị `SLA Times` từ modal trên CS Task Board sang tab `SLA Times` trong `/config`; gom các constant UI/validation vào `src/lib/tasks/sla-config.ts`; xoá `SlaRulesModal.tsx`. API `POST /api/admin/task-sla-rules` nay từ chối `duration_minutes` ngoài khoảng 1–10080 phút (tối đa 168 giờ). Thêm test khóa `DEFAULT_SLA_MINUTES` và `DEFAULT_REMINDER_SETTINGS` đồng bộ với `supabase/schema.sql`.
- **Vì sao**: Tập trung toàn bộ cấu hình quản trị vào `/config`, tránh hardcode SLA trong component UI và tránh API chấp nhận giá trị mà UI không thể hiển thị/chỉnh sửa lại.
- **File**: `src/lib/tasks/sla-config.ts`, `src/lib/tasks/sla-config.test.ts`, `src/app/api/admin/task-sla-rules/route.ts`, `src/app/(authed)/config/page.tsx`, `src/app/(authed)/config/_components/ConfigClient.tsx`, `src/app/(authed)/config/_components/ConfigSlaSection.tsx`, `src/app/(authed)/tasks/_components/TaskBoardClient.tsx`, `src/app/(authed)/tasks/_components/SlaRulesModal.tsx`
- **Ảnh hưởng**: Admin quản lý SLA tại `/config`; quyền truy cập vẫn do `loadConfigAdmin()`/manager gate quyết định. Người dùng Task Board vẫn đọc `slaRules` để hiển thị overdue/countdown; không đổi SLA computation, storage shape hoặc read permission. Direct API caller lưu SLA trên 168 giờ sẽ nhận `400` thay vì `200`.
- **Ref**: `docs/superpowers/plans/2026-08-07-sla-config-section.md`; source commits `3ec0616`, `36e41cc`, `30746ba`

## 2026-08-08 — Fix bug UI nhảy A→B→A→B (race condition) ở Enrollment + Config + CS [Phase 0]
- **Loại**: fix, breaking (tăng khả năng gặp 409 khi có người comment — xem Ảnh hưởng)
- **Cái gì**: Review toàn bộ module Task (CS/Enroll/Config) bằng 2 agent độc lập + 1 vòng debate đối kháng. **Phát hiện quan trọng: 1 triệu chứng nhưng 3 nguyên nhân khác nhau**, không phải 1 root cause chung như giả định ban đầu:
  1. **Enrollment — race thật (nguyên nhân chính)**: `refetch()` kiểm tra điều kiện chặn (`pendingRef.size === 0`) **sau** khi request về, thay vì lúc gửi đi. Nên 1 GET xuất phát *trước* lúc ghi commit nhưng về *sau* sẽ đè snapshot cũ lên dữ liệu vừa ghi. Cộng debounce 300ms của realtime → ra đúng nhịp A→B→A→B cách nhau ~0.5s. **Sửa**: bắt `refetchSeqRef` (chỉ refetch mới nhất được áp) + `hadPendingAtIssue` (refetch gửi lúc đang có ghi thì vĩnh viễn không được áp).
  2. **Hệ quả nặng hơn cả bug hiển thị**: sau khi snapshot cũ đè lên, `updated_at` trong state thành giá trị cũ → lần sửa kế gửi `expected_updated_at` sai → **409** → code rollback về đúng bản cũ đó → **record kẹt, không sửa được nữa**. Đây chính là lời giải cho lỗi "Task was updated by someone else" gặp trong lúc test trước đó — lỗi thật, không phải do tab giữ state cũ.
  3. **CS**: đã có 4 ref canh từ trước nên hiếm gặp, nhưng response bị giữ lại thì **bị vứt luôn** (kèm cả update của người khác) cho tới ping kế tiếp. **Sửa**: đánh dấu `tasksRefetchDirtyRef` và chạy lại khi mutation settle, thay vì bỏ.
  4. **Config — KHÔNG phải race**: optimistic giữ nguyên thứ tự mảng, còn echo từ server thì sort lại (khoá sort đầu tiên là `hidden_default`) → dòng vừa toggle bị đẩy xuống cuối bảng ~1s sau; đồng thời server ép thêm field mà client không áp (`show_in_detail=true` khi set Required cho cột custom) → nút "In detail" tự bật lên sau 1s. **Sửa**: tách luật ép field thành **1 hàm dùng chung `applyColumnPatchInvariants()`** gọi bởi CẢ server route lẫn optimistic update ở client (không thể lệch nhau nữa), và tách comparator thành `sortConfigEditorColumns()` dùng chung cho cả list lẫn optimistic. Thêm khoá 8 toggle khi đang lưu để chặn đường race 2-lần-bấm.
  5. `touchLastActivity()` giờ bump luôn `updated_at` — trước đó chỉ ghi `last_activity_at`/`stale_reminded_at`, nghĩa là nội dung hiển thị của dòng đổi mà version không đổi (đã verify: schema **0 trigger** tự bump `updated_at`, mọi route tự set tay).
- **Vì sao**: 2 phương án "hiển nhiên" đều bị chính người đề xuất rút lại sau debate — (a) dùng `updated_at` làm khoá so sánh mới/cũ: **sai**, vì có đường ghi đổi nội dung mà không bump version, và timestamp do app sinh trên nhiều serverless instance nên lệch đồng hồ; (b) dùng TanStack Query `cancelQueries`: **không đủ**, vì request gây lỗi *sinh ra giữa lúc mutation đang bay*, lúc `cancelQueries` chạy chưa có gì để cancel.
- **File**: `enrollment/_components/EnrollmentClient.tsx`, `tasks/_components/TaskBoardClient.tsx`, `lib/tasks/last-activity.ts`, `lib/table-config/columns.ts` (2 hàm mới dùng chung + 9 test), `api/config/columns/[id]/route.ts`, `config/_components/ConfigClient.tsx`
- **Ảnh hưởng**: **Cần theo dõi** — vì `updated_at` giờ được bump khi có comment, người đang mở task từ trước lúc ai đó comment mà sửa task sẽ gặp 409 "updated by someone else" thường hơn trước. Đây là đánh đổi có chủ đích (version giờ phản ánh đúng thay đổi), nhưng nếu gây phiền thì hướng xử lý đúng là tự rebase khi 409 (Phase 2), không phải quay lại để version nói dối.
- **Ref**: `docs/superpowers/plans/2026-08-08-task-module-state-architecture.md` (plan đầy đủ 5 phase; đây mới là Phase 0 "chặn máu"). Phase 1-2 (tách state optimistic khỏi state server thành primitive dùng chung cho cả 3 module) và Phase 3 (perf: module hiện **không có `React.memo`** nào, 1 lần sửa ô Enrollment = ~100 API call ở 50 user) chưa làm.

### Sửa tiếp sau vòng review Phase 0 (cùng đợt)
Cho 1 agent review lại đúng phần code Phase 0 vừa viết, nó bắt được **2 lỗi do chính đợt sửa này gây ra** + 3 lỗi sẵn có:
- **(do đợt này gây ra) Bump `updated_at` khi comment làm hỏng luồng comment→sửa**: `POST /api/tasks/[id]/comments` chỉ trả `{comment}`, không trả `updated_at` mới → state của board giữ token cũ → sửa task ngay sau khi comment bị **409**, và đường rollback còn cài lại token cũ + tái kích hoạt cooldown 3s nên task kẹt tới khi ngừng bấm 3s. **Sửa**: cả 2 route comment (CS + Enrollment) nay trả `parent_updated_at`, `CommentThread` (dùng chung) đẩy ngược lên qua `onParentUpdatedAt` để list cập nhật token. Enrollment vốn đã trả `record` nhưng client bỏ qua — nay cùng dùng 1 field chung.
- **(do đợt này gây ra) Sort lại mảng optimistic ở Config làm dòng "teleport"**: dòng chỉ có animation khi đang kéo-thả, nên sort lại lúc toggle khiến dòng **biến mất khỏi dưới con trỏ ngay lập tức** → mất luôn phản hồi thị giác, user tưởng nút không ăn. **Sửa gốc**: bỏ hẳn việc sort editor theo `hidden_default` (dùng `sortColumns` thuần theo position), đánh dấu cột ẩn bằng cách làm mờ dòng. Việc này còn sửa 1 lỗi dữ liệu có sẵn: `handleDragEnd` ghi `position = index+1` theo thứ tự editor, nên mỗi lần kéo-thả là **ghi cứng luôn thứ tự "cột ẩn nằm cuối" vào position thật**, bỏ ẩn sau đó thì cột kẹt lại dưới cùng.
- **Khoá toggle khi đang lưu là hướng sai** (thêm ở 0.5): `busy` là biến global nên khoá **toàn bộ 8 toggle của mọi dòng** ~0.5-1s → bấm toggle thứ 2 bị **nuốt im lặng**, khiến chính tiêu chí nghiệm thu "2 toggle trong 500ms đều phải lưu" không thể đạt. **Sửa**: bỏ khoá, thay bằng đếm số PATCH đang bay — chỉ patch cuối cùng settle mới gọi refresh (patch còn bay thì snapshot server chưa chứa nó, áp vào sẽ revert toggle kia).
- **Cờ hoãn-refetch không bao giờ chạy tới**: cờ được set *trong* handler response, nhưng chỗ chạy lại chỉ nằm ở `finally` của mutation — mà mutation thường settle **trước** khi response bị giữ lại về, nên flush chạy rồi mới có cờ → không bao giờ chạy lại. **Sửa**: nếu lúc đó không còn ghi nào đang bay thì chạy lại ngay tại chỗ; đồng thời xoá cờ khi có lần áp thành công (trước đó cờ kẹt `true` vĩnh viễn, gây refetch thừa).
- **`refreshScope` nằm trong `try` của Config**: GET lỗi sẽ rollback một lần ghi **đã thành công** — nút bật lại về cũ trong khi server đang giữ giá trị mới. **Sửa**: đưa ra ngoài `try`. Rollback cũng đổi từ khôi phục nguyên mảng sang **chỉ khôi phục đúng cột đó**, để không xoá mất chỉnh sửa cột khác đang bay.
- **`createRecord`/`archiveRecord` không đăng ký vào `pendingRef`** → refetch chạy song song coi là "sạch" và áp vào: record vừa tạo biến mất, record vừa archive sống lại. **Sửa**: đăng ký như mọi write khác.

## 2026-08-08 — Thông báo chuyển từ banner chèn layout sang toast nổi (toàn app)
- **Loại**: fix (UX)
- **Cái gì**: các thông báo trạng thái trước đây render **trong luồng layout**, nên khi hiện lên là **đẩy nguyên bảng xuống** và khi tắt thì giật ngược lên — rất khó chịu khi đang thao tác giữa bảng. Gom thành 1 component chung `_shared/Toast.tsx` (nổi, `fixed`, tự tắt sau 5s, có nút đóng, xếp chồng được) và áp cho: Config (`notice`), Account Manager (`error`/`message`), Role Manager (`error`/`message`). Đồng thời gộp luôn 2 toast tự chế khác nhau đang có ở CS và Enrollment về dùng chung component này (trước đó mỗi chỗ 1 kiểu). Bỏ effect tự-xoá-lỗi trùng lặp ở Enrollment vì Toast đã lo.
- **Vì sao**: user phản ánh trực tiếp trên màn Config — "cái này nó sẽ đẩy cái bảng xuống không tiện lắm", yêu cầu sửa cho tất cả các phần.
- **File**: `_shared/Toast.tsx` (mới), `config/_components/ConfigClient.tsx`, `account-manager/AccountManagerClient.tsx`, `role-manager/RoleManagerClient.tsx`, `tasks/_components/TaskBoardClient.tsx`, `enrollment/_components/EnrollmentClient.tsx`
- **Ảnh hưởng**: không đổi logic nghiệp vụ. Timer auto-dismiss giữ trong ref nên parent re-render không làm reset đếm ngược.

## 2026-08-08 — Nhãn cột (label) trong Create/Detail/Filter/Kanban giờ đọc live từ table_column, không hard code
- **Loại**: fix, refactor-logic
- **Cái gì**: Audit (2 subagent song song + 2 subagent phản biện kiến trúc) phát hiện: admin ĐƯỢC PHÉP đổi tên (label) mọi cột kể cả cột hệ thống qua `/config` → Table Columns (`canEditColumnField` cho phép `label` với `is_system=true`), nhưng rất nhiều nơi hiển thị nhãn đó bằng chữ hard code thẳng trong JSX, không đọc `table_column.label` — nên đổi tên trong Config không có tác dụng gì ở các chỗ đó. Đã sửa toàn bộ: (1) CS `NewTaskDialog`/`TaskDetailDrawer` — mọi nhãn field (Client Name, FUB Link, Description, Priority, Category, Agent, Assignee, Stage, Created by, Assignees, QC Review) giờ đọc `columnByKey.get(key)?.label ?? <chữ cũ làm fallback>`. (2) Enrollment `EnrollmentDrawer`/`NewEnrollmentDialog` — tương tự cho toàn bộ field (Client Name, FUB, Description, Stage, Due date, Payment, Carrier, AC, Consent, Platform, Agent, Caller, Responsible/Assignee, Created by, PCP 2025/2026, QC). (3) 2 ô List-cell Enrollment (`pcp2026`, `due`) trước đó hard code lệch khỏi pattern đúng đã có sẵn 2 dòng kế bên — sửa khớp. (4) Filter dropdown ở toolbar (cả CS lẫn Enrollment: Agent/Category/Status/Priority/Stage/Carrier/Payment/Caller/Responsible) cũng đọc label live thay vì chữ cứng. (5) CS Kanban board trước giờ KHÔNG hề nhận `visibleColumnKeys`/config gì cả — ẩn cột Priority/Category/QC trong Config chỉ ẩn được ở Create/Detail/List, card Kanban vẫn hiện — nay Kanban nhận `visibleColumnKeys` (từ `adminVisibleColumnKeys`, xuyên suốt `KanbanBoard → Column → SortableCard → TaskCard`) và ẩn đúng 3 badge đó khi cột bị ẩn.
- **Cơ chế dùng chung** (để tránh lặp lại kiểu "bảng dịch hard code" mà session này đã bác bỏ 1 lần cho Required-field): mỗi component cha (`TaskBoardClient.tsx`, `EnrollmentClient.tsx`) build 1 `columnByKey: Map<key, column>` DUY NHẤT từ danh sách cột ĐÃ resolve sẵn cho List view (`taskListColumnConfig`/`columns` — vốn đã đúng label/Medicare-relabel), không tạo file/hàm helper dùng chung mới, không build lại từ config thô lần 2 (tránh mất Medicare relabel).
- **Vì sao**: user yêu cầu review toàn bộ code tìm điểm hard code liên quan cột không tuân theo config; đã cho 2 agent research độc lập + 2 agent debate kiến trúc trước khi viết plan cuối, tránh vừa thiếu (bỏ sót Kanban) vừa thừa (không thêm custom-field render lên Kanban card — đó là tính năng mới, ngoài phạm vi).
- **File**: `tasks/_components/{NewTaskDialog,TaskDetailDrawer,TaskToolbar,KanbanBoard,TaskCard,TaskBoardClient}.tsx`, `enrollment/_components/EnrollmentClient.tsx`
- **Ảnh hưởng**: Vài field đổi hiển thị NGAY LẬP TỨC không cần admin làm gì, vì label thật trong DB khác chữ hard code cũ — đã audit riêng bằng 1 subagent review + query DB trực tiếp để phân biệt 2 loại: (a) **thống nhất lại đúng ý** — CS "Created by"→"Opened by", "QC Review"→"QC", "Assignees"→"Assignee" (số ít), Enrollment "Payment"→"Payment status": tất cả các field này List view VỐN ĐÃ hiện đúng label live này từ trước, chỉ có Detail/Create/Toolbar bị kẹt ở chữ cứng cũ — sau fix mọi nơi khớp nhau, không phải lỗi. (b) **lỗi thật, đã sửa**: CS field Title/Client Name đọc default DB là "Task" (seed cũ có từ trước, chưa ai đổi) — nếu để vậy sẽ LÙI LẠI đúng việc vừa đổi "Title"→"Client Name" ở fix ngay phía trên. Đã sửa tận gốc: update `table_column.label` (`cs.summary`) từ "Task" → "Client Name" trực tiếp trên DB (script tạm, đã chạy + xoá), đồng thời sửa luôn default seed trong `queries.ts` và `schema.sql` để khớp — không hardcode fallback đè lên, giữ đúng nguyên tắc "config là nguồn thật".
- **Ref**: `docs/superpowers/plans/2026-08-07-column-config-hardcoding-audit.md`, `-DRAFT.md`, `-fix.md` (plan cuối sau debate); user "review lại all code, list mọi điểm hard code liên quan đến cột... đáng lẽ mình phải lấy từ database lên á"; 1 subagent review bug sau khi code xong tìm ra 5 điểm nhãn lệch, phân loại 4 OK + 1 lỗi thật đã fix

## 2026-08-07 — Đồng bộ UI Create/Detail giữa CS và Enrollment (ACA/Medicare) + xiết quyền Archive
- **Loại**: breaking (quyền), fix
- **Cái gì**: Rà lại toàn bộ UI 2 cặp Create/Detail (CS: `NewTaskDialog`/`TaskDetailDrawer`; Enrollment: `NewEnrollmentDialog`/`EnrollmentDrawer`), lấy CS làm chuẩn. Sửa 3 điểm lệch thật: (1) field Title/Client Name — CS Create ghi "Title" trong khi CS Detail + cả 2 dialog Enrollment đều ghi "Client Name" → đổi CS Create thành "Client Name" cho khớp. (2) Header của Enrollment Detail có thêm badge màu hiển thị Stage cạnh mã ticket — CS Detail không có (Stage đã hiện đủ ở khối field bên phải) → bỏ badge này. (3) Khung dialog CS Create dùng `rounded` + nền mờ `/45`, còn CS Detail và cả 2 dialog Enrollment đều dùng `rounded-lg` + `/40` → đổi CS Create theo số đông cho khớp. **Quyền Archive (Enrollment)**: nút "Archive record" trước giờ hiện cho bất kỳ ai xem được record (server chặn sau qua `canMutateEnrollmentRecord` — cho phép cả caller/responsible/creator, rộng hơn CS). CS's "Delete task" chỉ hiện cho Manager hoặc chủ Agent (`canDeleteTask`). User xác nhận xiết Enrollment giống CS → thêm `canArchiveEnrollmentRecord()` (server, `lib/enrollment/access.ts`) + `canArchiveEnrollmentRecordClient()` (client, mirror) = Manager HOẶC người tạo record (`created_by_email`) — hẹp hơn hẳn quyền sửa field thường, vì Enrollment không có khái niệm "chủ Agent" như CS nên dùng "người tạo" làm tương đương gần nhất.
- **Vì sao**: user yêu cầu review tổng thể "UI display phải giống nhau... làm giống bên CS á" cho cả 3 phần CS/ACA/Medicare (2 dialog Enrollment dùng chung code, chỉ khác field theo `program`).
- **File**: `tasks/_components/NewTaskDialog.tsx`, `enrollment/_components/EnrollmentClient.tsx`, `lib/enrollment/access.ts` (hàm mới `canArchiveEnrollmentRecord`), `api/enrollment/[id]/route.ts` (DELETE dùng hàm mới thay vì `canMutateEnrollmentRecord`)
- **Ảnh hưởng**: non-manager KHÔNG PHẢI người tạo record (vd chỉ là caller/responsible) sẽ **mất quyền Archive** dù vẫn sửa được field bình thường — cần thông báo trước cho CS Enrollment nếu có ai đang dựa vào việc archive record người khác tạo.
- **Ref**: user "tao cần mày review lại tất cả UI phần create task / xem task... hãy làm giống bên CS á"; AskUserQuestion xác nhận xiết quyền Archive

## 2026-08-07 — Bỏ hết bảng dịch field hardcode trong Required-check + thêm Stage vào Create/Detail (CS)
- **Loại**: refactor-logic, feat
- **Cái gì**: (1) **Xoá hardcode còn sót trong hệ Required**: sau 2 lần fix (2 mục dưới) `findMissingRequiredFields()`/`isAutoGeneratedColumn()` vẫn dựa vào 1 bảng dịch tên cố định (`SYSTEM_COLUMN_FIELD_MAP`) giữa `table_column.key` và tên field DB thật — user chỉ ra đây vẫn là "hardcode column list", không tuân theo config trong DB. Thiết kế lại: `findMissingRequiredFields()` giờ đọc thẳng `column.key` từ `table_column` (live, mỗi request) và tra đúng key đó trong object `fieldValues` caller truyền vào — không còn bảng dịch giá trị nào cả. Việc dịch tên (vd DB dùng `agent_email`, cột config dùng key `agent`) chỉ còn ở đúng nơi cần: từng route tự gán inline 1 lần (`{ agent: patch.agent_email }`), không qua module dùng chung — nên không thể "trôi" ra khỏi DB nữa. Riêng `REQUIRED_CAPABLE_SYSTEM_KEYS` (`columns.ts`) chỉ còn là 1 tập hợp **key** (không phải bảng dịch giá trị) để biết field hệ thống nào có ô nhập thật lúc tạo — dùng khoá Required cho field tự sinh (Key, Created by, QC...). Loại "assignee" (cs) khỏi tập này: unassigned là trạng thái hợp lệ (tự về Backlog), không phải "thiếu giá trị". (2) **Thêm Stage/Trạng thái vào Create + Detail (CS)**: trước giờ chỉ chọn được Stage gián tiếp qua cột Kanban/List; nay `NewTaskDialog` có picker Stage (khoá cứng "Backlog" khi chưa chọn Assignee — đúng luật `resolveCreateAssignment()`, mở khoá thành dropdown khi đã có Assignee) và `TaskDetailDrawer` hiện Stage full-width ngay dưới Assignees, tái dùng nguyên logic tương tác của `StatusPill` (khoá overdue cần unlock, Done/Cancel chỉ Reopen qua flow có lý do, ẩn "To Do" sau khi đã từng In Progress) qua prop `size="field"` mới thêm — style row (List/Board) giữ nguyên không đổi.
- **Vì sao**: (1) user yêu cầu lặp lại nhiều lần trong buổi — bất kỳ bảng dịch cố định nào cũng là 1 chỗ có thể lệch khỏi Config thật trong DB theo thời gian (đúng như đã xảy ra 2 lần trước với Priority/In-Detail). (2) user xem task chi tiết + tạo task mới đều muốn thấy/đổi Stage tại chỗ, không phải quay ra bảng ngoài.
- **File**: `lib/table-config/required.ts` (viết lại, không còn bảng dịch), `lib/table-config/columns.ts` (`REQUIRED_CAPABLE_SYSTEM_KEYS` đổi từ map sang set key), `api/tasks/route.ts` + `api/tasks/[id]/route.ts` + `api/enrollment/route.ts` + `api/enrollment/[id]/route.ts` (dịch tên field inline tại chỗ), `tasks/_components/TaskRowItem.tsx` (`StatusPill` export + prop `size`), `tasks/_components/NewTaskDialog.tsx`, `tasks/_components/TaskDetailDrawer.tsx`, `tasks/_components/TaskBoardClient.tsx`
- **Ảnh hưởng**: không đổi RBAC/schema/hành vi Required đã có (chỉ đổi cách code tự kiểm tra chính nó); Stage field mới chỉ ở CS, chưa làm cho Enrollment. Tất cả 4 route Required-check verify lại đúng field cũ (title/description/fub/priority/category/agent CS; 15 field Enrollment).
- **Ref**: user "check cực kì kĩ... không hard code" (lặp 3 lần), "cái stage cũng phải hiện ở đây chứ" + "thêm cái stage vào này cho tao coi"

## 2026-08-07 — Fix 2 lỗi phát hiện lúc test trực tiếp tính năng Required (mục ngay dưới)
- **Loại**: fix
- **Cái gì**: (1) **Toggle "In Detail" hiện sai cho field hệ thống**: `ConfigClient.tsx` hardcode `checked=false` cho mọi field hệ thống bất kể `show_in_detail` thật là gì — nên Client Name/Agent (đã seed `show_in_detail=true`, thật sự có hiện trên form) lại hiện toggle tắt, gây hiểu lầm "field này không có trên form". Sửa: bỏ nhánh hardcode, luôn hiện đúng `column.show_in_detail || column.required` (vẫn giữ `disabled` cho field hệ thống/required — chỉ sửa phần hiển thị, không đổi quyền chỉnh). (2) **Tạo task báo "Priority required." dù đã chọn Medium**: `POST /api/tasks` validate Required ở server nhưng object `fieldValues` truyền vào chỉ có `title/agent_email/category_id` (3 field vốn đã hardcode check riêng) — thiếu hẳn `priority`, `description`, `fub_link`. User tự tick Required cho Priority lúc test Config (xem entry trước) → field này khi tạo task luôn bị báo thiếu dù có giá trị thật, vì server tra `fieldValues.priority` ra `undefined`. Sửa: bổ sung đủ cả 6 field vào `fieldValues`.
- **Vì sao**: cả 2 phát hiện qua test trực tiếp UI, không phải yêu cầu mới — thuộc phạm vi "Required field" đang làm dở, sửa liền không tách task riêng.
- **File**: config/_components/ConfigClient.tsx:769,871 (đã gộp thành 1 chỗ dùng chung), api/tasks/route.ts (thêm `description` làm biến dùng chung, bổ sung `fieldValues`)
- **Ảnh hưởng**: không đổi RBAC/schema. Sửa (2) là **blocker thật** — nếu không sửa, bất kỳ field nào ngoài Title/Agent/Category được tick Required sẽ khiến CS Task không tạo được nữa dù đã điền đủ.
- **Ref**: user test trực tiếp, ảnh chụp màn hình "Priority required."

## 2026-08-04 — Feature mới: Required field thật (Config) + fix đúng cơ chế Hidden/Detail cho Create/Detail (CS + Enrollment)
- **Loại**: feat, fix, breaking (đổi hành vi nút Create: không còn tự khoá, chuyển sang validate-khi-bấm)
- **Cái gì**: Sau 2 lần fix trong ngày (mục dưới) vẫn còn thiếu — user yêu cầu mở rộng thành 1 hệ thống hoàn chỉnh, không chỉ vá bug:
  1. **Required field thật**: `table_column.required` (cột có sẵn nhưng trước giờ chết, không được đọc ở đâu) nay có tác dụng thật — admin bật được cho **mọi cột** (hệ thống lẫn custom) qua toggle switch mới trong `/config` → Table Columns (đổi luôn 4 checkbox Pinned/Hidden/Detail cũ + Required mới sang dạng toggle switch, bỏ chữ label rối mắt). Field tự sinh (Key, Created by/date, Last edited by/time, QC) bị khoá không cho tick Required (không có ô nhập nào để mà thiếu/đủ).
  2. **Khoá chéo**: Required=true tự ép `hidden_default=false` (không ai ẩn được field bắt buộc khỏi Create/Detail, kể cả admin) và tự ép `show_in_detail=true` cho custom field; nút Archive bị khoá khi cột đang Required (phải tắt Required trước). Chặn luôn ở server (không chỉ UI) — 1 cột không thể vừa `pinned=true` vừa `hidden_default=true`, và không thể `required=true` mà `hidden_default=true`.
  3. **Bỏ luật either/or cũ của Enrollment** (Client Name HOẶC FUB Link, 1 trong 2) — thay bằng 2 field độc lập, mỗi field tự có Required riêng. Seed mặc định: Client Name = required, FUB Link = không (giữ gần đúng hành vi cũ nhất — luôn có tên khách khi tạo mới).
  4. **Validate kiểu mới trên Create + Detail** (CS: `NewTaskDialog`, `TaskDetailDrawer`; Enrollment: `NewEnrollmentDialog`, `EnrollmentDrawer`): nút Create **luôn bấm được** (không tự xám nữa) — bấm vào mới kiểm tra, nếu thiếu field Required thì **chặn gửi API, không đóng form**, tô viền đỏ đúng field thiếu (tái dùng style `ring-2 ring-[#ff5630]` có sẵn) + dấu `*` đỏ cạnh label mọi field Required. Detail drawer không có nút Save chung (mỗi field tự lưu khi blur) — field Required bị xoá trống rồi blur thì chặn lưu, **tự trả lại giá trị cũ**, tô đỏ tạm thời cho tới khi user bắt đầu sửa lại (focus vào ô).
  5. **Validate ở server cho cả 4 route** (`POST /api/tasks`, `PATCH /api/tasks/[id]`, `POST /api/enrollment`, `PATCH /api/enrollment/[id]`) qua hàm chung mới `findMissingRequiredFields()` (`src/lib/table-config/required.ts`) — tự đọc `table_column.required` theo scope, không tin riêng client. PATCH chỉ kiểm tra field mà chính request đó đang đổi (không chặn nhầm 1 patch không liên quan).
  6. **Khôi phục đúng cơ chế Hidden cho Create/Detail** (2 lần fix sáng nay bị lỗi — lần 1 gỡ sạch không phân biệt per-user vs admin, lần 2 chỉ áp cho field hệ thống bỏ sót custom field) — giờ Hidden áp dụng **thống nhất cho cả field hệ thống lẫn custom**, hoàn toàn tách khỏi state List View cá nhân của từng user. `show_in_detail`/"Detail" checkbox giữ đúng vai trò cũ: chỉ có ý nghĩa với custom field (opt-in thêm, ngoài việc hiện cột List), field hệ thống không cần nó nên checkbox bị khoá.
  7. Seed data: CS Title/Agent/Category, Enrollment Agent/Client Name → `required=true`; mọi field hệ thống có ô nhập thật trên Create → `show_in_detail=true` (thuần data-hygiene, app không đọc cờ này cho field hệ thống nhưng để dữ liệu phản ánh đúng thực tế). Áp trực tiếp lên Supabase production (data update, không đổi schema) + ghi vào `schema.sql` để môi trường mới cũng có sẵn.
- **Vì sao**: bug gốc (PCP2025 tick Hidden vẫn hiện ở Create) lộ ra 1 lỗ hổng thiết kế lớn hơn — Hidden/Detail/Required/Archive chưa từng được nghĩ như 1 hệ thống thống nhất. User yêu cầu review toàn bộ rồi thiết kế lại cho "hoàn hảo", qua nhiều vòng hỏi-đáp chốt từng quyết định (custom field Hidden luôn thắng Detail; field bắt buộc dùng cờ Required thật thay vì fallback ngầm; validate kiểu chặn-gửi-tô-đỏ thay vì khoá nút; bỏ either/or cũ).
- **File**: lib/table-config/columns.ts, lib/table-config/required.ts (mới), api/config/columns/[id]/route.ts, api/tasks/route.ts, api/tasks/[id]/route.ts, api/enrollment/route.ts, api/enrollment/[id]/route.ts, config/_components/ConfigClient.tsx, tasks/_components/TaskBoardClient.tsx, tasks/_components/NewTaskDialog.tsx, tasks/_components/TaskDetailDrawer.tsx, enrollment/_components/EnrollmentClient.tsx, supabase/schema.sql
- **Ảnh hưởng**: Create/Detail của cả CS lẫn Enrollment đổi hành vi validate (nút không tự khoá nữa, chuyển sang chặn-lúc-bấm + tô đỏ). Enrollment mất luật either/or cũ. Admin có thêm quyền lực mới (Required cho bất kỳ field nào) — cần cẩn thận vì đánh dấu 1 custom field Required cho Enrollment tạo mới sẽ **luôn không thoả được** vì Create dialog của Enrollment chưa có UI custom field (chỉ set được qua Detail sau khi tạo) — validator đã né việc này (`checkCustom: false` khi tạo mới) nhưng admin cần biết giới hạn này. Không đổi RBAC/permission.
- **Ref**: docs/superpowers/plans/2026-08-04-fix-admin-hidden-field-visibility.md (plan gốc hẹp hơn, đã mở rộng nhiều qua hỏi-đáp trực tiếp với user)

## 2026-08-04 — Fix: field hệ thống biến mất khỏi form Tạo/Sửa khi user tự ẩn cột List View (CS + Enrollment)
- **Loại**: fix
- **Cái gì**: `NewTaskDialog`/`TaskDetailDrawer` (CS) và `NewEnrollmentDialog`/`EnrollmentDrawer` (ACA/Medicare) đang dùng chung 1 hàm `isFieldVisible`/`showField` để quyết định field nào hiện trong form Tạo task/record và Chi tiết task/record. Hàm này lại đọc từ `visibleCreateColumnKeys` — tập cột đang hiện trong **List View của chính người dùng đó** (`hiddenTaskListColumnKeys`/`hiddenColumnKeys`, lưu per-user ở bảng `user_table_layout`). Hậu quả: **ai tự ẩn 1 cột hệ thống trong bảng List (chỉ để gọn bảng) thì field đó biến mất luôn khỏi form Tạo task/record và Chi tiết** — kể cả field bắt buộc như Title/Client Name, Category, Priority, Agent, Assignee, Stage. Bug có từ commit `24e9eaa` (2026-08-02, "Fix task and enrollment field visibility") khi generalize nhầm cơ chế `show_in_detail` (vốn chỉ dành cho **custom field**, vẫn đúng và giữ nguyên) sang áp luôn cho **field hệ thống**. Fix: gỡ hoàn toàn `isFieldVisible`/`showField`/`configuredColumnKeys`/`visibleColumnKeys` khỏi 4 component trên — field hệ thống giờ **luôn hiện không điều kiện** (khôi phục đúng hành vi gốc trước commit `24e9eaa`, đã verify bằng diff `git show 24e9eaa~1`), chỉ giữ lại điều kiện nghiệp vụ thật (vd `!isMedicare` cho Payment/Carrier-AC/Consent/Platform/Caller/PCP-2026 ở Enrollment). Cơ chế `show_in_detail` cho custom field không đổi.
- **Vì sao**: user báo "task CS chỉ còn điền được ô Note khi tạo task". Điều tra + verify trực tiếp DB (read-only) xác nhận `table_column.hidden_default` toàn bộ `false` (không phải admin ẩn cột toàn công ty) — nguyên nhân là chính user đã tự ẩn `category, status, priority, slaRemaining, agent, reporter` ở List View của mình lúc 2026-08-04 15:23 UTC, và bug coupling khiến hành động "ẩn cột bảng" (cosmetic, per-user) vô tình xoá luôn khả năng set field đó trên task. Kiểm tra thêm phát hiện Enrollment dính y hệt (cùng commit gây lỗi, cùng cơ chế) dù chưa ai report — sửa gộp luôn theo yêu cầu "fix kĩ".
- **File**: tasks/_components/NewTaskDialog.tsx, tasks/_components/TaskDetailDrawer.tsx, tasks/_components/TaskBoardClient.tsx (xoá `configuredCreateColumnKeys`/`visibleCreateColumnKeys`, giữ nguyên `taskListColumnConfig`/`visibleTaskListColumnConfig` vì vẫn cần cho List/Board table + export), enrollment/_components/EnrollmentClient.tsx (xoá tương tự trong `NewEnrollmentDialog`/`EnrollmentDrawer`, giữ nguyên `visibleColumns`/`hiddenColumnKeys` cho List table)
- **Ảnh hưởng**: **Không đổi RBAC/mutate permission, không đổi schema, không đổi chức năng `/config`** — checkbox Pinned/Hidden/Detail ở `/config` → Table Columns vẫn hoạt động y nguyên cho List/Board table view và cho custom field; chỉ gỡ 1 coupling sai khiến nó lan sang Create/Detail. `user_table_layout` hiện có của `bao.vo@excelplannings.com` (scope cs) không cần xoá — giờ chỉ còn tác dụng đúng phạm vi List View như dự định ban đầu. Đã chạy `tsc --noEmit` (0 lỗi), `vitest run` (419 pass), `eslint` trên 4 file đổi (0 lỗi/cảnh báo).
- **Ref**: bug report trực tiếp từ user + root cause verify qua Supabase read-only query

## 2026-08-03 — Khôi phục đính kèm file trong comment + chuyển composer xuống dưới
- **Loại**: fix, feat
- **Cái gì**: (1) **Khôi phục regression**: tính năng đính kèm file trong comment (nút Attach, chip file đã chọn, preview ảnh inline + modal phóng to, link tải file thường) đã bị gỡ khỏi `CommentThread.tsx` ở commit `2b185f0` (2026-07-13, "simplify detail visibility and attachments") — nay port lại vào cấu trúc hiện tại (không revert thẳng vì file đã thay đổi nhiều: mention encoding, edit history, prop `apiBase`). Kèm theo: bật lại `includeCommentAttachments: true` ở `/api/tasks/[id]/detail` (đang bị tắt cứng `false`), và cho phép comment **chỉ có file, không có chữ** ở cả 2 route POST comments (trước đó chặn `400 "Comment is empty."`). (2) **Đổi layout**: ô soạn comment chuyển từ trên xuống **dưới** danh sách, để tin nhắn mới hiện ngay phía trên chỗ đang gõ, giống giao diện chat.
- **Vì sao**: user báo mất nút đính kèm và muốn layout kiểu chat. Điều tra git xác nhận là regression thật (backend `/api/{tasks,enrollment}/[id]/attachments` nhận `comment_id`, `groupCommentAttachments`, signed URL, magic-byte validation đều còn nguyên vẹn — chỉ mất UI + 1 cờ bị tắt).
- **File**: src/app/(authed)/tasks/_components/CommentThread.tsx, src/app/api/tasks/[id]/detail/route.ts, src/app/api/tasks/[id]/comments/route.ts, src/app/api/enrollment/[id]/comments/route.ts
- **Ảnh hưởng**: `CommentThread` dùng chung qua prop `apiBase` nên **enrollment cũng được khôi phục đính kèm cùng lúc** (enrollment vốn đã load sẵn comment attachments). Không đổi schema/RBAC — quyền attach giữ nguyên: phải xem được task/record **và** là tác giả của comment đó. Blob URL của preview lạc quan được revoke khi server trả về URL thật (tránh memory leak).
- **Ref**: regression từ commit 2b185f0

## 2026-08-03 — Fix comment hiện 2 lần khi gửi kèm file
- **Loại**: fix
- **Cái gì**: gửi comment có đính kèm thì nội dung hiện **2 lần** rồi vài giây sau mới còn 1. Nguyên nhân: POST comment bắn realtime broadcast → `onReload()` chạy sau ~300ms mang comment **thật** về, trong khi bản **lạc quan** vẫn còn trên màn hình do đang upload file → cả 2 cùng render. Cửa sổ trùng đúng bằng thời gian upload (nên user thấy ~5s). Fix: khi server trả về id thật, gắn `realId` vào bản lạc quan; lúc dựng danh sách thì ẩn bản server tương ứng và **giữ bản lạc quan** (vì nó có preview ảnh cục bộ), tới khi upload xong `releaseOptimistic` mới hoán đổi sang bản thật.
- **Vì sao**: lỗi do chính đợt khôi phục đính kèm ở entry trên gây ra — trước đó comment không có file nên `persistComment` chạy gần như tức thì, cửa sổ trùng không nhìn thấy được.
- **File**: src/app/(authed)/tasks/_components/CommentThread.tsx
- **Ảnh hưởng**: chỉ hiển thị; không đổi API/schema. Chọn giữ bản lạc quan thay vì bản server để ảnh preview không bị nháy (biến mất rồi hiện lại) trong lúc upload.

## 2026-08-03 — Ô soạn comment luôn mở & ghim đáy (kiểu Messenger)
- **Loại**: feat
- **Cái gì**: ô soạn comment trước đây **thu gọn** thành 1 nút, phải bấm mới mở. Nay thêm chế độ `alwaysOpen`: luôn mở sẵn, `sticky bottom-0` nên **ghim ở đáy vùng cuộn** — cuộn danh sách comment thì ô nhập vẫn nằm nguyên dưới cùng, giống Messenger. Kèm: textarea gọn hơn (2 dòng thay vì 3), nút "Cancel" đổi thành "Clear" và **chỉ hiện khi đã có nội dung** (ô luôn-mở thì không có gì để "cancel" về).
- **Vì sao**: user yêu cầu "lúc nào nó cũng nằm bên dưới sẵn giống Messenger".
- **File**: src/app/(authed)/tasks/_components/CommentThread.tsx
- **Ảnh hưởng**: chỉ ô soạn cấp cao nhất dùng `alwaysOpen`; ô **trả lời** (reply) giữ nguyên hành vi cũ (mở khi bấm Reply, có Cancel để đóng). Cố ý **không autofocus** ô luôn-mở, nếu không mỗi lần mở task sẽ bị cướp con trỏ. Enrollment dùng chung component nên cũng được cập nhật.

## 2026-08-03 — Comment thread dựng đúng layout Messenger (list cuộn riêng, ô nhập dính đáy)
- **Loại**: feat
- **Cái gì**: bản trước dùng `sticky bottom-0` nên ô nhập chỉ dính đáy khi comment đủ dài để cuộn — ít comment thì nó trôi lên giữa drawer. Nay dựng đúng kiểu Messenger: **danh sách comment có vùng cuộn riêng** (`flex-1` + `overflow-y-auto`), **ô nhập docked cố định** ngay dưới nó và không bao giờ di chuyển, bất kể có 0 hay 100 comment. Thêm **tự cuộn xuống tin mới nhất** khi mở/khi có comment mới (bỏ qua khi đang deep-link tới 1 comment cụ thể để không phá luồng đó).
- **Vì sao**: user yêu cầu "y xì Messenger" — ô nhập phải luôn nằm đáy.
- **File**: src/app/(authed)/tasks/_components/CommentThread.tsx, src/app/(authed)/tasks/_components/TaskDetailDrawer.tsx, src/app/(authed)/enrollment/_components/EnrollmentClient.tsx
- **Ảnh hưởng**: để vùng cuộn hoạt động, khu tab trong drawer phải giãn đầy chiều cao — đã đổi `<main>` sang flex-column và section tab sang `flex-1 min-h-0` ở **cả 2 drawer** (task + enrollment). Không đổi API/schema/logic.

## 2026-08-03 — Khoá chiều cao drawer để ô nhập comment thật sự dính đáy
- **Loại**: fix
- **Cái gì**: bản trước vẫn sai — có nhiều comment thì ô nhập bị đẩy khỏi màn hình, phải kéo xuống mới thấy. Nguyên nhân: vùng cuộn nội bộ **không bị chặn chiều cao** (grid dùng `min-h-full` + body vẫn `overflow-y-auto`), nên `flex-1` cứ nở ra theo nội dung thay vì cuộn. Fix: ở màn hình lớn (`lg:`), body chuyển `overflow-hidden`, grid dùng `h-full`, `<main>` thêm `min-h-0 overflow-hidden`, sidebar tự cuộn riêng — mỗi cột có vùng cuộn độc lập, đúng kiểu app chat. Các field phía trên (Client Name/FUB/Description) thêm `shrink-0` để không bị bóp lại khi chỗ chật.
- **Vì sao**: user báo "ô comment phải stick chứ sao mất khi có nhiều comment" — đúng, 2 lần trước tao chưa khoá chiều cao nên dock không có tác dụng.
- **File**: src/app/(authed)/tasks/_components/TaskDetailDrawer.tsx, src/app/(authed)/enrollment/_components/EnrollmentClient.tsx
- **Ảnh hưởng**: chỉ áp dụng từ breakpoint `lg` trở lên; màn hình hẹp giữ layout cuộn-một-mạch như cũ (2 cột xếp dọc mà khoá chiều cao sẽ quá chật). Không đổi API/schema/logic.

## 2026-08-03 — Thu gọn composer + thiết kế lại tab Comments/Activity
- **Loại**: style
- **Cái gì**: (1) ô soạn comment chiếm quá nhiều chỗ → thu còn ~nửa chiều cao: 1 dòng thay vì 2-3, padding sát, nút cao 28px, nút Attach chỉ còn icon (có tooltip). Áp cho **cả ô docked lẫn ô Reply** (lần đầu quên Reply). (2) Tab Comments/Activity/Overdue (task) và Comments/Activity/Files (enrollment) đổi từ pill trên nền xám sang **tab gạch chân** + số đếm tách thành badge tròn riêng thay vì nhét trong ngoặc `(5)`; active = chữ xanh + gạch chân xanh, hover = gạch chân xám nhạt.
- **Vì sao**: user báo composer chiếm hết chỗ, và tab bar "xấu quá". Tab gạch chân cũng thấp hơn pill nên trả thêm chỗ cho danh sách comment.
- **File**: src/app/(authed)/tasks/_components/CommentThread.tsx, src/app/(authed)/tasks/_components/TaskDetailDrawer.tsx, src/app/(authed)/enrollment/_components/EnrollmentClient.tsx
- **Ảnh hưởng**: `DetailTabButton`/`DrawerTab` đổi API từ `label`-gộp-số (hoặc `children`) sang `label` + `count` riêng — đã cập nhật đủ 6 call site. Tiện thể dọn: bỏ hết nhánh `alwaysOpen ? ... : ...` trong class kích thước, giờ `alwaysOpen` chỉ quyết định **hành vi** (thu gọn hay không, nút phụ "Clear" hay "Cancel").

## 2026-08-03 — Merge Dropdown Values into one unified nav (Custom + Category + Option Sets)
- **Loại**: refactor-logic
- **Cái gì**: gộp `ConfigValueSection` + `ConfigOptionSetSection` (2 khối riêng của đợt consolidate cùng ngày) thành 1 component `ConfigDropdownValuesSection` — 1 nav trái liệt kê mọi nhóm giá trị (Option Set nếu aca/medicare + Category nếu cs + mọi custom dropdown), chọn 1 mục hiện value tương ứng ở panel phải, dùng chung 1 form/table. Field đặc thù (Terminal/QC, cảnh báo archive theo usage-count, guard Consent 2-giá-trị) hiện có điều kiện theo nhóm đang chọn thay vì cố định theo khối.
- **Vì sao**: user test UI thật thấy 2 khối tách rời gây cảm giác rời rạc (vd scope=aca báo "No dropdown columns yet" ở khối trên dù Stage/Carrier/... có đủ ở khối dưới) — phản hồi trực tiếp: "tất cả là dropdown value, không nên tách riêng option set". Trước khi gộp đã audit lại DB (`table_column` 3 scope + `enrollment_option_sets`) xác nhận danh sách nhóm hiển thị đúng, không thiếu/thừa.
- **File**: config/_components/ConfigClient.tsx (xoá `ConfigValueSection`+`ConfigOptionSetSection`, thêm `ConfigDropdownValuesSection`), enrollment/_components/EnrollmentClient.tsx (bỏ prop `optionSets` đã hết dùng), enrollment/page.tsx
- **Ảnh hưởng**: thuần UI, không đổi schema/API/RBAC — tái dùng nguyên logic CRUD đã viết ở đợt trước.
- **Ref**: docs/superpowers/plans/2026-08-03-consolidate-dropdown-values.md (mục 6)

## 2026-08-03 — Consolidate dropdown values (Custom + Category + Option Sets) into /config
- **Loại**: feat, refactor-logic, fix
- **Cái gì**: gộp quản lý mọi dropdown value (custom column + CS Category + Enrollment Option Sets) vào `/config` → tab Dropdown Values, 2 khối theo scope (Custom+Category chung 1 form, nâng cấp thêm màu + sửa-tên-inline; Option Sets port gần nguyên vẹn giữ đủ Terminal/QC + cảnh báo usage-count khi archive, tính qua query mới ở server thay vì load nguyên enrollment records). Loại CS Status/Priority khỏi picker (dropdown system nhưng giá trị hardcode enum, không có nơi lưu). Xoá UI setup cũ khỏi `/tasks` (nút+modal Categories) và `/enrollment` (nút+modal Option sets). Kèm 2 fix có sẵn: Consent giới hạn đúng 2 giá trị active (chặn bug im lặng trong `EnrollmentConsentToggle` khi có option thứ 3 — nó chỉ hiểu "Yes" + 1 option khác); category giờ bắn `broadcastTasksChanged()` (3 route trước đó thiếu) và `/tasks` tự refresh category qua realtime thay vì chỉ lúc mở modal cũ; tương tự `/enrollment` giờ tự refresh option set qua realtime.
- **Vì sao**: user muốn 1 nơi duy nhất set up mọi dropdown, không rải rác 3 trang. Kiến trúc (3 khối, không migrate schema, không gộp 1 picker chung) đã qua review đối kháng 2-agent (1 agent bảo vệ hướng "1 picker chung", 1 agent phản biện độc lập) — agent phản biện thắng vì bằng chứng cụ thể: 3 hệ thống có tính năng lệch cấp (Option Sets có cảnh báo an toàn xuất phát từ 1 sự cố thật, Custom dropdown thì không), ép chung 1 abstraction vẫn rò rỉ field đặc thù (is_terminal/triggers_qc) và cần map-ngược-key dễ vỡ.
- **File**: config/_components/ConfigClient.tsx (mở rộng `ConfigValueSection` + thêm `ConfigOptionSetSection`/`ConfirmDialog`), config/page.tsx, tasks/_components/TaskBoardClient.tsx, tasks/_components/CategoryManager.tsx (xoá), enrollment/_components/EnrollmentClient.tsx (xoá `OptionSetManager` ~260 dòng), enrollment/page.tsx, api/tasks/categories/route.ts, api/tasks/categories/[id]/route.ts
- **Ảnh hưởng**: không đổi schema, không đổi RBAC, không đổi API route sẵn có (trừ thêm broadcast vào category). Admin set up category/option sets chỉ còn ở `/config`.
- **Ref**: docs/superpowers/specs/2026-08-03-consolidate-dropdown-values-design.md, docs/superpowers/plans/2026-08-03-consolidate-dropdown-values.md

## 2026-08-02 — Consolidate Agent/Assistant config into /config + fix Assistant picker source
- **Loại**: refactor-logic, fix
- **Cái gì**: dồn toàn bộ quản lý "ai là Agent" + "ai là Assistant của agent nào" về `/config` → tab Assistant Membership (thêm panel Agents dùng API mới `/api/config/agents`, gate `loadConfigAdmin()`). Khai tử Agent Groups modal trên `/tasks` + 2 route `/api/admin/task-agents`, `/api/admin/agent-members` (đổi gate `isTaskViewAdmin`/`isManager` rời rạc về 1 chuẩn `loadConfigAdmin()`). **Fix bug**: dropdown "Assistant" trước đó cho chọn bất kỳ account active nào trong hệ thống (nguồn `fetchTaskAgentCandidates()`), giờ giới hạn đúng người có quyền `task.work`/`task.manage` (nguồn `fetchTaskAssignees()`, khớp hành vi gốc của Agent Groups modal) — vì Assistant được cấp quyền ngang agent-owner trên task, người không có quyền task.work không vào được `/tasks` nên gán họ là vô nghĩa.
- **Vì sao**: 2 nơi cấu hình cùng 1 dữ liệu (task_agents/agent_members) gây trùng lặp API + UI; user muốn 1 nguồn duy nhất. Nhân tiện sửa luôn nguồn dữ liệu sai của Assistant picker phát hiện trong lúc rà soát.
- **File**: api/config/agents/route.ts (mới), api/admin/{task-agents,agent-members}/route.ts (xoá), config/page.tsx, ConfigClient.tsx, tasks/_components/TaskBoardClient.tsx, tasks/_components/AgentGroupsModal.tsx (xoá)
- **Ảnh hưởng**: không đổi schema, không đổi RBAC permission/role, không đổi ai xem được gì (Enrollment vẫn agent/assistant-agnostic — đã verify). Assistant picker giờ chặt hơn (đúng ý), Agent picker không đổi (vẫn mọi account).
- **Ref**: docs/superpowers/specs/2026-08-02-consolidate-agent-assistant-config-design.md, docs/superpowers/plans/2026-08-02-consolidate-agent-assistant-config.md

## 2026-08-02 — Fix DropdownSelect off-screen popup + Assistant list hidden by single-agent filter
- **Loại**: fix
- **Cái gì**: 2 bug phát hiện lúc test trực tiếp trang `/config` sau đợt consolidate ở trên. (1) `DropdownSelect` (dùng ở 6 chỗ trong `ConfigClient.tsx`) luôn mở popup xuống dưới, không kiểm tra còn chỗ trong viewport hay không — thêm section "Agents" phía trên đẩy form Assistant xuống cuối trang khiến popup mở ra ngoài màn hình; giờ tự tính chỗ trống và lật lên khi cần (giống pattern `useAnchoredMenu`). (2) List "Assistant membership" chỉ hiện assistant của agent đang chọn trong dropdown Agent (mặc định là agent đầu bảng chữ cái), khiến admin tưởng mất data các team khác dù DB vẫn còn nguyên đủ 5 team/13 quan hệ — giờ hiện toàn bộ, sắp theo tên agent rồi tên assistant.
- **Vì sao**: user báo lỗi UI ngay sau khi deploy đợt trên; đã verify trực tiếp DB xác nhận không mất data trước khi sửa, tránh sửa nhầm hướng.
- **File**: config/_components/ConfigClient.tsx (`DropdownSelect`, `ConfigAssistantSection`)
- **Ảnh hưởng**: thuần UI/UX, không đổi API, không đổi dữ liệu.
- **Ref**: bug report trực tiếp từ user kèm screenshot, 2026-08-02/03

## 2026-08-02 — Add Agent column to Enrollment ACA + Medicare
- **Loại**: feat, schema
- **Cái gì**: thêm cột hệ thống `agent_email` cho `enrollment_records` (ACA + Medicare) — agent sở hữu khách hàng, dùng chung danh sách `task_agents` với CS (không phải toàn bộ `portal_account` như Caller/Responsible). Hiện ngay sau Client Name trong list/filter/create dialog/drawer, bắt buộc khi tạo enrollment mới (client + server validate), có trong export và import (system column key `agent`).
- **Vì sao**: user quên thêm cột này lúc thiết kế ban đầu; cần biết record thuộc khách hàng của agent nào để lọc/báo cáo, giống mô hình CS.
- **File**: supabase/schema.sql, src/lib/table-config/queries.ts, src/lib/enrollment/types.ts, src/lib/enrollment/queries.ts, src/app/(authed)/enrollment/page.tsx, src/app/(authed)/enrollment/_components/EnrollmentClient.tsx, src/app/api/enrollment/route.ts, src/app/api/enrollment/[id]/route.ts, src/app/api/enrollment/export/route.ts, src/app/api/config/imports/[id]/route.ts, src/app/api/config/imports/route.ts
- **Ảnh hưởng**: chỉ dữ liệu/filter/hiển thị — KHÔNG đụng quyền xem (enrollment vẫn shared theo Q1) hay quyền sửa (`canMutateEnrollmentRecord` không đổi). Import validate Agent bằng danh sách person chung (parity với Caller/Responsible), không siết theo `task_agents`. User cần tự chạy `schema.sql` để tạo cột `agent_email` + index trước khi dùng.
- **Ref**: docs/superpowers/specs/2026-08-02-enrollment-agent-column-design.md

## 2026-08-02 — Add CS detail custom fields to task creation
- **Loại**: feat
- **Cái gì**: custom columns được bật `show_in_detail` trong CS table configuration giờ xuất hiện trong modal tạo task và được gửi/lưu vào `tasks.custom_values` khi tạo record mới.
- **Vì sao**: detail custom fields cần nhập được ngay lúc tạo task, không chỉ sau khi task đã tồn tại.
- **File**: src/app/(authed)/tasks/_components/TaskBoardClient.tsx, src/app/(authed)/tasks/_components/NewTaskDialog.tsx, src/app/api/tasks/route.ts
- **Ảnh hưởng**: CS New Task modal và create API nhận thêm custom field scalar values; RBAC/assignment/status logic không đổi.
- **Ref**: bug report detail columns missing from New Task modal

## 2026-08-02 — Fix CS custom column value save
- **Loại**: fix
- **Cái gì**: `resolveTaskPatch` giờ công nhận `custom_values` là patch hợp lệ, route task merge custom values đã clean với JSON hiện tại trước khi update DB.
- **Vì sao**: custom-only update từ list/drawer bị `Nothing to update` trước khi tới Supabase nên value không được lưu.
- **File**: src/lib/tasks/transitions.ts, src/app/api/tasks/[id]/route.ts, src/lib/tasks/transitions.test.ts
- **Ảnh hưởng**: custom column values trong CS Task List/Task Drawer lưu được vào `tasks.custom_values`; các rule status/assign/QC không đổi.
- **Ref**: bug report custom column save returns `Nothing to update`

## 2026-08-02 — CS company-wide view + Enrollment shared view + import fixes
- **Loại**: feat, security, refactor-logic
- **Cái gì**:
  - CS plain-CS thấy tất cả task; agent/assistant vẫn bị scope; manager không đổi.
  - CS plain-CS mở/xem/comment được mọi task: thêm `actorSeesAllTasks` short-circuit vào các route view (detail, comments, comments/[cid], comments/[cid]/edits, attachments, attachments/[aid]); activity vẫn owner-only; sửa/status/assign/xóa vẫn khóa. (Fix gap: Q1 mở list nhưng /detail vẫn 403 khi mở task lạ.)
  - Enrollment worker thấy tất cả record, nhưng sửa vẫn giữ manager/stakeholder; non-manager mặc định filter responsible=self.
  - Import có thể close/reject request failed/processing bị kẹt; update import không đổi assignee task.
  - Fix cache assignee list, log activity lỗi khi archive enrollment, xóa dead table-config permissions, normalize person compare và thêm save-error feedback cho custom cell.
- **Vì sao**: CS là hàng đợi chung công ty; enrollment dùng shared view với filter cá nhân; import cần recovery và không được làm mất đa-assignee.
- **File**: lib/tasks/queries.ts, lib/tasks/assignees.ts, lib/tasks/membership.ts, app/api/tasks/[id]/{detail,comments,comments/[cid],comments/[cid]/edits,attachments,attachments/[aid]}/route.ts, lib/enrollment/access.ts, lib/enrollment/queries.ts, lib/enrollment/overview-data.ts, app/api/enrollment/*, app/api/config/imports/[id]/route.ts, ConfigClient.tsx, EnrollmentClient.tsx, EditableCustomCell.tsx
- **Ảnh hưởng**: plain-CS và enrollment workers thấy dữ liệu rộng hơn có chủ ý; mutate/RBAC không đổi.
- **Ref**: docs/superpowers/plans/2026-08-02-view-model-and-batch-fixes.md
## 2026-08-10 — Task collaboration hardening

- Added an atomic, idempotent task comment command. Comment rows, audit events,
  mention participants, and the parent timestamp/version now commit together;
  notification and realtime failures return warnings after commit.
- Added optional `client_request_id` deduplication and made participant upserts
  report errors instead of silently swallowing visibility failures.
- Split optimistic comment status from per-file upload status. A committed
  comment no longer becomes failed because one file or a reload fails; failed
  files expose their own retry state, and preview blob URLs are revoked on
  discard, task change, and unmount.
- Hardened attachment upload: authorization now runs before multipart buffering;
  storage upload, signing, and atomic metadata/audit commit have explicit
  compensation/idempotency boundaries, and activity metadata stores identifiers
  rather than customer-controlled filenames.
- Made task and enrollment comment edits compare-and-swap operations with
  transactional edit history/activity and explicit 409 conflict responses;
  the editor keeps its draft and shows the server error instead of silently
  closing or overwriting another tab.
- Added one retention contract for task comment deletion: comments and linked
  attachment metadata are soft-deleted atomically, replies remain visible,
  filename search and counters exclude deleted files, and storage cleanup is
  best-effort with warnings.

## 2026-08-11 — Datasync SECURITY DEFINER ACL hardening

- Added a read-only ACL audit for datasync SECURITY DEFINER routines.
- Locked `refresh_pc_mart`, `refresh_health_mart`, and
  `clear_health_payment_summary` to `service_role` and set an explicit safe
  search path.
- Added a fail-closed schema assertion so a future standalone datasync
  SECURITY DEFINER function cannot silently retain PUBLIC EXECUTE.

## 2026-08-11 — Enrollment stage backfill validation boundary

- Moved stage-entry constraint validation before the backfill transaction
  commits, so a failed validation rolls back the complete backfill.
- Added a disposable SQL assertion covering the validation failure boundary.
## 2026-08-11

- Health statement payment-summary replacement now runs through one service-role-only RPC, so a failed row cast/insert preserves the previous dataset instead of leaving the summary empty.
- Google Sheet raw-table refreshes now stage rows by run ID and atomically finalize a source partition, preventing delete-first syncs from exposing empty or partial data.
- Workbook automation endpoints now share server-side type, count, per-file, aggregate-size, and sequential-parser guards. The deployment still must enforce the matching request-body cap at the hosting edge.
- Tasks and Enrollment records now receive immutable sequence-backed display numbers; list/detail/search/notification/export paths render the durable `TASK-...`/`ENR-...` value while UUIDs remain internal identifiers.
- Config agent deletion now removes the agent and assistant memberships in one service-role RPC transaction, preventing a partial delete from leaving orphaned mappings.
- Config custom dropdown option creation now locks its parent column and allocates default positions inside a service-role RPC; max-position query failures can no longer silently create duplicate positions.

## 2026-08-13 — ACA enrollment operations overview

- Added a manager-only ACA operations overview with an all-dates default,
  config-driven dashboard terminal stages, scorecards, stage waiting/action
  views, people workload, queue, and stage/person timing surfaces.
- Added explicit ACA dashboard terminal configuration without changing the
  database's record-closing semantics or Medicare behaviour.
- Added bounded snapshot reads and denormalized work-activity/responsible-
  assignment timestamps, with conservative rollout backfills and separate
  Enrollment queue membership storage.
- Added responsible attribution to live stage cycles. Handover cycles are
  excluded from per-person medians and the UI suppresses timing cells below
  ten measured samples.
- Added a manager-only `Edit queue` grid for ACA assignment membership. Changes
  reload the snapshot so queue ordering and cohort-scoped counts reconcile from
  the server response.
- Rendered the complete 15-tile ACA scorecard set, including terminal counts,
  staleness metrics, speed samples, and staffing figures.
- Paginated ACA needs-action and unassigned lists at 20 rows per page so large
  cohorts remain reachable from the dashboard.
- Distinguished unavailable cycle-derived metrics (`Not enough samples`) from
  empty current-cohort metrics (`—`) in the ACA scorecards.
- Kept the ACA person × stage matrix's person column visible while scrolling
  across many stages.
- Marked stage-table wait aggregates that include estimated pre-tracking ages,
  avoiding presentation of backfilled ages as measured timings.
- ACA overview now honors the configured `threshold_days` default on initial
  load and for invalid query values; explicit valid picker selections override
  the default.
- Bounded ACA live dwell and per-person cycle reads to 90 days and suppressed
  medians below ten samples, preventing sparse or stale history from appearing
  as a reliable speed metric.
- Normalized ACA record/cycle emails at the snapshot boundary so mixed-case
  database values continue to match roster people and responsibility history.

## 2026-08-14 — ACA overview review fixes

- Restored `supabase/schema.sql`, which had been truncated from 4870 lines to 77
  in the working tree. That truncation was also what made the two
  `sla-config.test.ts` schema-drift tests fail.
- Enabled row level security on `enrollment_queue_members` and
  `enrollment_overview_settings`. The anon key ships to the browser, so without
  it any visitor could read those tables, add themselves to the assignment queue,
  or rewrite the dashboard threshold. Both are written only through service-role
  routes, which bypass RLS, so no policies are needed.
- Keyed queue membership by `(email, program)` instead of email alone, and gave
  the upsert an explicit conflict target. Previously an ACA toggle would have
  governed every program — the exact flaw this design criticised in the CS queue.
- Fixed `Avg tasks per person`: it divided *all* open records by the number of
  people holding work, counting the unassigned queue against people who were not
  holding it. Now assigned open records over active people.
- Fixed the people table's `Done` column, which counted any record with
  `closed_at` set. `11-Terminated` sets that too, so the throughput column was
  crediting people for losing customers. Now only `10-DONE` counts.
- Fixed the record trigger's `elsif` chain, which meant a handover stamped the
  assignment clock and then skipped the activity clock — so a record passed
  between people looked progressively more neglected the more attention it got.
  The two branches are now independent.
- Added the team baseline row to the people table and the Total row to the
  person × stage matrix (occupancy totals, and the stage baseline in speed mode).
  Both existed in the payload but were never rendered; without them a bad
  per-person percentage cannot be told apart from a bad stage.
- Replaced the stage table's `stageAgeEstimated` boolean with `estimatedCount`.
  One old record used to mark an entire row as estimated, so nearly every row was
  marked and the warning stopped meaning anything.
- Removed a duplicate snapshot request on every dashboard mount, caused by
  adopting the server threshold into the state the fetch depended on.
- Assigning a record now updates the `Unassigned` tile, the team row and the
  unassigned row together, instead of leaving the tile contradicting the table,
  and adopts the returned `updated_at` so a second edit cannot 409 on a stale
  timestamp.
- The two optional config tables now degrade identically when absent, matching on
  Postgres/PostgREST error codes rather than on English message text.
- Attributed cycle emails are normalised on the way out, not only for the
  start/end comparison, so a mixed-case row is no longer silently dropped.
- Added regression tests for the average, the done count, the team/unassigned
  rows and the estimated count, plus SQL assertions for RLS, the composite key,
  and the trigger moving both clocks on assignment.

## 2026-08-14 — ACA overview schema replay fixes

- `enrollment_options.treat_as_terminal` was declared only inside
  `create table if not exists`, which is a no-op on an existing database. Running
  `schema.sql` against any live environment failed with
  `column "treat_as_terminal" of relation "enrollment_options" does not exist`
  at the ACA option seed. Added the matching
  `alter table ... add column if not exists`, the pattern the rest of the file
  already uses for columns added after a table ships.
- `enrollment_stage_cycles.responsible_start_email` / `responsible_end_email`
  were never declared in `schema.sql` at all, yet the responsibility trigger and
  both atomic RPCs write them — so a database built from `schema.sql` broke at
  the first stage transition. Added both columns. (They had been added to
  `task_stage_cycles` instead, where nothing reads them.)
- `schema.sql` still carried the pre-fix `elsif` version of
  `enrollment_sync_overview_timestamps`. Both it and the rollout use
  `create or replace`, so replaying the schema silently reinstated the bug where
  an assignment skipped the activity clock. Now matches the rollout.
- Added `enrollment_queue_members` and `enrollment_overview_settings` to
  `schema.sql`; they existed only in the rollout, so a fresh environment got
  neither table. Both are registered in the `protected_tables` list that enables
  row level security, rather than enabling it in two places.
- Moved the queue-membership `useCallback` above the dashboard's loading/error
  early returns. It was declared after them, so the loading render called eleven
  hooks and the loaded render called twelve, crashing with "rendered more hooks
  than during the previous render" as soon as the first snapshot arrived.
- Added an expandable column-definition legend to the ACA stage table, plus
  header tooltips. Three of those columns go blank rather than showing zero when
  the underlying stage-entry clock was never recorded, which is indistinguishable
  from "nothing is wrong" without a stated definition.

## 2026-08-14 — ACA overview rebuilt on the dashboard design system

- Installed the four `dash-*` skills into `.claude/skills/` and adopted two of
  them for the ACA overview: `dash-design-system` (tokens + 23 primitives) and
  `dash-page-patterns` (page anatomy, glance hero, numbered section rhythm,
  provenance footer).
- **Skipped `dash-charts` on purpose.** It mandates ECharts, the project already
  ships Recharts, and this page has no charts at all — adopting it would add a
  second charting library and ~1MB for zero charts. Revisit as one decision if
  the page ever needs one.
- The overview is the only thing restyled. Sidebar, page title, Export, New
  enrollment, the Overview/List tabs and the date picker are untouched: the
  design tokens are bound to a `.aca-dash` wrapper instead of `:root`, the
  upstream global reset and app shell were dropped, and every rule in
  `primitives.css` / `page.css` is prefixed with that scope so a bare `.card` or
  `.chip` rule cannot reach the rest of the portal.
- Recomposed the page as: filter bar (staleness threshold + window) → coverage
  banner → five-tile glance hero → five numbered sections (VOLUME, PIPELINE,
  ATTENTION, PEOPLE, QUEUE) → provenance footer.
- Added a coverage banner that fires when at least half of open records have no
  recorded stage-entry time, naming the count and saying which three columns go
  blank as a result. Previously that state was indistinguishable from healthy.
- Moved the ACA overview's Unassigned list out of section 03 and under section
  05, directly below the assignment queue. The queue answers who is next and the
  list is what to hand them; splitting them meant reading one section and acting
  in another. Section 03 is now the single full-width Needs-action list.

## 2026-08-15 — Table Config write validation foundation

- Added a service-role-only `table_config_write_context` RPC and typed loader so
  Task and Enrollment mutations can validate only touched columns/options in one
  request, with conditional Person matching and no full roster fetch.
- Added pure custom-value type, active-option, archived-column and scoped-Person
  validation plus context-based Required checks; explicit checkbox `false` and
  optional `null` remain valid values.
- Task Create/PATCH now validate custom values and Required fields from that
  same context. Existing transition cleaning and custom-values-only edits remain
  owned by `resolveTaskPatch`; no full table metadata or assignee roster is
  loaded on the inline-edit path.
- Enrollment Create/PATCH now use the same one-request validation context,
  reject malformed or stale custom values, preserve unrelated custom fields on
  partial edits, and enforce Required custom fields in the ACA/Medicare Create
  dialog with controlled dropdown, Person, checkbox, text, number, date and
  link inputs.
- Config column, custom-option, enrollment-option and task-category mutations
  now target active rows atomically and return a stable conflict when an id is
  archived, missing or belongs to another parent; raw database errors are not
  sent to callers on these mutation paths.
- Enrollment option-rule writes now reject terminal/QC flags outside Stage and
  ACA dashboard-terminal flags outside ACA Stage instead of coercing invalid
  values. Config only renders those controls for eligible Stage groups, and
  the option-set read response reports legacy invalid rule ids for explicit
  cleanup.

## 2026-08-16 — Migration runbook and two rollout fixes

- Fixed `supabase/rollouts/2026-08-15-enrollment-stage-setup.sql`. It created
  `create temporary table ... on commit drop` at the top level and referenced
  those tables from later statements, so any client that does not execute the
  script as a single unit (the Supabase Studio SQL editor among them) dropped
  them in between and failed with `42P01: relation "_enrollment_stage_setup"
  does not exist`. The migration is now one `DO` block: no client can split it,
  the temp tables live for its whole duration, and any failure rolls everything
  back. The SQL logic is unchanged.
- The same migration now clears `stage_id` (with the matching
  `stage_entered_at` / `stage_entered_source` pair) on active records whose
  stage falls outside the canonical catalog and is about to be archived.
  Previously such a record kept pointing at an archived stage that no picker
  could show or re-select. Archived records keep their historical reference.
- Fixed `supabase/rollouts/2026-08-13-aca-overview-schema.sql`. Its
  `last_work_activity_at` backfill used `update ... from lateral (... where
  activity.record_id = records.id)`, but PostgreSQL does not put an UPDATE's
  target table in scope for a LATERAL item, so the statement always failed with
  `42P10: invalid reference to FROM-clause entry for table "records"`. That is
  why this backfill had never been applied. Pre-aggregating by `record_id` and
  joining is equivalent and runs.
- Added `supabase/run-order/`: the pending migrations split into numbered,
  individually runnable files with a README covering apply order, rollback,
  per-step verification, and which Supabase Studio "destructive operation"
  warnings are false positives. `CREATE INDEX CONCURRENTLY` is dropped in the
  two index files because Studio wraps every submission in a transaction.
