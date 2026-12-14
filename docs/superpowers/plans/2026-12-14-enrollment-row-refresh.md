# Enrollment: có người sửa 1 hồ sơ thì tab khác chỉ tải lại hồ sơ đó (Implementation Plan)

**Goal:** Cắt phần lớn Fast Origin Transfer (FOT) của Vercel. Hiện mỗi lần ai đó sửa một hồ sơ, mọi tab Enrollment đang mở tải lại nguyên danh sách (~0,5 MB với ACA). Sau thay đổi, tab chỉ tải đúng hồ sơ vừa đổi (vài KB).

**Tech Stack:** Next.js 16 App Router (route handler `GET`), Supabase Realtime broadcast, Vitest (env `node`, chỉ nhận `src/**/*.test.ts`).

## Trạng thái

- [x] 14/12/2026: user chọn hướng này (13/12), nguyên nhân tăng = mùa ACA Open Enrollment (user xác nhận). Plan viết xong (Claude), code cùng lượt.
- [x] 14/12/2026: code xong. tsc, eslint, vitest sạch; `next build` qua.
- [x] 14/12/2026: chạy thử bằng Chrome 2 tab trên bản build production nối database giả (1.100 hồ sơ). Sửa, comment, archive, tạo mới từ nơi khác: tab kia chỉ gọi `?ids=…`, poll sau đó 304. Tải theo dòng bị lỗi → tự tải cả list. Người khác sửa lúc tab đang lưu → hoãn, lưu xong mới tải. Lỡ broadcast → poll 200 rồi về 304.
- [x] Lỗi tìm ra khi chạy thử và đã sửa: tín hiệu `storage` giữa các tab không mang mã hồ sơ nên vẫn tải cả list. `client-events.ts` nay ghi `<thời gian>:<nonce>:<mã hồ sơ>`.
- [x] Dữ liệu thật (chỉ đọc, localhost): 50/50 dòng tải riêng giống hệt dòng của list, lượt tải đầu sau khi mở trang nhận 304.
- [x] 14/12/2026: user bảo kiểm kỹ rồi đưa lên production.
- [ ] Đo lại sau deploy (mục "Đo sau deploy").

## Số đo dẫn tới plan (production)

- Usage Vercel 21/11→13/12 = $35,37, trong đó FOT $24,35 (69%). FOT ngày thường 3–4 GB (01–04/12, ngay sau ff1a1d3) lên lại 6,7–8,4 GB từ 07/12.
- 30 phút Chủ nhật 13/12: `/api/enrollment` = 235 MB, khoảng 93% FOT của function.
- 1 giờ log (13/12 15:52–16:48 UTC, 40 tab): 1.710 lượt tải list, 875 lượt 200 (cả list).
  - `reason=broadcast`: 1.038 lượt (706×200). **81% số lượt tải cả list.**
  - `invalidation` 68 (65×200), `parent` 60 (57×200).
  - `focus` 308 (287×304), `poll` 184 (165×304): đường ETag/304 đang chạy tốt.

## Hai điều đã kiểm trong code (lý do thiết kế)

1. Payload broadcast `changed` chỉ có `sourceId` = mã TAB gửi, không có mã hồ sơ (`src/lib/enrollment/realtime.ts`, `broadcastEnrollmentChanged`). Vì vậy phải thêm mã hồ sơ ở các chỗ gọi.
2. **Bẫy ETag.** ETag cũ = sha1 của cả body. Khi nhận 304, `fetchJsonWithEtag` dán lại `text` đã lưu. Nếu tab vá 1 dòng mà giữ cơ chế đó, sẽ xảy ra một trong hai:
   - poll kế tiếp gửi ETag cũ → 200 cả list (mất tiết kiệm);
   - hoặc 304 dán bản cũ đè lên dòng vừa vá (dữ liệu bị lùi).
   Task board dùng chung helper này, nên không sửa helper.

## Thiết kế

### Dấu phiên bản: dòng và list

File mới `src/lib/enrollment/list-sync.ts`, viết bằng JS thuần, server và trình duyệt dùng chung:

- `enrollmentRowVersion(row)` = hash cyrb53 của `JSON.stringify(row)`.
- `enrollmentListTag(entries)` = `"el1-…"`: hash của các cặp `id:version`, sắp theo id. Không phụ thuộc thứ tự dòng.
- Server (GET list): ETag = `enrollmentListTag` tính trên đúng các dòng sắp gửi, truyền vào `jsonWithEtag(..., { etag })`. Task board vẫn dùng sha1 như cũ.
- Trình duyệt giữ `WeakMap<row, version>`, chỉ ghi cho dòng lấy nguyên từ API list/rows. `JSON.parse` rồi `JSON.stringify` lại cho ra đúng chuỗi server đã hash, nên version khớp.
  - Mọi dòng bị đổi tại chỗ (optimistic, phản hồi PATCH, `applyParentUpdatedAt`, tạo mới) là object mới, không có trong map, tức là "bẩn".
  - Tab tự tính dấu tổng từ các dòng đang giữ và gửi bằng `X-List-ETag` + `If-None-Match`.
  - Nhận 304 → **giữ nguyên dữ liệu hiện có**, không dán bản cũ.
  - Có dòng bẩn thì không gửi dấu. Trước đó, nếu không có lượt ghi đang chờ, tab tải lại riêng các dòng bẩn (≤ 50) cho sạch, rồi mới gửi.
- An toàn: dấu chỉ khớp khi tập dòng và nội dung từng dòng trùng hết với server. Thiếu một broadcast, đổi quyền xem, hay đổi bất cứ gì đều làm dấu lệch → 200 cả list → tự lành như hôm nay.

### Server

- `broadcastEnrollmentChanged(program?, sourceId?, recordIds?)` thêm `payload.recordIds = "id1,id2"`. Giữ kiểu `Record<string,string>`. Tab chạy JS cũ bỏ qua trường này.
  - Có `recordIds`: tạo (route.ts POST), sửa và archive (`[id]/route.ts` PATCH/DELETE), comment mới (`[id]/comments` POST), file (`[id]/attachments` POST), `upload-recovery`.
  - Không có (vẫn tải cả list): import, option sets, table config, queue-members.
- `GET /api/enrollment?program=…&ids=a,b`:
  - Validate: uuid, không trùng, 1–50 mã. Sai → 400.
  - Đọc bằng `fetchEnrollmentRecords(program, scope, { ids })`. Cùng scope, cùng cột, cùng child stats (`comment_search_text`…) với list, nên dòng giống hệt dòng của list.
  - Hồ sơ ngoài quyền xem hoặc đã archive sẽ không trả về, giống hệt "không tồn tại".
  - Không ETag; `Cache-Control: private, no-store`.
  - Log `[enrollment-rows] reason=… program=… tab=… n=… found=…`. RouteTiming label `enrollment-rows`.

### Trình duyệt (`EnrollmentClient.tsx`)

- `refetch(reason, ids?)` dùng một hàng đợi single-flight: `{ full, ids }`. Mỗi vòng lấy và xoá hàng đợi:
  - có `full` → tải cả list (bao luôn các id đã xếp trước lúc gửi);
  - không → tải các dòng.
  - Id đến trong lúc đang chạy thì sang vòng sau. Hợp lại quá 50 id → tải cả list.
- Chặn ghi đè, giữ nguyên luật cũ:
  - Có lượt ghi đang chờ lúc gửi → không gửi nữa (trước đây gửi rồi vẫn bỏ kết quả), đánh dấu để chạy lại khi ghi xong.
  - Có lượt ghi lúc nhận → giữ lại (withhold), đánh dấu để chạy lại khi ghi xong.
  - Dòng hoãn được giữ trong `deferredRowIdsRef`.
- Vá dòng (`mergeEnrollmentRows`, thuần, có test):
  - id có trong kết quả → thay dòng, hoặc thêm lên đầu nếu chưa có;
  - id đã xin mà không có trong kết quả → bỏ dòng (đã archive hoặc ra khỏi quyền xem);
  - id không xin → giữ nguyên.
  - Bảng tự sort phía client nên thứ tự không lệch.
- Lỗi khi tải dòng (mạng, 4xx/5xx) → xếp một lượt tải cả list.
- Broadcast: `enrollmentBroadcastWork(payload, ownSourceId)`:
  - tab tự gửi → bỏ;
  - có `recordIds` hợp lệ → `{ ids }`;
  - không → `{ full, options: !sourceId }` (như cũ).
  - Cổng 5 s hợp việc bằng `mergeEnrollmentLiveWork`; debounce 300 ms cũng hợp việc chứ không ghi đè.
- Invalidation cùng trình duyệt có `recordId` → tải dòng. "parent" (drawer lưu comment) → tải dòng `openRecord.id`.

## Kiểm tra

- `src/lib/enrollment/list-sync.test.ts`:
  - hash ổn định;
  - dấu list không phụ thuộc thứ tự;
  - round-trip `JSON.parse(JSON.stringify(body))` ra cùng dấu;
  - parse/format `recordIds` (sai, trùng, quá 50);
  - `enrollmentBroadcastWork` và `mergeEnrollmentLiveWork`;
  - `mergeEnrollmentRows` (thay, thêm, bỏ, giữ).
- `json-etag.test.ts`: ETag truyền vào thì dùng ETag đó, 304 khi khớp.
- `realtime.test.ts`: payload có `recordIds` khi truyền.
- `queries.test.ts`: `ids` → `.in("id", ids)` và áp scope.
- Chạy: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`.

## Đo sau deploy (chờ user deploy)

- Giờ cao điểm ngày thường, chạy trong cửa sổ 30 phút:
  - `vercel metrics vercel.function_invocation.fot_total_bytes --group-by route --prod --since 30m -a sum`
  - `vercel logs … -q 'enrollment-rows'` và `-q 'enrollment-list'`: số `reason=broadcast` còn 200 phải gần 0; poll/focus vẫn chủ yếu 304.
- `vercel usage --breakdown daily`: kỳ vọng FOT ngày thường từ ~7–8 GB xuống ~1,5–2,5 GB (broadcast + invalidation + parent = 828/875 lượt tải cả list mỗi giờ).
- Rollback: revert commit. Không có SQL.
