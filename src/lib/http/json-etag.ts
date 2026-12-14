import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { LIST_ETAG_HEADER } from "@/lib/http/list-etag-header";

/**
 * ETag cho các route danh sách bị poll liên tục (Enrollment, Task Board).
 *
 * Mỗi lần poll trước đây trả lại nguyên danh sách (~200 KB) dù không có gì đổi,
 * và Vercel tính tiền từng byte function gửi ra (Fast Origin Transfer). Nay server
 * vẫn đọc DB như cũ. Nếu client gửi lên đúng ETag của danh sách hiện tại thì trả
 * 304 không body; client giữ bản cũ. Task Board: `etag-fetch.ts`. Enrollment tự
 * tính ETag từ các dòng đang giữ: `enrollment/list-sync.ts`.
 *
 * ETag đọc ở cả `X-List-ETag` (header Vercel chuyển nguyên vào function) lẫn
 * `If-None-Match` (localhost, host khác). Xem `list-etag-header.ts`.
 */

export function etagFor(json: string): string {
  return `"${createHash("sha1").update(json).digest("base64url")}"`;
}

// CDN nén response có thể đổi ETag mạnh thành yếu (`W/"…"`); so phần trong ngoặc.
function opaque(tag: string): string {
  return tag.trim().replace(/^W\//, "");
}

export function ifNoneMatchHits(header: string | null, etag: string): boolean {
  if (!header) return false;
  const target = opaque(etag);
  return header.split(",").some((tag) => opaque(tag) === target);
}

type HeaderOutcome = "absent" | "miss" | "hit";

function headerOutcome(header: string | null, etag: string): HeaderOutcome {
  if (!header) return "absent";
  return ifNoneMatchHits(header, etag) ? "hit" : "miss";
}

/**
 * `label` là tên route trong log, dùng đúng tên của `RouteTiming`
 * (`enrollment-list`, `tasks-list`).
 */
export function jsonWithEtag(
  request: Request,
  body: unknown,
  label: string,
  // ETag tự tính (Enrollment: dấu ghép từ từng dòng, xem enrollment/list-sync.ts).
  // Không truyền = sha1 của cả body như trước (Task board).
  options: { etag?: string } = {},
): NextResponse {
  const json = JSON.stringify(body);
  const etag = options.etag ?? etagFor(json);
  // private + no-store: dữ liệu khách hàng theo quyền từng người, không để CDN
  // hay đĩa trình duyệt giữ; client tự gửi ETag từ bản trong bộ nhớ.
  const headers = { ETag: etag, "Cache-Control": "private, no-store" };
  const x = headerOutcome(request.headers.get(LIST_ETAG_HEADER), etag);
  const inm = headerOutcome(request.headers.get("if-none-match"), etag);
  // Một dòng mỗi lượt, không có ETag hay dữ liệu: từng header có về tới function
  // không và có khớp không, để đo sau deploy (plan 27/11, Task 3).
  console.info(`[list-etag] route=${label} x=${x} inm=${inm}`);
  if (x === "hit" || inm === "hit") {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(json, {
    status: 200,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}
