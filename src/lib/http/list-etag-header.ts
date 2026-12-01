/**
 * Header client dùng để gửi ETag của bản list đang giữ (xem `json-etag.ts`).
 *
 * Không thể chỉ dựa vào `If-None-Match`. CDN của Vercel tự dùng header đó để
 * trả 304 cho trình duyệt và không chuyển nó vào function. Kết quả: function vẫn
 * gửi nguyên list sang CDN và Fast Origin Transfer không giảm (đo 23/11/2026,
 * plan 2026-11-27-vercel-fot-list-etag.md).
 *
 * Đặt riêng một file không import gì, để code client import được mà không kéo
 * theo `node:crypto` / `next/server`.
 */
export const LIST_ETAG_HEADER = "X-List-ETag";
