# Slack bot — đọc log Vercel qua Log Drain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bot đọc được lỗi của portal trên Vercel: Vercel tự đẩy log của portal tới bot (Log Drain), bot giữ lại request 5xx và dòng log lỗi đã che, để bộ canh lỗi mỗi giờ và công cụ `vercel_logs` (khi trả lời trong Slack) dùng.

**Architecture:** Repo `eps-slack-bot`. Endpoint mới `api/vercel/drain.ts` nhận lô log (mảng JSON hoặc NDJSON, ký bằng HMAC-SHA1), `src/drain/events.ts` (hàm thuần) lọc và che từng dòng, `src/drain/store.ts` ghi bảng `slack_bot.vercel_log_events` và một dòng trạng thái `slack_bot.vercel_drain_state`. Bộ canh lỗi đọc bảng này thay cho API `runtime-logs` (`src/monitor/vercel-drain.ts` thay `vercel-runtime.ts`). Công cụ `vercel_logs` đọc bảng này thay cho Observability API. Cron daily xoá dòng cũ hơn 7 ngày và cảnh báo khi drain im quá 2 giờ.

**Tech Stack:** Node 22, TypeScript strict (`noUncheckedIndexedAccess`), vitest 2, `postgres` (postgres.js), Vercel Functions, Vercel Drains (Logs, custom HTTP endpoint).

Nguồn: Bảo chốt 26/11/2026: "log drain cũng oke đi" và "thêm log request đi" (gửi cả log request, ~$1,1/tháng). Trạng thái: ĐÃ DEPLOY (repo eps-slack-bot, fd2c051, 26/11/2026).

## Global Constraints

- Mọi lệnh giả định `export PATH=$HOME/.nvm/versions/node/v22.12.0/bin:/opt/homebrew/bin:$PATH` và đang ở `~/Project/Web/eps-slack-bot-drain` (worktree nhánh `feat/vercel-log-drain`, gốc `251eaa5` = `origin/main` = bản bot đang chạy).
- **Không commit, không push khi Bảo chưa bảo.** Push `main` của eps-slack-bot = deploy production của bot. Trước khi push: `git fetch origin && git log --oneline HEAD..origin/main` phải rỗng (Codex cũng push repo này); có commit lạ thì dừng, báo Bảo.
- **SQL trên production chỉ chạy khi Bảo OK** (Task 7 Bước 1). Không chạy query dò hay vòng lặp lên DB lúc prod đang nghẽn.
- **Không bao giờ lưu, log hay đăng chữ log thô.** Bảng chỉ có: loại (request/runtime), mức, mã HTTP, method, route mẫu (`safeLogPath`), loại lỗi cố định (`errorKind`), SQLSTATE có trong danh sách, id deploy, id request, id dòng log. Không IP, không user agent, không path thô, không message. Endpoint không bao giờ `console.log` body.
- Drain chỉ đặt cho project portal (`agent-portal-vercel`), không đặt cho project bot: log của chính bot quay vòng vào bot.
- Comment trong code tiếng Việt, có ngày. Tên test tiếng Anh. README tiếng Anh. Dữ liệu trong test là dữ liệu giả.

## Vì sao Log Drain

| Cách đọc log Vercel | Kết quả |
|---|---|
| Observability API (`POST /v1/observability/events`, công cụ `vercel_logs` và `route_performance` đang dùng) | Trả **403** cho token tạo tay của bot. Check `vercel_logs` của cron daily báo `Vercel logs 403` (log `[health]` 26/11 13:06 UTC). |
| API công khai `GET /v1/projects/{id}/deployments/{dep}/runtime-logs` (bộ canh lỗi, đang tắt) | Thử 26/11 16:37 UTC bằng token CLI: **70 giây không nhận byte nào**, trong khi portal ghi ~7 dòng/phút (`vercel logs`: 101 dòng từ 16:25). Không dùng được. |
| Token của Vercel CLI | Toàn quyền tài khoản, tự hết hạn. Không dùng. |
| **Log Drain** | Vercel đẩy log tới endpoint của bot. Có ngay, không phụ thuộc quyền đọc API. |

**Phí** (docs Vercel, bảng giá Pro): Drains $0,50/GB, tính theo JSON chưa nén, không có phần miễn phí. Log runtime 24 giờ của portal (23–24/11) là 38 MB; thêm log request (~72.000 request/ngày) thành ~75 MB/ngày ≈ 2,3 GB/tháng ≈ **$1,1/tháng**. Function của bot: mỗi lô 1 lượt gọi (Pro có 1 triệu lượt/tháng); Task 7 Bước 9 đo số lượt thật sau 1 ngày.

## Đã chọn (Bảo đổi được)

| Việc | Chọn | Lý do |
|---|---|---|
| Nguồn log của drain | `lambda` + `edge`, chỉ production | Function và middleware là nơi 5xx và lỗi code xảy ra. `static` gần như không 5xx; `build`, `firewall`, `redirect`, `external` không cần |
| Giữ dòng nào | Request 5xx; dòng `error` / `fatal` / `warning`; function sập (`statusCode` -1) ghi `fatal` loại `function_crash` | Warning (ví dụ `mutation.conflict`) giúp chẩn đoán; bộ canh lỗi chỉ đếm error/fatal |
| Thời gian giữ | 7 ngày | Bằng log Supabase gói Pro; bảng nhỏ (chỉ lỗi) |
| Ngưỡng của bộ canh lỗi | Giữ như cũ: 5xx ≥ 5/giờ/route (≥ 20 là nặng), lỗi server ≥ 3/giờ/route/loại; function sập: 1 lần là mở, nặng | Dấu vân tay giữ y hệt `vercel-runtime.ts` cũ (`vercel|500|PATCH|/api/…`, `vercel|runtime|/api/…|kind`) |
| Giờ nào được tính là "đọc đủ" (được đóng sự cố Vercel) | Khi drain đã nhận một dòng log có giờ ≥ cuối khung | Drain chết thì không đóng nhầm. Giờ khuya không có request nào sau cuối khung thì sự cố đóng trễ 1 giờ |
| `vercel_logs` | Đọc bảng drain: chỉ lỗi, 7 ngày, lọc theo route / mức / mã; bỏ tham số `query` (cú pháp `vercel logs -q`) | Bảng không có request thành công và không có chữ log nên không còn gì để tìm bằng chữ |
| `route_performance` | Không đổi (vẫn Observability API, vẫn 403) | Cần dòng `[perf:…]` của mọi request; lưu hết vào DB là việc khác, chưa làm |
| Code `runtime-logs` (bộ thu + check `vercel_runtime_logs` + `sampleRuntimeLogs`), `kql.ts` | Xoá | Không dùng nữa (YAGNI) |
| Check daily `vercel_logs` (Observability, 403 mỗi ngày) | Thay bằng `vercel_drain`: cảnh báo khi chưa đặt secret, chưa có lô, hoặc im quá 2 giờ | Check cũ báo lỗi mỗi ngày mà không ai sửa được |

## File Structure

| File | Trách nhiệm | Task |
|---|---|---|
| `src/drain/events.ts` (mới) | Chữ ký, đọc body, lọc + che từng dòng → `DrainEvent` | 1 |
| `sql/2026-11-26-vercel-drain.sql` (mới), `src/drain/store.ts` (mới), `test/integration/drain.test.ts` (mới) | Bảng, ghi lô, nhóm theo giờ, tìm cho `vercel_logs`, dọn | 2 |
| `api/vercel/drain.ts` (mới), `src/env.ts`, `vercel.json` | Endpoint nhận drain, biến `VERCEL_DRAIN_SECRET` | 3 |
| `src/monitor/vercel-drain.ts` (mới), `src/monitor/collect.ts`, xoá `src/monitor/vercel-runtime.ts`, `src/tools/vercel-api.ts` | Bộ canh lỗi đọc bảng drain | 4 |
| `src/tools/log-tools.ts`, `src/agent/prompt.ts`, `src/monitor/diagnose.ts`, xoá `src/tools/kql.ts` | `vercel_logs` đọc bảng drain | 5 |
| `src/health/checks.ts`, `api/cron/daily.ts`, `README.md` | Check `vercel_drain`, dọn 7 ngày, tài liệu | 6 |
| — | Chạy SQL, deploy, Bảo tạo drain, kiểm thật | 7 |

## Định dạng log của drain (docs Vercel, đọc 26/11)

- `POST`, body là mảng JSON (`[ {...}, {...} ]`) hoặc NDJSON (một object mỗi dòng), tối đa 1 MB mỗi lô. Endpoint phải trả 200. Lỗi quá 80% hoặc quá 50 lần/giờ thì Vercel gửi email và đánh dấu drain lỗi; API có trạng thái `auto-paused-delivery-errors`. Có thử lại tự động (docs không ghi số lần).
- Header `x-vercel-signature` = HMAC-SHA1 (hex) của nguyên body, khoá là "Drain signature secret". Secret có thể tự đặt.
- Trường dùng tới: `id`, `deploymentId`, `projectId`, `environment` (`production`/`preview`), `source` (`build`, `edge`, `lambda`, `static`, `external`, `firewall`, `redirect`), `timestamp` (ms), `level` (`info`, `warning`, `error`, `fatal`), `message`, `path`, `statusCode` (-1 = function sập không trả lời), `requestId`, `proxy { method, path (có query), statusCode, clientIp, userAgent, … }`.
- Vercel không gửi tới drain có endpoint cùng hostname với chính project đó (chống vòng lặp).

---

### Task 1: Đọc và che dòng log của drain (hàm thuần)

**Files:**
- Create: `src/drain/events.ts`, `src/drain/events.test.ts`

**Interfaces:**
- Consumes: `errorKind`, `HTTP_METHODS` (`src/monitor/rules.ts`); `safeLogMessage`, `safeLogPath` (`src/tools/safe-log.ts`).
- Produces: `type DrainEvent`; `signatureMatches(body: Buffer, header: string | null, secret: string): boolean`; `parseDrainBody(text: string): Record<string, unknown>[] | null`; `recordTime(record): Date | null`; `isPortalProduction(record, projectId): boolean`; `toDrainEvent(record, projectId): DrainEvent | null`; `NOISE: RegExp`.

- [ ] **Step 1: Viết test trước** (`src/drain/events.test.ts` trong diff dưới), chạy `npx vitest run src/drain/events.test.ts`: FAIL vì chưa có `./events.js`.
- [ ] **Step 2: Viết `src/drain/events.ts`** theo diff dưới. Áp nguyên diff: lưu khối diff vào file rồi `git apply <file>`.

```diff
diff --git a/src/drain/events.test.ts b/src/drain/events.test.ts
new file mode 100644
index 0000000..f5ff1e9
--- /dev/null
+++ b/src/drain/events.test.ts
@@ -0,0 +1,74 @@
+import { createHmac } from "node:crypto";
+import { describe, expect, it } from "vitest";
+import { parseDrainBody, signatureMatches, toDrainEvent } from "./events.js";
+
+const at = Date.parse("2026-11-26T10:15:00Z");
+const base = { projectId: "prj", deploymentId: "dpl_1", environment: "production", timestamp: at, host: "portal.test" };
+const request = (status: number, path = "/api/tasks/4f7a2c1e-8d3b-4c5a-9e6f-0a1b2c3d4e5f?q=Nguyen") => ({
+  ...base, id: `req_${status}`, source: "lambda", level: "info", requestId: "r1", statusCode: status,
+  proxy: { timestamp: at, method: "PATCH", host: "portal.test", path, statusCode: status, clientIp: "203.0.113.9", userAgent: ["Mozilla"] },
+});
+const line = (level: string, message: string, extra: Record<string, unknown> = {}) => ({
+  ...base, id: `log_${level}`, source: "lambda", type: "stderr", level, message, path: "/api/enrollment/import/dry-run", requestId: "r2", ...extra,
+});
+
+describe("signatureMatches", () => {
+  const body = Buffer.from('[{"id":"a"}]');
+  const sign = (secret: string) => createHmac("sha1", secret).update(body).digest("hex");
+
+  it("accepts the HMAC-SHA1 hex of the raw body and nothing else", () => {
+    expect(signatureMatches(body, sign("s3cret"), "s3cret")).toBe(true);
+    expect(signatureMatches(body, sign("other"), "s3cret")).toBe(false);
+    expect(signatureMatches(Buffer.from('[{"id":"b"}]'), sign("s3cret"), "s3cret")).toBe(false);
+    expect(signatureMatches(body, null, "s3cret")).toBe(false);
+    expect(signatureMatches(body, "abc", "s3cret")).toBe(false);
+  });
+});
+
+describe("parseDrainBody", () => {
+  it("reads a JSON array or NDJSON and refuses anything else", () => {
+    expect(parseDrainBody('[{"id":"a"},{"id":"b"},3]')).toEqual([{ id: "a" }, { id: "b" }]);
+    expect(parseDrainBody('{"id":"a"}\n\n{"id":"b"}\n')).toEqual([{ id: "a" }, { id: "b" }]);
+    expect(parseDrainBody("")).toEqual([]);
+    expect(parseDrainBody("[{")).toBeNull();
+    expect(parseDrainBody('{"id":"a"}\nnot json')).toBeNull();
+    expect(parseDrainBody('{"id":"a"}')).toEqual([{ id: "a" }]);
+  });
+});
+
+describe("toDrainEvent", () => {
+  it("keeps a 5xx request with only its status, method and route template", () => {
+    const event = toDrainEvent(request(503), "prj");
+    expect(event).toEqual({
+      id: "req_503", at: new Date(at), kind: "request", level: null, status: 503, method: "PATCH",
+      route: "/api/tasks/[redacted-segment]", errorKind: null, sqlState: null, deploymentId: "dpl_1", requestId: "r1",
+    });
+    expect(JSON.stringify(event)).not.toMatch(/Nguyen|203\.0\.113|Mozilla|4f7a2c1e/);
+  });
+
+  it("drops successful requests, other projects and preview", () => {
+    expect(toDrainEvent(request(200), "prj")).toBeNull();
+    expect(toDrainEvent(request(404), "prj")).toBeNull();
+    expect(toDrainEvent({ ...request(500), projectId: "prj_bot" }, "prj")).toBeNull();
+    expect(toDrainEvent({ ...request(500), environment: "preview" }, "prj")).toBeNull();
+    expect(toDrainEvent({ ...request(500), id: undefined }, "prj")).toBeNull();
+  });
+
+  it("keeps error, fatal and warning lines as a fixed error kind, never the text", () => {
+    const event = toDrainEvent(line("error", 'duplicate key value violates unique constraint "x" Key (email)=(a@b.com) SQLSTATE 23505'), "prj");
+    expect(event).toMatchObject({
+      kind: "runtime", level: "error", route: "/api/enrollment/import/dry-run", errorKind: "unique_violation", sqlState: "23505", status: null,
+    });
+    expect(JSON.stringify(event)).not.toContain("a@b.com");
+    expect(toDrainEvent(line("warning", "mutation.conflict"), "prj")).toMatchObject({ level: "warning", errorKind: "unclassified" });
+    expect(toDrainEvent(line("info", "ok"), "prj")).toBeNull();
+    expect(toDrainEvent(line("error", "(node:4) [DEP0169] DeprecationWarning: `url.parse()` behavior"), "prj")).toBeNull();
+    expect(toDrainEvent(line("error", "x", { source: "build" }), "prj")).toBeNull();
+  });
+
+  it("records a crashed function (statusCode -1) as a fatal runtime event", () => {
+    expect(toDrainEvent(line("error", "Task timed out", { statusCode: -1 }), "prj")).toMatchObject({
+      kind: "runtime", level: "fatal", errorKind: "function_crash", status: null,
+    });
+  });
+});
diff --git a/src/drain/events.ts b/src/drain/events.ts
new file mode 100644
index 0000000..a4ea5d4
--- /dev/null
+++ b/src/drain/events.ts
@@ -0,0 +1,113 @@
+import { createHmac, timingSafeEqual } from "node:crypto";
+import { errorKind, HTTP_METHODS } from "../monitor/rules.js";
+import { safeLogMessage, safeLogPath } from "../tools/safe-log.js";
+
+/**
+ * Log Drain của Vercel (2026-11-26): Vercel POST các lô log của portal tới api/vercel/drain.
+ * Định dạng (docs.vercel.com/docs/drains/reference/logs): mảng JSON hoặc NDJSON, mỗi phần tử
+ * một dòng log có id, deploymentId, source, projectId, timestamp (ms), level, message, path,
+ * statusCode, requestId, environment, proxy { method, path, statusCode, … }.
+ * Dòng thô chỉ ở trong file này; ra ngoài chỉ có DrainEvent (trường kỹ thuật đã che).
+ */
+
+export type DrainEvent = {
+  /** id dòng log của Vercel: lô gửi lại không ghi trùng. */
+  id: string;
+  at: Date;
+  /** request: request trả 5xx. runtime: dòng log error / fatal / warning của code portal. */
+  kind: "request" | "runtime";
+  level: "warning" | "error" | "fatal" | null;
+  status: number | null;
+  method: string | null;
+  route: string;
+  errorKind: string | null;
+  sqlState: string | null;
+  deploymentId: string | null;
+  requestId: string | null;
+};
+
+/** stderr của Node (cảnh báo deprecate…) Vercel ghi level error nhưng không phải lỗi. */
+export const NOISE = /\bDEP0\d{3}\b|DeprecationWarning|ExperimentalWarning|url\.parse\(\)/;
+
+const LEVELS = new Set(["warning", "error", "fatal"]);
+const CODE_SOURCES = new Set(["lambda", "edge"]);
+const ID = /^[A-Za-z0-9_-]{1,100}$/;
+
+/** Chữ ký của Vercel: HMAC-SHA1 (hex) của nguyên body bằng secret của drain, header x-vercel-signature. */
+export function signatureMatches(body: Buffer, header: string | null, secret: string): boolean {
+  if (!header || !/^[0-9a-f]{40}$/i.test(header)) return false;
+  const expected = createHmac("sha1", secret).update(body).digest();
+  return timingSafeEqual(expected, Buffer.from(header, "hex"));
+}
+
+/** Mảng JSON hoặc NDJSON → các object. null: body không đọc được. */
+export function parseDrainBody(text: string): Record<string, unknown>[] | null {
+  const trimmed = text.trim();
+  if (!trimmed) return [];
+  const objects = (values: unknown[]) =>
+    values.filter((value): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value));
+  if (trimmed.startsWith("[")) {
+    try {
+      const parsed: unknown = JSON.parse(trimmed);
+      return Array.isArray(parsed) ? objects(parsed) : null;
+    } catch {
+      return null;
+    }
+  }
+  const values: unknown[] = [];
+  for (const line of trimmed.split("\n")) {
+    if (!line.trim()) continue;
+    try {
+      values.push(JSON.parse(line));
+    } catch {
+      return null;
+    }
+  }
+  return objects(values);
+}
+
+const text = (value: unknown) => (typeof value === "string" ? value : "");
+const idOrNull = (value: unknown) => (typeof value === "string" && ID.test(value) ? value : null);
+
+/** Giờ của dòng log: Vercel gửi mili giây. */
+export function recordTime(record: Record<string, unknown>): Date | null {
+  const time = record.timestamp;
+  return typeof time === "number" && Number.isFinite(time) && time > 0 ? new Date(time) : null;
+}
+
+/** Dòng log của portal production (drain có thể được đặt cho cả team). */
+export function isPortalProduction(record: Record<string, unknown>, projectId: string): boolean {
+  return record.projectId === projectId && record.environment !== "preview";
+}
+
+/**
+ * Dòng log → DrainEvent, hoặc null nếu không cần giữ. Giữ: request trả 5xx (proxy.statusCode),
+ * function sập không trả lời (statusCode -1, ghi runtime fatal), dòng error / fatal / warning
+ * của code portal trừ nhiễu NOISE.
+ */
+export function toDrainEvent(record: Record<string, unknown>, projectId: string): DrainEvent | null {
+  if (!isPortalProduction(record, projectId)) return null;
+  const id = idOrNull(record.id);
+  const at = recordTime(record);
+  if (!id || !at) return null;
+  const proxy = typeof record.proxy === "object" && record.proxy !== null ? (record.proxy as Record<string, unknown>) : null;
+  const rawMethod = text(proxy?.method);
+  const method = rawMethod ? (HTTP_METHODS.has(rawMethod) ? rawMethod : "OTHER") : null;
+  const route = safeLogPath(text(proxy?.path) || text(record.path));
+  const base = { id, at, method, route, deploymentId: idOrNull(record.deploymentId), requestId: idOrNull(record.requestId) };
+
+  if (record.statusCode === -1) {
+    return { ...base, kind: "runtime", level: "fatal", status: null, errorKind: "function_crash", sqlState: null };
+  }
+  const proxyStatus = proxy?.statusCode;
+  if (typeof proxyStatus === "number" && proxyStatus >= 500 && proxyStatus <= 599) {
+    return { ...base, kind: "request", level: null, status: proxyStatus, errorKind: null, sqlState: null };
+  }
+  const level = text(record.level);
+  if (!LEVELS.has(level) || !CODE_SOURCES.has(text(record.source))) return null;
+  const message = text(record.message);
+  if (NOISE.test(message)) return null;
+  const sqlState = /sqlstate=([0-9A-Z]{5})/.exec(safeLogMessage(message))?.[1] ?? null;
+  const status = typeof record.statusCode === "number" && record.statusCode >= 100 ? record.statusCode : null;
+  return { ...base, kind: "runtime", level: level as DrainEvent["level"], status, errorKind: errorKind(message), sqlState };
+}
```

- [ ] **Step 3:** `npx vitest run src/drain/events.test.ts` → 6 test pass. `npx tsc --noEmit` sạch.

### Task 2: Bảng drain và lớp ghi / đọc

**Files:**
- Create: `sql/2026-11-26-vercel-drain.sql`, `src/drain/store.ts`, `test/integration/drain.test.ts`

**Interfaces:**
- Consumes: `writer()` (`src/db.ts`); `Window` (`src/monitor/rules.ts`); `DrainEvent` (Task 1).
- Produces: `DRAIN_RETENTION_DAYS = 7`; `saveBatch(events: DrainEvent[], newest: Date | null, now: Date): Promise<void>`; `drainState(): Promise<DrainState | null>` với `DrainState = { last_batch_at: Date; newest_record_at: Date }`; `windowGroups(window): Promise<DrainGroup[]>` với `DrainGroup = { kind; level; status; method; route; error_kind; n: number; first_at: Date; last_at: Date }`; `searchEvents(input: DrainSearch): Promise<DrainSearchGroup[]>` (thêm `sql_state`, `request_ids: string[]`); `cleanupDrain(): Promise<number>`.

Ghi chú thiết kế:
- `id` của bảng = `id` dòng log của Vercel, `insert … on conflict (id) do nothing`: Vercel gửi lại lô cũng không đếm trùng.
- `vercel_drain_state` một dòng (`id = 1`): `newest_record_at` dùng `greatest()` nên lô đến muộn không kéo lùi. Lô không có lỗi chỉ cập nhật dòng này tối đa 30 giây một lần mỗi instance (`STATE_EVERY_MS`), để mỗi lô không thành một lệnh ghi DB.
- `windowGroups` không lấy `warning`: bộ canh lỗi chỉ đếm error/fatal và request 5xx.
- `searchEvents` thoát `\`, `%`, `_` trong `path_prefix` trước khi `like`.

```diff
diff --git a/sql/2026-11-26-vercel-drain.sql b/sql/2026-11-26-vercel-drain.sql
new file mode 100644
index 0000000..ad25342
--- /dev/null
+++ b/sql/2026-11-26-vercel-drain.sql
@@ -0,0 +1,42 @@
+-- =====================================================================
+-- Slack bot (2026-11-26): log lỗi của portal nhận từ Vercel Log Drain
+-- (api/vercel/drain.ts). Chạy trên Portal production sau 2026-11-26-incidents.sql.
+-- Idempotent.
+--
+-- vercel_log_events: chỉ request 5xx và dòng log error / fatal / warning của portal.
+--   Mỗi dòng chỉ có trường kỹ thuật đã che: mã HTTP, method, route mẫu (safeLogPath),
+--   loại lỗi cố định (errorKind), SQLSTATE có trong danh sách, id deploy, id request.
+--   KHÔNG có chữ log, path thô, IP, user agent. id = id dòng log của Vercel, nên Vercel
+--   gửi lại cùng một lô cũng không ghi trùng. Cron daily xoá dòng cũ hơn 7 ngày.
+-- vercel_drain_state: một dòng; lần cuối nhận lô và giờ của dòng log mới nhất (kể cả
+--   dòng không lỗi), để bộ canh lỗi biết một giờ đã nhận đủ hay chưa.
+-- =====================================================================
+
+begin;
+
+create table if not exists slack_bot.vercel_log_events (
+  id text primary key,
+  at timestamptz not null,
+  kind text not null check (kind in ('request', 'runtime')),
+  level text check (level in ('warning', 'error', 'fatal')),
+  status integer,
+  method text,
+  route text not null,
+  error_kind text,
+  sql_state text,
+  deployment_id text,
+  request_id text,
+  received_at timestamptz not null default now()
+);
+create index if not exists vercel_log_events_at_idx on slack_bot.vercel_log_events (at);
+
+create table if not exists slack_bot.vercel_drain_state (
+  id integer primary key check (id = 1),
+  last_batch_at timestamptz not null,
+  newest_record_at timestamptz not null
+);
+
+grant select, insert, delete on slack_bot.vercel_log_events to slack_bot_writer;
+grant select, insert, update on slack_bot.vercel_drain_state to slack_bot_writer;
+
+commit;
diff --git a/src/drain/store.ts b/src/drain/store.ts
new file mode 100644
index 0000000..3b29115
--- /dev/null
+++ b/src/drain/store.ts
@@ -0,0 +1,101 @@
+import { writer } from "../db.js";
+import type { Window } from "../monitor/rules.js";
+import type { DrainEvent } from "./events.js";
+
+/**
+ * Bảng slack_bot.vercel_log_events và slack_bot.vercel_drain_state
+ * (sql/2026-11-26-vercel-drain.sql), ghi và đọc bằng role slack_bot_writer.
+ */
+
+/** Giữ log lỗi ngần này ngày; cron daily xoá phần cũ hơn. */
+export const DRAIN_RETENTION_DAYS = 7;
+/** Một instance cập nhật vercel_drain_state tối đa một lần mỗi ngần này khi lô không có lỗi. */
+const STATE_EVERY_MS = 30_000;
+let lastStateAt = 0;
+
+const row = (event: DrainEvent) => ({
+  id: event.id, at: event.at, kind: event.kind, level: event.level, status: event.status, method: event.method,
+  route: event.route, error_kind: event.errorKind, sql_state: event.sqlState, deployment_id: event.deploymentId,
+  request_id: event.requestId,
+});
+
+/** Ghi các dòng lỗi của một lô (bỏ dòng trùng id) và đánh dấu drain còn sống. */
+export async function saveBatch(events: DrainEvent[], newest: Date | null, now: Date): Promise<void> {
+  const sql = writer();
+  if (events.length > 0) {
+    await sql`insert into slack_bot.vercel_log_events ${sql(events.map(row))} on conflict (id) do nothing`;
+  }
+  if (!newest || (events.length === 0 && now.getTime() - lastStateAt < STATE_EVERY_MS)) return;
+  await sql`
+    insert into slack_bot.vercel_drain_state (id, last_batch_at, newest_record_at)
+    values (1, ${now}, ${newest})
+    on conflict (id) do update set
+      last_batch_at = excluded.last_batch_at,
+      newest_record_at = greatest(slack_bot.vercel_drain_state.newest_record_at, excluded.newest_record_at)`;
+  lastStateAt = now.getTime();
+}
+
+export type DrainState = { last_batch_at: Date; newest_record_at: Date };
+
+export async function drainState(): Promise<DrainState | null> {
+  const rows = await writer()<DrainState[]>`select last_batch_at, newest_record_at from slack_bot.vercel_drain_state where id = 1`;
+  return rows[0] ?? null;
+}
+
+export type DrainGroup = {
+  kind: "request" | "runtime";
+  level: string | null;
+  status: number | null;
+  method: string | null;
+  route: string;
+  error_kind: string | null;
+  n: number;
+  first_at: Date;
+  last_at: Date;
+};
+
+/** Lỗi trong khung giờ, gộp theo (loại, mức, mã, method, route, loại lỗi). Không lấy warning. */
+export async function windowGroups(window: Window): Promise<DrainGroup[]> {
+  return writer()<DrainGroup[]>`
+    select kind, level, status, method, route, error_kind, count(*)::int as n, min(at) as first_at, max(at) as last_at
+    from slack_bot.vercel_log_events
+    where at >= ${window.start} and at < ${window.end} and (kind = 'request' or level in ('error', 'fatal'))
+    group by kind, level, status, method, route, error_kind
+    order by n desc`;
+}
+
+export type DrainSearch = {
+  start: Date;
+  end: Date;
+  kind: "request" | "runtime";
+  pathPrefix?: string;
+  minStatus?: number;
+  level?: "warning" | "error" | "fatal";
+  limit: number;
+};
+
+export type DrainSearchGroup = DrainGroup & { sql_state: string | null; request_ids: string[] };
+
+/** Cho tool vercel_logs: nhóm lỗi trong khung giờ, kèm tối đa 3 request id mỗi nhóm. */
+export async function searchEvents(input: DrainSearch): Promise<DrainSearchGroup[]> {
+  const sql = writer();
+  const prefix = input.pathPrefix ? `${input.pathPrefix.replace(/[\\%_]/g, "\\$&")}%` : "%";
+  return sql<DrainSearchGroup[]>`
+    select kind, level, status, method, route, error_kind, sql_state, count(*)::int as n,
+           min(at) as first_at, max(at) as last_at,
+           coalesce((array_agg(request_id order by at desc) filter (where request_id is not null))[1:3], '{}') as request_ids
+    from slack_bot.vercel_log_events
+    where at >= ${input.start} and at < ${input.end} and kind = ${input.kind} and route like ${prefix}
+      and (${input.minStatus ?? null}::int is null or status >= ${input.minStatus ?? null}::int)
+      and (${input.level ?? null}::text is null or level = ${input.level ?? null}::text)
+    group by kind, level, status, method, route, error_kind, sql_state
+    order by n desc, max(at) desc
+    limit ${input.limit}`;
+}
+
+/** Xoá log lỗi cũ hơn DRAIN_RETENTION_DAYS; trả số dòng đã xoá. */
+export async function cleanupDrain(): Promise<number> {
+  const rows = await writer()`
+    delete from slack_bot.vercel_log_events where at < now() - make_interval(days => ${DRAIN_RETENTION_DAYS}) returning 1`;
+  return rows.length;
+}
diff --git a/test/integration/drain.test.ts b/test/integration/drain.test.ts
new file mode 100644
index 0000000..26229ac
--- /dev/null
+++ b/test/integration/drain.test.ts
@@ -0,0 +1,51 @@
+import { afterAll, describe, expect, it, vi } from "vitest";
+
+// Chỉ cần URL của role ghi; chạy bằng node --env-file (README), không cần đủ env.
+vi.mock("../../src/env.js", () => ({ env: () => ({ dbWriterUrl: process.env.DB_WRITER_URL }) }));
+
+const { writer } = await import("../../src/db.js");
+const store = await import("../../src/drain/store.js");
+
+// Dòng test nằm ở 2026-11-01: bộ canh lỗi chỉ đọc giờ vừa qua nên không thấy chúng, và cron
+// daily (giữ 7 ngày) cũng xoá chúng nếu test dừng giữa chừng.
+const tag = `test_${Date.now()}`;
+const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 10, minute));
+const event = (n: number, over: Partial<Parameters<typeof store.saveBatch>[0][number]> = {}) => ({
+  id: `${tag}_${n}`, at: at(n), kind: "request" as const, level: null, status: 503, method: "GET",
+  route: "/api/tasks", errorKind: null, sqlState: null, deploymentId: "dpl_test", requestId: `req_${tag}_${n}`, ...over,
+});
+
+afterAll(async () => {
+  await writer()`delete from slack_bot.vercel_log_events where id like ${`${tag}_%`}`;
+  await writer().end();
+});
+
+describe("drain store against production (bot writer role)", () => {
+  it("stores each record once, groups a window, searches and cleans up", async () => {
+    const events = [
+      event(1), event(2), event(3),
+      event(4, { kind: "runtime", level: "error", status: null, route: "/api/enrollment", errorKind: "timeout", sqlState: "57014" }),
+      event(5, { kind: "runtime", level: "warning", status: null, route: "/api/enrollment", errorKind: "unclassified" }),
+    ];
+    // Giờ cũ: greatest() giữ nguyên newest_record_at thật của drain.
+    await store.saveBatch(events, new Date("2026-01-01T00:00:00Z"), new Date());
+    await store.saveBatch(events.slice(0, 2), new Date("2026-01-01T00:00:00Z"), new Date());
+
+    const window = { start: at(0), end: at(30) };
+    const groups = (await store.windowGroups(window)).filter((group) => group.route === "/api/tasks" || group.route === "/api/enrollment");
+    expect(groups).toEqual(expect.arrayContaining([
+      expect.objectContaining({ kind: "request", status: 503, method: "GET", route: "/api/tasks", n: 3 }),
+      expect.objectContaining({ kind: "runtime", level: "error", error_kind: "timeout", n: 1 }),
+    ]));
+    expect(groups.some((group) => group.level === "warning")).toBe(false);
+
+    const found = await store.searchEvents({ start: at(0), end: at(30), kind: "request", pathPrefix: "/api/tasks", minStatus: 500, limit: 10 });
+    expect(found[0]).toMatchObject({ n: 3, request_ids: [`req_${tag}_3`, `req_${tag}_2`, `req_${tag}_1`] });
+    expect(await store.searchEvents({ start: at(0), end: at(30), kind: "runtime", level: "warning", limit: 10 }))
+      .toEqual([expect.objectContaining({ n: 1, error_kind: "unclassified" })]);
+
+    expect(await store.drainState()).not.toBeNull();
+    expect(await store.cleanupDrain()).toBeGreaterThanOrEqual(5);
+    expect(await store.windowGroups(window)).toEqual([]);
+  });
+});
```

- [ ] **Step 1:** áp diff. `npx tsc --noEmit` sạch.
- [ ] **Step 2: Chạy thử SQL + test tích hợp trên Postgres cục bộ (PGlite), không đụng production.** Máy không có Postgres; PGlite là Postgres chạy WASM, có server nói giao thức Postgres:

```bash
S="$(mktemp -d)" && cd "$S" && npm init -y >/dev/null && npm i --no-audit --no-fund @electric-sql/pglite @electric-sql/pglite-socket
cat > serve.mjs <<'EOF'
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { readFileSync } from "node:fs";
const db = await PGlite.create();
await db.exec("create role slack_bot_writer; create schema slack_bot;");
const sql = readFileSync(process.argv[2], "utf8");
await db.exec(sql);
await db.exec(sql); // chạy 2 lần: file phải idempotent
await new PGLiteSocketServer({ db, port: 55432, host: "127.0.0.1" }).start();
console.log("ready");
EOF
node serve.mjs ~/Project/Web/eps-slack-bot-drain/sql/2026-11-26-vercel-drain.sql &
cd ~/Project/Web/eps-slack-bot-drain
DB_WRITER_URL="postgres://postgres:x@127.0.0.1:55432/postgres?sslmode=disable" INTEGRATION=1 npx vitest run test/integration/drain.test.ts
kill %1
```

Kết quả mong đợi: `ready`, rồi `1 passed`. Đã chạy 26/11: pass (file SQL chạy 2 lần không lỗi; writer có `INSERT,SELECT,DELETE` trên `vercel_log_events` và `INSERT,SELECT,UPDATE` trên `vercel_drain_state`).

### Task 3: Endpoint nhận drain

**Files:**
- Create: `api/vercel/drain.ts`, `test/vercel-drain.test.ts`
- Modify: `src/env.ts`, `src/env.test.ts`, `vercel.json`

**Interfaces:**
- Consumes: Task 1, `saveBatch` (Task 2), `env()`, `redact`.
- Produces: `POST /api/vercel/drain`; `env().vercelDrainSecret: string | null` (biến `VERCEL_DRAIN_SECRET`, không bắt buộc).

Hành vi: chưa đặt secret → 503. Sai chữ ký → 403 (`invalid_signature`, giống mẫu của docs) trước khi đọc body. Body không đọc được → 400. Lọc dòng của portal production, ghi lỗi; lỗi DB → 500 (Vercel tính lô hỏng, gửi lại thì `id` chống trùng). Trả `{ ok, records, kept }`, không có nội dung log.

```diff
diff --git a/api/vercel/drain.ts b/api/vercel/drain.ts
new file mode 100644
index 0000000..c96962f
--- /dev/null
+++ b/api/vercel/drain.ts
@@ -0,0 +1,38 @@
+import { env } from "../../src/env.js";
+import { redact } from "../../src/redact.js";
+import { isPortalProduction, parseDrainBody, recordTime, signatureMatches, toDrainEvent, type DrainEvent } from "../../src/drain/events.js";
+import { saveBatch } from "../../src/drain/store.js";
+
+/**
+ * Vercel Log Drain của portal (2026-11-26). Vercel POST lô log (mảng JSON hoặc NDJSON, tối đa
+ * 1 MB) kèm x-vercel-signature. Chỉ giữ request 5xx và dòng error / fatal / warning, đã che
+ * (src/drain/events.ts); không bao giờ log body. Trả 200 khi đã ghi; lỗi DB thì 500 để Vercel
+ * tính lô này hỏng (id của dòng log chống ghi trùng nếu Vercel gửi lại).
+ */
+export async function POST(request: Request): Promise<Response> {
+  const e = env();
+  if (!e.vercelDrainSecret) return new Response("drain not configured", { status: 503 });
+  const body = Buffer.from(await request.arrayBuffer());
+  if (!signatureMatches(body, request.headers.get("x-vercel-signature"), e.vercelDrainSecret)) {
+    return Response.json({ code: "invalid_signature", error: "signature didn't match" }, { status: 403 });
+  }
+  const records = parseDrainBody(body.toString("utf8"));
+  if (!records) return new Response("bad request", { status: 400 });
+
+  const events: DrainEvent[] = [];
+  let newest: Date | null = null;
+  for (const record of records) {
+    if (!isPortalProduction(record, e.vercelPortalProjectId)) continue;
+    const time = recordTime(record);
+    if (time && (!newest || time > newest)) newest = time;
+    const event = toDrainEvent(record, e.vercelPortalProjectId);
+    if (event) events.push(event);
+  }
+  try {
+    await saveBatch(events, newest, new Date());
+  } catch (error) {
+    console.error("[drain] save failed", redact(error instanceof Error ? error.message : String(error), 200));
+    return new Response("save failed", { status: 500 });
+  }
+  return Response.json({ ok: true, records: records.length, kept: events.length });
+}
diff --git a/src/env.test.ts b/src/env.test.ts
index b5f7d8e..1df6576 100644
--- a/src/env.test.ts
+++ b/src/env.test.ts
@@ -35,6 +35,11 @@ describe("readEnv", () => {
       .toMatchObject({ monitorDiagnosesPerDay: 3, monitorAutofixPerDay: 1 });
   });
 
+  it("treats the drain secret as optional", () => {
+    expect(readEnv(full).vercelDrainSecret).toBeNull();
+    expect(readEnv({ ...full, VERCEL_DRAIN_SECRET: " d " }).vercelDrainSecret).toBe("d");
+  });
+
   it("lists every missing variable at once", () => {
     const { SLACK_BOT_TOKEN: _a, CRON_SECRET: _b, ...partial } = full;
     expect(() => readEnv(partial)).toThrow("Missing env: SLACK_BOT_TOKEN, CRON_SECRET");
diff --git a/src/env.ts b/src/env.ts
index cbc3106..a23e50f 100644
--- a/src/env.ts
+++ b/src/env.ts
@@ -40,6 +40,8 @@ export type Env = {
   portalBranch: string;
   /** Không bắt buộc: GitHub Actions dùng để báo kết quả sửa code (api/github/callback). */
   githubCallbackSecret: string | null;
+  /** Không bắt buộc: secret của Vercel Log Drain (api/vercel/drain). Thiếu thì bot không nhận log Vercel. */
+  vercelDrainSecret: string | null;
   /** Bot canh lỗi (Phase 4): số lần tự chẩn đoán mỗi ngày (giờ Chicago); 0 = tắt. */
   monitorDiagnosesPerDay: number;
   /** Bot canh lỗi tự mở PR sửa code tối đa ngần này lần mỗi ngày; 0 = luôn chờ Approve. */
@@ -77,6 +79,7 @@ export function readEnv(source: Record<string, string | undefined> = process.env
     portalRepo: source.PORTAL_REPO?.trim() || "BaoVoThuong/agent-portal-vercel",
     portalBranch: source.PORTAL_BRANCH?.trim() || "main",
     githubCallbackSecret: source.GITHUB_CALLBACK_SECRET?.trim() || null,
+    vercelDrainSecret: source.VERCEL_DRAIN_SECRET?.trim() || null,
     monitorDiagnosesPerDay: whole(source.MONITOR_DIAGNOSES_PER_DAY, 3),
     monitorAutofixPerDay: whole(source.MONITOR_AUTOFIX_PER_DAY, 1),
   };
diff --git a/test/vercel-drain.test.ts b/test/vercel-drain.test.ts
new file mode 100644
index 0000000..903008d
--- /dev/null
+++ b/test/vercel-drain.test.ts
@@ -0,0 +1,50 @@
+import { createHmac } from "node:crypto";
+import { beforeEach, describe, expect, it, vi } from "vitest";
+
+const settings = { vercelDrainSecret: "s3cret" as string | null, vercelPortalProjectId: "prj" };
+vi.mock("../src/env.js", () => ({ env: () => settings }));
+vi.mock("../src/drain/store.js", () => ({ saveBatch: vi.fn() }));
+
+const { saveBatch } = await import("../src/drain/store.js");
+const { POST } = await import("../api/vercel/drain.js");
+
+const at = Date.parse("2026-11-26T10:15:00Z");
+const records = [
+  { id: "a", projectId: "prj", environment: "production", source: "lambda", level: "info", timestamp: at, proxy: { method: "GET", path: "/api/tasks", statusCode: 500 } },
+  { id: "b", projectId: "prj", environment: "production", source: "lambda", level: "info", timestamp: at + 5_000, proxy: { method: "GET", path: "/api/tasks", statusCode: 200 } },
+  { id: "c", projectId: "prj_other", environment: "production", source: "lambda", level: "error", timestamp: at + 9_000, message: "x" },
+];
+const call = (body: string, signature = createHmac("sha1", "s3cret").update(body).digest("hex")) =>
+  POST(new Request("https://bot.test/api/vercel/drain", { method: "POST", body, headers: { "x-vercel-signature": signature } }));
+
+beforeEach(() => {
+  vi.clearAllMocks();
+  settings.vercelDrainSecret = "s3cret";
+});
+
+describe("vercel drain endpoint", () => {
+  it("refuses a wrong signature before reading the body", async () => {
+    expect((await call(JSON.stringify(records), "0".repeat(40))).status).toBe(403);
+    expect(saveBatch).not.toHaveBeenCalled();
+  });
+
+  it("is off until the secret is set", async () => {
+    settings.vercelDrainSecret = null;
+    expect((await call("[]")).status).toBe(503);
+  });
+
+  it("keeps the portal's 5xx and marks the newest portal record time", async () => {
+    const response = await call(JSON.stringify(records));
+    expect(response.status).toBe(200);
+    expect(await response.json()).toEqual({ ok: true, records: 3, kept: 1 });
+    const [events, newest] = vi.mocked(saveBatch).mock.calls[0]!;
+    expect(events.map((event) => event.id)).toEqual(["a"]);
+    expect(newest).toEqual(new Date(at + 5_000));
+  });
+
+  it("answers 400 to a body it cannot read and 500 when the database fails", async () => {
+    expect((await call("[{")).status).toBe(400);
+    vi.mocked(saveBatch).mockRejectedValueOnce(new Error("db down"));
+    expect((await call(JSON.stringify(records))).status).toBe(500);
+  });
+});
diff --git a/vercel.json b/vercel.json
index 55cffa7..34faf17 100644
--- a/vercel.json
+++ b/vercel.json
@@ -17,6 +17,9 @@
     },
     "api/github/callback.ts": {
       "maxDuration": 30
+    },
+    "api/vercel/drain.ts": {
+      "maxDuration": 30
     }
   },
   "crons": [
```

- [ ] **Step 1:** viết test trước (`test/vercel-drain.test.ts`, `src/env.test.ts`), chạy: FAIL.
- [ ] **Step 2:** áp phần code. `npx vitest run test/vercel-drain.test.ts src/env.test.ts` → 8 test pass.

### Task 4: Bộ canh lỗi đọc bảng drain

**Files:**
- Create: `src/monitor/vercel-drain.ts`, `src/monitor/vercel-drain.test.ts`
- Modify: `src/monitor/collect.ts`, `src/tools/vercel-api.ts`, `src/tools/vercel-api.test.ts`
- Delete: `src/monitor/vercel-runtime.ts`, `src/monitor/vercel-runtime.test.ts`

**Interfaces:**
- Consumes: `drainState`, `windowGroups` (Task 2); `THRESHOLDS`, `timeIn`, `toSignals` (`rules.ts`).
- Produces: `drainSignals(groups: DrainGroup[], window: Window): Signal[]`; `collectVercelDrain(window): Promise<{ signals: Signal[]; covered: boolean }>`. Nguồn `vercel` của `collectors()` chạy khi `env().vercelDrainSecret` có giá trị (thay cho `MONITOR_VERCEL_RUNTIME=1`).

Lưu ý: postgres.js trả `timestamptz` dạng `Date`, còn `timeIn` / `parseLogTime` chỉ đọc số hoặc chuỗi. Truyền `first_at.getTime()`; truyền thẳng `Date` thì giờ bị kẹp về mép khung (test bắt được lỗi này khi chạy thử).

```diff
diff --git a/src/monitor/collect.ts b/src/monitor/collect.ts
index 5a30cf9..274691c 100644
--- a/src/monitor/collect.ts
+++ b/src/monitor/collect.ts
@@ -5,13 +5,13 @@ import { DB_ROLES } from "../tools/safe-log.js";
 import { querySupabaseLogs } from "../tools/supabase-api.js";
 import { vercelApi } from "../tools/vercel-api.js";
 import { EDGE_5XX_SQL, POSTGRES_ERRORS_SQL } from "./sql.js";
-import { collectVercelRuntime } from "./vercel-runtime.js";
+import { collectVercelDrain } from "./vercel-drain.js";
 import { errorKind, HTTP_METHODS, THRESHOLDS, timeIn, toSignals, type MonitorSource, type Occurrence, type Signal, type Window } from "./rules.js";
 
 /**
  * Bộ thu tín hiệu của bộ canh lỗi mỗi giờ (2026-11-26). Chỉ đọc qua API (log Supabase, Vercel
- * deployments) và gọi một route nhẹ của portal; không query DB portal, nên chạy được cả lúc DB
- * nghẽn (luật Bảo 07/11). Dòng log thô chỉ ở trong hàm này; tín hiệu ra ngoài chỉ có trường
+ * deployments), bảng slack_bot.vercel_log_events của Log Drain (2026-11-26) và gọi một route nhẹ
+ * của portal; không query bảng portal, nên chạy được cả lúc DB nghẽn (luật Bảo 07/11). Dòng log thô chỉ ở trong hàm này; tín hiệu ra ngoài chỉ có trường
  * kỹ thuật (SQLSTATE, mã HTTP, route, role DB có trong danh sách, id deploy).
  */
 
@@ -165,9 +165,8 @@ export function collectors(window: Window, now: Date): Collector[] {
     { source: "edge", run: async () => logResult(await querySupabaseLogs({ sql: EDGE_5XX_SQL, ...window }), edgeSignals) },
     { source: "deploy", run: async () => whole(deploySignals(await latestDeployments(), now)) },
     { source: "uptime", run: async () => whole(await collectUptime(now)) },
-    ...(process.env.MONITOR_VERCEL_RUNTIME === "1"
-      ? [{ source: "vercel" as const, run: async () => collectVercelRuntime(await latestDeployments(), window) }]
-      : []),
+    // Có secret của Log Drain thì mới có log Vercel (README, mục Vercel Log Drain).
+    ...(env().vercelDrainSecret ? [{ source: "vercel" as const, run: () => collectVercelDrain(window) }] : []),
   ];
 }
 
diff --git a/src/monitor/vercel-drain.test.ts b/src/monitor/vercel-drain.test.ts
new file mode 100644
index 0000000..150d61d
--- /dev/null
+++ b/src/monitor/vercel-drain.test.ts
@@ -0,0 +1,51 @@
+import { beforeEach, describe, expect, it, vi } from "vitest";
+
+vi.mock("../drain/store.js", () => ({ drainState: vi.fn(), windowGroups: vi.fn() }));
+
+const store = await import("../drain/store.js");
+const { collectVercelDrain, drainSignals } = await import("./vercel-drain.js");
+
+const window = { start: new Date("2026-11-26T10:00:00Z"), end: new Date("2026-11-26T11:00:00Z") };
+const group = (over: Partial<Parameters<typeof drainSignals>[0][number]>) => ({
+  kind: "request" as const, level: null, status: 500, method: "PATCH", route: "/api/tasks/[redacted-segment]", error_kind: null,
+  n: 6, first_at: new Date("2026-11-26T10:10:00Z"), last_at: new Date("2026-11-26T10:15:00Z"), ...over,
+});
+
+beforeEach(() => vi.clearAllMocks());
+
+describe("drainSignals", () => {
+  it("keys 5xx by status, method and route, errors by route and kind, and opens crashes at once", () => {
+    const signals = drainSignals(
+      [
+        group({}),
+        group({ kind: "runtime", level: "error", status: null, method: "POST", route: "/api/enrollment/import/dry-run", error_kind: "unique_violation", n: 3 }),
+        group({ kind: "runtime", level: "fatal", status: null, method: null, route: "/api/tasks", error_kind: "function_crash", n: 1 }),
+        group({ kind: "runtime", level: "warning", status: null, error_kind: "unclassified", n: 40 }),
+      ],
+      window,
+    );
+    expect(signals).toEqual([
+      expect.objectContaining({
+        fingerprint: "vercel|500|PATCH|/api/tasks/[redacted-segment]", kind: "http_5xx", count: 6, opens: true, severity: "normal",
+        first: new Date("2026-11-26T10:10:00Z"), last: new Date("2026-11-26T10:15:00Z"),
+      }),
+      expect.objectContaining({
+        fingerprint: "vercel|runtime|/api/enrollment/import/dry-run|unique_violation", kind: "runtime", count: 3, opens: true,
+        detail: { source: "vercel", level: "error", route: "/api/enrollment/import/dry-run", error_kind: "unique_violation" },
+      }),
+      expect.objectContaining({ fingerprint: "vercel|runtime|/api/tasks|function_crash", opens: true, severity: "high" }),
+    ]);
+  });
+});
+
+describe("collectVercelDrain", () => {
+  it("counts the hour as read only once the drain has delivered a record from after it", async () => {
+    vi.mocked(store.windowGroups).mockResolvedValue([group({})]);
+    vi.mocked(store.drainState).mockResolvedValueOnce({ last_batch_at: new Date(), newest_record_at: new Date("2026-11-26T11:00:02Z") });
+    expect(await collectVercelDrain(window)).toMatchObject({ covered: true, signals: [expect.objectContaining({ count: 6 })] });
+    vi.mocked(store.drainState).mockResolvedValueOnce({ last_batch_at: new Date(), newest_record_at: new Date("2026-11-26T10:59:00Z") });
+    expect(await collectVercelDrain(window)).toMatchObject({ covered: false });
+    vi.mocked(store.drainState).mockResolvedValueOnce(null);
+    expect(await collectVercelDrain(window)).toMatchObject({ covered: false });
+  });
+});
diff --git a/src/monitor/vercel-drain.ts b/src/monitor/vercel-drain.ts
new file mode 100644
index 0000000..56b8a87
--- /dev/null
+++ b/src/monitor/vercel-drain.ts
@@ -0,0 +1,52 @@
+import { drainState, windowGroups, type DrainGroup } from "../drain/store.js";
+import { THRESHOLDS, timeIn, toSignals, type Occurrence, type Signal, type Window } from "./rules.js";
+
+/**
+ * Lỗi của chính portal trên Vercel, đọc từ bảng Log Drain (2026-11-26; thay cho API
+ * runtime-logs, thử 26/11 không trả dòng nào). Bảng chỉ có trường đã che (src/drain/events.ts).
+ */
+
+/** Nhóm lỗi của một giờ → tín hiệu: 5xx theo (mã, method, route); lỗi server theo (route, loại lỗi). */
+export function drainSignals(groups: DrainGroup[], window: Window): Signal[] {
+  const failures: Occurrence[] = [];
+  const errors: Occurrence[] = [];
+  const crashes: Occurrence[] = [];
+  for (const group of groups) {
+    if (!(group.n > 0)) continue;
+    // postgres.js trả timestamptz dạng Date; timeIn đọc số mili giây.
+    const span = {
+      count: group.n,
+      first: timeIn(group.first_at.getTime(), window, "start"),
+      last: timeIn(group.last_at.getTime(), window, "end"),
+    };
+    if (group.kind === "request" && group.status !== null) {
+      const method = group.method ?? "OTHER";
+      failures.push({
+        fingerprint: `vercel|${group.status}|${method}|${group.route}`, kind: "http_5xx",
+        detail: { source: "vercel", status: group.status, method, route: group.route }, ...span,
+      });
+      continue;
+    }
+    if (group.kind !== "runtime" || (group.level !== "error" && group.level !== "fatal")) continue;
+    const kind = group.error_kind ?? "unclassified";
+    (group.level === "fatal" ? crashes : errors).push({
+      fingerprint: `vercel|runtime|${group.route}|${kind}`, kind: "runtime",
+      detail: { source: "vercel", level: group.level, route: group.route, error_kind: kind }, ...span,
+    });
+  }
+  return [
+    ...toSignals(failures, { opensAt: THRESHOLDS.http5xx, highAt: THRESHOLDS.high5xx }),
+    ...toSignals(errors, { opensAt: THRESHOLDS.runtimeErrors, highAt: null }),
+    ...toSignals(crashes, { opensAt: 1, highAt: 1 }),
+  ];
+}
+
+/**
+ * `covered` (được đóng sự cố Vercel) chỉ khi drain đã nhận một dòng log có giờ từ cuối khung trở
+ * đi, tức drain còn gửi sau giờ đó. Docs không hứa thứ tự giữa các lô; cron chạy phút 5 nên lô
+ * trễ dưới 5 phút vẫn kịp. Drain ngừng gửi thì giờ đó chỉ mở / cộng, không đóng nhầm.
+ */
+export async function collectVercelDrain(window: Window): Promise<{ signals: Signal[]; covered: boolean }> {
+  const [state, groups] = await Promise.all([drainState(), windowGroups(window)]);
+  return { signals: drainSignals(groups, window), covered: state !== null && state.newest_record_at >= window.end };
+}
diff --git a/src/monitor/vercel-runtime.test.ts b/src/monitor/vercel-runtime.test.ts
deleted file mode 100644
index 1b0a50d..0000000
--- a/src/monitor/vercel-runtime.test.ts
+++ /dev/null
@@ -1,76 +0,0 @@
-import { beforeEach, describe, expect, it, vi } from "vitest";
-
-vi.mock("../tools/vercel-api.js", () => ({ sampleRuntimeLogs: vi.fn() }));
-
-const vercel = await import("../tools/vercel-api.js");
-const { collectVercelRuntime, RUNTIME_MAX_LINES, runtimeSignals, servingDeployment } = await import("./vercel-runtime.js");
-
-const window = { start: new Date("2026-11-26T10:00:00Z"), end: new Date("2026-11-26T11:00:00Z") };
-const at = (iso: string) => new Date(iso).getTime();
-const request = (iso: string, status: number, path = "/api/tasks/4f7a2c1e-8d3b-4c5a-9e6f-0a1b2c3d4e5f") => ({
-  source: "request", level: status >= 500 ? "error" : "info", timestampInMs: at(iso),
-  requestMethod: "PATCH", requestPath: path, responseStatusCode: status, message: "",
-});
-const consoleError = (iso: string, message: string, path = "/api/enrollment/import/dry-run") => ({
-  source: "serverless", level: "error", timestampInMs: at(iso), requestMethod: "POST", requestPath: path, responseStatusCode: 200, message,
-});
-
-beforeEach(() => vi.clearAllMocks());
-
-describe("servingDeployment", () => {
-  it("takes the newest READY production deployment", () => {
-    expect(servingDeployment([{ uid: "dpl_3", state: "ERROR" }, { uid: "dpl_2", state: "READY" }, { uid: "dpl_1", state: "READY" }])).toBe("dpl_2");
-    expect(servingDeployment([{ uid: "dpl_3", state: "BUILDING" }])).toBeNull();
-  });
-});
-
-describe("runtimeSignals", () => {
-  it("counts 5xx by route template and server errors by route and kind, inside the hour only", () => {
-    const signals = runtimeSignals(
-      [
-        ...Array.from({ length: 6 }, (_, i) => request(`2026-11-26T10:${10 + i}:00Z`, 500)),
-        request("2026-11-26T09:59:59Z", 500),
-        request("2026-11-26T10:20:00Z", 404),
-        ...Array.from({ length: 3 }, (_, i) => consoleError(`2026-11-26T10:3${i}:00Z`, 'duplicate key value violates unique constraint "x" Key (email)=(a@b.com)')),
-        consoleError("2026-11-26T10:40:00Z", "(node:4) [DEP0169] DeprecationWarning: `url.parse()` behavior is not standardized"),
-      ],
-      window,
-    );
-    expect(signals).toEqual([
-      expect.objectContaining({
-        fingerprint: "vercel|500|PATCH|/api/tasks/[redacted-segment]", kind: "http_5xx", count: 6, opens: true, severity: "normal",
-        first: new Date("2026-11-26T10:10:00Z"), last: new Date("2026-11-26T10:15:00Z"),
-      }),
-      expect.objectContaining({
-        fingerprint: "vercel|runtime|/api/enrollment/import/dry-run|unique_violation", kind: "runtime", count: 3, opens: true,
-        detail: { source: "vercel", level: "error", route: "/api/enrollment/import/dry-run", error_kind: "unique_violation" },
-      }),
-    ]);
-    expect(JSON.stringify(signals)).not.toContain("a@b.com");
-    expect(JSON.stringify(signals)).not.toContain("4f7a2c1e");
-  });
-});
-
-describe("collectVercelRuntime", () => {
-  const deployments = [{ uid: "dpl_2", state: "READY" }];
-  const lines = [request("2026-11-26T09:58:00Z", 200), request("2026-11-26T10:30:00Z", 500), request("2026-11-26T11:04:00Z", 200)];
-
-  it("counts the hour as read only when the sample spans it and stayed under the line cap", async () => {
-    vi.mocked(vercel.sampleRuntimeLogs).mockResolvedValueOnce({ status: 200, entries: lines });
-    expect(await collectVercelRuntime(deployments, window)).toMatchObject({ covered: true });
-    expect(vercel.sampleRuntimeLogs).toHaveBeenCalledWith("dpl_2", 20_000, RUNTIME_MAX_LINES);
-
-    vi.mocked(vercel.sampleRuntimeLogs).mockResolvedValueOnce({ status: 200, entries: lines.slice(1) });
-    expect(await collectVercelRuntime(deployments, window)).toMatchObject({ covered: false });
-
-    const full = Array.from({ length: RUNTIME_MAX_LINES }, () => lines[1]!);
-    vi.mocked(vercel.sampleRuntimeLogs).mockResolvedValueOnce({ status: 200, entries: [lines[0]!, ...full.slice(2), lines[2]!] });
-    expect(await collectVercelRuntime(deployments, window)).toMatchObject({ covered: false });
-  });
-
-  it("fails the source when the API refuses, so open Vercel incidents stay open", async () => {
-    vi.mocked(vercel.sampleRuntimeLogs).mockResolvedValueOnce({ status: 403, entries: [] });
-    await expect(collectVercelRuntime(deployments, window)).rejects.toThrow("Vercel runtime logs 403");
-    expect(await collectVercelRuntime([], window)).toEqual({ signals: [], covered: false });
-  });
-});
diff --git a/src/monitor/vercel-runtime.ts b/src/monitor/vercel-runtime.ts
deleted file mode 100644
index 791acf2..0000000
--- a/src/monitor/vercel-runtime.ts
+++ /dev/null
@@ -1,80 +0,0 @@
-import { safeLogPath } from "../tools/safe-log.js";
-import { sampleRuntimeLogs } from "../tools/vercel-api.js";
-import { errorKind, HTTP_METHODS, THRESHOLDS, toSignals, type Occurrence, type Signal, type Window } from "./rules.js";
-
-/**
- * Lỗi của chính portal trên Vercel (Task 10 của plan 2026-11-26, chỉ làm khi phép thử Task 1
- * cho thấy API log công khai trả log cũ đủ 1 giờ). Dòng log thô chỉ ở trong file này; ra ngoài
- * chỉ có mã HTTP, method, route đã che (safeLogPath) và loại lỗi (errorKind).
- */
-
-/** Trần mỗi lượt đọc. Chạm trần dòng = có thể chưa đọc hết giờ, nên giờ đó không đóng sự cố. */
-export const RUNTIME_MAX_LINES = 5_000;
-export const RUNTIME_MAX_MS = 20_000;
-/** Dòng mới nhất phải trong ngần này trước cuối khung, tức deployment còn đang nhận request. */
-const FRESH_MS = 15 * 60_000;
-/** stderr của Node (cảnh báo deprecate…) Vercel ghi level error nhưng không phải lỗi (spec: bỏ nhiễu DEP0169). */
-const NOISE = /\bDEP0\d{3}\b|DeprecationWarning|ExperimentalWarning/;
-
-/** Deployment production READY mới nhất (danh sách của Vercel: mới nhất trước). */
-export function servingDeployment(deployments: Record<string, unknown>[]): string | null {
-  const ready = deployments.find((raw) => (raw.state ?? raw.readyState) === "READY" && typeof raw.uid === "string" && raw.uid);
-  return ready ? String(ready.uid) : null;
-}
-
-/** Dòng runtime log → tín hiệu: 5xx theo (mã, method, route), lỗi server theo (route, loại lỗi). */
-export function runtimeSignals(entries: Record<string, unknown>[], window: Window): Signal[] {
-  const failures: Occurrence[] = [];
-  const errors: Occurrence[] = [];
-  for (const entry of entries) {
-    const time = entry.timestampInMs;
-    if (typeof time !== "number" || time < window.start.getTime() || time >= window.end.getTime()) continue;
-    const at = new Date(time);
-    const route = safeLogPath(String(entry.requestPath ?? ""));
-    const status = entry.responseStatusCode;
-    if (entry.source === "request" && typeof status === "number" && status >= 500 && status <= 599) {
-      const method = HTTP_METHODS.has(String(entry.requestMethod ?? "")) ? String(entry.requestMethod) : "OTHER";
-      failures.push({
-        fingerprint: `vercel|${status}|${method}|${route}`, kind: "http_5xx",
-        detail: { source: "vercel", status, method, route }, count: 1, first: at, last: at,
-      });
-      continue;
-    }
-    if (entry.level !== "error" && entry.level !== "fatal") continue;
-    const message = String(entry.message ?? "");
-    if (NOISE.test(message)) continue;
-    const kind = errorKind(message);
-    errors.push({
-      fingerprint: `vercel|runtime|${route}|${kind}`, kind: "runtime",
-      detail: { source: "vercel", level: String(entry.level), route, error_kind: kind }, count: 1, first: at, last: at,
-    });
-  }
-  return [
-    ...toSignals(failures, { opensAt: THRESHOLDS.http5xx, highAt: THRESHOLDS.high5xx }),
-    ...toSignals(errors, { opensAt: THRESHOLDS.runtimeErrors, highAt: null }),
-  ];
-}
-
-/**
- * Đọc log của deployment đang chạy. `covered` (được đóng sự cố Vercel) chỉ khi đọc trọn giờ:
- * chưa chạm trần dòng, dòng cũ nhất không muộn hơn đầu khung, dòng mới nhất gần cuối khung.
- * Deploy giữa giờ hoặc rollback làm điều kiện này sai, nên giờ đó chỉ mở / cộng, không đóng.
- */
-export async function collectVercelRuntime(
-  deployments: Record<string, unknown>[],
-  window: Window,
-): Promise<{ signals: Signal[]; covered: boolean }> {
-  const id = servingDeployment(deployments);
-  if (!id) return { signals: [], covered: false };
-  const sample = await sampleRuntimeLogs(id, RUNTIME_MAX_MS, RUNTIME_MAX_LINES);
-  if (sample.status !== 200) {
-    throw new Error(sample.status === 0 ? "Vercel runtime logs: no response" : `Vercel runtime logs ${sample.status}`);
-  }
-  const times = sample.entries.map((entry) => entry.timestampInMs).filter((time): time is number => typeof time === "number");
-  const covered =
-    sample.entries.length < RUNTIME_MAX_LINES &&
-    times.length > 0 &&
-    Math.min(...times) <= window.start.getTime() &&
-    Math.max(...times) >= window.end.getTime() - FRESH_MS;
-  return { signals: runtimeSignals(sample.entries, window), covered };
-}
diff --git a/src/tools/vercel-api.test.ts b/src/tools/vercel-api.test.ts
index 4f2179b..87cb7ba 100644
--- a/src/tools/vercel-api.test.ts
+++ b/src/tools/vercel-api.test.ts
@@ -4,43 +4,7 @@ vi.mock("../env.js", () => ({
   env: () => ({ vercelToken: "tok", vercelTeamId: "team_x", vercelPortalProjectId: "prj_x" }),
 }));
 
-const { composeFilter, eventsBody, queryVercelEvents, sampleRuntimeLogs } = await import("./vercel-api.js");
-
-describe("sampleRuntimeLogs (public per-deployment log API)", () => {
-  afterEach(() => vi.unstubAllGlobals());
-
-  const stream = (chunks: string[], close: boolean) =>
-    new ReadableStream<Uint8Array>({
-      start(controller) {
-        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
-        if (close) controller.close();
-      },
-    });
-
-  it("reads JSON lines split across chunks, from the right deployment", async () => {
-    const fetchMock = vi.fn(async (_url: URL, _init?: RequestInit) =>
-      new Response(stream(['{"timestampInMs":1,"le', 'vel":"error"}\n{"timestampInMs":2}\n', "not json\n"], true)),
-    );
-    vi.stubGlobal("fetch", fetchMock);
-    expect(await sampleRuntimeLogs("dpl_1", 1_000)).toEqual({
-      status: 200,
-      entries: [{ timestampInMs: 1, level: "error" }, { timestampInMs: 2 }],
-    });
-    expect(String(fetchMock.mock.calls[0]![0])).toBe(
-      "https://api.vercel.com/v1/projects/prj_x/deployments/dpl_1/runtime-logs?teamId=team_x",
-    );
-  });
-
-  it("stops at the time limit when the stream stays open", async () => {
-    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream(['{"timestampInMs":5}\n'], false))));
-    expect(await sampleRuntimeLogs("dpl_1", 30)).toEqual({ status: 200, entries: [{ timestampInMs: 5 }] });
-  });
-
-  it("returns only the status when the token is refused", async () => {
-    vi.stubGlobal("fetch", vi.fn(async () => new Response("You do not have permission to access this resource.", { status: 403 })));
-    expect(await sampleRuntimeLogs("dpl_1", 1_000)).toEqual({ status: 403, entries: [] });
-  });
-});
+const { composeFilter, eventsBody, queryVercelEvents } = await import("./vercel-api.js");
 
 describe("composeFilter (same shape as the Vercel CLI)", () => {
   it("pins production and passes the query through", () => {
diff --git a/src/tools/vercel-api.ts b/src/tools/vercel-api.ts
index 6b89894..207c620 100644
--- a/src/tools/vercel-api.ts
+++ b/src/tools/vercel-api.ts
@@ -78,75 +78,6 @@ export async function vercelApi(
   });
 }
 
-/**
- * API log công khai theo từng deployment: GET /v1/projects/{id}/deployments/{dep}/runtime-logs
- * (2026-11-26). Lý do thử: /v1/observability/events ở trên không có trong spec công khai và trả
- * 403 cho token thủ công của bot. Spec của API này không có tham số thời gian, trả một luồng
- * JSON Lines không tự đóng, nên chỉ đọc tối đa `maxMs` ms hoặc `maxLines` dòng rồi cắt.
- * status 0 = không có phản hồi trong `maxMs`.
- */
-export async function sampleRuntimeLogs(
-  deploymentId: string,
-  maxMs = 8_000,
-  maxLines = 200,
-): Promise<{ status: number; entries: Record<string, unknown>[] }> {
-  const e = env();
-  const url = new URL(
-    `/v1/projects/${encodeURIComponent(e.vercelPortalProjectId)}/deployments/${encodeURIComponent(deploymentId)}/runtime-logs`,
-    API_BASE,
-  );
-  url.searchParams.set("teamId", e.vercelTeamId);
-  const controller = new AbortController();
-  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
-  // Hết giờ thì huỷ cả request lẫn reader: read() đang chờ sẽ trả done thay vì treo.
-  const timer = setTimeout(() => {
-    controller.abort();
-    void reader?.cancel().catch(() => undefined);
-  }, maxMs);
-  const entries: Record<string, unknown>[] = [];
-  try {
-    let response: Response;
-    try {
-      response = await fetch(url, { headers: { Authorization: `Bearer ${e.vercelToken}` }, signal: controller.signal });
-    } catch (error) {
-      if (controller.signal.aborted) return { status: 0, entries };
-      throw error;
-    }
-    if (!response.ok || !response.body) {
-      await response.body?.cancel().catch(() => undefined);
-      return { status: response.status, entries };
-    }
-    reader = response.body.getReader();
-    const decoder = new TextDecoder();
-    let buffer = "";
-    while (entries.length < maxLines && !controller.signal.aborted) {
-      let chunk: ReadableStreamReadResult<Uint8Array>;
-      try {
-        chunk = await reader.read();
-      } catch {
-        break; // fetch thật báo AbortError khi hết giờ
-      }
-      if (chunk.done) break;
-      buffer += decoder.decode(chunk.value, { stream: true });
-      for (let newline = buffer.indexOf("\n"); newline >= 0; newline = buffer.indexOf("\n")) {
-        const line = buffer.slice(0, newline).trim();
-        buffer = buffer.slice(newline + 1);
-        if (!line || entries.length >= maxLines) continue;
-        try {
-          const parsed: unknown = JSON.parse(line);
-          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) entries.push(parsed as Record<string, unknown>);
-        } catch {
-          // Dòng không phải JSON: bỏ.
-        }
-      }
-    }
-    await reader.cancel().catch(() => undefined);
-    return { status: response.status, entries };
-  } finally {
-    clearTimeout(timer);
-  }
-}
-
 /**
  * Lật trang (100 sự kiện/trang) tới khi giữ được `want` sự kiện, hết trang, hoặc
  * hết `maxPages`. `keep` bỏ sự kiện nhiễu trước khi đếm.
```

- [ ] **Step 1:** test trước, FAIL; áp code; `git rm src/monitor/vercel-runtime.ts src/monitor/vercel-runtime.test.ts`.
- [ ] **Step 2:** `npx vitest run src/monitor src/tools/vercel-api.test.ts` pass; `grep -rn "sampleRuntimeLogs\|vercel-runtime\|MONITOR_VERCEL_RUNTIME" src api test` không còn dòng nào (README sửa ở Task 6).

### Task 5: `vercel_logs` đọc bảng drain

**Files:**
- Modify: `src/tools/log-tools.ts`, `src/tools/log-tools.test.ts`, `src/agent/prompt.ts`, `src/monitor/diagnose.ts`
- Delete: `src/tools/kql.ts`, `src/tools/kql.test.ts`

**Interfaces:**
- Consumes: `searchEvents`, `DRAIN_RETENTION_DAYS` (Task 2); `env().vercelDrainSecret` (Task 3); `resolveWindow`, `windowInput` (có sẵn trong `log-tools.ts`).
- Produces: tool `vercel_logs` với input `{ source: "runtime" | "requests"; path_prefix?; level?: "warning" | "error" | "fatal"; min_status?: 500–599; since_minutes? (≤ 7 ngày); start?; end?; limit (mặc định 50) }`, trả `{ window, groups: [{ count, first, last, level, status, method, route, error_kind, sql_state, request_ids }] }`. `toLogRow`, `groupLogRows`, `NOISE` của file này và `checkKql` bị xoá (chỉ `vercel_logs` cũ dùng).

```diff
diff --git a/src/agent/prompt.ts b/src/agent/prompt.ts
index 4524d3b..3871a83 100644
--- a/src/agent/prompt.ts
+++ b/src/agent/prompt.ts
@@ -96,7 +96,7 @@ export const SYSTEM_PROMPT = `You are the support engineer for EPS Portal, the i
 - Look people up by name with find_account before using exact-email tools.
 - Changes (only offered to people allowed to request them): propose_access_change for one access change (prefer the narrowest: link an Assistant or move one person to a fitting role rather than ticking a permission for a whole role; say how many people a role change affects), propose_enrollment_import after a good dry run when the person wants the real import, propose_code_change for a code fix once you have read the code and can name the files and the intended behaviour. One proposal per distinct change; at most three.
 - For "X cannot do Y": find_account → get_user_permissions → compare with the rules above → get_agent_members if the action depends on Agent links → the code if still unclear.
-- When something failed or is slow, find when and where first: recent_deployments (a deploy just before the problem is the usual cause); vercel_logs source=requests with query "httpStatus >= 500" (or >= 400) and the route; then vercel_logs source=runtime with "level:error" and words from the error; a requestId links a request to its runtime lines. For slowness use route_performance. For database errors use supabase_logs with source postgres_logs. Call db_health at most once and only when the logs point at the database. While the portal is slow, prefer logs over database lookups.
+- When something failed or is slow, find when and where first: recent_deployments (a deploy just before the problem is the usual cause); vercel_logs source=requests (5xx only) with the route as path_prefix; then vercel_logs source=runtime (warning/error/fatal lines, by error category); a request id links a request to its runtime lines. vercel_logs only has errors, not 4xx or successful requests. For slowness use route_performance. For database errors use supabase_logs with source postgres_logs. Call db_health at most once and only when the logs point at the database. While the portal is slow, prefer logs over database lookups.
 - Every thread line starts with the sender and the message time in UTC. People write local times (Vietnam is UTC+7; US staff use US time); when a time is unclear, search a window around the time of their message.
 - For an import file: call inspect_import_file, propose header renames and value fixes only to valid choices you were shown, call dry_run_import, then share_corrected_file. The corrected file the bot posts and imports is the portal's own import template filled in, exactly as Download template gives it. Rows the import would skip stay in the file: they are moved to the bottom, the whole row is light red and each cell to fix or fill is darker red with the reason as a note; say so in one short clause.
 - Import mapping, the person's rule: never drop a column on your own.
diff --git a/src/monitor/diagnose.ts b/src/monitor/diagnose.ts
index f2c37a5..62c89e0 100644
--- a/src/monitor/diagnose.ts
+++ b/src/monitor/diagnose.ts
@@ -37,7 +37,7 @@ const hhmm = (date: Date) => date.toISOString().slice(11, 16);
 const HINTS: Record<MonitorSource, (detail: IncidentDetail) => string> = {
   pg: (d) => `supabase_logs trên postgres_logs, lọc log_attributes['parsed.sql_state_code'] = '${d.sql_state}'`,
   edge: (d) => `supabase_logs trên edge_logs, lọc log_attributes['response.status_code'] = '${d.status}'`,
-  vercel: (d) => `search_portal_code và read_portal_file cho route ${d.route ?? "?"}; không gọi vercel_logs (API đó từ chối token của bot)`,
+  vercel: (d) => `vercel_logs (path_prefix là route ${d.route ?? "?"} bỏ phần [redacted…]) để lấy loại lỗi và request id, rồi search_portal_code và read_portal_file cho route đó`,
   deploy: () => "recent_deployments",
   uptime: () => "recent_deployments và supabase_logs",
 };
diff --git a/src/tools/kql.test.ts b/src/tools/kql.test.ts
deleted file mode 100644
index e22aacc..0000000
--- a/src/tools/kql.test.ts
+++ /dev/null
@@ -1,17 +0,0 @@
-import { describe, expect, it } from "vitest";
-import { checkKql } from "./kql.js";
-
-describe("checkKql", () => {
-  it("accepts fields of the source, comparisons and bare words", () => {
-    expect(checkKql("level:error AND requestPath:/api/enrollment* timeout", "runtime")).toBeNull();
-    expect(checkKql("httpStatus >= 500 AND requestMethod:POST", "requests")).toBeNull();
-    expect(checkKql('"Error: stage not found"', "runtime")).toBeNull();
-  });
-
-  it("refuses unknown fields, environment, unclosed quotes and long queries", () => {
-    expect(checkKql("httpStatus >= 500", "runtime")).toMatch(/Field "httpStatus" cannot be used for runtime logs/);
-    expect(checkKql("environment:preview", "requests")).toMatch(/Field "environment"/);
-    expect(checkKql('"oops', "runtime")).toBe("A double quote is not closed.");
-    expect(checkKql("a".repeat(301), "runtime")).toMatch(/longer than 300/);
-  });
-});
diff --git a/src/tools/kql.ts b/src/tools/kql.ts
deleted file mode 100644
index 3deccee..0000000
--- a/src/tools/kql.ts
+++ /dev/null
@@ -1,25 +0,0 @@
-import type { EventSource } from "./vercel-api.js";
-
-/**
- * Kiểm chuỗi truy vấn kiểu `vercel logs -q` trước khi gửi (2026-11-25). Chữ trần
- * tìm trong message. Trường cho phép lấy từ `vercel logs --help` (CLI 64.5).
- * `environment` bị khoá ở production nên không cho đặt.
- */
-const FIELDS: Record<EventSource, ReadonlySet<string>> = {
-  runtime: new Set(["level", "source", "requestPath", "requestMethod", "deploymentId", "requestId", "stream", "service", "region", "domain"]),
-  requests: new Set(["requestPath", "requestMethod", "httpStatus", "route", "cacheResult", "deploymentId", "requestId", "requestHostname", "edgeNetworkRegion"]),
-};
-
-export function checkKql(query: string, source: EventSource): string | null {
-  if (query.length > 300) return "The query is longer than 300 characters.";
-  if (/[\r\n\t]/.test(query)) return "Write the query on one line.";
-  if ((query.match(/"/g) ?? []).length % 2 === 1) return "A double quote is not closed.";
-  const unquoted = query.replace(/"(?:[^"\\]|\\.)*"/g, '""');
-  for (const match of unquoted.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*(?::|>=|<=|!=|>|<)/g)) {
-    const field = match[1]!;
-    if (!FIELDS[source].has(field)) {
-      return `Field "${field}" cannot be used for ${source} logs. Fields: ${[...FIELDS[source]].join(", ")}. Bare words search the message; quote a phrase that has a colon.`;
-    }
-  }
-  return null;
-}
diff --git a/src/tools/log-tools.test.ts b/src/tools/log-tools.test.ts
index ccc6f06..7810023 100644
--- a/src/tools/log-tools.test.ts
+++ b/src/tools/log-tools.test.ts
@@ -1,18 +1,18 @@
 import { afterEach, describe, expect, it, vi } from "vitest";
 
+const settings = { vercelDrainSecret: "d" as string | null };
 vi.mock("../env.js", () => ({
-  env: () => ({ supabaseProjectRef: "ref_x", supabasePat: "pat", vercelToken: "tok", vercelTeamId: "team_x", vercelPortalProjectId: "prj_x" }),
+  env: () => ({ supabaseProjectRef: "ref_x", supabasePat: "pat", vercelToken: "tok", vercelTeamId: "team_x", vercelPortalProjectId: "prj_x", ...settings }),
 }));
+vi.mock("../drain/store.js", () => ({ DRAIN_RETENTION_DAYS: 7, searchEvents: vi.fn() }));
 vi.mock("./vercel-api.js", async (importOriginal) => ({
   ...(await importOriginal<typeof import("./vercel-api.js")>()),
   queryVercelEvents: vi.fn(),
 }));
 
 const api = await import("./vercel-api.js");
-const { MAX_RESULT_CHARS, checkLogSql, groupLogRows, resolveWindow, routePerformance, supabaseLogs, toLogRow, userFilter, vercelLogs } = await import("./log-tools.js");
-
-const ID_A = "5f0c7a52-9a1b-4c3d-8e9f-0a1b2c3d4e5f";
-const ID_B = "0a0c7a52-9a1b-4c3d-8e9f-0a1b2c3d4e5f";
+const drain = await import("../drain/store.js");
+const { MAX_RESULT_CHARS, checkLogSql, resolveWindow, routePerformance, supabaseLogs, userFilter, vercelLogs } = await import("./log-tools.js");
 
 describe("resolveWindow", () => {
   const now = new Date("2026-11-25T12:00:00.000Z");
@@ -34,41 +34,6 @@ describe("resolveWindow", () => {
   });
 });
 
-describe("toLogRow", () => {
-  it("maps string or number timestamps and skips events without one", () => {
-    expect(toLogRow({ timestamp: 1_000, level: "error", message: "boom", requestPath: "/api/x?y=1", requestId: "r1" })).toEqual({
-      time: "1970-01-01T00:00:01.000Z", level: "error", method: null, route: "/api/[redacted-route]", status: null, message: "[log text redacted; kind=unclassified]", requestId: "r1",
-    });
-    expect(toLogRow({ timestamp: "2026-11-25T10:00:00.000Z", httpStatus: 503, requestMethod: "GET", requestPath: "/api/tasks" })).toMatchObject({
-      time: "2026-11-25T10:00:00.000Z", status: 503, method: "GET", route: "/api/tasks",
-    });
-    expect(toLogRow({ httpStatus: 500 })).toBeNull();
-  });
-
-  it("leaves the route empty when the event has no path, instead of claiming a hidden one", () => {
-    expect(toLogRow({ timestamp: 1_000, level: "error", message: "boom" })).toMatchObject({ route: "" });
-  });
-});
-
-describe("groupLogRows", () => {
-  it("merges rows that differ only by ids and numbers, most frequent first", () => {
-    const row = (time: string, id: string, message: string) => ({
-      time, level: "error", method: "GET", route: `/api/enrollment/${id}`, status: 500, message, requestId: `req-${time}`,
-    });
-    const groups = groupLogRows([
-      row("2026-11-25T10:00:02.000Z", ID_A, `missing stage for ${ID_A} after 3 tries`),
-      row("2026-11-25T10:00:01.000Z", ID_B, `missing stage for ${ID_B} after 4 tries`),
-      { ...row("2026-11-25T10:00:03.000Z", ID_A, "other"), route: "/api/tasks" },
-    ]);
-    expect(groups).toHaveLength(2);
-    expect(groups[0]).toMatchObject({
-      count: 2, first: "2026-11-25T10:00:01.000Z", last: "2026-11-25T10:00:02.000Z",
-      route: `/api/enrollment/${ID_A}`, request_ids: ["req-2026-11-25T10:00:02.000Z", "req-2026-11-25T10:00:01.000Z"],
-    });
-    expect(groups[1]).toMatchObject({ count: 1, route: "/api/tasks" });
-  });
-});
-
 describe("userFilter", () => {
   it("joins the query and the path prefix", () => {
     expect(userFilter("level:error", "/api/enrollment")).toBe("(level:error) AND (requestPath:/api/enrollment*)");
@@ -78,46 +43,32 @@ describe("userFilter", () => {
 });
 
 describe("vercel_logs", () => {
-  it("passes the filter through and returns grouped, redacted rows", async () => {
-    vi.mocked(api.queryVercelEvents).mockResolvedValueOnce({
-      events: [
-        { timestamp: "2026-11-25T10:00:01.000Z", level: "error", message: `Stage "x y" missing for ${ID_A}`, requestPath: `/api/enrollment/${ID_A}?a=1`, requestId: "r1" },
-        { timestamp: "2026-11-25T10:00:02.000Z", level: "error", message: `Stage "x y" missing for ${ID_B}`, requestPath: `/api/enrollment/${ID_B}`, requestId: "r2" },
-      ],
-      hasMore: false,
-    });
-    const out = JSON.parse((await vercelLogs.run({ source: "runtime", query: "level:error", path_prefix: "/api/enrollment", limit: 50 })) as string);
-    expect(vi.mocked(api.queryVercelEvents).mock.calls[0]![0]).toMatchObject({
-      source: "runtime", filter: "(level:error) AND (requestPath:/api/enrollment*)", want: 50, maxPages: 5,
-    });
-    expect(out.events).toBe(2);
-    expect(out.groups).toHaveLength(1);
-    expect(out.groups[0]).toMatchObject({ count: 2, message: "[log text redacted; kind=unclassified]" });
-  });
-
-  it("refuses a bad query before calling Vercel", async () => {
-    const calls = vi.mocked(api.queryVercelEvents).mock.calls.length;
-    const out = JSON.parse((await vercelLogs.run({ source: "runtime", query: "httpStatus >= 500", limit: 10 })) as string);
-    expect(out.error).toMatch(/Field "httpStatus"/);
-    expect(vi.mocked(api.queryVercelEvents).mock.calls.length).toBe(calls);
-  });
-
-  it("never returns customer values in its final output", async () => {
-    vi.mocked(api.queryVercelEvents).mockResolvedValueOnce({
-      events: [
-        {
-          timestamp: 1, level: "error", message: "PostgresError: select id from tasks where name = 'Nguyen'",
-          requestPath: "/api/tasks/7/assignees/nguyen%40company.com", requestId: "r1",
-        },
-        { timestamp: 2, level: "info", message: `[ai-chat] request:\n{"question":"Nguyen"}`, requestPath: "/api/ai/dashboard-chat", requestId: "r2" },
-        { timestamp: 3, level: "error", message: "Customer Nguyen could not be loaded", requestPath: "/api/enrollment/Nguyen", requestId: "r3" },
-      ],
-      hasMore: false,
+  const group = {
+    kind: "runtime" as const, level: "error", status: null, method: "POST", route: "/api/enrollment/[redacted-segment]",
+    error_kind: "unique_violation", sql_state: "23505", n: 4, request_ids: ["r1", "r2"],
+    first_at: new Date("2026-11-26T10:00:01Z"), last_at: new Date("2026-11-26T10:20:00Z"),
+  };
+
+  it("reads the drain table with the chosen filters and returns the groups", async () => {
+    vi.mocked(drain.searchEvents).mockResolvedValueOnce([group]);
+    const out = JSON.parse((await vercelLogs.run({ source: "runtime", level: "error", path_prefix: "/api/enrollment", since_minutes: 120, limit: 20 })) as string);
+    expect(vi.mocked(drain.searchEvents).mock.calls[0]![0]).toMatchObject({
+      kind: "runtime", level: "error", pathPrefix: "/api/enrollment", limit: 20,
     });
-    const out = (await vercelLogs.run({ source: "runtime", limit: 10 })) as string;
-    expect(out).not.toMatch(/nguyen/i);
-    expect(out).toContain("/api/tasks/[redacted-segment]/assignees/[redacted-segment]");
-    expect(out).toContain("/api/enrollment/[redacted-segment]");
+    expect(out.groups).toEqual([{
+      count: 4, first: "2026-11-26T10:00:01.000Z", last: "2026-11-26T10:20:00.000Z", level: "error", status: null, method: "POST",
+      route: "/api/enrollment/[redacted-segment]", error_kind: "unique_violation", sql_state: "23505", request_ids: ["r1", "r2"],
+    }]);
+  });
+
+  it("maps requests to the request kind and says so when the drain is not set up", async () => {
+    vi.mocked(drain.searchEvents).mockResolvedValueOnce([]);
+    await vercelLogs.run({ source: "requests", min_status: 503, limit: 50 });
+    expect(vi.mocked(drain.searchEvents).mock.calls.at(-1)![0]).toMatchObject({ kind: "request", minStatus: 503 });
+    settings.vercelDrainSecret = null;
+    const out = JSON.parse((await vercelLogs.run({ source: "requests", limit: 50 })) as string);
+    settings.vercelDrainSecret = "d";
+    expect(out.error).toMatch(/Log Drain is not set up/);
   });
 });
 
diff --git a/src/tools/log-tools.ts b/src/tools/log-tools.ts
index cd25a18..ea211f3 100644
--- a/src/tools/log-tools.ts
+++ b/src/tools/log-tools.ts
@@ -1,17 +1,14 @@
 import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
 import { z } from "zod";
-import { safeLogMessage, safeLogPath, safeLogValue, safePerfLabel, safePerfMetric } from "./safe-log.js";
-import { checkKql } from "./kql.js";
+import { safeLogMessage, safeLogValue, safePerfLabel, safePerfMetric } from "./safe-log.js";
 import { parsePerfLine, summarizePerf } from "./perf.js";
 import { querySupabaseLogs } from "./supabase-api.js";
-import { queryVercelEvents, type VercelEvent } from "./vercel-api.js";
+import { queryVercelEvents } from "./vercel-api.js";
+import { env } from "../env.js";
+import { DRAIN_RETENTION_DAYS, searchEvents } from "../drain/store.js";
 
 const json = (value: unknown) => JSON.stringify(value);
 
-/** Nhiễu vô hại: ~95% dòng "error" là cảnh báo url.parse của web-push 3.6.7 (đo 17/10/2026). */
-export const NOISE = /DEP0169|url\.parse\(\)/;
-const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
-
 /** Log Vercel còn ~1 ngày (Pro không Plus); lùi 5 phút vì CLI từ chối đúng 1 ngày (kiểm 22/11). */
 export const VERCEL_HISTORY_MINUTES = 23 * 60 + 55;
 
@@ -33,70 +30,6 @@ export function resolveWindow(
   return { start: realStart, end: realEnd, clamped };
 }
 
-export type LogRow = {
-  time: string;
-  level: string | null;
-  method: string | null;
-  route: string;
-  status: number | null;
-  message: string;
-  requestId: string | null;
-};
-
-const LEVELS = new Set(["error", "fatal", "warn", "warning", "info", "debug", "log"]);
-const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
-
-export function toLogRow(event: VercelEvent): LogRow | null {
-  const raw = event.timestamp;
-  const time = typeof raw === "number" ? raw : typeof raw === "string" ? Date.parse(raw) : NaN;
-  if (!Number.isFinite(time)) return null;
-  const text = (key: string) => (typeof event[key] === "string" ? (event[key] as string) : null);
-  return {
-    time: new Date(time).toISOString(),
-    level: LEVELS.has(text("level") ?? "") ? text("level") : null,
-    method: METHODS.has(text("requestMethod") ?? "") ? text("requestMethod") : null,
-    route: text("requestPath") ? safeLogPath(text("requestPath")!) : "",
-    status: typeof event.httpStatus === "number" ? event.httpStatus : null,
-    message: safeLogMessage(text("message") ?? ""),
-    requestId: text("requestId"),
-  };
-}
-
-export type LogGroup = {
-  count: number;
-  first: string;
-  last: string;
-  level: string | null;
-  method: string | null;
-  route: string;
-  status: number | null;
-  message: string;
-  request_ids: string[];
-};
-
-const pattern = (text: string) => text.replace(UUID, "<id>").replace(/\d+/g, "<n>");
-
-/** Gộp các dòng chỉ khác nhau ở id / con số, để Claude đọc ít token hơn. Nhiều nhất lên đầu. */
-export function groupLogRows(rows: LogRow[]): LogGroup[] {
-  const groups = new Map<string, LogGroup>();
-  for (const row of rows) {
-    const key = [row.level, row.method, pattern(row.route), row.status, pattern(row.message)].join("|");
-    const group = groups.get(key);
-    if (!group) {
-      groups.set(key, {
-        count: 1, first: row.time, last: row.time, level: row.level, method: row.method, route: row.route,
-        status: row.status, message: row.message, request_ids: row.requestId ? [row.requestId] : [],
-      });
-      continue;
-    }
-    group.count += 1;
-    if (row.time < group.first) group.first = row.time;
-    if (row.time > group.last) group.last = row.time;
-    if (row.requestId && group.request_ids.length < 3) group.request_ids.push(row.requestId);
-  }
-  return [...groups.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
-}
-
 /** Ghép truy vấn + tiền tố đường dẫn thành phần bộ lọc của người dùng. */
 export function userFilter(query?: string, pathPrefix?: string): string | undefined {
   const clauses = [query?.trim(), pathPrefix ? `requestPath:${pathPrefix}*` : undefined].filter(
@@ -112,43 +45,47 @@ export const windowInput = {
   end: z.iso.datetime({ offset: true }).optional().describe("End time, same format (default now)"),
 };
 
+/** Log lỗi Vercel trong bảng Log Drain (src/drain/store.ts), giữ DRAIN_RETENTION_DAYS ngày. */
+export const DRAIN_HISTORY_MINUTES = DRAIN_RETENTION_DAYS * 24 * 60;
+
+/**
+ * Lỗi của portal trên Vercel, đọc từ bảng Log Drain (2026-11-26). Trước đây đọc Observability
+ * API, nhưng API đó trả 403 cho token của bot. Bảng chỉ có lỗi đã che, không có request thành công.
+ */
 export const vercelLogs = betaZodTool({
   name: "vercel_logs",
   description: [
-    "Production logs of the portal on Vercel, kept about 1 day. Times are UTC.",
-    "source=runtime: what the server code logged (errors, warnings, [perf:…] timing lines). Fields: level (error, warning, info, fatal), source, requestPath, requestMethod, deploymentId, requestId, stream, service, region, domain.",
-    "source=requests: every HTTP request with its status. Fields: requestPath, requestMethod, httpStatus, route, cacheResult, deploymentId, requestId, requestHostname, edgeNetworkRegion.",
-    "query uses the `vercel logs -q` syntax: field:value, comparisons (httpStatus >= 500), AND, NOT, * wildcards (requestPath:/api/enrollment*), and bare words that search the message. Quote a phrase that has a colon. OR between two values returns nothing: make two calls instead.",
-    "Results are grouped by route, status and a fixed technical error category. Free-text messages and dynamic path segments are hidden because logs can contain customer data. Use a requestId from requests to find runtime lines, and query words to test a suspected error.",
+    "Portal errors on Vercel production, received through the Vercel Log Drain and kept 7 days. Times are UTC.",
+    "source=requests: requests that answered 5xx, grouped by status, method and route.",
+    "source=runtime: lines the server code logged at warning, error or fatal, grouped by route and a fixed error category (for example unique_violation, timeout; function_crash means the function died without answering).",
+    "Only errors are kept: successful requests and info lines are not available here (use route_performance for timing).",
+    "Log text and dynamic path segments are hidden because logs can contain customer data. A request id links a 5xx request to its runtime lines.",
   ].join(" "),
   inputSchema: z.object({
     source: z.enum(["runtime", "requests"]),
-    query: z.string().max(300).optional(),
     path_prefix: z.string().max(100).regex(/^\/[A-Za-z0-9/_.-]*$/).optional(),
-    ...windowInput,
-    limit: z.number().int().min(1).max(200).default(100),
+    level: z.enum(["warning", "error", "fatal"]).optional().describe("runtime only"),
+    min_status: z.number().int().min(500).max(599).optional().describe("requests only"),
+    since_minutes: z.number().int().min(1).max(DRAIN_HISTORY_MINUTES).optional().describe("Look back this many minutes from `end` (default 60)."),
+    start: windowInput.start,
+    end: windowInput.end,
+    limit: z.number().int().min(1).max(200).default(50),
   }),
   run: async (input) => {
-    const window = resolveWindow(input, new Date(), VERCEL_HISTORY_MINUTES);
+    if (!env().vercelDrainSecret) return json({ error: "The Vercel Log Drain is not set up, so no Vercel logs are available." });
+    const window = resolveWindow(input, new Date(), DRAIN_HISTORY_MINUTES);
     if ("error" in window) return json({ error: window.error });
-    const problem = input.query ? checkKql(input.query, input.source) : null;
-    if (problem) return json({ error: problem });
-    const { events, hasMore } = await queryVercelEvents({
-      source: input.source,
-      start: window.start,
-      end: window.end,
-      filter: userFilter(input.query, input.path_prefix),
-      want: input.limit,
-      maxPages: input.source === "runtime" ? 5 : 2,
-      reason: "eps-slack-bot/vercel-logs",
-      keep: (event) => !(typeof event.message === "string" && NOISE.test(event.message)),
+    const groups = await searchEvents({
+      start: window.start, end: window.end, kind: input.source === "requests" ? "request" : "runtime",
+      pathPrefix: input.path_prefix, minStatus: input.min_status, level: input.level, limit: input.limit,
     });
-    const rows = events.map(toLogRow).filter((row): row is LogRow => row !== null);
     return json({
       window: { start: window.start.toISOString(), end: window.end.toISOString(), clamped_to_history: window.clamped },
-      events: rows.length,
-      more_available: hasMore,
-      groups: groupLogRows(rows),
+      groups: groups.map((group) => ({
+        count: group.n, first: group.first_at.toISOString(), last: group.last_at.toISOString(), level: group.level,
+        status: group.status, method: group.method, route: group.route, error_kind: group.error_kind,
+        sql_state: group.sql_state, request_ids: group.request_ids,
+      })),
     });
   },
 });
```

- [ ] **Step 1:** test trước, FAIL; áp code; `git rm src/tools/kql.ts src/tools/kql.test.ts`.
- [ ] **Step 2:** `npx vitest run src/tools src/monitor` pass.

### Task 6: Check hằng ngày, dọn 7 ngày, README

**Files:**
- Modify: `src/health/checks.ts`, `src/health/checks.test.ts`, `api/cron/daily.ts`, `README.md`

**Interfaces:**
- Consumes: `drainState`, `cleanupDrain` (Task 2).
- Produces: `describeDrainState(configured: boolean, state: DrainState | null, now: Date): { detail: string; warn?: boolean }`; check `vercel_drain` thay `vercel_logs` và `vercel_runtime_logs`; bước `cleanup` của cron daily báo thêm `removed N old Vercel log rows`.

```diff
diff --git a/README.md b/README.md
index 820a5e5..a12ac60 100644
--- a/README.md
+++ b/README.md
@@ -6,7 +6,7 @@ Run `npm run typecheck` and `npm test`. Set all secrets in Vercel environment va
 
 ## Vercel error logs
 
-The `vercel_logs` and `route_performance` tools read history through the Vercel Observability API (`POST /v1/observability/events`, the same API `vercel logs --since` uses), so no Log Drain is needed (Drains cost $0.50/GB). Set `VERCEL_TOKEN` (an access token scoped to the portal's team), `VERCEL_TEAM_ID` and `VERCEL_PORTAL_PROJECT_ID` (both from `agent-portal/.vercel/project.json`). History lasts as long as the plan keeps runtime logs: 1 day on Pro without Observability Plus (turned off on 2026-11-15), 30 days with it.
+`route_performance` reads history through the Vercel Observability API (`POST /v1/observability/events`, the same API `vercel logs --since` uses), so no Log Drain is needed (Drains cost $0.50/GB). Set `VERCEL_TOKEN` (an access token scoped to the portal's team), `VERCEL_TEAM_ID` and `VERCEL_PORTAL_PROJECT_ID` (both from `agent-portal/.vercel/project.json`). History lasts as long as the plan keeps runtime logs: 1 day on Pro without Observability Plus (turned off on 2026-11-15), 30 days with it.
 
 Log tools return route templates and fixed error categories. They hide raw messages, SQL text and dynamic path segments because those fields can contain customer data. `src/tools/portal-route-templates.ts` is a snapshot of portal API routes; refresh it when portal routes change. The `[perf:…]` labels and metric names in `src/tools/safe-log.ts` are a snapshot too (unknown names are dropped from `slowest_parts`); to list the metric names the deployed portal uses, run in `agent-portal`: `git ls-tree -r --name-only vercel/main -- src | grep -E '\.tsx?$' | grep -v '\.test\.' | while read f; do git show "vercel/main:$f"; done | perl -0777 -ne 'while (/\b(?:measure|measureTiming|record)\(\s*(?:[A-Za-z_.]+\s*,\s*)?["\x60]([a-z][a-z0-9_]*)["\x60]/g) { print "$1\n" }' | sort -u`.
 
@@ -25,11 +25,17 @@ Setup: run `sql/2026-11-15-pending-actions.sql`; in the Slack app turn on Intera
 
 `api/cron/monitor.ts` runs at minute 5 of every hour and reads the previous clock hour (at 11:05 it reads 10:00–11:00 UTC). It records completed windows and catches up to three missed hours per run; historical runs query log sources only. Design: `agent-portal/docs/superpowers/specs/2026-11-25-slack-bot-on-call-design.md` §5.6, adapted to hourly by `agent-portal/docs/superpowers/plans/2026-11-26-slack-bot-hourly-monitor.md`.
 
-- Signals: Postgres ERROR/FATAL/PANIC by level, SQLSTATE and DB role, and Supabase API 5xx by status, method and route, both from the Supabase log API; portal 5xx and server errors from the Vercel runtime-logs API (`src/monitor/vercel-runtime.ts`); the newest production deployment in ERROR; the portal not answering (`POST /api/enrollment/import/dry-run` with an empty body, twice 10 seconds apart). No query touches portal tables.
-- Vercel runtime log collection is off until the Task 1 probe confirms historical coverage. Set `MONITOR_VERCEL_RUNTIME=1` in production only after that check succeeds.
+- Signals: Postgres ERROR/FATAL/PANIC by level, SQLSTATE and DB role, and Supabase API 5xx by status, method and route, both from the Supabase log API; portal 5xx and server errors from the Vercel Log Drain table (`src/monitor/vercel-drain.ts`); the newest production deployment in ERROR; the portal not answering (`POST /api/enrollment/import/dry-run` with an empty body, twice 10 seconds apart). No query touches portal tables.
+- Portal errors on Vercel are watched only while `VERCEL_DRAIN_SECRET` is set (see Vercel Log Drain below). An hour counts as fully read once the drain has delivered a record from after it.
 - Thresholds per hour live in `src/monitor/rules.ts`: 5 Postgres errors of one kind, 5 responses with one 5xx status on one route (20 is severe), 3 server errors of one kind on one route. FATAL/PANIC, a failed deploy and a portal that does not answer open at once and are severe.
 - `slack_bot.incidents` keeps one open row per fingerprint and counts each window once. `slack_bot.monitor_windows` records completed hours; `slack_bot.monitor_autofix_slots` enforces the daily PR limit when runs overlap. A new incident posts one message in `OPS_CHANNEL_ID` with a **Mute 24h** button (people with Approve). While it continues the bot edits the counts in place and replies in its thread when the total has grown 5 times or 6 hours have passed. An hour without it closes the incident. Only severe incidents tag the owner, plus a reminder for one still open after 3 hours.
 - The first time an incident appears, the normal bot diagnoses it once with the same tools and answers in the incident's thread (`MONITOR_DIAGNOSES_PER_DAY`, default 3, `0` turns it off; counted in `slack_bot.requests` as email `monitor`). When it proposes a code change it starts the code-change workflow itself, at most `MONITOR_AUTOFIX_PER_DAY` times a day (default 1; `0` always posts an Approve card instead). The pull request says no one approved it; merging stays with people.
 - Messages carry only structured fields (level, SQLSTATE, status, route template, known DB role, deployment id), never log text.
 
 Setup: run `sql/2026-11-26-incidents.sql`. The Interactivity URL set for approvals also carries the Mute button. Read a run with `vercel logs --project eps-slack-bot --scope baovothuongs-projects --environment production --since <ISO time> -q monitor --json`, or start one with `vercel crons run /api/cron/monitor --project eps-slack-bot --scope baovothuongs-projects`. Store test against production (writes one test row, then deletes it): `INTEGRATION=1 node --env-file=<.env.local with DB_WRITER_URL> node_modules/vitest/vitest.mjs run test/integration/incidents.test.ts`.
+
+## Vercel Log Drain
+
+Vercel's log APIs refuse the bot's token (the Observability API answers 403; the public runtime-logs stream returned nothing in a 70-second test on 2026-11-26), so the portal pushes its logs to `POST /api/vercel/drain` instead. The endpoint checks `x-vercel-signature` (HMAC-SHA1 of the raw body with the drain's signature secret), keeps only requests that answered 5xx and lines logged at warning, error or fatal, and stores them in `slack_bot.vercel_log_events` with structured fields only (status, method, route template, fixed error category, known SQLSTATE, deployment id, request id). Log text, raw paths, IPs and user agents are never stored or logged. Rows older than 7 days are deleted by the daily cron. `vercel_logs` and the hourly error watch read this table; the daily health check warns when no batch arrived for 2 hours.
+
+Setup: run `sql/2026-11-26-vercel-drain.sql`; in the Vercel team settings add a Logs drain for the portal project only, sources `lambda` and `edge`, production, JSON, endpoint `https://<bot production domain>/api/vercel/drain`; put the drain's signature secret in `VERCEL_DRAIN_SECRET` and redeploy. Drains cost $0.50 per GB of uncompressed JSON (about 2.3 GB a month for the portal, measured 2026-11-23).
diff --git a/api/cron/daily.ts b/api/cron/daily.ts
index 7c18758..028ec89 100644
--- a/api/cron/daily.ts
+++ b/api/cron/daily.ts
@@ -3,6 +3,7 @@ import { env, type Env } from "../../src/env.js";
 import { reader, writer } from "../../src/db.js";
 import { slack } from "../../src/slack/client.js";
 import { expireOldActions } from "../../src/actions/store.js";
+import { cleanupDrain } from "../../src/drain/store.js";
 import { formatHealthReport, healthChecks, runChecks, type Check } from "../../src/health/checks.js";
 
 /** Bảng + cột mà tool đọc (spec §15). Đổi tool thì đổi danh sách này. */
@@ -44,7 +45,9 @@ const MAINTENANCE: Check[] = [
     name: "cleanup",
     run: async () => {
       await writer()`delete from slack_bot.events where status <> 'pending' and updated_at < now() - interval '7 days'`;
-      return { detail: `expired ${await expireOldActions()} approval cards` };
+      const expired = await expireOldActions();
+      // Log lỗi của Log Drain chỉ giữ 7 ngày (src/drain/store.ts).
+      return { detail: `expired ${expired} approval cards; removed ${await cleanupDrain()} old Vercel log rows` };
     },
   },
 ];
diff --git a/src/health/checks.test.ts b/src/health/checks.test.ts
index f05fb5f..7c0ea13 100644
--- a/src/health/checks.test.ts
+++ b/src/health/checks.test.ts
@@ -1,21 +1,17 @@
 import { describe, expect, it } from "vitest";
-import { daysUntil, describeMonitorRows, describeRuntimeSample, formatHealthReport, runChecks } from "./checks.js";
+import { daysUntil, describeDrainState, describeMonitorRows, formatHealthReport, runChecks } from "./checks.js";
 
-describe("describeRuntimeSample", () => {
-  it("says how old and in what order the streamed lines are, without any log text", () => {
-    const now = new Date("2026-11-26T13:30:00Z");
-    expect(
-      describeRuntimeSample(
-        [
-          { timestampInMs: Date.parse("2026-11-26T12:30:00Z"), level: "error", source: "serverless", responseStatusCode: 500, message: "Customer Nguyen" },
-          { timestampInMs: Date.parse("2026-11-26T13:29:30Z"), level: "info", source: "Nguyen", responseStatusCode: 200, message: "x" },
-        ],
-        now,
-      ),
-    ).toBe(
-      "2 lines; oldest 60.0 min ago, newest 0.5 min ago; order ascending; source: other=1,serverless=1; level: error=1,info=1; 5xx: 1; keys: level,message,responseStatusCode,source,timestampInMs",
-    );
-    expect(describeRuntimeSample([], now)).toBe("0 lines");
+describe("describeDrainState", () => {
+  const now = new Date("2026-11-26T13:00:00Z");
+  const state = (batch: string) => ({ last_batch_at: new Date(batch), newest_record_at: new Date("2026-11-26T12:58:00Z") });
+
+  it("says how fresh the drain is and warns when it is off or quiet for over two hours", () => {
+    expect(describeDrainState(true, state("2026-11-26T12:59:00Z"), now)).toEqual({
+      detail: "lô cuối 1 phút trước; dòng log mới nhất 2 phút trước",
+    });
+    expect(describeDrainState(true, state("2026-11-26T10:30:00Z"), now)).toMatchObject({ warn: true });
+    expect(describeDrainState(true, null, now)).toEqual({ detail: "drain chưa gửi lô nào", warn: true });
+    expect(describeDrainState(false, null, now)).toMatchObject({ warn: true });
   });
 });
 
diff --git a/src/health/checks.ts b/src/health/checks.ts
index d52eec6..69047d7 100644
--- a/src/health/checks.ts
+++ b/src/health/checks.ts
@@ -4,7 +4,8 @@ import { slack } from "../slack/client.js";
 import { redact } from "../redact.js";
 import { querySupabaseLogs } from "../tools/supabase-api.js";
 import { DB_ROLES } from "../tools/safe-log.js";
-import { queryVercelEvents, sampleRuntimeLogs, vercelApi } from "../tools/vercel-api.js";
+import { vercelApi } from "../tools/vercel-api.js";
+import { drainState, type DrainState } from "../drain/store.js";
 import { EDGE_5XX_SQL, POSTGRES_ERRORS_SQL } from "../monitor/sql.js";
 
 /**
@@ -45,41 +46,13 @@ export function daysUntil(value: string | null, now: Date): number | null {
   return Math.floor((time - now.getTime()) / 86_400_000);
 }
 
-const RUNTIME_SOURCES = new Set(["delimiter", "edge-function", "edge-middleware", "request", "serverless"]);
-const RUNTIME_LEVELS = new Set(["debug", "error", "fatal", "info", "trace", "warning"]);
-
-/**
- * Kết quả thử API log công khai: dòng cũ nhất cách đây bao lâu cho biết API trả cả log cũ hay
- * chỉ log mới tới (theo dõi trực tiếp); thứ tự dòng, số dòng theo source / level (giá trị cố
- * định của spec) và số dòng 5xx cho biết bộ canh lỗi đọc được gì. Không có chữ log.
- */
-export function describeRuntimeSample(entries: Record<string, unknown>[], now: Date): string {
-  const times = entries.map((entry) => entry.timestampInMs).filter((time): time is number => typeof time === "number");
-  if (times.length === 0) return `${entries.length} lines`;
-  const minutesAgo = (time: number) => ((now.getTime() - time) / 60_000).toFixed(1);
-  const tally = (key: string, allowed: Set<string>) => {
-    const counts = new Map<string, number>();
-    for (const entry of entries) {
-      const raw = entry[key];
-      const value = typeof raw === "string" && allowed.has(raw) ? raw : "other";
-      counts.set(value, (counts.get(value) ?? 0) + 1);
-    }
-    return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([value, n]) => `${value}=${n}`).join(",");
-  };
-  const ascending = times.every((time, index) => index === 0 || time >= times[index - 1]!);
-  const descending = times.every((time, index) => index === 0 || time <= times[index - 1]!);
-  const order = ascending ? "ascending" : descending ? "descending" : "mixed";
-  const failures = entries.filter((entry) => typeof entry.responseStatusCode === "number" && entry.responseStatusCode >= 500).length;
-  const keys = [...new Set(entries.flatMap((entry) => Object.keys(entry)))].sort().join(",");
-  return [
-    `${entries.length} lines`,
-    `oldest ${minutesAgo(Math.min(...times))} min ago, newest ${minutesAgo(Math.max(...times))} min ago`,
-    `order ${order}`,
-    `source: ${tally("source", RUNTIME_SOURCES)}`,
-    `level: ${tally("level", RUNTIME_LEVELS)}`,
-    `5xx: ${failures}`,
-    `keys: ${keys}`,
-  ].join("; ");
+/** Drain còn gửi log không (2026-11-26). Quá 2 giờ không nhận lô nào thì cảnh báo. */
+export function describeDrainState(configured: boolean, state: DrainState | null, now: Date): { detail: string; warn?: boolean } {
+  if (!configured) return { detail: "VERCEL_DRAIN_SECRET chưa đặt: bot không có log Vercel", warn: true };
+  if (!state) return { detail: "drain chưa gửi lô nào", warn: true };
+  const minutes = (date: Date) => Math.round((now.getTime() - date.getTime()) / 60_000);
+  const detail = `lô cuối ${minutes(state.last_batch_at)} phút trước; dòng log mới nhất ${minutes(state.newest_record_at)} phút trước`;
+  return now.getTime() - state.last_batch_at.getTime() > 2 * 3_600_000 ? { detail, warn: true } : { detail };
 }
 
 /**
@@ -137,17 +110,7 @@ export function healthChecks(now = new Date()): Check[] {
     },
     { name: "db_reader", run: async () => { await reader()`select 1`; return { detail: "ok" }; } },
     { name: "db_writer", run: async () => { await writer()`select 1`; return { detail: "ok" }; } },
-    {
-      name: "vercel_logs",
-      run: async () => {
-        const { events } = await queryVercelEvents({
-          source: "runtime", start: new Date(now.getTime() - 60 * 60_000), end: now,
-          want: 1, maxPages: 1, reason: "eps-slack-bot/health",
-        });
-        const first = events[0];
-        return { detail: first ? `keys: ${Object.keys(first).sort().join(",")}` : "0 events in 60 min" };
-      },
-    },
+    { name: "vercel_drain", run: async () => describeDrainState(Boolean(e.vercelDrainSecret), await drainState(), new Date()) },
     {
       name: "vercel_deployments",
       run: async () => {
@@ -164,23 +127,6 @@ export function healthChecks(now = new Date()): Check[] {
         };
       },
     },
-    {
-      // Thử 26/11 (Bảo chọn): API log công khai có nhận token của bot không, và có trả log cũ
-      // không. Nếu chỉ có log mới tới thì không dùng được cho việc quét lỗi một giờ qua.
-      name: "vercel_runtime_logs",
-      run: async () => {
-        const response = await vercelApi(
-          `/v6/deployments?projectId=${encodeURIComponent(e.vercelPortalProjectId)}&target=production&state=READY&limit=1`,
-        );
-        if (!response.ok) throw new Error(`deployments HTTP ${response.status}`);
-        const body = (await response.json()) as { deployments?: { uid?: string }[] };
-        const deploymentId = body.deployments?.[0]?.uid;
-        if (!deploymentId) return { detail: "no ready production deployment", warn: true };
-        const sample = await sampleRuntimeLogs(deploymentId, 8_000, 2_000);
-        if (sample.status !== 200) throw new Error(sample.status === 0 ? "no response within 8 s" : `HTTP ${sample.status}`);
-        return { detail: describeRuntimeSample(sample.entries, new Date()) };
-      },
-    },
     {
       // Thử 26/11: hai câu SQL của bộ canh lỗi mỗi giờ chạy được trên log thật không, và
       // 23 giờ qua có bao nhiêu lỗi (để chỉnh ngưỡng trước khi bật báo).
```

- [ ] **Step 1:** test trước, FAIL; áp code.
- [ ] **Step 2: Kiểm toàn bộ:** `npx tsc --noEmit` sạch; `npx vitest run` → **37 file, 200 test pass** (đã chạy 26/11; gốc 251eaa5 cũng 200 test vì test mới thay cho test của code bị xoá).
- [ ] **Step 3: Commit (chỉ khi Bảo cho phép):**

```bash
git add -A
git commit -m "feat(logs): read portal errors from a Vercel Log Drain

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 7: Chạy SQL, deploy, tạo drain, kiểm thật

- [ ] **Step 1: Chạy SQL trên production (chỉ khi Bảo OK)**, từ thư mục tạm vì CLI tạo `supabase/.temp/`:

```bash
cd "$(mktemp -d)"
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw -f ~/Project/Web/eps-slack-bot-drain/sql/2026-11-26-vercel-drain.sql -o json
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw -o json "select table_name, string_agg(privilege_type, ',' order by privilege_type) as grants from information_schema.role_table_grants where table_schema = 'slack_bot' and table_name like 'vercel_%' and grantee = 'slack_bot_writer' group by 1 order by 1"
```

Mong đợi: `vercel_drain_state` = `INSERT,SELECT,UPDATE`; `vercel_log_events` = `DELETE,INSERT,SELECT`.

- [ ] **Step 2: Test tích hợp trên production** (ghi 5 dòng giờ 2026-11-01 rồi xoá; giờ cũ nên bộ canh lỗi không thấy; `newest_record_at` dùng `greatest()` nên không bị kéo lùi). Cần `DB_WRITER_URL` của bot, lấy từ Vercel env, không in ra:

```bash
L="$(mktemp -d)" && (cd "$L" && vercel link --yes --project eps-slack-bot --scope baovothuongs-projects >/dev/null)
(cd "$L" && vercel env pull bot.env --environment production --yes >/dev/null)   # file chứa secret, xoá ngay bên dưới
cd ~/Project/Web/eps-slack-bot-drain
INTEGRATION=1 node --env-file="$L/bot.env" node_modules/vitest/vitest.mjs run test/integration/drain.test.ts
rm -f "$L/bot.env"
```

Mong đợi `1 passed`. Giữ biến `L` (thư mục đã link project bot) cho Step 3.

- [ ] **Step 3: Tạo secret cho drain và đặt vào bot trước khi tạo drain** (để lần thử tự động lúc tạo drain đã ký đúng):

```bash
(umask 077 && openssl rand -hex 32 | tr -d '\n' > "$L/drain-secret")          # không in ra màn hình
(cd "$L" && vercel env add VERCEL_DRAIN_SECRET production < drain-secret)
```

Bảo mở file `$L/drain-secret` để chép secret vào Vercel ở Step 5, xong thì `rm "$L/drain-secret"`. Cách khác: để Vercel tự tạo secret ở Step 5, Bảo chép secret đó vào env `VERCEL_DRAIN_SECRET` của bot rồi Redeploy, sau đó bấm Test.

- [ ] **Step 4: Deploy bot (chỉ khi Bảo bảo push):** `git fetch origin && git log --oneline HEAD..origin/main` rỗng, rồi `git push origin HEAD:main`. Chờ deployment Ready (`vercel ls eps-slack-bot --scope baovothuongs-projects --prod`).

- [ ] **Step 5: Bảo tạo drain trên Vercel:** Team `baovothuongs-projects` → Settings → **Drains** → **Add Drain** → **Logs**:
  - Projects: chỉ `agent-portal-vercel`.
  - Sources: `Functions` (lambda) và `Edge` (middleware). Không chọn Static, Build, Firewall, Redirect, External.
  - Environments: Production. Sampling: 100%.
  - Delivery: Custom endpoint, format **JSON**, URL `https://eps-slack-bot.vercel.app/api/vercel/drain`.
  - Signature secret: dán secret của Step 3.
  - Lưu, rồi bấm **Test**: phải thành công (endpoint trả 200).

- [ ] **Step 6: Kiểm drain đã nhận lô** (sau 2–3 phút):

```bash
cd "$(mktemp -d)"
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw -o json "select last_batch_at, newest_record_at, (select count(*) from slack_bot.vercel_log_events) as errors from slack_bot.vercel_drain_state"
```

Mong đợi: `last_batch_at` vài phút trước. Không có dòng nào thì xem log của bot: `vercel logs --project eps-slack-bot --scope baovothuongs-projects --environment production --since <ISO> -q drain`.

- [ ] **Step 7: So số 5xx với `vercel logs` cùng một giờ** (sau giờ tròn đầu tiên drain chạy trọn):

```bash
cd ~/Project/Web/agent-portal
vercel logs --environment production --since <giờ bắt đầu ISO> --until <giờ kết thúc ISO> -q "httpStatus >= 500" --json | wc -l
cd "$(mktemp -d)"
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw -o json "select count(*) from slack_bot.vercel_log_events where kind = 'request' and at >= '<giờ bắt đầu>' and at < '<giờ kết thúc>'"
```

Hai số phải bằng nhau (hoặc chênh do `vercel logs` tính cả request `static`). Lệch nhiều thì kiểm giả định trường `proxy.statusCode` trong `toDrainEvent` bằng cách đếm theo `source`/`type` (không in message).

- [ ] **Step 8: Lượt cron canh lỗi kế tiếp:** log `[monitor]` không có lỗi nguồn `vercel`; nếu giờ đó có 5xx thì có sự cố `vercel|…` ở #bot_testing.

- [ ] **Step 9: Sau 1 ngày, kiểm phí và tải:** Vercel → Usage: dòng **Drains** (mong đợi ~75 MB/ngày) và số lượt gọi `/api/vercel/drain` (Observability của project bot). Cron daily: check `vercel_drain` không cảnh báo, `cleanup` có `removed … old Vercel log rows`. Nếu số lượt gọi quá cao (gần 1 triệu/tháng cộng với phần còn lại của bot) thì báo Bảo.

## Rủi ro

- **DB nghẽn:** mỗi lô có lỗi là một câu `insert` gộp vào DB production (cùng DB với portal); lúc portal lỗi hàng loạt, số lô có lỗi tăng. Mỗi lô vẫn chỉ 1 câu `insert` + tối đa 1 câu cập nhật trạng thái mỗi 30 giây mỗi instance. Nếu DB không ghi được, endpoint trả 500 và Vercel thử lại sau; lỗi kéo dài thì Vercel có thể tự tạm dừng drain (`auto-paused-delivery-errors`) → check `vercel_drain` của cron daily cảnh báo sau 2 giờ im.
- **Định dạng thật khác docs:** test dùng đúng tên trường của docs (`proxy.statusCode`, `level`, `source`, `statusCode` -1). Task 7 Step 7 so với `vercel logs` để phát hiện lệch.
- **Thứ tự lô:** docs không hứa thứ tự giữa các lô. Một giờ được coi là đọc đủ khi đã có dòng log từ sau cuối giờ; cron chạy phút 5 nên lô trễ dưới 5 phút vẫn kịp.

## Self-review

- Mọi code ở trên là diff từ worktree `~/Project/Web/eps-slack-bot-drain` (gốc 251eaa5), đã chạy: `tsc --noEmit` sạch, `vitest run` 37 file / 200 test pass, test tích hợp drain pass trên PGlite (SQL chạy 2 lần không lỗi).
- Chưa chạy gì trên production; chưa commit, chưa push.
- Dấu vân tay sự cố Vercel giữ y hệt bản cũ, nên `message.ts`, `rules.ts`, `run.ts` không đổi.
