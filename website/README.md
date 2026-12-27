# Excel Planning Solutions: website

Website tĩnh làm bằng Astro cho EPS (Houston, TX).

## Chạy ở máy

Cần Node 24.

```bash
npm install
npm run dev
```

Mở địa chỉ hiện trong terminal (thường là http://localhost:4321). Build thử bằng `npm run build`, xem bản build bằng `npm run preview`.

## Sửa nội dung

- Thông tin công ty (điện thoại, email, địa chỉ, giờ nhận hồ sơ bồi thường, link đặt lịch, link form, mạng xã hội, danh sách các dòng bảo hiểm): `src/data/site.ts`. Sửa một chỗ, cả site tự cập nhật, kể cả dữ liệu SEO.
- Nội dung từng loại bảo hiểm: `src/data/coverage.ts`.
- Bảng so sánh các gói: `src/data/plans.ts`.
- Danh sách hãng bảo hiểm: `src/data/companies.ts`. Thêm hoặc bỏ hãng ở đây, trang chủ, trang từng loại, trang Companies và chat tự đổi theo. Tên gói Health đổi mỗi năm, nhớ sửa.
- Số khách hàng trên trang chủ: `proof` trong `src/data/site.ts`.
- Khung chat: câu trả lời lấy từ nội dung web và `src/data/chat.ts`. Chat chạy trong trình duyệt, không dùng AI, không gửi hay lưu câu khách gõ.
- Ảnh nằm ở `src/assets/photos`.

## Form

Bản đã deploy dùng Jotform. Form riêng (`RequestForm.astro`) mới bật khi chạy ở máy, xem `ownForms` trong `src/data/requests.ts`. Link nằm trong `site.ts` (`quoteFormHref`, `contactFormHref`). Website không tự xử lý dữ liệu form.

## Đưa lên Vercel

Project Vercel riêng tên `eps-website`, tách khỏi Agent Portal. Push code không tự deploy website. Chạy `vercel deploy --prod` trong folder `website/`.

Khi gắn domain, kiểm tra `site` trong `astro.config.mjs` đúng domain thật. Canonical, sitemap và ảnh chia sẻ dùng giá trị này.

`vercel.json` đã có sẵn URL không đuôi `.html`, không dấu `/` cuối, cache dài cho `/_astro/*` và các header bảo mật.

## Danh sách trang

- `/` trang chủ, có luôn phần About us (`/about-us` tự chuyển về đây)
- `/plans` so sánh gói health của mọi hãng, `/plans/<hãng>` từng hãng
- `/insurances`
- `/insurance/homeowners-insurance`
- `/insurance/auto-insurance`
- `/insurance/health-insurances`
- `/insurance/life-insurances`
- `/insurance/business-insurance`
- `/insurance/tax-advantage-solutions`
- `/companies`
- `/quote`
- `/file-a-claim`
- `/contact`

`/sitemap.xml` tạo tự động từ `src/pages/sitemap.xml.ts`. Nếu thêm trang mới, thêm vào file đó. `public/robots.txt` đang trỏ sitemap về `https://www.excelplanningsolutions.com`; đổi nếu domain khác.

## Chọn cái nào hiện cái đó

- `src/scripts/tabs.ts` dùng chung cho Insurance, Companies, từng trang bảo hiểm và File a claim. Link kiểu `/companies#oscar` tự mở đúng mục.
- Icon của từng phần bảo hiểm: `src/data/coverageIcons.ts`. Bộ icon Lucide (giấy phép ISC) ở `src/data/icons.ts`.
- Logo hãng: `src/assets/carriers/`. Tên file khai ở ô `logo` trong `src/data/companies.ts`, hãng nào cũng phải có.
