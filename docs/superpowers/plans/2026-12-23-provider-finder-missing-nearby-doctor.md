# Provider Finder bỏ sót bác sĩ ở gần — plan sửa

Ngày: 2026-12-23. Trạng thái: **Phase 1 ĐÃ DEPLOY 514380a; Phase 2 ĐÃ CHẠY prod 23/12**. **Phase 3 ĐÃ DEPLOY e27913f.**

## 1. Bug người dùng báo

> Nhập địa chỉ nhà khách `<địa chỉ khách>` (San Antonio) vào Finder Tool → kết quả KHÔNG có
> bác sĩ **Huynh Nelson** (5282 Medical Dr., Suite 210, San Antonio 78229), dù Google Maps nói
> văn phòng chỉ cách ~5.8 miles. Nhập ZIP `78229` thì ông lại hiện (3.00 mi).

Màn hình: `/tasks/providers` → tab **Finder Tool**. API: `POST /api/automation/provider-finder/search`
→ `runProviderSearch` trong `src/lib/provider-finder/search.ts`.

## 2. Finder chạy thế nào (trước khi sửa)

Finder KHÔNG tính đường lái xe tới cả ~511 bác sĩ. Nó:

1. Đọc mọi dòng `provider_directory` (`pending = false`, chưa archive).
2. **Chọn trước 20 ứng viên** (`routeCandidateCap = 20`) trong `buildCandidates`.
3. Gửi 20 địa chỉ đó cho Maps (Apps Script proxy, fallback Google REST) tính quãng đường thật.
4. Sắp theo quãng đường, trả 10 nhà gần nhất.

Ai không lọt vào 20 ứng viên ở bước 2 thì **không bao giờ hiện**, dù ở gần.

Code cũ của bước 2:

```ts
// runProviderSearch — vị trí khách CHỈ suy từ ô ZIP
const customerOrigin = customerOriginFromZip(rows, input.zipcode ?? "");

// buildCandidates — không biết khách ở đâu thì so chuỗi
if (!origin) {
  candidates.sort(byScore); // zip trùng +50, city +20, state +10, hoà thì theo source_row_number
  return candidates.slice(0, routeCandidateCap);
}
// biết khách ở đâu: nhà có toạ độ xếp theo đường chim bay;
// nhà KHÔNG có toạ độ chỉ được noCoordinateQuota = 3 suất, xếp bằng byScore
```

## 3. Nguyên nhân gốc (đã tái hiện trên localhost + dữ liệu production, chỉ đọc)

| Ô nhập | Log | Kết quả cũ |
|---|---|---|
| `street: "<địa chỉ khách>"` | `customer origin: unknown`, `ranking: string score` | Không có Nelson; có nhà cách 153–198 mi |
| `zipcode: "78229"` | `zip centroid`, `distance (located 354, unlocated 134, reserved 3)` | Nelson 3.00 mi |
| `street + zipcode: "<ZIP khách>"` (ZIP thật của khách) | `zip centroid`, `distance` | Không có Nelson (top 10 kéo tới 8.34 mi) |

**Lỗi 1: không nhập ZIP thì Finder không biết khách ở đâu.** Địa chỉ chỉ có số nhà + tên đường
→ mọi nhà 0 điểm chuỗi → 20 ứng viên = 20 dòng đầu bảng theo `source_row_number`. Cũng xảy ra
khi có ZIP nhưng ZIP đó chưa có bác sĩ nào có toạ độ.

**Lỗi 2: bác sĩ chưa có toạ độ chỉ có 3 suất, chấm bằng trùng ZIP.** Cả 2 dòng Huynh Nelson đều
`latitude/longitude = NULL`. Khách ở <ZIP khách> thì Nelson (78229) 0 điểm → thua. Nhập đúng 78229
thì trùng ZIP → được suất → hiện ra. ~140/511 dòng đang thiếu toạ độ.

**Vì sao thiếu toạ độ:** toạ độ chỉ được điền khi CHẠY TAY `scripts/geocode-providers.mjs`
(lần cuối 2026-11-12). 42 dòng thêm sau ngày đó; `src/lib/providers/patch.ts` xoá toạ độ khi
sửa địa chỉ. Không có gì tự điền lại.

Đã cho một agent khác review độc lập: xác nhận cả hai nguyên nhân, và **phải sửa cả hai** —
chỉ sửa lỗi 1 thì ca `street + <ZIP khách>` vẫn mất Nelson.

## 4. Phase 1 — sửa code Finder (ĐÃ LÀM, chờ test UI + deploy)

File: `src/lib/provider-finder/distance.ts`, `src/lib/provider-finder/search.ts`,
test kèm `distance.test.ts`, `search.test.ts`; comment `src/lib/providers/patch.ts`; `changelog.md`.

### 4.1 Bác sĩ thiếu toạ độ → tạm lấy tâm ZIP (sửa lỗi 2)

`distance.ts` thêm:

```ts
export function zip5(value: unknown): string        // "78229-1234" -> "78229", "78xxx" -> ""
export function zipCentroids(rows): Map<string, GeoPoint> // trung bình toạ độ các nhà ĐÃ có toạ độ, theo ZIP
```

`customerOriginFromZip` dùng lại `zipCentroids`. `buildCandidates`:

```ts
const centroids = zipCentroids(rows);
let point = providerPoint(candidate.row);
if (!point) point = centroids.get(zip5(candidate.row.zip_code)) ?? null; // chỉ lúc tìm, KHÔNG ghi DB
```

Chỉ nhà nào ZIP cũng không suy ra được mới vào nhóm 3 suất dự phòng (giữ nguyên logic cũ).
Một mốc/ZIP là đủ vì chỉ dùng để chọn ứng viên; khác `zipAverages` của script backfill (đòi ≥ 2
mốc vì ở đó GHI vào DB).

### 4.2 Không có ZIP → nhờ Maps định vị địa chỉ khách (sửa lỗi 1)

`runProviderSearch`: thứ tự lấy vị trí khách:

1. Tâm ZIP (như cũ, không tốn lượt Maps).
2. Không ra → `geocodeCustomer(mapsService, address, rows, logs)` gọi
   `mapsService.geocodeCandidates([{ id: "customer", address }])` (đã có sẵn cho cả Apps Script
   lẫn REST; Apps Script cache geocode 6 giờ).
3. Vẫn không ra / lỗi mạng → `null` → so chuỗi như cũ. Lỗi cấu hình Maps thì ném tiếp (bước tính
   đường cũng sẽ hỏng y vậy → 502 như cũ).

Chốt an toàn: điểm định vị **xa mọi bác sĩ > 100 dặm** (`customerOriginMaxMiles`) thì bỏ qua —
Apps Script `Maps.newGeocoder()` không giới hạn quốc gia, địa chỉ cụt có thể bị hiểu sang bang khác.

KHÔNG tách ZIP từ ô Street: `<địa chỉ khách>` có số nhà 5 chữ số, tách là hiểu nhầm thành ZIP.

Quyền riêng tư: địa chỉ khách vốn đã gửi cho Maps ở bước tính đường; bước mới không gửi thêm
cho bên nào khác. Chi phí: +1 lượt geocode, chỉ khi không có ZIP dùng được; đo thật ~1,5 s.

### 4.3 Đã kiểm

- Unit test mới: nhà thiếu toạ độ ở ZIP gần thắng 40 nhà xa; ZIP không suy được vẫn giữ suất;
  không ZIP → geocode → ứng viên gần đứng đầu; có ZIP → không gọi geocode; geocode null → so
  chuỗi, không hỏng; điểm geocode ở New York → bỏ qua; số nhà `11111` không bị coi là ZIP;
  `zip5`/`zipCentroids` với ZIP+4, ô nhiều dòng, `78xxx`.
- Toàn repo: `npx vitest run` 2237/2237 pass, `npx tsc --noEmit` sạch, eslint sạch.
- Chạy `runProviderSearch` trên dữ liệu thật (đọc DB production + Maps thật):

| Ô nhập | Kết quả mới |
|---|---|
| Chỉ `<địa chỉ khách>` | `customer origin: maps geocode` → **Huynh Nelson 5.75 mi** (Google: 5.8) |
| Chỉ ZIP 78229 | Nelson 3.00 mi (không đổi) |
| Street + ZIP <ZIP khách> | **Nelson 5.75 mi** |

### 4.4 Bộ 50 ca trên dữ liệu thật (2026-12-23)

Chạy `runProviderSearch` (code mới) và bản ở HEAD (code cũ) trên dữ liệu production (chỉ đọc).
Ca 1–45 thay Maps bằng khoảng cách chim bay (tránh tiêu ~1.000 lượt Maps của Apps Script);
ca 46–50 dùng Maps thật. Harness tạm (không commit) ở scratchpad `zz-fifty-cases.test.ts`.

| Nhóm | Ca | Mới | Cũ |
|---|---|---|---|
| 1. Khách đứng tại 1 phòng khám, chỉ nhập số nhà + tên đường (20 thành phố khác nhau) | 20 | 20 PASS | 0/20 |
| 2. Bác sĩ thiếu toạ độ, khách ở ZIP bên cạnh 2–8 dặm (có ca Nelson 78229 ← 78238) | 10 | 10 PASS | 0/10 |
| 3. Có lọc Specialty + Carrier, chỉ nhập street | 10 | 10 PASS | 10/10 |
| 4. Ca biên: địa chỉ vô nghĩa, Maps hiểu sang NY, ZIP+4, ZIP không có bác sĩ, chỉ Carrier | 5 | 5 PASS | 2/5 |
| 5. Maps thật: bug gốc ×2, Methodist SA, Houston, Prosper | 5 | 5 PASS | — |
| **Tổng** | **50** | **50/50** | **12/45** |

Nhóm 3 code cũ vẫn đúng vì lọc xong còn < 20 nhà nên ai cũng được tính đường — lỗi chỉ lộ ra
khi không lọc (đúng ca của user).

### 4.5 Còn phải làm trước khi deploy

- [ ] Test trên giao diện bằng Chrome (localhost:3000, tab Finder Tool) — xem mục 7.
- [ ] User duyệt → commit + push (origin + vercel). Trước khi push: `git fetch`, xem `git log`
      xem Codex có đẩy gì vào `src/lib/provider-finder` không.

## 5. Phase 2 — điền toạ độ còn thiếu trên production — ĐÃ CHẠY 2026-12-23

Đã chạy `--write` theo lệnh user (gồm cả dòng Backlog), 13:14:18Z → 13:19:44Z. Ghi 196 dòng
(121 Census + 75 tâm ZIP): danh sách chính 456/511 có toạ độ, Backlog 135/148. Huynh Nelson
78229 giờ có toạ độ Census. Dòng Huynh Nelson thứ hai (78201, street `6800 1H-10 W` — gõ "1H"
thay vì "IH") Census không khớp, vẫn trống. Hoàn tác: các dòng có `geocoded_at >= '2026-12-23T13:14:18Z'`.

Phase 1 chỉ "đoán" vị trí bác sĩ thiếu toạ độ bằng tâm ZIP. Điền toạ độ thật cho chính xác hơn
và cứu 38 dòng mà ZIP cũng không suy ra được.

```bash
cd agent-portal
node scripts/geocode-providers.mjs           # thử khan, KHÔNG ghi — đọc số "sẽ gọi Census", "KHÔNG có toạ độ"
node scripts/geocode-providers.mjs --write   # ghi thật — CHỈ chạy khi user đồng ý
```

- Script gọi US Census Geocoder (miễn phí), chỉ gửi địa chỉ PHÒNG KHÁM. ~1 giây/dòng.
- Vòng 2 lấp dòng Census trượt bằng tâm ZIP (≥ 2 mốc), ghi `geocode_source = 'zip_avg'`.
- Rollback: các dòng mới ghi có `geocoded_at` = lúc chạy; muốn huỷ thì set lại
  `latitude/longitude/geocode_source/geocoded_at = NULL` cho đúng các dòng có `geocoded_at >= <giờ chạy>`.
- Kết quả thử khan 2026-12-23 (script đọc cả dòng Backlog nên tổng là 659, không phải 511):

| | Số dòng |
|---|---|
| Sẽ gọi Census (địa chỉ mới/đổi từ 12/11) | 162 → khớp 121, trượt 41 |
| Street không có số nhà, bỏ qua | 23 |
| Sau khi ghi: khớp tới số nhà | 516 |
| Sau khi ghi: lấp bằng tâm ZIP | 75 |
| Sau khi ghi: vẫn KHÔNG có toạ độ | 68 |
| Độ phủ | 89,7% |

## 6. Phase 3 — không để thiếu toạ độ nữa — ĐÃ DEPLOY e27913f (A + B theo user chọn)

Đã làm: `geocodeProvidersAfterSave` (lớp A, 4 đường lưu) + `/api/cron/provider-geocode` 02:30 UTC
(lớp B); logic chung `runCoordinateBackfill` / `geocodeProvidersNow` trong `scripts/lib/geocode.mjs`.
Phát hiện thêm: Import có cột địa chỉ xoá toạ độ mọi dòng cập nhật dù địa chỉ không đổi — hai lớp
trên điền lại; chưa sửa gốc trong `buildProviderPatch`.

Hiện mọi đường ghi bác sĩ đều không điền toạ độ:

| Đường ghi | File | Có đổi địa chỉ? |
|---|---|---|
| Thêm 1 bác sĩ | `src/app/api/automation/provider-list/route.ts` (`.insert(...)` ~dòng 189) | Có (mới) |
| Sửa ô | `src/app/api/automation/provider-list/[id]/route.ts` (`.update(...)` ~dòng 181; `patch.ts` xoá toạ độ khi đổi street/city/state/zip_code) | Có |
| Import Excel | `src/app/api/automation/provider-list/import/route.ts` (update ~158, insert ~203/335/353; tới 2.000 dòng/lượt) | Có |
| Duyệt Backlog | `src/app/api/automation/provider-list/[id]/review/route.ts` (approve ~157) | Không đổi địa chỉ, chỉ bỏ `pending` |

Đề xuất (2 lớp):

1. **Thêm/sửa 1 dòng → điền ngay sau khi lưu.** Chép logic thuần `geocodeOne`, `buildGeocodeKey`,
   `isGeocodableStreet` từ `scripts/lib/geocode.mjs` sang `src/lib/providers/geocode.ts` (TS, có test).
   Trong route thêm/sửa, sau khi lưu xong và địa chỉ có đổi: `after(() => geocodeProviderRow(id))`
   — gọi Census, ghi `latitude/longitude/geocode_source='census'/geocoded_at/geocode_key` với điều
   kiện `.eq("updated_at", <giá trị vừa lưu>)` để không ghè lên lượt sửa mới hơn. Trượt thì chỉ ghi
   `geocode_key`. Lỗi chỉ log, không làm hỏng lượt lưu.
2. **Import + mọi dòng còn sót → job chạy hằng ngày.** "Job hằng ngày" (cron) = Vercel tự gọi một
   đường dẫn mỗi ngày vào giờ cố định, như `/api/cron/sync-data` lúc 02:00 UTC đã có trong
   `vercel.json`. Thêm `/api/cron/provider-geocode` (`maxDuration = 300`): chạy đúng logic của
   `scripts/geocode-providers.mjs` (gồm vòng tâm ZIP), tối đa ~200 dòng/lần (1 giây/dòng). Import
   2.000 dòng thì vài ngày là phủ hết; trong lúc chờ, Phase 1 đã xếp tạm theo tâm ZIP.

Câu hỏi chờ user: làm cả 2 lớp, hay chỉ lớp 2 (đơn giản hơn, chậm tối đa 1 ngày)?

## 7. Kịch bản test giao diện (Chrome, localhost:3000 → /tasks/providers → Finder Tool)

Mỗi ca: nhập, bấm Search, đọc cột Distance/Name; mở DevTools → Network → response `logs`.

1. Street `<địa chỉ khách>`, các ô khác trống → có **Huynh Nelson ~5.75 mi**; log `customer origin: maps geocode`.
2. ZIP `78229` → Nelson 3.00 mi; log `zip centroid`, KHÔNG có dòng `customer geocode`.
3. Street `<địa chỉ khách>` + ZIP `<ZIP khách>` → Nelson ~5.75 mi.
4. Street + City `San Antonio` + State `TX`, không ZIP → kết quả quanh San Antonio, không có nhà > 50 mi.
5. Chỉ chọn Carrier, không địa chỉ → như cũ (không gọi Maps; log `maps skipped: no customer address`).
6. Địa chỉ vô nghĩa `asdf qwerty` → không lỗi; log `customer origin: unknown` (hoặc `customer geocode ignored`).
7. Bấm **Map** ở 1 dòng và nút **All** → bản đồ vẫn vẽ điểm khách + đường đi như cũ.
8. Ca có Specialty + Carrier (ví dụ `PCP - Adults` + `UHC`) + street không ZIP → chỉ ra nhà đúng lọc, gần khách.

## 8. Rủi ro

- Thêm ~1,5 s cho lượt tìm không có ZIP (lượt có ZIP không đổi).
- Tâm ZIP lệch vài dặm so với vị trí thật → chỉ ảnh hưởng việc chọn 20 ứng viên; khoảng cách
  hiển thị vẫn do Maps tính đường thật.
- Ngưỡng 100 dặm: nếu sau này có khách ở xa mọi bác sĩ hơn 100 dặm thì rơi về so chuỗi như cũ.
