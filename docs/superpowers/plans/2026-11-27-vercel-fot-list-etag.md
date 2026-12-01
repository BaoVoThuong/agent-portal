# Giảm Fast Origin Transfer của Vercel: ETag cho list phải về tới function (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cắt khoảng một nửa Fast Origin Transfer (FOT) của agent-portal. Cách làm: khi list Enrollment/Task không đổi, function trả 304 rỗng. Hiện CDN mới là bên trả 304, còn function vẫn gửi nguyên list sang CDN. Sau đó đo lại để chọn bước tiếp: làm list nhẹ đi, hoặc bớt số lần tải lại do broadcast.

**Architecture:**
- Client gửi ETag của bản đang giữ bằng header riêng `X-List-ETag`, đồng thời vẫn gửi `If-None-Match` như cũ.
- Server so ETag với cả hai header, rồi ghi một dòng log cho biết header nào đã về tới function.
- Phase 1 sửa ở 3 file `src/lib/http/*` và 2 route. Phase 2–4 chỉ làm khi số đo sau Phase 1 cho thấy đáng làm và user chốt.

**Tech Stack:** Next.js 16.2.4 App Router (route handler `GET`), Vercel Pro (region syd1, Fluid compute, KHÔNG có Observability Plus), Vitest 2 (môi trường `node`, chỉ nhận `src/**/*.test.ts`).

## Trạng thái

- [x] 27/11/2026: plan viết xong (Claude), chưa commit. Quy ước của repo: plan chỉ vào git cùng commit code đầu tiên hiện thực nó (Task 1).
- [x] 01/12/2026: user duyệt Phase 1. Task 1 code xong trên `main` local (chưa commit), CHƯA rebase/gộp với 3a37ab7. Khác plan: theo góp ý P1 của Codex, log đổi thành `[list-etag] route=<label> x=<absent|miss|hit> inm=<absent|miss|hit>` (bỏ `clientEtagSource`/`source=`); Task 3 đếm `x=hit` thay cho `source=x-list-etag hit=true`. Test file 16 test; toàn bộ 2161 test, typecheck, lint (2 cảnh báo cũ), build đều pass.
- [ ] Task 2–3: chờ user bảo commit/deploy.
- [ ] Phase 2–4: chờ số đo của Task 3.

## Global Constraints

- **Không commit, không push** khi user chưa bảo. Bước commit trong từng task chỉ chạy khi user đồng ý.
- Thư mục dùng chung với Codex. Trước khi sửa, chạy `git status`, `git branch --show-current`, `git log --oneline -3`. Khi commit, `git add` đúng từng file, **không** `git add -A` hay `git add .`.
- Mọi thay đổi LOGIC ghi vào `agent-portal/changelog.md`: entry mới ở trên cùng, tiếng Việt, theo mẫu các entry có sẵn.
- **Phải hỏi user trước** khi: chạy SQL trên production (kể cả `select`), đổi env Vercel, push/deploy.
- `.env.local` trỏ thẳng DB production. Thử tay trên localhost là đọc dữ liệu thật. Phase 1 chỉ đọc list, không ghi.
- Không poll production bằng `curl`, vì checkpoint của Vercel chặn. Chỉ đọc production qua `vercel logs`, `vercel metrics`, `vercel usage`.
- Log không chứa email, token, ETag hay nội dung khách hàng.
- Code chạy ở client **không được** import `src/lib/http/json-etag.ts`, vì file đó import `node:crypto` và `next/server`.
- PATH cho CLI (shell của agent có thể thiếu): `export PATH=/opt/homebrew/bin:$HOME/.nvm/versions/node/v22.12.0/bin:$PATH`.
- Lệnh kiểm, chạy trong `agent-portal/`: `npx vitest run <file>`, `npm run typecheck`, `npm run lint`, `npm run build`.
- Plan không đổi schema DB, không đổi route Slack bot gọi (`/api/enrollment/import/dry-run`, `/api/slack-bot/actions`).

---

## 1. Bối cảnh: tiền Vercel đi đâu

### 1.1 Hoá đơn (`vercel usage`, team `baovothuongs-projects`)

| Kỳ | Usage | Trong đó FOT | Hoá đơn |
|---|---|---|---|
| 21/8–20/9 | $22,49 | 13,4 GB = $3,23 | ~$22,5 |
| 21/9–20/10 | $26,80 | 28,3 GB = $7,33 | ~$26,8 |
| 21/10–20/11 | $41,72 | **66,2 GB = $18,39** | $61,7 (gồm $20 seat thừa, đã xoá 15/11) |
| 21/11–21/12 (dự báo 27/11) | ~$40–50 | ~$30 | ~$44 |

- Hoá đơn = $20 Pro + phần usage vượt $20 credit.
- Observability Plus ($12/kỳ) và seat thừa đã tắt từ 15/11. Vì vậy FOT giờ chiếm ~70% usage.
- FOT/ngày làm việc tăng dần: 16–20/11 ~$1,3; 23/11 $1,52; 24/11 $1,47; 25/11 $2,14.

FOT là phần dữ liệu function gửi sang CDN của Vercel: body và header phản hồi, giá ~$0,28/GB ở syd1. Chặng CDN → trình duyệt là Fast Data Transfer (FDT), gần như không tốn tiền ở mức dùng hiện tại.

### 1.2 Route nào tốn FOT (đo thứ Hai 23/11, 19 lượt × 30 phút)

Nguồn: `~/Project/Web/vercel-audit/2026-11-23/metrics_summary.txt`, mục "FOT ra gộp theo route". Độ phủ là 100,6% FOT của project.

| Route | FOT | Phần | KB/lượt | Lượt |
|---|---|---|---|---|
| `GET /api/enrollment` | 601,8 MB | **59,3%** | 232,7 | 2.526 |
| `GET /api/tasks` | 282,9 MB | **27,9%** | 191,0 | 1.447 |
| `/enrollment` (trang, RSC) | 52,8 MB | 5,2% | 28,9 | 1.783 |
| `/tasks` | 36,6 MB | 3,6% | 60,2 | 593 |
| Các route còn lại | ~40 MB | ~4% | | |

### 1.3 Vì sao ETag (b4b42c2, deploy 15/11) không giảm FOT

Lý do đã được dẫn chứng: **CDN của Vercel tự trả 304 cho trình duyệt, còn function vẫn trả 200 kèm nguyên list.**

Dẫn chứng 1. So từng cửa sổ 30 phút ngày 23/11: metrics function với log CDN (`vercel-audit/2026-11-23/*_count.json` và `requests.jsonl`):

| Cửa sổ (UTC) | Function được gọi | CDN trả 200 | CDN trả 304 |
|---|---|---|---|
| 14:26–14:57 | 489 | 227 | 294 |
| 15:12–15:43 | 413 | 189 | 230 |
| 22:12–22:43 | 574 | 312 | 312 |
| 18 cửa sổ cộng lại | 2.911 | 1.228 | 1.783 |

- Số lần function được gọi ≈ CDN 200 + CDN 304. Vậy mọi lượt 304 vẫn chạy function.
- Metrics `vercel.function_invocation.count --group-by route,httpStatus` của `/api/enrollment` là **2.911 lượt 200, 0 lượt 304**. Metrics ghi đúng status khác 200, ví dụ `/api/tasks` có `201` = 3. Vậy function chưa bao giờ trả 304.
- `/api/tasks` giống hệt: CDN 4.327 lượt 304 / 2.359 lượt 200, metrics function 1.535 lượt 200, 0 lượt 304.

Dẫn chứng 2. FDT giảm, FOT không giảm:
- Tuần 9–13/11 (chưa có ETag): FDT 11,58 GB, FOT 18,43 GB.
- Tuần 16–20/11 (đã có ETag): FDT **7,71** GB, FOT **23,29** GB.
- Chặng CDN → trình duyệt nhẹ đi nhờ 304, còn chặng function → CDN thì không.

Suy luận, chưa kiểm trực tiếp: CDN dùng `If-None-Match` để tự so ETag và **không chuyển header đó vào function**. Code server hiện chỉ đọc đúng header này (`src/lib/http/json-etag.ts:35`):

```ts
  if (ifNoneMatchHits(request.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, { status: 304, headers });
  }
```

Function không thấy header nên luôn đi nhánh 200. Dòng log ở Task 1 sẽ xác nhận hoặc bác bỏ suy luận này ngay giờ đầu sau deploy (Task 3, bước 1).

Tài liệu Vercel không nói rõ hành vi này ([community: ETag trên Vercel](https://community.vercel.com/t/inconsistent-etag-header-returns-on-nuxt3-apis-deployed-to-vercel/1041)). Vì vậy plan không dựa vào tài liệu mà dựa vào số đo.

### 1.4 Lượt tải list Enrollment theo lý do (24h ngày 23/11)

Nguồn: `vercel-audit/2026-11-23/analyze.txt`, mục 4. Ghép log `[enrollment-list] reason=` với status ở CDN theo `requestId`.

| reason | 200 (list đã đổi) | 304 (không đổi) | Tỉ lệ 304 |
|---|---|---|---|
| `broadcast` (người khác vừa sửa) | 4.029 | 2.721 | 40% |
| `focus` (quay lại tab) | 190 | 1.888 | 91% |
| `poll` (mỗi 60 s) | 72 | 1.276 | 95% |
| `invalidation` | 255 | 12 | 4% |
| `parent` (chính mình vừa sửa) | 222 | 10 | 4% |
| `retry` | 21 | 4 | 16% |

- 59% lượt gọi là "không đổi". Phase 1 làm những lượt này gần như không tốn FOT.
- 84% lượt "đã đổi" (4.029/4.789) đến từ `broadcast`. Đây là việc của Phase 3.
- Commit c22bcae (deploy 26/11, SAU ngày đo) đã gộp broadcast thành tối đa một lần tải mỗi 5 s mỗi tab. Số broadcast thật từ 26/11 sẽ thấp hơn bảng trên.

### 1.5 Ước tính tác động của Phase 1

- Phần FOT tiết kiệm ≈ (phần FOT của route) × (tỉ lệ lượt không đổi):
  - Enrollment: 59,3% × 59% = 35%.
  - Task: 27,9% × 65% (4.327 / 6.686) = 18%.
  - Cộng lại: **~53% FOT**.
- Giả định: lượt "không đổi" có cùng kích thước với lượt "đã đổi", vì cùng là một list.
- FOT kỳ này ~$30 → tiết kiệm **~$15/kỳ**. Hoá đơn ~$44 → **~$29**.
- Phase 1 không giảm số lần function chạy, cũng không giảm truy vấn DB: function vẫn đọc DB để tính ETag. Fluid CPU và Invocations giữ nguyên, khoảng $1,3/kỳ.

### 1.6 Vì sao không nén gzip trong function

Vercel ghi FOT [đã được nén tự động](https://vercel.com/changelog/fast-origin-transfer-is-now-automatically-compressed). Vậy 233 KB/lượt nhiều khả năng đã là kích thước sau nén, và tự gzip lại trong function gần như không được gì. Mục 7 (Phase 4) giữ lại một thử nghiệm Brotli mức cao, ưu tiên thấp, chỉ làm khi đo thấy chỗ hở.

### 1.7 Trạng thái nhánh lúc viết plan (27/11)

- Đang ở nhánh `perf/vercel-audit-fixes-2026-11-22`, có 1 commit chưa deploy: `3a37ab7` (prefetch theo hover-intent, Sidebar thôi prefetch, `/api/app-version` không gọi đôi và không đi qua proxy). Plan 22/11 nằm ngay trong commit này: `docs/superpowers/plans/2026-11-22-vercel-prod-audit-fixes.md`.
- `origin/main` = `vercel/main` = `c22bcae`, đi trước nhánh 2 commit (`870c2aa`, `c22bcae`).
- `git merge-tree` cho thấy rebase nhánh lên `origin/main` chỉ vướng `changelog.md` (hai bên cùng thêm entry ở đầu file).
- Phase 1 đi chung một lần deploy với `3a37ab7`. Hai thay đổi đụng các route khác nhau nên vẫn tách được khi đo: Phase 1 chỉ đổi `GET /api/enrollment` và `GET /api/tasks`; `3a37ab7` đổi `/api/enrollment/[id]/detail`, `.rsc` và `/api/app-version`.

---

## 2. File Structure (Phase 1)

| File | Việc | Thay đổi |
|---|---|---|
| `src/lib/http/list-etag-header.ts` | **Tạo.** Hằng `LIST_ETAG_HEADER`, không import gì, để client import được | +12 dòng |
| `src/lib/http/json-etag.ts` | Server đọc ETag ở `X-List-ETag` rồi `If-None-Match`; ghi log `[list-etag]`; `jsonWithEtag` nhận thêm `label` | sửa |
| `src/lib/http/etag-fetch.ts` | Client gửi cả `If-None-Match` lẫn `X-List-ETag` | sửa 1 chỗ |
| `src/lib/http/json-etag.test.ts` | Test cho đường header mới, log và client gửi đủ 2 header | sửa + thêm |
| `src/app/api/enrollment/route.ts:122-123` | Truyền `label` `"enrollment-list"` | 2 dòng |
| `src/app/api/tasks/route.ts:95-96` | Truyền `label` `"tasks-list"` | 2 dòng |
| `changelog.md` | Entry 27/11 | thêm |

`EnrollmentClient.tsx` và `TaskBoardClient.tsx` **không đổi**. Hai file này chỉ gọi `fetchJsonWithEtag` và đã xử lý 304 như một phản hồi 200 (`EnrollmentClient.tsx:1443-1447`, `TaskBoardClient.tsx:595`).

---

## 3. Tasks — Phase 1

### Task 1: ETag về tới function qua `X-List-ETag`

**Files:**
- Create: `src/lib/http/list-etag-header.ts`
- Modify: `src/lib/http/json-etag.ts` (toàn file, 41 dòng)
- Modify: `src/lib/http/etag-fetch.ts:20-23`
- Modify: `src/app/api/enrollment/route.ts:122-123`
- Modify: `src/app/api/tasks/route.ts:95-96`
- Modify: `changelog.md` (đầu file)
- Test: `src/lib/http/json-etag.test.ts`

**Interfaces:**
- Produces:
  - `LIST_ETAG_HEADER: "X-List-ETag"` (từ `@/lib/http/list-etag-header`).
  - `type ClientEtagSource = "x-list-etag" | "if-none-match" | "none"`.
  - `clientEtagSource(request: Request): ClientEtagSource`.
  - `jsonWithEtag(request: Request, body: unknown, label: string): NextResponse`.
  - Dòng log: `[list-etag] route=<label> source=<ClientEtagSource> hit=<true|false>`.
- Giữ nguyên: `etagFor(json: string): string`, `ifNoneMatchHits(header: string | null, etag: string): boolean`, `fetchJsonWithEtag(url, key, slot)` và kiểu `EtagSnapshot`, `EtagFetchResult`.

- [ ] **Bước 0: Kiểm trạng thái repo**

```bash
cd /Users/vothuongbao/Project/Web/agent-portal
git status --short
git branch --show-current     # mong đợi: perf/vercel-audit-fixes-2026-11-22
git log --oneline -3          # mong đợi đầu: 3a37ab7
```

Nếu nhánh hoặc commit khác thì dừng lại hỏi user, vì Codex có thể đã đổi.

- [ ] **Bước 1: Viết test thất bại**

Sửa `src/lib/http/json-etag.test.ts`.

(a) Thay dòng import đầu file:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clientEtagSource,
  etagFor,
  ifNoneMatchHits,
  jsonWithEtag,
} from "@/lib/http/json-etag";
import { fetchJsonWithEtag, type EtagSnapshot } from "@/lib/http/etag-fetch";
import { LIST_ETAG_HEADER } from "@/lib/http/list-etag-header";
```

(b) Thay toàn bộ khối `describe("jsonWithEtag", …)` (3 test hiện có, giữ nguyên ý) bằng:

```ts
describe("jsonWithEtag", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => info.mockRestore());

  it("returns the JSON body with an ETag the first time", async () => {
    const response = jsonWithEtag(get(), { rows: [1, 2] }, "test-list");

    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBe(etagFor(JSON.stringify({ rows: [1, 2] })));
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ rows: [1, 2] });
  });

  it("returns 304 with no body when If-None-Match carries this exact list", async () => {
    const etag = etagFor(JSON.stringify({ rows: [1, 2] }));
    const response = jsonWithEtag(get({ "If-None-Match": etag }), { rows: [1, 2] }, "test-list");

    expect(response.status).toBe(304);
    expect(response.headers.get("ETag")).toBe(etag);
    expect(await response.text()).toBe("");
  });

  // Vercel's CDN answers If-None-Match itself and does not pass it to the
  // function (measured 23/11/2026), so the tag must also travel in our header.
  it("returns 304 when only X-List-ETag carries the tag", async () => {
    const etag = etagFor(JSON.stringify({ rows: [1, 2] }));
    const response = jsonWithEtag(
      get({ [LIST_ETAG_HEADER]: etag }),
      { rows: [1, 2] },
      "test-list",
    );

    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
  });

  it("matches the weak form in X-List-ETag too", async () => {
    const etag = etagFor(JSON.stringify({ rows: [1] }));
    const response = jsonWithEtag(get({ [LIST_ETAG_HEADER]: `W/${etag}` }), { rows: [1] }, "test-list");

    expect(response.status).toBe(304);
  });

  it("sends the full body again once the list changed", async () => {
    const stale = etagFor(JSON.stringify({ rows: [1, 2] }));
    const response = jsonWithEtag(
      get({ "If-None-Match": stale, [LIST_ETAG_HEADER]: stale }),
      { rows: [1, 2, 3] },
      "test-list",
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ rows: [1, 2, 3] });
  });

  it("logs which header reached the function and whether it matched, never the tag", () => {
    const etag = etagFor(JSON.stringify({ rows: [1] }));

    jsonWithEtag(get({ [LIST_ETAG_HEADER]: etag }), { rows: [1] }, "enrollment-list");
    jsonWithEtag(get({ "If-None-Match": '"old"' }), { rows: [1] }, "tasks-list");
    jsonWithEtag(get(), { rows: [1] }, "tasks-list");

    expect(info.mock.calls.map((call) => call[0])).toEqual([
      "[list-etag] route=enrollment-list source=x-list-etag hit=true",
      "[list-etag] route=tasks-list source=if-none-match hit=false",
      "[list-etag] route=tasks-list source=none hit=false",
    ]);
    expect(JSON.stringify(info.mock.calls)).not.toContain(etag);
  });
});

describe("clientEtagSource", () => {
  it("prefers our header, then If-None-Match, else none", () => {
    expect(clientEtagSource(get({ [LIST_ETAG_HEADER]: '"a"', "If-None-Match": '"a"' }))).toBe(
      "x-list-etag",
    );
    expect(clientEtagSource(get({ "If-None-Match": '"a"' }))).toBe("if-none-match");
    expect(clientEtagSource(get())).toBe("none");
  });
});
```

(c) Trong `describe("fetchJsonWithEtag", …)`, thêm helper ngay dưới `sentIfNoneMatch`:

```ts
  function sentListEtag(fetchMock: ReturnType<typeof stubFetch>, call: number) {
    const init = fetchMock.mock.calls[call]?.[1];
    return new Headers(init?.headers).get(LIST_ETAG_HEADER);
  }
```

Trong test `"re-reads the saved body on 304, as a fresh 200 would"`, thêm ngay sau hai dòng `expect(sentIfNoneMatch(…))`:

```ts
    expect(sentListEtag(fetchMock, 0)).toBeNull();
    expect(sentListEtag(fetchMock, 1)).toBe('W/"v1"');
```

Trong test `"does not send a tag saved for another key"`, thêm sau `expect(sentIfNoneMatch(fetchMock, 1)).toBeNull();`:

```ts
    expect(sentListEtag(fetchMock, 1)).toBeNull();
```

- [ ] **Bước 2: Chạy test, phải thấy fail**

Run: `npx vitest run src/lib/http/json-etag.test.ts`

Mong đợi: FAIL.
- Không resolve được `@/lib/http/list-etag-header`.
- `clientEtagSource` không phải hàm.
- Nếu đã tạo file hằng mà chưa sửa server, test `"returns 304 when only X-List-ETag carries the tag"` fail với `expected 200 to be 304`.

- [ ] **Bước 3: Tạo `src/lib/http/list-etag-header.ts`**

```ts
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
```

- [ ] **Bước 4: Thay toàn bộ `src/lib/http/json-etag.ts`**

```ts
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { LIST_ETAG_HEADER } from "@/lib/http/list-etag-header";

/**
 * ETag cho các route danh sách bị poll liên tục (Enrollment, Task Board).
 *
 * Mỗi lần poll trước đây trả lại nguyên danh sách (~200 KB) dù không có gì đổi,
 * và Vercel tính tiền từng byte function gửi ra (Fast Origin Transfer). Nay server
 * vẫn đọc DB như cũ. Nếu client gửi lên đúng ETag của danh sách hiện tại thì trả
 * 304 không body; client giữ bản cũ (xem `etag-fetch.ts`).
 *
 * ETag đọc ở `X-List-ETag` trước (header Vercel chuyển nguyên vào function), rồi
 * mới tới `If-None-Match` (localhost, host khác). Xem `list-etag-header.ts`.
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

export type ClientEtagSource = "x-list-etag" | "if-none-match" | "none";

/** Header nào mang ETag của client tới được function, để log chẩn đoán. */
export function clientEtagSource(request: Request): ClientEtagSource {
  if (request.headers.get(LIST_ETAG_HEADER)) return "x-list-etag";
  if (request.headers.get("if-none-match")) return "if-none-match";
  return "none";
}

/**
 * `label` là tên route trong log, dùng đúng tên của `RouteTiming`
 * (`enrollment-list`, `tasks-list`).
 */
export function jsonWithEtag(request: Request, body: unknown, label: string): NextResponse {
  const json = JSON.stringify(body);
  const etag = etagFor(json);
  // private + no-store: dữ liệu khách hàng theo quyền từng người, không để CDN
  // hay đĩa trình duyệt giữ; client tự gửi ETag từ bản trong bộ nhớ.
  const headers = { ETag: etag, "Cache-Control": "private, no-store" };
  const hit =
    ifNoneMatchHits(request.headers.get(LIST_ETAG_HEADER), etag) ||
    ifNoneMatchHits(request.headers.get("if-none-match"), etag);
  // Một dòng mỗi lượt, không có ETag hay dữ liệu: cho biết header nào về tới
  // function và lượt này có được 304 không (Task 3 của plan 27/11 đếm dòng này).
  console.info(`[list-etag] route=${label} source=${clientEtagSource(request)} hit=${hit}`);
  if (hit) {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(json, {
    status: 200,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}
```

> [codex review · P1] `clientEtagSource()` chỉ báo header nào **có mặt**, còn `hit` là kết quả OR của cả hai header. Nếu `X-List-ETag` có mặt nhưng không khớp và `If-None-Match` khớp, log vẫn ghi `source=x-list-etag hit=true`, khiến Task 3 kết luận nhầm header riêng đã tạo 304. Hãy tính nguồn **thực sự khớp** (hoặc log riêng `x_present`, `x_hit`, `if_present`, `if_hit`, đều là boolean). Test thêm tình huống hai header khác nhau.

- [ ] **Bước 5: Sửa `src/lib/http/etag-fetch.ts`**

Thêm import ở đầu file, ngay dưới khối comment mở đầu:

```ts
import { LIST_ETAG_HEADER } from "@/lib/http/list-etag-header";
```

Thay đoạn (dòng 20–23):

```ts
  const response = await fetch(url, {
    cache: "no-store",
    headers: previous ? { "If-None-Match": previous.etag } : undefined,
  });
```

bằng:

```ts
  // Gửi cả hai header. `X-List-ETag` để function thấy được và trả 304, cắt Fast
  // Origin Transfer. `If-None-Match` giữ như cũ, để CDN vẫn tự trả 304 nếu vì lý
  // do nào đó function không nhận được header của mình.
  const response = await fetch(url, {
    cache: "no-store",
    headers: previous
      ? { "If-None-Match": previous.etag, [LIST_ETAG_HEADER]: previous.etag }
      : undefined,
  });
```

Sửa câu trong comment mở đầu file `server trả 304 thì parse lại text đã lưu` thành `server (hoặc CDN) trả 304 thì parse lại text đã lưu`.

- [ ] **Bước 6: Truyền `label` ở hai route**

`src/app/api/enrollment/route.ts`, thay dòng 122–123:

```ts
    // Poll mà danh sách không đổi → 304 không body (xem lib/http/json-etag).
    const response = jsonWithEtag(request, { records });
```

bằng:

```ts
    // Poll mà danh sách không đổi → 304 không body (xem lib/http/json-etag).
    const response = jsonWithEtag(request, { records }, "enrollment-list");
```

`src/app/api/tasks/route.ts`, thay dòng 95–96:

```ts
    // Poll mà danh sách không đổi → 304 không body (xem lib/http/json-etag).
    const response = jsonWithEtag(request, { tasks: page.tasks, truncated: page.truncated });
```

bằng:

```ts
    // Poll mà danh sách không đổi → 304 không body (xem lib/http/json-etag).
    const response = jsonWithEtag(
      request,
      { tasks: page.tasks, truncated: page.truncated },
      "tasks-list",
    );
```

Kiểm không còn chỗ gọi nào thiếu `label`: `grep -rn "jsonWithEtag(" src`. Mong đợi đúng 2 dòng trong route và các dòng trong file test.

- [ ] **Bước 7: Chạy test, phải pass**

Run: `npx vitest run src/lib/http/json-etag.test.ts`
Mong đợi: PASS 17 test. Gồm 13 test cũ (3 `jsonWithEtag`, 3 `ifNoneMatchHits`, 7 `fetchJsonWithEtag`) và 4 test mới: `X-List-ETag`, `W/` trong `X-List-ETag`, dòng log, `clientEtagSource`.

- [ ] **Bước 8: Ghi changelog**

Thêm vào `changelog.md`, ngay dưới dòng `Mới nhất ở trên cùng. …` (trên mọi entry đang có):

```markdown
## 2026-11-27 — ETag của list Enrollment/Task về tới function (cắt Fast Origin Transfer)

- Đo 23/11: với `GET /api/enrollment` và `GET /api/tasks`, CDN của Vercel trả 304 cho trình duyệt (~60% lượt), nhưng function luôn trả 200 kèm nguyên list (~230 KB / ~190 KB), vì `If-None-Match` không được chuyển vào function. Vercel tính Fast Origin Transfer ở chặng function → CDN, nên bản ETag ngày 14/11 không giảm tiền.
- Client (`lib/http/etag-fetch.ts`) gửi ETag bằng cả `If-None-Match` lẫn header riêng `X-List-ETag` (`lib/http/list-etag-header.ts`). Server (`lib/http/json-etag.ts`) khớp ở header nào cũng trả 304 không body. Ngoài cách đọc header, không đổi gì: vẫn đọc DB và kiểm quyền đủ mỗi lượt, ETag vẫn là sha1 của JSON theo đúng người xem.
- Mỗi lượt ghi một dòng `[list-etag] route=<enrollment-list|tasks-list> source=<x-list-etag|if-none-match|none> hit=<true|false>` (không có ETag, email hay dữ liệu), để kiểm sau deploy header nào về tới function.
```

- [ ] **Bước 9: Kiểm toàn bộ**

```bash
npm run typecheck
npm run lint
npx vitest run
npm run build
```

Mong đợi:
- typecheck 0 lỗi.
- lint 0 lỗi; cảnh báo không nhiều hơn trước (lúc viết plan: 2 cảnh báo cũ).
- vitest pass toàn bộ.
- build thành công.

- [ ] **Bước 10: Thử tay trên localhost (chỉ đọc)**

1. `npm run dev`. Đăng nhập, mở `/enrollment` (ACA).
2. DevTools → Network, lọc `api/enrollment?`. Chờ một lượt poll (60 s) hoặc chuyển tab đi rồi quay lại (`reason=focus`).
3. Mong đợi:
   - Request thứ hai có header `X-List-ETag` và `If-None-Match` cùng giá trị.
   - Status 304, body rỗng.
   - List trên màn hình không đổi.
   - Terminal dev có dòng `[list-etag] route=enrollment-list source=x-list-etag hit=true`.
4. Làm tương tự ở `/tasks`, lọc `api/tasks`, mong đợi `route=tasks-list`.
5. Không sửa hồ sơ nào: localhost ghi thẳng production.

Báo user kết quả. Theo quy ước, không tự mở tab mới; user tự reload tab cũ.

- [ ] **Bước 11: Commit (chỉ khi user bảo)**

```bash
git add src/lib/http/list-etag-header.ts src/lib/http/json-etag.ts src/lib/http/etag-fetch.ts \
  src/lib/http/json-etag.test.ts src/app/api/enrollment/route.ts src/app/api/tasks/route.ts \
  changelog.md docs/superpowers/plans/2026-11-27-vercel-fot-list-etag.md
git commit -m "perf(lists): let list ETags reach the function so unchanged polls skip Fast Origin Transfer

Vercel's CDN answers If-None-Match itself and does not forward it, so
GET /api/enrollment and /api/tasks always returned the full list to the CDN
(23/11: 2,911 function calls, all 200, while the CDN served ~59% as 304).
The client now also sends the tag in X-List-ETag; the server matches either
header and logs which one arrived.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Đưa nhánh lên trên `main` rồi deploy (chỉ khi user bảo)

**Files:** `changelog.md` (gộp xung đột khi rebase).

**Interfaces:** không đổi code. Deploy gồm `3a37ab7` và commit của Task 1.

- [ ] **Bước 1: Cập nhật remote, xem ai vừa push**

```bash
git fetch origin && git fetch vercel
git log --oneline origin/main -5
git log --oneline vercel/main -5
```

Lúc viết plan cả hai ở `c22bcae`. Nếu có commit mới của Codex thì đọc trước khi rebase.

- [ ] **Bước 2: Rebase lên `origin/main`**

```bash
git rebase origin/main
```

Mong đợi: xung đột duy nhất ở `changelog.md`. Lúc viết plan, `git merge-tree` cũng chỉ báo file này.

Gộp bằng cách giữ **mọi** entry của cả hai bên, mới nhất ở trên, theo thứ tự:
1. `## 2026-11-27 — ETag của list…`
2. `## 2026-11-26 — Gộp tín hiệu Realtime…`
3. `## 2026-11-26 — Thu quyền gọi trực tiếp 3 hàm nội bộ…`
4. `## 2026-11-22 — Giảm request thừa khi mở portal`
5. Các entry cũ hơn giữ nguyên.

Sau đó:

```bash
git add changelog.md && git rebase --continue
```

Xung đột ở file khác thì dừng lại báo user, không tự đoán.

- [ ] **Bước 3: Kiểm lại sau rebase**

```bash
npm run typecheck && npm run lint && npx vitest run && npm run build
```

Lý do: `c22bcae` sửa `EnrollmentClient.tsx`, `TaskBoardClient.tsx` và `src/app/api/enrollment/route.ts`, đúng các file mà `3a37ab7` và Task 1 cũng đụng.

- [ ] **Bước 4: Hỏi user rồi push**

Nhánh đã rebase nên push lên `main` của cả hai remote là fast-forward:

```bash
git push origin HEAD:main
git push vercel HEAD:main
```

- [ ] **Bước 5: Xác nhận deployment**

```bash
vercel ls --environment production | head -5
```

Mong đợi: một deployment `Ready` mới trong vài phút.

Nếu ~5 phút không thấy deployment mới, kiểm `gh api repos/BaoVoThuong/agent-portal-vercel/commits/<sha>/statuses`. Nếu rỗng thì deploy tay:
1. Tạo worktree sạch đúng commit.
2. Chép `.vercel/project.json` từ `agent-portal/`.
3. Xoá symlink `node_modules`.
4. Chạy `vercel deploy --prod --yes` (~1 phút, tự alias `eps-portal`).

Ghi lại deployment id và giờ UTC lúc `Ready`. Task 3 dùng mốc này.

---

### Task 3: Đo sau deploy

Không đổi code.

- [ ] **Bước 1: Trong giờ đầu sau deploy, kiểm header về tới function**

Cần lúc có người dùng: ngày thường, giờ VN 8:00–18:00 hoặc giờ US. Tải log runtime 24h bằng script có sẵn, rồi đếm dòng `[list-etag]`:

```bash
cd /Users/vothuongbao/Project/Web/agent-portal
OUT=~/Project/Web/vercel-audit/$(date -u +%Y-%m-%d)-post
mkdir -p $OUT
zsh ~/Project/Web/vercel-audit/tools/fetch_vercel_logs.sh runtime $OUT/runtime.jsonl
python3 -I - $OUT/runtime.jsonl <<'PY'
import json, re, sys, collections
c = collections.Counter()
for line in open(sys.argv[1]):
    try:
        message = json.loads(line).get("data", {}).get("message", "") or ""
    except Exception:
        continue
    m = re.search(r"\[list-etag\] route=(\S+) source=(\S+) hit=(\S+)", message)
    if m:
        c[m.groups()] += 1
for key, n in sorted(c.items()):
    print(n, *key)
PY
```

Nếu script báo không có trường `message`, mở một dòng của `runtime.jsonl` để xem tên trường thật (`head -1`) rồi sửa tên trong `.get(...)`.

Đọc kết quả:

| Thấy gì | Nghĩa là | Làm gì |
|---|---|---|
| Phần lớn `source=x-list-etag`, có nhiều `hit=true` | Chạy đúng | Sang bước 2 |
| Phần lớn `source=if-none-match` | Suy luận ở mục 1.3 sai: CDN có chuyển `If-None-Match` mà vẫn không khớp | Dừng. So ETag thật: thêm tạm vào log 8 ký tự đầu của tag nhận được và tag tính ra (không phải dữ liệu khách), deploy lại, đọc log rồi gỡ ngay |
| Toàn `source=none` dù trình duyệt có gửi header (xem ở DevTools trên production) | CDN chặn luôn header riêng | Làm mục 4 (phương án dự phòng: ETag đi bằng query string) |

> [codex review · P1] Cách debug “log 8 ký tự đầu của ETag” trái với Global Constraints “Log không chứa ... ETag”. ETag ở đây là dấu vân tay ổn định của JSON danh sách theo quyền người xem, nên không nên ghi cả một phần của nó vào log production. Dùng boolean khớp, độ dài/kiểu weak-vs-strong, và test bằng response giả hoặc môi trường local để so giá trị đầy đủ.

> [codex review · P1] Bảng thiếu trường hợp quan trọng: `source=x-list-etag` xuất hiện nhiều nhưng `hit=false` gần như toàn bộ. Khi đó header đã vào function, còn ETag nhận ở trình duyệt có thể đã bị biến đổi hoặc list thay đổi liên tục; tiếp tục sang bước 2 sẽ không đạt mục tiêu FOT. Thêm nhánh dừng rollout, so ETag client nhận với ETag function tính bằng phép thử có kiểm soát, rồi xác định nguyên nhân trước khi chọn Phase 2–4.

- [ ] **Bước 2: Metrics 30 phút lúc cao điểm**

```bash
vercel metrics vercel.function_invocation.count -f 'route:/api/enrollment' --group-by httpStatus --prod --since 30m --json | python3 -I -c "import json,sys; print(json.load(sys.stdin)['summary'])"
vercel metrics vercel.function_invocation.count -f 'route:/api/tasks' --group-by httpStatus --prod --since 30m --json | python3 -I -c "import json,sys; print(json.load(sys.stdin)['summary'])"
vercel metrics vercel.function_invocation.fot_out_bytes --group-by route --prod --since 30m -a sum --json | python3 -I -c "
import json,sys
for s in json.load(sys.stdin)['summary']:
    if s['route'] in ('/api/enrollment','/api/tasks'): print(s)"
```

Mong đợi:
- Function có status `304`: ≥ 40% với `/api/enrollment`, ≥ 50% với `/api/tasks`. Trước deploy là 0%.
- FOT/lượt = FOT ÷ số lượt cùng cửa sổ:
  - `/api/enrollment` ≤ ~140 KB (trước: 232,7 KB).
  - `/api/tasks` ≤ ~100 KB (trước: 191,0 KB).

- [ ] **Bước 3: Đo đủ một ngày làm việc, cùng thứ với lần đo trước**

Lần đo trước là thứ Hai 23/11. Chọn thứ Hai 30/11 hoặc 07/12, tuỳ ngày deploy. Dùng đúng job cũ:

```bash
D=2026-11-30   # đổi theo ngày đo
mkdir -p ~/Project/Web/vercel-audit/$D
nohup zsh ~/Project/Web/vercel-audit/tools/run_measure.sh ~/Project/Web/vercel-audit/$D ${D}T13:00:00Z 24 \
  > ~/Project/Web/vercel-audit/$D/job.log 2>&1 & disown
```

Máy Mac phải thức suốt thời gian đo. Job lần trước kết thúc `FAILED` chỉ vì 5 file metrics hỏng; log request vẫn tải đủ.

Kết quả: `~/Project/Web/vercel-audit/$D/{metrics_summary.txt,analyze.txt}`. Điền bảng ở mục 5.

- [ ] **Bước 4: Tiền theo ngày**

```bash
vercel usage --breakdown daily --since <ngày deploy> --json
```

So FOT ($ và GB) mỗi ngày làm việc với 23–25/11: $1,52 / $1,47 / $2,14.

Đừng so số tuyệt đối khi traffic khác nhau. Chia cho N = số lượt `GET /api/enrollment` + `GET /api/tasks` + `GET /api/tasks/notifications` cùng ngày, lấy ở `analyze.txt` mục 3. Ngày 23/11 (log 24h, `vercel-audit/2026-11-23/analyze.txt` mục 3): N = 10.705 + 6.727 + 13.819 = **31.251**.

- [ ] **Bước 5: Báo user, chọn Phase 2–4**

Báo theo bảng mục 5, rồi đề xuất phase tiếp theo theo luật ở mục 6.

---

## 4. Phương án dự phòng: ETag đi bằng query string

**Chỉ làm khi** Task 3 bước 1 thấy `source=none`, tức CDN chặn cả `X-List-ETag`. Không làm trước.

Lý do chọn query string: tham số `reason=` hiện đã về tới function (log `[enrollment-list] reason=` có đủ), nên query string chắc chắn đi qua CDN.

> [codex review · P1] Phương án này đưa ETag của danh sách theo quyền người xem vào URL. URL thường xuất hiện trong request logs, trace và công cụ đo; như vậy có thể trái ràng buộc “Log không chứa ... ETag”, dù app chỉ log `reason`. Trước khi dùng fallback, kiểm đúng đường log của Vercel và các công cụ hiện có, hoặc dùng một token điều kiện không lộ dấu vân tay list; thêm test xác nhận `etag` không xuất hiện trong log. Đừng coi việc `reason` tới function là đủ để chốt phương án.

1. `src/lib/http/list-etag-header.ts`, thêm:

```ts
/** Tên tham số query mang ETag, khi CDN chặn cả header riêng. */
export const LIST_ETAG_PARAM = "etag";
```

2. `src/lib/http/json-etag.ts`:
   - Trong `clientEtagSource`, trước `return "none"`, thêm:
     ```ts
     if (new URL(request.url).searchParams.get(LIST_ETAG_PARAM)) return "query";
     ```
   - Mở rộng kiểu: `"x-list-etag" | "if-none-match" | "query" | "none"`.
   - Trong `jsonWithEtag`, thêm vế thứ ba cho `hit`:
     ```ts
     || ifNoneMatchHits(new URL(request.url).searchParams.get(LIST_ETAG_PARAM), etag)
     ```
   - Import `LIST_ETAG_PARAM`.

3. `src/lib/http/etag-fetch.ts`, trước `fetch`:

```ts
  const target = previous
    ? `${url}${url.includes("?") ? "&" : "?"}${LIST_ETAG_PARAM}=${encodeURIComponent(previous.etag)}`
    : url;
```

   rồi gọi `fetch(target, …)`, giữ nguyên hai header.

4. Test:
   - `jsonWithEtag(new Request(\`https://portal.test/api/list?etag=${encodeURIComponent(etag)}\`), body, "test-list")` → 304.
   - `fetchJsonWithEtag` lần 2 gọi URL có `etag=`; lần 1 thì không.
   - Test "does not send a tag saved for another key": URL lần 2 không có `etag=`.

5. Changelog: thêm một gạch đầu dòng vào entry 27/11.

---

## 5. Bảng kết quả đo (điền ở Task 3)

| Chỉ số | Trước (thứ Hai 23/11) | Sau (thứ Hai …) |
|---|---|---|
| Deployment / giờ Ready (UTC) | `dpl_E6ZDRYAEAfJbvEPZt3P7odY9ChNS` | |
| `[list-etag]` source: x-list-etag / if-none-match / none | chưa có log | |
| Function `/api/enrollment`: lượt 200 / 304 (metrics, cùng các cửa sổ đo) | 2.911 / 0 | |
| Function `/api/tasks`: lượt 200 / 304 | 1.535 / 0 | |
| FOT `/api/enrollment`: MB / KB mỗi lượt | 601,8 / 232,7 | |
| FOT `/api/tasks`: MB / KB mỗi lượt | 282,9 / 191,0 | |
| FOT cả project (metrics, các cửa sổ đo) | 1.014,2 MB | |
| Lượt tải list Enrollment theo reason (200 / 304) | broadcast 4.029/2.721 · focus 190/1.888 · poll 72/1.276 · parent 222/10 | |
| FOT/ngày làm việc (`vercel usage`) | 23/11 $1,52 · 24/11 $1,47 · 25/11 $2,14 | |
| N (traffic, 24h) = list Enrollment + list Task + notifications | 10.705 + 6.727 + 13.819 = 31.251 | |

---

## 6. Sau Phase 1: các bước tiếp (chờ số đo + user chốt)

Sau Phase 1, FOT còn lại chủ yếu là các lượt list **thật sự đổi**. Có hai đòn bẩy:
- Làm mỗi lượt nhẹ đi (Phase 2).
- Bớt số lượt (Phase 3).

Luật chọn:
- Số đo cho thấy list ACA thô ≥ ~1 MB, hoặc chữ comment ≥ 30% list → làm Phase 2 trước. Phase 2 có lợi cho mọi lượt 200, kể cả `focus`, `poll`, `parent`.
- Lượt `broadcast` 200 vẫn ≥ 70% số lượt 200 sau c22bcae → làm Phase 3.
- Không phase nào đạt điều kiện → dừng. Hoá đơn khi đó đã ~$29, sát mức sàn $20.

Mỗi phase được chốt sẽ có plan riêng, đủ code và test như Task 1. Không viết sẵn ở đây vì thiết kế phụ thuộc vào số đo.

### 6.1 Phase 2: list nhẹ đi

**Đo trước.** User tự chạy trong Supabase SQL editor; plan không tự chạy SQL trên production.

1. `~/Project/Web/vercel-audit/list-size.sql` (đã có): số hồ sơ, `record_json_bytes`, `comment_text_bytes` theo chương trình.
2. Cột nào nặng nhất, Enrollment:

```sql
-- Chỉ đọc. Byte theo cột của hồ sơ Enrollment đang mở (archived_at is null), theo chương trình.
select r.program, kv.key, count(*) as rows, sum(octet_length(kv.value::text)) as bytes
from enrollment_records r, jsonb_each(to_jsonb(r)) kv
where r.archived_at is null
group by r.program, kv.key
order by r.program, bytes desc;
```

3. Cột nào nặng nhất, Task:

```sql
-- Chỉ đọc. Byte theo cột của bảng tasks (mọi dòng; so tương đối giữa các cột).
select kv.key, count(*) as rows, sum(octet_length(kv.value::text)) as bytes
from tasks t, jsonb_each(to_jsonb(t)) kv
group by kv.key
order by bytes desc
limit 20;
```

**Hướng sửa:**
- **Bỏ `comment_search_text` khỏi list.** Chi tiết ở plan 22/11, mục 6.2. RPC `enrollment_list_child_stats` có `string_agg(nullif(body, ''), ' ') as comment_search_text` (`supabase/rollouts/2026-11-09-enrollment-list-child-stats.sql:12`); chỉ `src/lib/enrollment/filtering.ts` dùng trường này. Tải chỉ mục tìm comment riêng, khi ô tìm kiếm có chữ. Cần rollout SQL, phải hỏi user.
- **Bỏ khỏi list những cột màn hình list không dùng**, ví dụ các mốc `*_notified_at` chỉ cron đọc. Kiểm từng cột: `grep` trong `src/app/(authed)/enrollment/` và `src/lib/enrollment/filtering.ts`. Danh sách cột hiện tại: `ENROLLMENT_RECORD_COLUMNS` trong `src/lib/enrollment/queries.ts`. Cột cho drawer chi tiết đã có `/api/enrollment/[id]/detail`.
- Task Board làm tương tự, theo kết quả câu SQL 3.

### 6.2 Phase 3: bớt lượt tải lại do broadcast

**Đo trước:** bảng "theo reason" của mục 5, sau c22bcae.

**Hai lựa chọn:**
- (a) **Đề xuất làm trước.** Nâng `BROADCAST_REFETCH_MIN_INTERVAL_MS` (`src/lib/realtime/broadcast-gate.ts:10`, hiện `5_000`) lên 15–30 s.
  - Chỉ đổi một hằng số và test.
  - Đánh đổi mà user phải chốt: thay đổi của người khác hiện chậm tối đa 15–30 s thay vì 5 s. Thay đổi của chính mình vẫn hiện ngay.
  - Hằng này đang dùng chung cho Task Board, Enrollment và Leads.
- (b) **Làm mới đúng hồ sơ bị đổi**, thay vì tải lại cả list. Thiết kế đầy đủ ở plan 22/11, mục 6.1: broadcast kèm `recordId`, `GET /api/enrollment?ids=`, hàm thuần `applyEnrollmentRowRefresh`. Mất 1–2 ngày.
  - Lưu ý: sau khi vá list ở client, ETag đang giữ vẫn là của list cũ, nên lượt `poll`/`focus` kế tiếp trả 200 một lần. Lợi thật nhỏ hơn kỳ vọng nếu broadcast dày hơn chu kỳ poll 60 s.
  - Chỉ chọn (b) khi (a) chưa đủ.

## 7. Phase 4 (ưu tiên thấp): thử Brotli mức cao trong function

**Chỉ thử khi:** sau Phase 1–2, FOT/lượt của `/api/enrollment` vẫn lớn hơn rõ kích thước nén Brotli mức cao của chính list đó.

**Đo kích thước:** trên localhost, lưu body JSON một lượt list rồi so:

```bash
gzip -6 -c list.json | wc -c
brotli -q 11 -c list.json | wc -c
```

So với FOT/lượt trong metrics. Vercel nén FOT tự động, nhưng không nói mức nén nào ([changelog](https://vercel.com/changelog/fast-origin-transfer-is-now-automatically-compressed)).

**Rủi ro:**
- Brotli q11 trên JSON ~1–2 MB tốn ~50–150 ms CPU, tức tăng Fluid Active CPU.
- Phải tự xử lý `Accept-Encoding` và `Content-Encoding`.

Chỉ làm sau khi có số đo cho thấy lợi > chi phí CPU.

## 8. Rủi ro và cách quay lại (Phase 1)

| Rủi ro | Vì sao thấp | Nếu xảy ra |
|---|---|---|
| List hiện bản cũ khi thật ra đã đổi | 304 chỉ trả khi sha1 của JSON *tính cho đúng người xem lượt này* trùng với ETag client gửi, nên trùng = nội dung y hệt. Logic so giữ nguyên từ 14/11, chỉ thêm nơi đọc header | `git revert` commit Task 1 rồi deploy. Client vẫn gửi `If-None-Match`, nên hành vi về đúng như trước (CDN trả 304) |
| Client nhận 304 mà không có bản lưu | Client chỉ gửi ETag khi `slot.current.key === key`, tức là đã có bản lưu. Nếu vẫn xảy ra, `fetchJsonWithEtag` trả `{ ok: false, status: 304 }`, hai màn hình bỏ qua lượt đó (`continue`) và lượt sau tải lại | Như trên |
| Log `[list-etag]` nhiều dòng | ~1 dòng / lượt GET list, cùng cỡ log `[enrollment-list] reason=` đang có. Không có Observability Plus nên không tính tiền theo event | Sau khi Task 3 xác nhận, có thể gỡ dòng log trong một commit riêng nếu user muốn |
| Slack bot / route khác bị ảnh hưởng | Chỉ hai route `GET` list đổi; Slack bot không gọi hai route này | — |
