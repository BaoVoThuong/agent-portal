# Slack bot Phase 0 + 1a (kiểm nền, log, tag) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bot tự kiểm secret mỗi ngày, đọc được log Vercel/Supabase như Bảo (tìm theo route/chữ/giờ, thời gian chạy route, deploy, tình trạng DB), chỉ tag @Bảo khi cần Bảo, và ghi đúng tool nào lỗi.

**Architecture:** Chỉ sửa repo `~/Project/Web/eps-slack-bot` (Vercel Functions, TypeScript, Anthropic SDK `toolRunner`). Thêm 2 client dùng chung: Vercel (`src/tools/vercel-api.ts`, ghép bộ lọc y như Vercel CLI 64.5) và API log Supabase (`src/tools/supabase-api.ts`); thay 2 tool log chỉ-lỗi bằng 5 tool tổng quát; cron daily chạy bộ kiểm sức khoẻ. Không đổi DB, không đổi portal.

**Tech Stack:** Node 22, TypeScript strict (`noUncheckedIndexedAccess`), vitest 2, zod 4, `@anthropic-ai/sdk` 1.8 (`betaZodTool`), `postgres` (postgres.js), `@slack/web-api`.

Thiết kế gốc: `agent-portal/docs/superpowers/specs/2026-11-25-slack-bot-on-call-design.md` (§5.2, §5.9, Phase 0, Phase 1a). Trạng thái: ĐÃ DEPLOY (repo eps-slack-bot, 9cbbd6f, 26/11/2026).

## Global Constraints

- Chạy test bằng Node 22: mọi lệnh dưới đây giả định đã `export PATH=$HOME/.nvm/versions/node/v22.12.0/bin:/opt/homebrew/bin:$PATH` (Node 22, `vercel`, `gh`, `supabase`) và đang ở `~/Project/Web/eps-slack-bot`.
- **Không commit, không push khi Bảo chưa bảo.** Bước "Commit" của mỗi task chỉ chạy khi Bảo đã cho phép; chưa được phép thì để thay đổi trong working tree và báo Bảo. Push `main` của eps-slack-bot = deploy production của bot.
- Không đụng DB (không SQL), không đụng repo portal.
- Comment trong code viết tiếng Việt, có ngày (giống code hiện có). Mô tả tool và prompt viết tiếng Anh.
- Dữ liệu trong test là dữ liệu giả; không dùng tên/email khách thật.
- Log Vercel chỉ còn ~1 ngày (Pro, tắt Observability Plus 15/11/2026): khung giờ kẹp ở 23 giờ 55 phút. Log Supabase giữ 7 ngày, tối đa 24 giờ mỗi lần gọi.
- Bộ lọc Vercel ghép đúng như `composeFilter` của CLI: `(environment:"production") AND (<mệnh đề cố định>) AND (<truy vấn>)`; request (`vercel.proxy_response`) dùng mốc giờ tròn giây; luôn có `NOT pathType:"background_func"`.
- Tag @Bảo chỉ khi cần Bảo (Bảo chốt 25/11/2026): không còn tự thêm "cc".

## File Structure

| File | Trách nhiệm |
|---|---|
| `src/tools/vercel-api.ts` (mới) | Gọi Vercel REST; dựng body + lật trang Observability API |
| `src/tools/supabase-api.ts` (mới) | Gọi API log Supabase; trả câu lỗi đọc được |
| `src/tools/kql.ts` (mới) | Kiểm chuỗi truy vấn `vercel logs -q` |
| `src/tools/perf.ts` (mới) | Parse dòng `[perf:…]`, tính p50/p95 |
| `src/tools/log-tools.ts` (viết lại) | `vercel_logs`, `route_performance`, `supabase_logs` + hàm khung giờ, gộp dòng |
| `src/tools/ops-tools.ts` (mới) | `recent_deployments`, `db_health` |
| `src/health/checks.ts` (mới) | Bộ kiểm sức khoẻ cho cron daily |
| `src/agent/track.ts` (mới) | Bọc tool để ghi đúng thành công / lỗi |
| `src/redact.ts` | Thêm `redactLog` (giữ tên bảng/cột/constraint trong ngoặc) |
| `src/agent/run.ts`, `src/log.ts` | Dùng `trackTools`, thêm `opsTools` |
| `src/slack/client.ts`, `src/handle.ts`, `src/access/resolve.ts` | Luật tag mới, giờ UTC trong thread |
| `src/agent/prompt.ts`, `evals/cases.md`, `README.md` | Luật tag, hướng dẫn tool mới, eval |
| `api/cron/daily.ts` | Chạy bộ kiểm sức khoẻ |

---

### Task 1: Client Vercel và API log Supabase dùng chung

**Files:**
- Create: `src/tools/vercel-api.ts`, `src/tools/supabase-api.ts`
- Test: `src/tools/vercel-api.test.ts`, `src/tools/supabase-api.test.ts`

**Interfaces:**
- Consumes: `env()` từ `src/env.ts` (`vercelToken`, `vercelTeamId`, `vercelPortalProjectId`, `supabaseProjectRef`, `supabasePat`).
- Produces:
  - `type EventSource = "runtime" | "requests"`
  - `type VercelEvent = Record<string, unknown>`
  - `composeFilter(source: EventSource, userFilter?: string): string`
  - `eventsBody(input: { source; start: Date; end: Date; filter?: string; limit: number; teamId: string; projectId: string; cursor?: string }): Record<string, unknown>`
  - `vercelApi(path: string, init?: { method?: "GET" | "POST"; body?: unknown; reason?: string }): Promise<Response>`
  - `queryVercelEvents(input: { source; start: Date; end: Date; filter?: string; want: number; maxPages: number; reason: string; keep?: (event: VercelEvent) => boolean }): Promise<{ events: VercelEvent[]; hasMore: boolean }>`
  - `type LogApiRow = Record<string, unknown>`
  - `querySupabaseLogs(input: { sql: string; start: Date; end: Date }): Promise<LogApiRow[]>`: ném `Error("Supabase logs <status>: <lý do>")` khi lỗi, kể cả khi API trả 200 kèm trường `error`

- [x] **Step 1: Viết test (chưa có module nên sẽ fail)**

`src/tools/vercel-api.test.ts`:
```ts
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../env.js", () => ({
  env: () => ({ vercelToken: "tok", vercelTeamId: "team_x", vercelPortalProjectId: "prj_x" }),
}));

const { composeFilter, eventsBody, queryVercelEvents } = await import("./vercel-api.js");

describe("composeFilter (same shape as the Vercel CLI)", () => {
  it("pins production and passes the query through", () => {
    expect(composeFilter("runtime", "level:error")).toBe('(environment:"production") AND (level:error)');
  });

  it("excludes background functions from requests", () => {
    expect(composeFilter("requests", "httpStatus >= 500")).toBe(
      '(environment:"production") AND (NOT pathType:"background_func") AND (httpStatus >= 500)',
    );
  });

  it("leaves out an empty query", () => {
    expect(composeFilter("runtime", "  ")).toBe('(environment:"production")');
  });
});

describe("eventsBody", () => {
  const start = new Date("2026-11-25T10:00:00.789Z");
  const end = new Date("2026-11-25T11:00:00.456Z");

  it("rounds request windows to whole seconds and keeps runtime windows exact", () => {
    const requests = eventsBody({ source: "requests", start, end, limit: 100, teamId: "t", projectId: "p" });
    expect(requests.timeRange).toEqual({ start: "2026-11-25T10:00:00.000Z", end: "2026-11-25T11:00:00.000Z" });
    expect(requests.event).toBe("vercel.proxy_response");

    const runtime = eventsBody({ source: "runtime", start, end, limit: 100, teamId: "t", projectId: "p", cursor: "c1" });
    expect(runtime.timeRange).toEqual({ start: "2026-11-25T10:00:00.789Z", end: "2026-11-25T11:00:00.456Z" });
    expect(runtime).toMatchObject({ event: "vercel.log", scope: { ownerId: "t", projectIds: ["p"] }, order: "desc", cursor: "c1" });
  });
});

describe("queryVercelEvents", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("follows the cursor, drops noise and stops at `want`", async () => {
    const pages = [
      { events: [{ message: "a" }, { message: "DEP0169 noise" }], pagination: { hasMore: true, nextCursor: "c2" } },
      { events: [{ message: "b" }, { message: "c" }], pagination: { hasMore: true, nextCursor: "c3" } },
    ];
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(pages.shift())));
    vi.stubGlobal("fetch", fetchMock);

    const result = await queryVercelEvents({
      source: "runtime", start: new Date(0), end: new Date(1000), want: 2, maxPages: 5, reason: "test",
      keep: (event) => !String(event.message).includes("DEP0169"),
    });

    expect(result.events).toEqual([{ message: "a" }, { message: "b" }]);
    expect(result.hasMore).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const calls = fetchMock.mock.calls as unknown as [URL, RequestInit][];
    expect(String(calls[0]![0])).toBe("https://api.vercel.com/v1/observability/events?teamId=team_x");
    expect(JSON.parse(String(calls[1]![1].body)).cursor).toBe("c2");
    expect((calls[0]![1].headers as Record<string, string>)["x-vercel-observability-query-reason"]).toBe("test");
  });

  it("throws with the status when Vercel refuses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("payment_required", { status: 402 })));
    await expect(
      queryVercelEvents({ source: "requests", start: new Date(0), end: new Date(1000), want: 1, maxPages: 1, reason: "test" }),
    ).rejects.toThrow("Vercel logs 402: payment_required");
  });
});
```

- [x] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/tools/vercel-api.test.ts`
Expected: FAIL, `Failed to load url ./vercel-api.js`.

- [x] **Step 3: Viết module**

`src/tools/vercel-api.ts`:
```ts
import { env } from "../env.js";

/**
 * Vercel REST API cho bot (2026-11-25, Phase 0/1a).
 *
 * Log đọc qua Observability API, đúng API mà `vercel logs` (CLI 64.5) dùng:
 * POST /v1/observability/events, event "vercel.log" (runtime) hoặc
 * "vercel.proxy_response" (request). Bộ lọc ghép giống `composeFilter` của CLI: mỗi
 * mệnh đề bọc ngoặc, nối bằng AND, chuỗi truy vấn đi nguyên văn. Request đòi mốc
 * giờ tròn giây (CLI: wholeSecondBounds). Pro không Observability Plus giữ log 1 ngày.
 */

const API_BASE = "https://api.vercel.com";

export type EventSource = "runtime" | "requests";
export type VercelEvent = Record<string, unknown>;

const EVENT_OF: Record<EventSource, string> = { runtime: "vercel.log", requests: "vercel.proxy_response" };

/** Tập con các trường CLI chọn cho từng nguồn (runtimeSource / requestsSource, CLI 64.5). */
const SELECT_OF: Record<EventSource, string[]> = {
  runtime: ["requestId", "deploymentId", "requestPath", "requestMethod", "source", "level", "message"],
  requests: ["requestId", "deploymentId", "requestPath", "requestMethod", "httpStatus", "route", "cacheResult"],
};

const BACKGROUND_FUNCTION_EXCLUSION = 'NOT pathType:"background_func"';

export function composeFilter(source: EventSource, userFilter?: string): string {
  const clauses = ['environment:"production"'];
  if (source === "requests") clauses.push(BACKGROUND_FUNCTION_EXCLUSION);
  const extra = userFilter?.trim();
  if (extra) clauses.push(extra);
  return clauses.map((clause) => `(${clause})`).join(" AND ");
}

export function eventsBody(input: {
  source: EventSource;
  start: Date;
  end: Date;
  filter?: string;
  limit: number;
  teamId: string;
  projectId: string;
  cursor?: string;
}): Record<string, unknown> {
  const bound = (date: Date) =>
    input.source === "requests" ? new Date(Math.floor(date.getTime() / 1000) * 1000) : date;
  return {
    event: EVENT_OF[input.source],
    scope: { ownerId: input.teamId, projectIds: [input.projectId] },
    timeRange: { start: bound(input.start).toISOString(), end: bound(input.end).toISOString() },
    select: SELECT_OF[input.source],
    order: "desc",
    limit: input.limit,
    filter: composeFilter(input.source, input.filter),
    ...(input.cursor ? { cursor: input.cursor } : {}),
  };
}

/** Gọi Vercel API của team (tự thêm teamId). `reason` là header Observability API đòi. */
export async function vercelApi(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; reason?: string } = {},
): Promise<Response> {
  const e = env();
  const url = new URL(path, API_BASE);
  url.searchParams.set("teamId", e.vercelTeamId);
  return fetch(url, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${e.vercelToken}`,
      "Content-Type": "application/json",
      ...(init.reason ? { "x-vercel-observability-query-reason": init.reason } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    signal: AbortSignal.timeout(15_000),
  });
}

/**
 * Lật trang (100 sự kiện/trang) tới khi giữ được `want` sự kiện, hết trang, hoặc
 * hết `maxPages`. `keep` bỏ sự kiện nhiễu trước khi đếm.
 */
export async function queryVercelEvents(input: {
  source: EventSource;
  start: Date;
  end: Date;
  filter?: string;
  want: number;
  maxPages: number;
  reason: string;
  keep?: (event: VercelEvent) => boolean;
}): Promise<{ events: VercelEvent[]; hasMore: boolean }> {
  const e = env();
  const events: VercelEvent[] = [];
  let cursor: string | undefined;
  let hasMore = false;
  for (let page = 0; page < input.maxPages; page += 1) {
    const response = await vercelApi("/v1/observability/events", {
      method: "POST",
      reason: input.reason,
      body: eventsBody({
        source: input.source, start: input.start, end: input.end, filter: input.filter,
        limit: 100, teamId: e.vercelTeamId, projectId: e.vercelPortalProjectId, cursor,
      }),
    });
    if (!response.ok) throw new Error(`Vercel logs ${response.status}: ${(await response.text()).slice(0, 200)}`);
    const body = (await response.json()) as {
      events?: VercelEvent[];
      pagination?: { hasMore?: boolean; nextCursor?: string | null };
    };
    for (const event of body.events ?? []) if (!input.keep || input.keep(event)) events.push(event);
    const next = body.pagination?.hasMore ? body.pagination.nextCursor ?? undefined : undefined;
    hasMore = next !== undefined;
    if (events.length >= input.want || next === undefined) break;
    cursor = next;
  }
  return { events: events.slice(0, input.want), hasMore: hasMore || events.length > input.want };
}
```

- [x] **Step 4: Chạy test, phải pass**

Run: `npx vitest run src/tools/vercel-api.test.ts && npm run typecheck`
Expected: 6 test PASS, typecheck không lỗi.

- [x] **Step 5: Viết test API log Supabase**

Lý do có module riêng: cả cron kiểm sức khoẻ (Task 2) lẫn tool `supabase_logs` (Task 6) gọi API này, và câu lỗi phải đọc được. Code cũ làm `JSON.stringify(error)` rồi `redact`, mà `redact` che mọi chuỗi trong ngoặc kép, nên câu lỗi chỉ còn `[redacted-value]`.

`src/tools/supabase-api.test.ts`:
```ts
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../env.js", () => ({ env: () => ({ supabaseProjectRef: "ref_x", supabasePat: "pat" }) }));

const { querySupabaseLogs } = await import("./supabase-api.js");

const window = { start: new Date("2026-11-25T10:00:00Z"), end: new Date("2026-11-25T11:00:00Z") };

describe("querySupabaseLogs", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the SQL and the window and returns the rows", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ result: [{ n: 1 }] })));
    vi.stubGlobal("fetch", fetchMock);
    expect(await querySupabaseLogs({ sql: "select 1 as n from logs limit 1", ...window })).toEqual([{ n: 1 }]);
    const [url, init] = (fetchMock.mock.calls as unknown as [URL, RequestInit][])[0]!;
    expect(url.pathname).toBe("/v1/projects/ref_x/analytics/endpoints/logs");
    expect(url.searchParams.get("sql")).toBe("select 1 as n from logs limit 1");
    expect(url.searchParams.get("iso_timestamp_start")).toBe("2026-11-25T10:00:00.000Z");
    expect(url.searchParams.get("iso_timestamp_end")).toBe("2026-11-25T11:00:00.000Z");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer pat");
  });

  it("throws a readable error, also for a 200 that carries an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Missing columns: 'foo'" } }))));
    await expect(querySupabaseLogs({ sql: "x", ...window })).rejects.toThrow("Supabase logs 200: Missing columns: 'foo'");

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Invalid access token" }), { status: 401 })));
    await expect(querySupabaseLogs({ sql: "x", ...window })).rejects.toThrow("Supabase logs 401: Invalid access token");

    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Bad gateway</html>", { status: 502 })));
    await expect(querySupabaseLogs({ sql: "x", ...window })).rejects.toThrow("Supabase logs 502: <html>Bad gateway</html>");
  });
});
```

- [x] **Step 6: Chạy test, phải fail**

Run: `npx vitest run src/tools/supabase-api.test.ts`
Expected: FAIL, `Failed to load url ./supabase-api.js`.

- [x] **Step 7: Viết module**

`src/tools/supabase-api.ts`:
```ts
import { env } from "../env.js";

/**
 * API log của Supabase (2026-11-25, Phase 0/1a): GET /v1/projects/<ref>/analytics/endpoints/logs.
 * SQL kiểu ClickHouse trên bảng `logs`, lọc theo cột source; tối đa 24 giờ mỗi lần, log
 * giữ 7 ngày (kiểm 09/10/2026). Chỉ đọc log, không mở kết nối DB, nên dùng được cả lúc
 * DB nghẽn. Lỗi SQL có khi về với status 200 kèm trường `error`.
 */
export type LogApiRow = Record<string, unknown>;

function errorText(body: { error?: unknown }): string {
  const error = body.error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
    return (error as { message: string }).message;
  }
  return JSON.stringify(error ?? body);
}

export async function querySupabaseLogs(input: { sql: string; start: Date; end: Date }): Promise<LogApiRow[]> {
  const e = env();
  const url = new URL(`https://api.supabase.com/v1/projects/${e.supabaseProjectRef}/analytics/endpoints/logs`);
  url.searchParams.set("sql", input.sql);
  url.searchParams.set("iso_timestamp_start", input.start.toISOString());
  url.searchParams.set("iso_timestamp_end", input.end.toISOString());
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${e.supabasePat}` },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let body: { result?: LogApiRow[]; error?: unknown } | null = null;
  try {
    body = JSON.parse(text) as { result?: LogApiRow[]; error?: unknown };
  } catch {
    // Không phải JSON (ví dụ trang lỗi 502 của gateway): báo nguyên văn bên dưới.
  }
  if (!response.ok || !body || body.error) {
    throw new Error(`Supabase logs ${response.status}: ${(body ? errorText(body) : text).slice(0, 300)}`);
  }
  return body.result ?? [];
}
```

- [x] **Step 8: Chạy test, phải pass**

Run: `npx vitest run src/tools && npm run typecheck`
Expected: test của `vercel-api` (6) và `supabase-api` (2) PASS, typecheck không lỗi.

- [x] **Step 9: Commit (chỉ khi Bảo đã cho phép)**

```bash
git add src/tools/vercel-api.ts src/tools/vercel-api.test.ts src/tools/supabase-api.ts src/tools/supabase-api.test.ts
git commit -m "feat(logs): shared Vercel and Supabase log API clients"
```

---

### Task 2: Kiểm sức khoẻ hằng ngày (Phase 0)

**Files:**
- Create: `src/health/checks.ts`
- Test: `src/health/checks.test.ts`, `test/cron-daily.test.ts`
- Modify: `api/cron/daily.ts` (viết lại cả file)

**Interfaces:**
- Consumes: `vercelApi`, `queryVercelEvents`, `querySupabaseLogs` (Task 1); `reader()`, `writer()` (`src/db.ts`); `slack()` (`src/slack/client.ts`); `redact` (`src/redact.ts`); `env()`.
- Produces:
  - `type Check = { name: string; run: () => Promise<{ detail: string; warn?: boolean }> }`
  - `type CheckResult = { name: string; ok: boolean; warn: boolean; detail: string }`
  - `runChecks(checks: Check[], timeoutMs?: number): Promise<CheckResult[]>`
  - `daysUntil(value: string | null, now: Date): number | null`
  - `formatHealthReport(results: CheckResult[]): string | null`
  - `healthChecks(now?: Date): Check[]`

- [x] **Step 1: Viết test**

`src/health/checks.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { daysUntil, formatHealthReport, runChecks } from "./checks.js";

describe("runChecks", () => {
  it("reports passes, warnings, failures and hangs separately", async () => {
    const results = await runChecks(
      [
        { name: "ok", run: async () => ({ detail: "fine" }) },
        { name: "warn", run: async () => ({ detail: "expires soon", warn: true }) },
        { name: "boom", run: async () => { throw new Error("HTTP 401 for a@b.com"); } },
        { name: "hang", run: () => new Promise<never>(() => undefined) },
      ],
      20,
    );
    expect(results).toEqual([
      { name: "ok", ok: true, warn: false, detail: "fine" },
      { name: "warn", ok: true, warn: true, detail: "expires soon" },
      { name: "boom", ok: false, warn: false, detail: "HTTP 401 for [redacted-email]" },
      { name: "hang", ok: false, warn: false, detail: "timed out after 20 ms" },
    ]);
  });
});

describe("daysUntil", () => {
  const now = new Date("2026-11-25T00:00:00Z");

  it("reads GitHub's expiration header and ISO dates", () => {
    expect(daysUntil("2026-12-05 10:00:00 UTC", now)).toBe(10);
    expect(daysUntil("2026-11-26T00:00:00Z", now)).toBe(1);
    expect(daysUntil(null, now)).toBeNull();
    expect(daysUntil("never", now)).toBeNull();
  });
});

describe("formatHealthReport", () => {
  it("stays silent when everything passes", () => {
    expect(formatHealthReport([{ name: "slack", ok: true, warn: false, detail: "ok" }])).toBeNull();
  });

  it("lists failures and warnings", () => {
    expect(
      formatHealthReport([
        { name: "slack", ok: true, warn: false, detail: "ok" },
        { name: "github", ok: true, warn: true, detail: "expires in 3 days" },
        { name: "supabase_logs", ok: false, warn: false, detail: "HTTP 401" },
      ]),
    ).toBe("Slack bot: kiểm sức khoẻ hằng ngày có vấn đề:\n⚠️ github: expires in 3 days\n❌ supabase_logs: HTTP 401");
  });
});
```

- [x] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/health/checks.test.ts`
Expected: FAIL, `Failed to load url ./checks.js`.

- [x] **Step 3: Viết module**

`src/health/checks.ts`:
```ts
import { env } from "../env.js";
import { reader, writer } from "../db.js";
import { slack } from "../slack/client.js";
import { redact } from "../redact.js";
import { querySupabaseLogs } from "../tools/supabase-api.js";
import { queryVercelEvents, vercelApi } from "../tools/vercel-api.js";

/**
 * Kiểm sức khoẻ hằng ngày (Phase 0, 2026-11-25): mỗi secret / kết nối bot cần còn
 * dùng được không, token GitHub còn bao nhiêu ngày. Cron daily ghi kết quả vào log
 * ("[health]") và chỉ báo kênh ops khi có lỗi hoặc cảnh báo. Lần chạy đầu cũng cho
 * biết hình dạng thật của API (khoá của sự kiện log Vercel, của deployment, các nguồn
 * log Supabase) để các tool log dựa vào.
 */

export type Check = { name: string; run: () => Promise<{ detail: string; warn?: boolean }> };
export type CheckResult = { name: string; ok: boolean; warn: boolean; detail: string };

export async function runChecks(checks: Check[], timeoutMs = 15_000): Promise<CheckResult[]> {
  return Promise.all(
    checks.map(async (check): Promise<CheckResult> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
      });
      try {
        const result = await Promise.race([check.run(), timeout]);
        return { name: check.name, ok: true, warn: Boolean(result.warn), detail: result.detail };
      } catch (error) {
        return { name: check.name, ok: false, warn: false, detail: redact(error instanceof Error ? error.message : String(error), 200) };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

/** "2026-12-25 10:00:00 UTC" (header của GitHub) hoặc ISO → số ngày còn lại, làm tròn xuống. */
export function daysUntil(value: string | null, now: Date): number | null {
  if (!value) return null;
  const time = Date.parse(value.trim().replace(/ UTC$/, "Z").replace(" ", "T"));
  if (!Number.isFinite(time)) return null;
  return Math.floor((time - now.getTime()) / 86_400_000);
}

export function formatHealthReport(results: CheckResult[]): string | null {
  const bad = results.filter((result) => !result.ok || result.warn);
  if (bad.length === 0) return null;
  return [
    "Slack bot: kiểm sức khoẻ hằng ngày có vấn đề:",
    ...bad.map((result) => `${result.ok ? "⚠️" : "❌"} ${result.name}: ${result.detail}`),
  ].join("\n");
}

export function healthChecks(now = new Date()): Check[] {
  const e = env();
  return [
    {
      name: "slack",
      run: async () => {
        const result = await slack().auth.test();
        return { detail: `team ${result.team ?? "?"}, user ${result.user ?? "?"}` };
      },
    },
    {
      name: "anthropic",
      run: async () => {
        const response = await fetch("https://api.anthropic.com/v1/models?limit=1", {
          headers: { "x-api-key": e.anthropicApiKey, "anthropic-version": "2023-06-01" },
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return { detail: "ok" };
      },
    },
    { name: "db_reader", run: async () => { await reader()`select 1`; return { detail: "ok" }; } },
    { name: "db_writer", run: async () => { await writer()`select 1`; return { detail: "ok" }; } },
    {
      name: "vercel_logs",
      run: async () => {
        const { events } = await queryVercelEvents({
          source: "runtime", start: new Date(now.getTime() - 60 * 60_000), end: now,
          want: 1, maxPages: 1, reason: "eps-slack-bot/health",
        });
        const first = events[0];
        return { detail: first ? `keys: ${Object.keys(first).sort().join(",")}` : "0 events in 60 min" };
      },
    },
    {
      name: "vercel_deployments",
      run: async () => {
        const response = await vercelApi(
          `/v6/deployments?projectId=${encodeURIComponent(e.vercelPortalProjectId)}&target=production&limit=1`,
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as { deployments?: Record<string, unknown>[] };
        const latest = body.deployments?.[0];
        return {
          detail: latest
            ? `latest ${String(latest.state ?? latest.readyState)}; keys: ${Object.keys(latest).sort().join(",")}`
            : "no deployments",
        };
      },
    },
    {
      name: "supabase_logs",
      run: async () => {
        const rows = await querySupabaseLogs({
          sql: "select source, count(*) as n from logs group by source order by n desc limit 50",
          start: new Date(now.getTime() - 3_600_000),
          end: now,
        });
        const sources = rows.map((row) => `${String(row.source)}=${String(row.n)}`).join(", ");
        return { detail: `sources: ${sources || "none"}` };
      },
    },
    {
      name: "github",
      run: async () => {
        if (!e.githubToken) return { detail: "GITHUB_TOKEN not set: no code tools", warn: true };
        const response = await fetch(`https://api.github.com/repos/${e.portalRepo}`, {
          headers: {
            Authorization: `Bearer ${e.githubToken}`, Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "eps-slack-bot",
          },
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as { permissions?: Record<string, boolean> };
        const days = daysUntil(response.headers.get("github-authentication-token-expiration"), now);
        const rights = Object.entries(body.permissions ?? {}).filter(([, on]) => on).map(([name]) => name).join(",");
        return { detail: `rights: ${rights || "?"}; expires in ${days ?? "?"} days`, warn: days !== null && days < 14 };
      },
    },
    {
      name: "portal_secret",
      run: async () => {
        const response = await fetch(`${e.portalBaseUrl}/api/enrollment/import/dry-run`, {
          method: "POST",
          headers: { Authorization: `Bearer ${e.botPortalSecret}`, "Content-Type": "application/json" },
          body: "{}",
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status === 400) return { detail: "ok (400 for an empty body, as expected)" };
        throw new Error(response.status === 401 ? "BOT_PORTAL_SECRET does not match the portal" : `unexpected HTTP ${response.status}`);
      },
    },
  ];
}
```

- [x] **Step 4: Chạy test, phải pass**

Run: `npx vitest run src/health/checks.test.ts && npm run typecheck`
Expected: 4 test PASS.

- [x] **Step 5: Test cron daily khi DB hỏng hoặc thiếu biến môi trường**

> **[codex review · P1]** `GET` hiện gọi `reader()` để kiểm schema rồi `writer()`/`expireOldActions()` trước đoạn health mới. Nếu chính DB reader hoặc writer hỏng, function thoát trước `runChecks`, nên không có báo cáo cho hai check quan trọng nhất. `env()` cũng ném lỗi nếu thiếu một secret bắt buộc trước khi tạo được danh sách check. Cần chạy phần kiểm sức khoẻ độc lập với các việc bảo trì đang có, bắt lỗi từng bước, và bảo đảm vẫn gửi cảnh báo khi một credential thiếu/hỏng. Thêm test cron với reader/writer lỗi.

> **[claude · 26/11]** Đúng, đã kiểm `api/cron/daily.ts`: query `reader()` kiểm schema đứng đầu, `writer()` dọn bảng ngay sau, nên DB hỏng là `GET` ném lỗi trước `runChecks`; còn `env()` ném `Missing env: …` trước cả bước xác thực. Đã sửa ở Step 5–8:
> - xác thực cron bằng `CRON_SECRET` đọc thẳng từ `process.env`;
> - `env()` lỗi thì vẫn báo `#bot_testing` bằng `SLACK_BOT_TOKEN` + `OPS_CHANNEL_ID` đọc thẳng (thiếu chính 2 biến này thì chỉ còn log + status 500);
> - kiểm schema và dọn dẹp viết thành `Check`, chạy chung một `runChecks` với các check sức khoẻ, bước nào lỗi chỉ bước đó báo;
> - có check lỗi thì trả 500, để Vercel cũng ghi cron hỏng (phòng khi chính Slack hỏng);
> - thêm `test/cron-daily.test.ts`: DB hỏng, thiếu biến, sai secret.

Test của thư mục `api/` nằm trong `test/` (như `test/events.test.ts` có sẵn).

`test/cron-daily.test.ts`:
```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const postMessage = vi.fn(async () => ({ ok: true }));
const rawPost = vi.fn(async () => ({ ok: true }));
let envImpl: () => unknown = () => ({ cronSecret: "s", opsChannelId: "COPS" });

vi.mock("../src/env.js", () => ({ env: () => envImpl() }));
// DB hỏng: mọi query của cả hai role đều lỗi xác thực.
vi.mock("../src/db.js", () => {
  const down = (role: string) => () => () => Promise.reject(new Error(`password authentication failed for user "${role}"`));
  return { reader: down("slack_bot_reader"), writer: down("slack_bot_writer") };
});
vi.mock("../src/slack/client.js", () => ({ slack: () => ({ chat: { postMessage } }) }));
vi.mock("@slack/web-api", () => ({ WebClient: class { chat = { postMessage: rawPost }; } }));
vi.mock("../src/actions/store.js", () => ({ expireOldActions: vi.fn(async () => 0) }));
vi.mock("../src/health/checks.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/health/checks.js")>()),
  healthChecks: () => [{ name: "slack", run: async () => ({ detail: "ok" }) }],
}));

const { GET } = await import("../api/cron/daily.js");
const call = (secret = "s") =>
  GET(new Request("https://bot.test/api/cron/daily", { headers: { authorization: `Bearer ${secret}` } }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", "s");
  envImpl = () => ({ cronSecret: "s", opsChannelId: "COPS" });
});
afterEach(() => vi.unstubAllEnvs());

describe("daily cron", () => {
  it("still reports every step when the database is down", async () => {
    const response = await call();
    expect(response.status).toBe(500);
    const [message] = postMessage.mock.calls[0] as unknown as [{ channel: string; text: string }];
    expect(message.channel).toBe("COPS");
    // Tiêu đề + 2 bước lỗi; check "slack" đạt nên không được liệt kê.
    expect(message.text.split("\n")).toHaveLength(3);
    expect(message.text).toContain("❌ schema: password authentication failed");
    expect(message.text).toContain("❌ cleanup: password authentication failed");
  });

  it("alerts ops with the raw Slack token when a required variable is missing", async () => {
    envImpl = () => {
      throw new Error("Missing env: SUPABASE_PAT");
    };
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test");
    vi.stubEnv("OPS_CHANNEL_ID", "COPS");
    const response = await call();
    expect(response.status).toBe(500);
    expect(rawPost).toHaveBeenCalledWith({ channel: "COPS", text: "Slack bot: Missing env: SUPABASE_PAT. Bot đang không chạy được." });
  });

  it("refuses a wrong cron secret before touching anything", async () => {
    expect((await call("nope")).status).toBe(401);
    expect(postMessage).not.toHaveBeenCalled();
  });
});
```

- [x] **Step 6: Chạy test, phải fail**

Run: `npx vitest run test/cron-daily.test.ts`
Expected: 2 test FAIL (`GET` hiện tại ném lỗi khi DB hỏng và khi thiếu biến), test sai secret PASS.

- [x] **Step 7: Viết lại `api/cron/daily.ts`**

Thay cả file bằng (danh sách `EXPECTED` giữ nguyên; việc cũ "kiểm schema" và "dọn dẹp" thành 2 `Check`):
```ts
import { WebClient } from "@slack/web-api";
import { env, type Env } from "../../src/env.js";
import { reader, writer } from "../../src/db.js";
import { slack } from "../../src/slack/client.js";
import { expireOldActions } from "../../src/actions/store.js";
import { formatHealthReport, healthChecks, runChecks, type Check } from "../../src/health/checks.js";

/** Bảng + cột mà tool đọc (spec §15). Đổi tool thì đổi danh sách này. */
const EXPECTED: Record<string, string[]> = {
  portal_account: ["id", "email", "name", "is_active", "agent_id", "position_id", "manager_id"],
  positions: ["id", "name", "kind"],
  roles: ["id", "name", "is_active"],
  user_roles: ["user_id", "role_id"],
  role_permissions: ["role_id", "permission_key"],
  permissions: ["key", "label", "group_label"],
  agent_members: ["agent_email", "cs_email", "is_assistant"],
  enrollment_option_sets: ["id", "program", "key"],
  enrollment_options: ["id", "set_id", "label", "position", "archived_at"],
  table_column: ["id", "scope", "key", "label", "type", "required", "position", "archived_at"],
  table_column_option: ["id", "column_id", "label", "position"],
  slack_bot_users: ["slack_email", "portal_account_id", "can_diagnose", "can_change_access", "can_edit_code", "can_approve"],
};

/**
 * Việc bảo trì hằng ngày viết thành Check (2026-11-26, Codex review): chạy chung với các
 * check sức khoẻ, bước nào lỗi chỉ bước đó báo, nên DB hỏng vẫn có báo cáo đủ.
 */
const MAINTENANCE: Check[] = [
  {
    name: "schema",
    run: async () => {
      const rows = await reader()<{ table_name: string; column_name: string }[]>`
        select table_name, column_name from information_schema.columns
        where table_schema = 'public' and table_name = any(${Object.keys(EXPECTED)})`;
      const have = new Set(rows.map((row) => `${row.table_name}.${row.column_name}`));
      const missing = Object.entries(EXPECTED).flatMap(([table, columns]) =>
        columns.filter((column) => !have.has(`${table}.${column}`)).map((column) => `${table}.${column}`),
      );
      if (missing.length === 0) return { detail: "ok" };
      return { detail: `portal schema đổi, bot không còn thấy: ${missing.join(", ")}`, warn: true };
    },
  },
  {
    name: "cleanup",
    run: async () => {
      await writer()`delete from slack_bot.events where status <> 'pending' and updated_at < now() - interval '7 days'`;
      return { detail: `expired ${await expireOldActions()} approval cards` };
    },
  },
];

/** Gửi Slack không qua env(): dùng khi env() ném lỗi vì thiếu biến. */
async function postWithoutEnv(text: string): Promise<boolean> {
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  const channel = process.env.OPS_CHANNEL_ID?.trim();
  if (!token || !channel) return false;
  return new WebClient(token).chat.postMessage({ channel, text }).then(() => true, () => false);
}

export async function GET(request: Request): Promise<Response> {
  // Đọc thẳng CRON_SECRET: thiếu biến khác thì env() ném lỗi, cron vẫn phải xác thực được để báo.
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return new Response("unauthorized", { status: 401 });
  }

  let e: Env;
  try {
    e = env();
  } catch (error) {
    // Thiếu biến bắt buộc thì mọi function của bot đều hỏng. Câu lỗi của env() chỉ nêu TÊN biến.
    const text = `Slack bot: ${error instanceof Error ? error.message : String(error)}. Bot đang không chạy được.`;
    console.error("[health]", text);
    return Response.json({ error: text, posted: await postWithoutEnv(text) }, { status: 500 });
  }

  // Phase 0 (2026-11-25): kiểm từng secret / kết nối và chạy bảo trì; log đủ để đọc bằng
  // `vercel logs -q health`; chỉ báo kênh ops khi có lỗi hoặc cảnh báo.
  const results = await runChecks([...healthChecks(), ...MAINTENANCE]);
  console.info("[health]", JSON.stringify(results));
  const report = formatHealthReport(results);
  const posted = report
    ? await slack().chat.postMessage({ channel: e.opsChannelId, text: report }).then(() => true, () => false)
    : false;
  // Có bước lỗi thì trả 500: nếu chính Slack hỏng, Vercel vẫn ghi cron này thất bại.
  return Response.json({ results, posted }, { status: results.some((result) => !result.ok) ? 500 : 200 });
}
```

- [x] **Step 8: Chạy toàn bộ test**

Run: `npm run typecheck && npm test`
Expected: tất cả PASS (gồm 3 test của `test/cron-daily.test.ts`).

- [x] **Step 9: Commit (chỉ khi Bảo đã cho phép)**

```bash
git add src/health api/cron/daily.ts test/cron-daily.test.ts
git commit -m "feat(health): daily check of every credential the bot uses, even when the database is down"
```

- [x] **Step 10: Checkpoint Phase 0 (cần Bảo)**

1. Bảo cho push → `git push origin main` (Vercel tự deploy project `eps-slack-bot`). Kiểm: `vercel ls eps-slack-bot --scope baovothuongs-projects` thấy deployment mới `Ready`.
2. Bảo: Vercel → project `eps-slack-bot` → Settings → Cron Jobs → `/api/cron/daily` → **Run**.
3. Đọc kết quả: `vercel logs --project eps-slack-bot --scope baovothuongs-projects --environment production --since <ISO 15 phút trước> -q 'health' --json`. Cron trả 500 khi có check lỗi (cố ý); check nào lỗi thì xem trong log `[health]` và tin ở `#bot_testing`.
4. Ghi vào cuối file plan này (mục "Kết quả Phase 0"): từng check ok/lỗi; `vercel_logs` keys (phải có `timestamp`, `message`, `level`, `requestPath`); `vercel_deployments` keys (phải có `state` hoặc `readyState`, `created`, `meta`); danh sách nguồn log Supabase; quyền + hạn token GitHub.
5. Xử lý lỗi trước khi sang Task 3: `supabase_logs` 401 → Bảo tạo Supabase PAT mới và thay `SUPABASE_PAT` trên Vercel; `github` lỗi/thiếu → Bảo tạo token đọc repo `agent-portal-vercel`; `vercel_*` 401/403 → Bảo tạo lại `VERCEL_TOKEN` cho team. Nếu khoá sự kiện khác giả định (ví dụ không có `timestamp`) thì sửa `toLogRow` ở Task 3 / `toDeploymentRow` ở Task 5 theo khoá thật trước khi viết code các task đó.

---

### Task 3: Tool `vercel_logs` (thay `vercel_errors`)

**Files:**
- Create: `src/tools/kql.ts`, `src/tools/kql.test.ts`
- Modify: `src/redact.ts`, `src/redact.test.ts`, `src/tools/log-tools.ts` (dòng 1–139: phần Vercel cũ), `src/tools/log-tools.test.ts`, `src/agent/run.test.ts:16`, `README.md:9`

**Interfaces:**
- Consumes: `queryVercelEvents`, `VercelEvent`, `EventSource` (Task 1); `stripQuery` (`src/redact.ts`).
- Produces:
  - `redactLog(text: string, maxLength?: number): string`
  - `redactLogValue(value: unknown, maxLength?: number, depth?: number): unknown` (che đệ quy object/mảng, dùng ở Task 5, 6)
  - `checkKql(query: string, source: EventSource): string | null`
  - `NOISE: RegExp`, `VERCEL_HISTORY_MINUTES: number`
  - `type Window = { start: Date; end: Date; clamped: boolean }`
  - `resolveWindow(input: { since_minutes?: number; start?: string; end?: string }, now: Date, historyMinutes: number): Window | { error: string }`
  - `type LogRow`, `toLogRow(event: VercelEvent): LogRow | null`
  - `type LogGroup`, `groupLogRows(rows: LogRow[]): LogGroup[]`
  - `userFilter(query?: string, pathPrefix?: string): string | undefined`
  - `windowInput` (khối zod `since_minutes`/`start`/`end` dùng chung cho Task 4, 6)
  - tool `vercelLogs` (tên `vercel_logs`); `logTools` = `[vercelLogs, supabaseErrors]`

- [x] **Step 1: Test `redactLog`**

Thêm vào cuối `src/redact.test.ts` (và sửa dòng import thành `import { redact, redactLog, redactLogValue, stripQuery } from "./redact.js";`):
```ts
describe("redactLog", () => {
  it("keeps Postgres object names and SQLSTATE codes, hides every other quoted value", () => {
    expect(redactLog('duplicate key value violates unique constraint "enrollment_records_pkey"')).toBe(
      'duplicate key value violates unique constraint "enrollment_records_pkey"',
    );
    expect(redactLog('column "agent_email" of relation "tasks" violates "Ready to sign up"')).toBe(
      'column "agent_email" of relation "tasks" violates [redacted-value]',
    );
    // Tên khách một từ, kể cả trông như tên cột, vẫn bị che (Codex review 26/11).
    expect(redactLog(`select * from tasks where name = 'Nguyen' and stage = "An"`)).toBe(
      "select * from tasks where name = [redacted-value] and stage = [redacted-value]",
    );
    expect(redactLog(`{ code: '23505', message: 'x' }`)).toBe("{ code: '23505', message: [redacted-value] }");
    expect(redactLog(`[ai-chat] request:\n{"question":"Nguyen"}`)).toBe("[ai-chat] request:\n{[redacted-value]:[redacted-value]}");
  });

  it("hides values outside quotes: key details, failing rows, query strings, PostgREST filters", () => {
    expect(redactLog("DETAIL: Key (name, dob)=(Nguyen, 1990-01-01) already exists.")).toBe(
      "DETAIL: Key (name, dob)=([redacted-value]) already exists.",
    );
    expect(redactLog("Failing row contains (5, Nguyen, 555-123-4567).")).toBe("Failing row contains ([redacted-row])");
    expect(redactLog("GET /rest/v1/tasks?program=eq.aca&select=id,stage&name=ilike.*Nguyen*&or=(email.eq.x)")).toBe(
      "GET /rest/v1/tasks?program=eq.aca&select=id,stage&name=ilike.…&or=…",
    );
    expect(redactLog("program=eq.aca&name=ilike.*Nguyen*")).toBe("program=eq.aca&name=ilike.…");
    expect(redactLog("https://eps-portal.vercel.app/tasks?q=Nguyen")).toBe("https://eps-portal.vercel.app/tasks?q=…");
    expect(redactLog("filter failed: or=(name.ilike.*Nguyen*,phone.like.555*)")).toBe("filter failed: or=(name.ilike.…,phone.like.…)");
  });

  it("hides emails (also %40 in paths), SSNs, phone numbers and tokens, and caps at 500", () => {
    expect(redactLog("/api/tasks/7/assignees/nguyen%40company.com and nguyen@company.com")).toBe(
      "/api/tasks/7/assignees/[redacted-email] and [redacted-email]",
    );
    expect(redactLog("call (555) 123-4567 or 555-123-4567, ssn 123-45-6789")).toBe(
      "call [redacted-phone] or [redacted-phone], ssn [redacted-ssn]",
    );
    expect(redactLog("[perf:tasks-list] status=200 db=45.0ms route_total=1234567.5ms at 2026-11-25T10:00:01.000Z")).toBe(
      "[perf:tasks-list] status=200 db=45.0ms route_total=1234567.5ms at 2026-11-25T10:00:01.000Z",
    );
    expect(redactLog("Bearer abc")).toBe("Bearer [redacted]");
    expect(redactLog("a".repeat(800))).toHaveLength(500);
  });
});

describe("redactLogValue", () => {
  it("scrubs strings at any depth whatever the key is called", () => {
    expect(
      redactLogValue({ q: "name=ilike.*Nguyen*", n: 5, when: new Date(0), deep: [{ sql: "where name = 'Nguyen'" }] }),
    ).toEqual({ q: "name=ilike.…", n: 5, when: "1970-01-01T00:00:00.000Z", deep: [{ sql: "where name = [redacted-value]" }] });
  });
});
```

- [x] **Step 2: Test `checkKql`**

`src/tools/kql.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { checkKql } from "./kql.js";

describe("checkKql", () => {
  it("accepts fields of the source, comparisons and bare words", () => {
    expect(checkKql("level:error AND requestPath:/api/enrollment* timeout", "runtime")).toBeNull();
    expect(checkKql("httpStatus >= 500 AND requestMethod:POST", "requests")).toBeNull();
    expect(checkKql('"Error: stage not found"', "runtime")).toBeNull();
  });

  it("refuses unknown fields, environment, unclosed quotes and long queries", () => {
    expect(checkKql("httpStatus >= 500", "runtime")).toMatch(/Field "httpStatus" cannot be used for runtime logs/);
    expect(checkKql("environment:preview", "requests")).toMatch(/Field "environment"/);
    expect(checkKql('"oops', "runtime")).toBe("A double quote is not closed.");
    expect(checkKql("a".repeat(301), "runtime")).toMatch(/longer than 300/);
  });
});
```

- [x] **Step 3: Viết lại test của `log-tools` (phần Vercel)**

Thay toàn bộ `src/tools/log-tools.test.ts` bằng (khối `supabaseLogSql` cũ giữ lại tới Task 6):
```ts
import { describe, expect, it, vi } from "vitest";

vi.mock("../env.js", () => ({
  env: () => ({ supabaseProjectRef: "ref_x", supabasePat: "pat", vercelToken: "tok", vercelTeamId: "team_x", vercelPortalProjectId: "prj_x" }),
}));
vi.mock("./vercel-api.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./vercel-api.js")>()),
  queryVercelEvents: vi.fn(),
}));

const api = await import("./vercel-api.js");
const { groupLogRows, resolveWindow, supabaseLogSql, toLogRow, userFilter, vercelLogs } = await import("./log-tools.js");

const ID_A = "5f0c7a52-9a1b-4c3d-8e9f-0a1b2c3d4e5f";
const ID_B = "0a0c7a52-9a1b-4c3d-8e9f-0a1b2c3d4e5f";

describe("resolveWindow", () => {
  const now = new Date("2026-11-25T12:00:00.000Z");

  it("defaults to the last hour", () => {
    expect(resolveWindow({}, now, 1435)).toEqual({ start: new Date("2026-11-25T11:00:00.000Z"), end: now, clamped: false });
  });

  it("clamps to the history and caps the end at now", () => {
    expect(resolveWindow({ start: "2026-11-20T00:00:00Z", end: "2026-11-26T00:00:00Z" }, now, 1435)).toEqual({
      start: new Date(now.getTime() - 1435 * 60_000), end: now, clamped: true,
    });
  });

  it("refuses a window entirely before the history", () => {
    expect(resolveWindow({ start: "2026-11-01T00:00:00Z", end: "2026-11-02T00:00:00Z" }, now, 1435)).toEqual({
      error: "The window is empty or older than the log history.",
    });
  });
});

describe("toLogRow", () => {
  it("maps string or number timestamps and skips events without one", () => {
    expect(toLogRow({ timestamp: 1_000, level: "error", message: "boom", requestPath: "/api/x?y=1", requestId: "r1" })).toEqual({
      time: "1970-01-01T00:00:01.000Z", level: "error", method: null, route: "/api/x", status: null, message: "boom", requestId: "r1",
    });
    expect(toLogRow({ timestamp: "2026-11-25T10:00:00.000Z", httpStatus: 503, requestMethod: "GET", requestPath: "/api/tasks" })).toMatchObject({
      time: "2026-11-25T10:00:00.000Z", status: 503, method: "GET", route: "/api/tasks",
    });
    expect(toLogRow({ httpStatus: 500 })).toBeNull();
  });
});

describe("groupLogRows", () => {
  it("merges rows that differ only by ids and numbers, most frequent first", () => {
    const row = (time: string, id: string, message: string) => ({
      time, level: "error", method: "GET", route: `/api/enrollment/${id}`, status: 500, message, requestId: `req-${time}`,
    });
    const groups = groupLogRows([
      row("2026-11-25T10:00:02.000Z", ID_A, `missing stage for ${ID_A} after 3 tries`),
      row("2026-11-25T10:00:01.000Z", ID_B, `missing stage for ${ID_B} after 4 tries`),
      { ...row("2026-11-25T10:00:03.000Z", ID_A, "other"), route: "/api/tasks" },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      count: 2, first: "2026-11-25T10:00:01.000Z", last: "2026-11-25T10:00:02.000Z",
      route: `/api/enrollment/${ID_A}`, request_ids: ["req-2026-11-25T10:00:02.000Z", "req-2026-11-25T10:00:01.000Z"],
    });
    expect(groups[1]).toMatchObject({ count: 1, route: "/api/tasks" });
  });
});

describe("userFilter", () => {
  it("joins the query and the path prefix", () => {
    expect(userFilter("level:error", "/api/enrollment")).toBe("(level:error) AND (requestPath:/api/enrollment*)");
    expect(userFilter(undefined, "/api/x")).toBe("(requestPath:/api/x*)");
    expect(userFilter("  ", undefined)).toBeUndefined();
  });
});

describe("vercel_logs", () => {
  it("passes the filter through and returns grouped, redacted rows", async () => {
    vi.mocked(api.queryVercelEvents).mockResolvedValueOnce({
      events: [
        { timestamp: "2026-11-25T10:00:01.000Z", level: "error", message: `Stage "x y" missing for ${ID_A}`, requestPath: `/api/enrollment/${ID_A}?a=1`, requestId: "r1" },
        { timestamp: "2026-11-25T10:00:02.000Z", level: "error", message: `Stage "x y" missing for ${ID_B}`, requestPath: `/api/enrollment/${ID_B}`, requestId: "r2" },
      ],
      hasMore: false,
    });
    const out = JSON.parse((await vercelLogs.run({ source: "runtime", query: "level:error", path_prefix: "/api/enrollment", limit: 50 })) as string);
    expect(vi.mocked(api.queryVercelEvents).mock.calls[0]![0]).toMatchObject({
      source: "runtime", filter: "(level:error) AND (requestPath:/api/enrollment*)", want: 50, maxPages: 5,
    });
    expect(out.events).toBe(2);
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0]).toMatchObject({ count: 2, message: `Stage [redacted-value] missing for ${ID_A}` });
  });

  it("refuses a bad query before calling Vercel", async () => {
    const calls = vi.mocked(api.queryVercelEvents).mock.calls.length;
    const out = JSON.parse((await vercelLogs.run({ source: "runtime", query: "httpStatus >= 500", limit: 10 })) as string);
    expect(out.error).toMatch(/Field "httpStatus"/);
    expect(vi.mocked(api.queryVercelEvents).mock.calls.length).toBe(calls);
  });

  it("never returns customer values in its final output", async () => {
    vi.mocked(api.queryVercelEvents).mockResolvedValueOnce({
      events: [
        {
          timestamp: 1, level: "error", message: "PostgresError: select id from tasks where name = 'Nguyen'",
          requestPath: "/api/tasks/7/assignees/nguyen%40company.com", requestId: "r1",
        },
        { timestamp: 2, level: "info", message: `[ai-chat] request:\n{"question":"Nguyen"}`, requestPath: "/api/ai/dashboard-chat", requestId: "r2" },
      ],
      hasMore: false,
    });
    const out = (await vercelLogs.run({ source: "runtime", limit: 10 })) as string;
    expect(out).not.toMatch(/nguyen/i);
    expect(out).toContain("/api/tasks/7/assignees/[redacted-email]");
  });
});

describe("supabaseLogSql", () => {
  it("never selects * and always limits", () => {
    for (const source of ["postgres", "api"] as const) {
      const sql = supabaseLogSql(source);
      expect(sql).not.toMatch(/select \*/i);
      expect(sql).toMatch(/limit 50/i);
    }
  });
});
```

- [x] **Step 4: Chạy test, phải fail**

Run: `npx vitest run src/redact.test.ts src/tools/kql.test.ts src/tools/log-tools.test.ts`
Expected: FAIL (`redactLog` / `./kql.js` / `vercelLogs` chưa có).

- [x] **Step 5: Viết `redactLog`**

> **[codex review · P0]** `IDENTIFIER` giữ nguyên cả giá trị khách một từ như `'Nguyen'`, `"An"`, và `redactLog` không che tên/ID nằm ngoài dấu nháy. Hàm này được dùng cho `vercel_logs`, `db_health` và `supabase_logs`; một lỗi SQL có `where name = 'Nguyen'` sẽ đi thẳng vào tool result rồi có thể lên Slack, trái luật không đăng PII trong spec §6.2. Cần che giá trị theo ngữ cảnh SQL/log và kiểm cả URL/path, thay vì coi mọi chuỗi giống tên cột là an toàn. Thêm test tên một từ, literal SQL và path chứa dữ liệu khách trên **kết quả tool cuối cùng**.

> **[claude · 26/11]** Đúng, và có trường hợp thật: portal ghi nguyên payload chat AI ra log (`console.log` ở `agent-portal/src/app/api/ai/dashboard-chat/route.ts:55`, JSON nên giá trị nằm trong ngoặc kép), nên `"Nguyen"` sẽ lọt qua `IDENTIFIER`. Thêm 2 đường lọt khác: `DETAIL: Key (name)=(Nguyen)` (ngoài ngoặc) và route `/api/tasks/[id]/assignees/[email]` (email dạng `%40`). Đã sửa: bỏ `IDENTIFIER`, giờ mặc định che MỌI chuỗi trong ngoặc. Chỉ giữ tên đối tượng Postgres đứng ngay sau từ khoá (`column "x"`, `relation "y"`, `constraint "z"`…, không gồm `user`) và mã SQLSTATE (`code: '23505'`). Che thêm theo hình dạng giá trị: `Key (…)=(…)`, `Failing row contains`, query string và bộ lọc PostgREST, email kể cả `%40`, SSN, số điện thoại. Route cũng đi qua `redactLog`. Thêm `redactLogValue` che đệ quy (dùng cho `db_health`, `supabase_logs`). Test trên kết quả tool cuối cùng ở Task 3 Step 3, Task 5 Step 1, Task 6 Step 1. Giới hạn còn lại: chữ tự do không ngoặc (ví dụ `console.log("…", tênKhách)`) thì regex không bắt được. Grep 142 lệnh `console.*` của portal ngày 26/11 không thấy chỗ nào như vậy (chỉ in id, trừ payload chat AI ở trên). Lớp chặn ở câu trả lời Slack vẫn là Phase 1b.

> **[codex review · P0 · 26/11, sau Task 1–8]** Vẫn còn đường lộ PII trước Phase 1b. Đã chạy trực tiếp `redactLog("Customer Nguyen could not be loaded")` → giữ nguyên, `redactLog("/api/enrollment/Nguyen")` → giữ nguyên; `redactLogValue({ event_message: "Customer Nguyen could not be loaded" })` cũng giữ nguyên. `vercel_logs`/`supabase_logs` đưa các chuỗi này cho model, còn `reply()` chưa có bộ chặn đầu ra. Grep các lệnh `console` hiện tại không chứng minh được mọi giá trị log từ DB, Supabase và các lỗi tương lai đều an toàn. Trước khi deploy Phase 1a, cần allowlist trường/khuôn dạng log được trả hoặc thêm chặn PII ở biên Slack; test bằng chuỗi tự do và path chứa tên khách trên kết quả tool **và câu trả lời**.

> **[codex fix · 26/11]** Đã thêm biên output riêng cho tool log trong worktree `eps-slack-bot-oncall`: `safe-log.ts` chỉ trả loại lỗi kỹ thuật từ danh sách cố định, che SQL/chuỗi tự do, che đệ quy giá trị Supabase và dùng snapshot 131 route portal để thay đoạn động bằng `[redacted-segment]`. Áp dụng cho Vercel, Supabase, `db_health`, API error và message deployment; `route_performance` chỉ nhận label/metric portal đã biết. Test tái hiện `Customer Nguyen...` và `/api/enrollment/Nguyen` trên kết quả tool cuối cùng; `npm run typecheck` và `npm test` pass (138 test). Đổi lại, bot không còn thấy nguyên văn message log/SQL; muốn chẩn đoán sâu bằng nội dung thô cần thiết kế luồng riêng có chặn PII ở biên Slack.

> **[claude · 26/11]** Đúng: `redactLog` không chặn chữ tự do không có ngoặc (tao có ghi rủi ro này nhưng để tới Phase 1b), mà luật của Bảo là KHÔNG BAO GIỜ đăng PII. Giữ biên `safe-log.ts` của Codex, nguyên văn, ở commit riêng 7850f09 (138 test). Đối chiếu log thật và code portal đang chạy (vercel/main 6ea85a4) thấy 3 lỗ chức năng, đã sửa ở 9cbbd6f (143 test): (1) `PERF_METRICS` thiếu 17 tên metric portal đang dùng, 12 tên có trong dòng perf thật nên bị rơi khỏi `slowest_parts`, giờ là đủ 53 tên, README có lệnh lấy lại; (2) `db_health` che mất `idle in transaction`, `LWLock`, `-` và tên role; (3) timestamp micro giây / dạng `YYYY-MM-DD hh:mm:ss` bị che. Thêm: commit message chỉ còn loại commit (`fix(import)`), vì nhãn lỗi kiểu `kind=timeout` dễ làm model hiểu sai; route rỗng không còn hiện `[redacted-path]`; mô tả `supabase_logs` nói alias nào giữ giá trị. Giữ nguyên việc che SQL text và `REST_TABLES`: không mở `/rest/v1/<tên>` theo hình dạng vì path đó ai gọi cũng được, thành đường prompt injection. Snapshot 131 route khớp đúng portal đang chạy. Đổi lại bot không đọc được nguyên văn log/SQL; muốn đọc thì làm ở Phase 1b cùng chặn PII ở biên Slack. Đã đẩy lên main, deploy Ready 20:04 26/11.

Thêm vào cuối `src/redact.ts`:
```ts
/** Tham số query không bao giờ chứa dữ liệu khách: giữ nguyên giá trị. */
const SAFE_PARAMS = new Set(["select", "order", "limit", "offset", "program", "on_conflict", "columns"]);
const PGRST_OPS = "eq|neq|gt|gte|lt|lte|like|ilike|match|imatch|in|is|isdistinct|fts|plfts|phfts|wfts|cs|cd|ov|sl|sr|nxr|nxl|adj";
const OPERATOR = new RegExp(`^(?:not\\.)?(?:${PGRST_OPS})\\.`);
const FILTER_VALUE = `(?:\\([^)]*\\)|[^&\\s"',)]*)`;
/** Bộ lọc PostgREST nằm giữa câu: name=ilike.x */
const PARAM_FILTER = new RegExp(`\\b([A-Za-z_][\\w.]*)=((?:not\\.)?(?:${PGRST_OPS})\\.)${FILTER_VALUE}`, "g");
/** Bộ lọc trong nhóm or/and: or=(name.ilike.x,phone.like.y) */
const GROUP_FILTER = new RegExp(`\\b([A-Za-z_]\\w*)\\.((?:not\\.)?(?:${PGRST_OPS})\\.)${FILTER_VALUE}`, "g");
/** Từ khoá Postgres đứng trước tên đối tượng: column "x". Không có "user": log app có thể viết user "tên người". */
const OBJECT_BEFORE = /\b(?:relation|column|constraint|table|index|function|type|schema|role|sequence|trigger|policy|view|extension|database|operator)\s+$/i;
const OBJECT_NAME = /^[A-Za-z_][A-Za-z0-9_.]{0,62}$/;
const EMAIL = /\b[A-Z0-9._%+-]+(?:@|%40)[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const SSN = /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/g;
const PHONE = /(?<![\d.])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\d.])/g;

/** name=ilike.*Nguyen* → name=ilike.… ; q=Nguyen → q=… ; select=id,stage giữ nguyên. */
function maskQuery(query: string): string {
  return query
    .split("&")
    .map((pair) => {
      const [name = "", value = ""] = pair.split(/=(.*)/s);
      if (!value || SAFE_PARAMS.has(name)) return pair;
      return `${name}=${OPERATOR.exec(value)?.[0] ?? ""}…`;
    })
    .join("&");
}

/**
 * Che log trước khi đưa cho Claude (2026-11-25; viết lại 26/11 theo Codex review). Mặc định
 * che MỌI chuỗi trong ngoặc; chỉ giữ tên đối tượng Postgres đứng sau từ khoá (column "x")
 * và mã SQLSTATE (code: '23505'). Ngoài ngoặc: che Key (…)=(…), Failing row, query string,
 * bộ lọc PostgREST, email (kể cả %40), SSN, số điện thoại. Chữ tự do không ngoặc thì không
 * bắt được: lớp chặn ở câu trả lời Slack là Phase 1b. Mặc định cắt 500 ký tự.
 */
export function redactLog(text: string, maxLength = 500): string {
  // Cả chuỗi là một query string (request.search của edge_logs): program=eq.aca&name=ilike.x
  const whole = /^[\w.]+=\S*$/.test(text) ? maskQuery(text) : text;
  return whole
    .replace(/\?([^\s"'#]+)/g, (_match: string, query: string) => `?${maskQuery(query)}`)
    .replace(PARAM_FILTER, (match: string, name: string, op: string) => (SAFE_PARAMS.has(name) ? match : `${name}=${op}…`))
    .replace(GROUP_FILTER, (_match: string, name: string, op: string) => `${name}.${op}…`)
    .replace(/\bKey \(([^)]*)\)=\([^)]*\)/g, "Key ($1)=([redacted-value])")
    .replace(/\bFailing row contains \(.*$/gm, "Failing row contains ([redacted-row])")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:eyJ[A-Za-z0-9_-]+\.){2}[A-Za-z0-9_-]+\b/g, "[redacted-token]")
    .replace(EMAIL, "[redacted-email]")
    .replace(SSN, "[redacted-ssn]")
    .replace(PHONE, "[redacted-phone]")
    .replace(/(['"])((?:(?!\1).)*)\1/g, (match: string, _quote: string, inner: string, offset: number, all: string) => {
      const before = all.slice(Math.max(0, offset - 24), offset);
      if (OBJECT_BEFORE.test(before) && OBJECT_NAME.test(inner)) return match;
      if (/\bcode:\s*$/.test(before) && /^[0-9A-Z]{5}$/.test(inner)) return match;
      return "[redacted-value]";
    })
    .slice(0, maxLength);
}

/** Che đệ quy mọi chuỗi trong kết quả (object, mảng lồng nhau), không dựa vào tên cột hay alias. */
export function redactLogValue(value: unknown, maxLength = 300, depth = 0): unknown {
  if (typeof value === "string") return redactLog(value, maxLength);
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value !== "object") return value;
  if (depth >= 6) return "[nested]";
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactLogValue(item, maxLength, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactLogValue(item, maxLength, depth + 1)]));
}
```

- [x] **Step 6: Viết `checkKql`**

`src/tools/kql.ts`:
```ts
import type { EventSource } from "./vercel-api.js";

/**
 * Kiểm chuỗi truy vấn kiểu `vercel logs -q` trước khi gửi (2026-11-25). Chữ trần
 * tìm trong message. Trường cho phép lấy từ `vercel logs --help` (CLI 64.5).
 * `environment` bị khoá ở production nên không cho đặt.
 */
const FIELDS: Record<EventSource, ReadonlySet<string>> = {
  runtime: new Set(["level", "source", "requestPath", "requestMethod", "deploymentId", "requestId", "stream", "service", "region", "domain"]),
  requests: new Set(["requestPath", "requestMethod", "httpStatus", "route", "cacheResult", "deploymentId", "requestId", "requestHostname", "edgeNetworkRegion"]),
};

export function checkKql(query: string, source: EventSource): string | null {
  if (query.length > 300) return "The query is longer than 300 characters.";
  if (/[\r\n\t]/.test(query)) return "Write the query on one line.";
  if ((query.match(/"/g) ?? []).length % 2 === 1) return "A double quote is not closed.";
  const unquoted = query.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  for (const match of unquoted.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*(?::|>=|<=|!=|>|<)/g)) {
    const field = match[1]!;
    if (!FIELDS[source].has(field)) {
      return `Field "${field}" cannot be used for ${source} logs. Fields: ${[...FIELDS[source]].join(", ")}. Bare words search the message; quote a phrase that has a colon.`;
    }
  }
  return null;
}
```

- [x] **Step 7: Thay phần Vercel cũ trong `log-tools.ts`**

Trong `src/tools/log-tools.ts`, xoá dòng 1 tới hết khối `export const vercelErrors = betaZodTool({ … });` (dòng 1–139: `VercelLogLine`, `LogRow`, `Kind`, `NOISE`, `summarizeVercelLines`, `OBSERVABILITY_URL`, `QUERY_REASON`, `observabilityQuery`, `toVercelLine`, `fetchVercelLines`, `vercelErrors`) và thay bằng:
```ts
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { env } from "../env.js";
import { redact, redactLog, stripQuery } from "../redact.js";
import { checkKql } from "./kql.js";
import { queryVercelEvents, type VercelEvent } from "./vercel-api.js";

const json = (value: unknown) => JSON.stringify(value);

/** Nhiễu vô hại: ~95% dòng "error" là cảnh báo url.parse của web-push 3.6.7 (đo 17/10/2026). */
export const NOISE = /DEP0169|url\.parse\(\)/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Log Vercel còn ~1 ngày (Pro không Plus); lùi 5 phút vì CLI từ chối đúng 1 ngày (kiểm 22/11). */
export const VERCEL_HISTORY_MINUTES = 23 * 60 + 55;

export type Window = { start: Date; end: Date; clamped: boolean };

/** Khung giờ của một lần đọc log: mặc định 60 phút gần nhất, kẹp trong lịch sử còn giữ. */
export function resolveWindow(
  input: { since_minutes?: number; start?: string; end?: string },
  now: Date,
  historyMinutes: number,
): Window | { error: string } {
  const end = input.end ? new Date(input.end) : now;
  const start = input.start ? new Date(input.start) : new Date(end.getTime() - (input.since_minutes ?? 60) * 60_000);
  const oldest = new Date(now.getTime() - historyMinutes * 60_000);
  const clamped = start < oldest;
  const realStart = clamped ? oldest : start;
  const realEnd = end > now ? now : end;
  if (realStart >= realEnd) return { error: "The window is empty or older than the log history." };
  return { start: realStart, end: realEnd, clamped };
}

export type LogRow = {
  time: string;
  level: string | null;
  method: string | null;
  route: string;
  status: number | null;
  message: string;
  requestId: string | null;
};

export function toLogRow(event: VercelEvent): LogRow | null {
  const raw = event.timestamp;
  const time = typeof raw === "number" ? raw : typeof raw === "string" ? Date.parse(raw) : NaN;
  if (!Number.isFinite(time)) return null;
  const text = (key: string) => (typeof event[key] === "string" ? (event[key] as string) : null);
  return {
    time: new Date(time).toISOString(),
    level: text("level"),
    method: text("requestMethod"),
    route: redactLog(stripQuery(text("requestPath") ?? ""), 300),
    status: typeof event.httpStatus === "number" ? event.httpStatus : null,
    message: redactLog(text("message") ?? ""),
    requestId: text("requestId"),
  };
}

export type LogGroup = {
  count: number;
  first: string;
  last: string;
  level: string | null;
  method: string | null;
  route: string;
  status: number | null;
  message: string;
  request_ids: string[];
};

const pattern = (text: string) => text.replace(UUID, "<id>").replace(/\d+/g, "<n>");

/** Gộp các dòng chỉ khác nhau ở id / con số, để Claude đọc ít token hơn. Nhiều nhất lên đầu. */
export function groupLogRows(rows: LogRow[]): LogGroup[] {
  const groups = new Map<string, LogGroup>();
  for (const row of rows) {
    const key = [row.level, row.method, pattern(row.route), row.status, pattern(row.message)].join("|");
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        count: 1, first: row.time, last: row.time, level: row.level, method: row.method, route: row.route,
        status: row.status, message: row.message, request_ids: row.requestId ? [row.requestId] : [],
      });
      continue;
    }
    group.count += 1;
    if (row.time < group.first) group.first = row.time;
    if (row.time > group.last) group.last = row.time;
    if (row.requestId && group.request_ids.length < 3) group.request_ids.push(row.requestId);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
}

/** Ghép truy vấn + tiền tố đường dẫn thành phần bộ lọc của người dùng. */
export function userFilter(query?: string, pathPrefix?: string): string | undefined {
  const clauses = [query?.trim(), pathPrefix ? `requestPath:${pathPrefix}*` : undefined].filter(
    (clause): clause is string => Boolean(clause),
  );
  return clauses.length ? clauses.map((clause) => `(${clause})`).join(" AND ") : undefined;
}

// zod 4: z.iso.datetime; offset: true nhận cả giờ có múi (+07:00), new Date() đổi về UTC.
export const windowInput = {
  since_minutes: z.number().int().min(1).max(1440).optional().describe("Look back this many minutes from `end` (default 60)."),
  start: z.iso.datetime({ offset: true }).optional().describe("Start time, ISO 8601: 2026-11-25T19:00:00Z (UTC) or 2026-11-26T02:00:00+07:00"),
  end: z.iso.datetime({ offset: true }).optional().describe("End time, same format (default now)"),
};

export const vercelLogs = betaZodTool({
  name: "vercel_logs",
  description: [
    "Production logs of the portal on Vercel, kept about 1 day. Times are UTC.",
    "source=runtime: what the server code logged (errors, warnings, [perf:…] timing lines). Fields: level (error, warning, info, fatal), source, requestPath, requestMethod, deploymentId, requestId, stream, service, region, domain.",
    "source=requests: every HTTP request with its status. Fields: requestPath, requestMethod, httpStatus, route, cacheResult, deploymentId, requestId, requestHostname, edgeNetworkRegion.",
    "query uses the `vercel logs -q` syntax: field:value, comparisons (httpStatus >= 500), AND, NOT, * wildcards (requestPath:/api/enrollment*), and bare words that search the message. Quote a phrase that has a colon. OR between two values returns nothing: make two calls instead.",
    "Results are grouped: rows with the same route, status and message (ids and numbers ignored) become one group with a count. Use a requestId from requests to find the runtime lines of that request.",
  ].join(" "),
  inputSchema: z.object({
    source: z.enum(["runtime", "requests"]),
    query: z.string().max(300).optional(),
    path_prefix: z.string().max(100).regex(/^\/[A-Za-z0-9/_.-]*$/).optional(),
    ...windowInput,
    limit: z.number().int().min(1).max(200).default(100),
  }),
  run: async (input) => {
    const window = resolveWindow(input, new Date(), VERCEL_HISTORY_MINUTES);
    if ("error" in window) return json({ error: window.error });
    const problem = input.query ? checkKql(input.query, input.source) : null;
    if (problem) return json({ error: problem });
    const { events, hasMore } = await queryVercelEvents({
      source: input.source,
      start: window.start,
      end: window.end,
      filter: userFilter(input.query, input.path_prefix),
      want: input.limit,
      maxPages: input.source === "runtime" ? 5 : 2,
      reason: "eps-slack-bot/vercel-logs",
      keep: (event) => !(typeof event.message === "string" && NOISE.test(event.message)),
    });
    const rows = events.map(toLogRow).filter((row): row is LogRow => row !== null);
    return json({
      window: { start: window.start.toISOString(), end: window.end.toISOString(), clamped_to_history: window.clamped },
      events: rows.length,
      more_available: hasMore,
      groups: groupLogRows(rows),
    });
  },
});
```
Giữ nguyên khối `supabaseLogSql` + `supabaseErrors` phía dưới (Task 6 sẽ thay). Đổi dòng cuối file thành:
```ts
export const logTools = [vercelLogs, supabaseErrors];
```

- [x] **Step 8: Sửa test toolsFor và README**

`src/agent/run.test.ts` dòng 16: đổi `"vercel_errors"` thành `"vercel_logs"`.

`README.md` dòng 9: thay câu đầu "The `vercel_errors` tool reads history through…" thành "The `vercel_logs` and `route_performance` tools read history through…" (phần còn lại của câu giữ nguyên).

- [x] **Step 9: Chạy test, phải pass**

Run: `npm run typecheck && npm test`
Expected: tất cả PASS.

- [x] **Step 10: Commit (chỉ khi Bảo đã cho phép)**

```bash
git add src/redact.ts src/redact.test.ts src/tools/kql.ts src/tools/kql.test.ts src/tools/log-tools.ts src/tools/log-tools.test.ts src/agent/run.test.ts README.md
git commit -m "feat(logs): vercel_logs searches any production log by query, route and time"
```

---

### Task 4: Tool `route_performance`

**Files:**
- Create: `src/tools/perf.ts`, `src/tools/perf.test.ts`
- Modify: `src/tools/log-tools.ts`

**Interfaces:**
- Consumes: `queryVercelEvents` (Task 1); `resolveWindow`, `userFilter`, `windowInput`, `VERCEL_HISTORY_MINUTES` (Task 3).
- Produces:
  - `type PerfSample = { label: string; status: number; metrics: Record<string, number> }`
  - `parsePerfLine(message: string): PerfSample | null`
  - `percentile(sorted: number[], q: number): number`
  - `type PerfRow = { label; count; errors; p50_ms; p95_ms; max_ms; slowest_parts: { name: string; p95_ms: number }[] }`
  - `summarizePerf(samples: PerfSample[]): PerfRow[]`
  - `PERF_FILTER: string`, tool `routePerformance` (tên `route_performance`); `logTools` = `[vercelLogs, routePerformance, supabaseErrors]`

Định dạng dòng log (portal `src/lib/server-timing.ts`, `RouteTiming.log`): `[perf:<label>] status=<n> <metric>=<x.x>ms …`, label như `tasks-list`, tên metric khớp `/^[a-zA-Z][a-zA-Z0-9_-]*$/`, luôn có `route_total`. Chỉ ghi khi portal bật `ROUTE_PERF_LOGS=1`.

- [x] **Step 1: Viết test**

`src/tools/perf.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { parsePerfLine, percentile, summarizePerf } from "./perf.js";

describe("parsePerfLine", () => {
  it("reads the label, status and every metric", () => {
    expect(parsePerfLine("[perf:tasks-list] status=200 auth=12.3ms db=45.0ms route_total=60.1ms")).toEqual({
      label: "tasks-list", status: 200, metrics: { auth: 12.3, db: 45, route_total: 60.1 },
    });
  });

  it("ignores other lines", () => {
    expect(parsePerfLine("RBAC lookup failed")).toBeNull();
  });
});

describe("percentile", () => {
  it("uses the nearest rank", () => {
    expect(percentile([10, 20, 30, 40, 1000], 0.5)).toBe(30);
    expect(percentile([10, 20, 30, 40, 1000], 0.95)).toBe(1000);
    expect(percentile([], 0.5)).toBe(0);
  });
});

describe("summarizePerf", () => {
  it("computes percentiles per label and ranks the slowest parts", () => {
    const samples = [10, 20, 30, 40, 1000].map((total, i) => ({
      label: "tasks-list", status: i === 4 ? 500 : 200, metrics: { route_total: total, db: total / 2, auth: 1 },
    }));
    expect(summarizePerf([...samples, { label: "task-detail", status: 200, metrics: { route_total: 5 } }])).toEqual([
      { label: "tasks-list", count: 5, errors: 1, p50_ms: 30, p95_ms: 1000, max_ms: 1000, slowest_parts: [{ name: "db", p95_ms: 500 }, { name: "auth", p95_ms: 1 }] },
      { label: "task-detail", count: 1, errors: 0, p50_ms: 5, p95_ms: 5, max_ms: 5, slowest_parts: [] },
    ]);
  });
});
```

- [x] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/tools/perf.test.ts`
Expected: FAIL, `Failed to load url ./perf.js`.

- [x] **Step 3: Viết `perf.ts`**

`src/tools/perf.ts`:
```ts
/**
 * Đọc dòng thời gian chạy route của portal (2026-11-25). Portal ghi
 * `[perf:<label>] status=<n> <metric>=<x.x>ms …` khi bật ROUTE_PERF_LOGS=1
 * (src/lib/server-timing.ts, RouteTiming.log); luôn có metric `route_total`.
 */
export type PerfSample = { label: string; status: number; metrics: Record<string, number> };

const PERF_LINE = /\[perf:([^\]\s]+)\] status=(\d{3})((?:\s+[A-Za-z][A-Za-z0-9_-]*=\d+(?:\.\d+)?ms)*)/;

export function parsePerfLine(message: string): PerfSample | null {
  const match = PERF_LINE.exec(message);
  if (!match) return null;
  const metrics: Record<string, number> = {};
  for (const part of match[3]!.trim().split(/\s+/).filter(Boolean)) {
    const [name, value] = part.split("=") as [string, string];
    metrics[name] = Number(value.replace(/ms$/, ""));
  }
  return { label: match[1]!, status: Number(match[2]), metrics };
}

/** Nearest-rank trên mảng đã sắp xếp tăng dần. */
export function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
}

export type PerfRow = {
  label: string;
  count: number;
  errors: number;
  p50_ms: number;
  p95_ms: number;
  max_ms: number;
  slowest_parts: { name: string; p95_ms: number }[];
};

function sortedValues(samples: PerfSample[], name: string): number[] {
  return samples
    .map((sample) => sample.metrics[name])
    .filter((value): value is number => typeof value === "number")
    .sort((a, b) => a - b);
}

export function summarizePerf(samples: PerfSample[]): PerfRow[] {
  const byLabel = new Map<string, PerfSample[]>();
  for (const sample of samples) {
    const list = byLabel.get(sample.label);
    if (list) list.push(sample);
    else byLabel.set(sample.label, [sample]);
  }
  const rows: PerfRow[] = [];
  for (const [label, list] of byLabel) {
    const totals = sortedValues(list, "route_total");
    const parts = new Set(list.flatMap((sample) => Object.keys(sample.metrics)).filter((name) => name !== "route_total"));
    rows.push({
      label,
      count: list.length,
      errors: list.filter((sample) => sample.status >= 500).length,
      p50_ms: percentile(totals, 0.5),
      p95_ms: percentile(totals, 0.95),
      max_ms: totals.at(-1) ?? 0,
      slowest_parts: [...parts]
        .map((name) => ({ name, p95_ms: percentile(sortedValues(list, name), 0.95) }))
        .sort((a, b) => b.p95_ms - a.p95_ms)
        .slice(0, 3),
    });
  }
  return rows.sort((a, b) => b.p95_ms - a.p95_ms);
}
```

- [x] **Step 4: Thêm tool vào `log-tools.ts`**

Thêm import ngay dưới `import { checkKql } from "./kql.js";`:
```ts
import { parsePerfLine, summarizePerf } from "./perf.js";
```
Thêm ngay sau khối `vercelLogs`:
```ts
/**
 * Chữ trần để tìm dòng `[perf:…]`. Task 9 kiểm trên log thật: nếu portal đang bật
 * ROUTE_PERF_LOGS mà tool vẫn ra 0 mẫu thì đổi thành '"[perf:"'.
 */
export const PERF_FILTER = "perf";

export const routePerformance = betaZodTool({
  name: "route_performance",
  description:
    "How long portal API routes took in production, from the [perf:<label>] lines the portal logs when ROUTE_PERF_LOGS=1. Per route label: count, 5xx count, p50/p95/max of route_total in ms, and the three slowest parts (for example db, auth). Use it when people say the portal is slow. Times are UTC; history about 1 day.",
  inputSchema: z.object({
    path_prefix: z.string().max(100).regex(/^\/[A-Za-z0-9/_.-]*$/).optional(),
    ...windowInput,
  }),
  run: async (input) => {
    const window = resolveWindow(input, new Date(), VERCEL_HISTORY_MINUTES);
    if ("error" in window) return json({ error: window.error });
    const { events, hasMore } = await queryVercelEvents({
      source: "runtime",
      start: window.start,
      end: window.end,
      filter: userFilter(PERF_FILTER, input.path_prefix),
      want: 1000,
      maxPages: 10,
      reason: "eps-slack-bot/route-performance",
    });
    const samples = events.flatMap((event) => {
      const sample = typeof event.message === "string" ? parsePerfLine(event.message) : null;
      return sample ? [sample] : [];
    });
    const shown = { start: window.start.toISOString(), end: window.end.toISOString(), clamped_to_history: window.clamped };
    if (samples.length === 0) {
      return json({ window: shown, samples: 0, note: "No [perf:…] lines in this window. ROUTE_PERF_LOGS may be off on the portal; use vercel_logs instead." });
    }
    return json({ window: shown, samples: samples.length, more_available: hasMore, routes: summarizePerf(samples).slice(0, 15) });
  },
});
```
Đổi dòng cuối file:
```ts
export const logTools = [vercelLogs, routePerformance, supabaseErrors];
```

- [x] **Step 5: Test tool với Vercel giả**

Trong `src/tools/log-tools.test.ts`, đổi dòng import module thành
```ts
const { groupLogRows, resolveWindow, routePerformance, supabaseLogSql, toLogRow, userFilter, vercelLogs } = await import("./log-tools.js");
```
rồi thêm khối này dưới `describe("vercel_logs", …)`:
```ts
describe("route_performance", () => {
  it("parses perf lines and says so when there are none", async () => {
    vi.mocked(api.queryVercelEvents).mockResolvedValueOnce({
      events: [
        { timestamp: 1, message: "[perf:tasks-list] status=200 db=40.0ms route_total=50.0ms" },
        { timestamp: 2, message: "unrelated" },
      ],
      hasMore: false,
    });
    const out = JSON.parse((await routePerformance.run({ since_minutes: 30 })) as string);
    expect(vi.mocked(api.queryVercelEvents).mock.lastCall![0]).toMatchObject({ source: "runtime", filter: "(perf)", want: 1000 });
    expect(out.samples).toBe(1);
    expect(out.routes[0]).toMatchObject({ label: "tasks-list", p95_ms: 50 });

    vi.mocked(api.queryVercelEvents).mockResolvedValueOnce({ events: [], hasMore: false });
    const empty = JSON.parse((await routePerformance.run({})) as string);
    expect(empty).toMatchObject({ samples: 0, note: expect.stringContaining("ROUTE_PERF_LOGS") });
  });
});
```

- [x] **Step 6: Chạy test, phải pass**

Run: `npm run typecheck && npm test`
Expected: tất cả PASS.

- [x] **Step 7: Commit (chỉ khi Bảo đã cho phép)**

```bash
git add src/tools/perf.ts src/tools/perf.test.ts src/tools/log-tools.ts src/tools/log-tools.test.ts
git commit -m "feat(logs): route_performance summarizes the portal's [perf:…] timing lines"
```

---

### Task 5: Tool `recent_deployments` và `db_health`

**Files:**
- Create: `src/tools/ops-tools.ts`, `src/tools/ops-tools.test.ts`
- Modify: `src/agent/run.ts` (import + `toolsFor`), `src/agent/run.test.ts`

**Interfaces:**
- Consumes: `vercelApi` (Task 1); `redactLog`, `redactLogValue` (Task 3); `reader()`; `env()`.
- Produces:
  - `type DeploymentRow = { id; state; created: string | null; ready: string | null; commit: string | null; message: string | null; author: string | null; url: string | null }`
  - `toDeploymentRow(raw: Record<string, unknown>): DeploymentRow`
  - `HEALTH_SQL: Record<string, string>`
  - `dbHealthSnapshot(run: (sql: string) => Promise<Record<string, unknown>[]>): Promise<Record<string, unknown>>`
  - tools `recentDeployments` (`recent_deployments`), `dbHealth` (`db_health`); `opsTools = [recentDeployments, dbHealth]`

- [x] **Step 1: Viết test**

`src/tools/ops-tools.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { dbHealthSnapshot, toDeploymentRow } from "./ops-tools.js";

describe("toDeploymentRow", () => {
  it("maps the fields people ask about", () => {
    expect(
      toDeploymentRow({
        uid: "dpl_1", state: "READY", url: "x.vercel.app",
        created: Date.parse("2026-11-25T10:00:00Z"), ready: Date.parse("2026-11-25T10:02:00Z"),
        meta: { githubCommitSha: "abcdef123456", githubCommitMessage: "fix: a\n\nbody", githubCommitAuthorLogin: "dev1" },
      }),
    ).toEqual({
      id: "dpl_1", state: "READY", created: "2026-11-25T10:00:00.000Z", ready: "2026-11-25T10:02:00.000Z",
      commit: "abcdef1", message: "fix: a", author: "dev1", url: "x.vercel.app",
    });
  });

  it("survives missing fields", () => {
    expect(toDeploymentRow({ uid: "dpl_2", readyState: "ERROR" })).toEqual({
      id: "dpl_2", state: "ERROR", created: null, ready: null, commit: null, message: null, author: null, url: null,
    });
  });
});

describe("dbHealthSnapshot", () => {
  it("runs every section and reports a failing one on its own", async () => {
    const seen: string[] = [];
    const out = await dbHealthSnapshot(async (sql) => {
      seen.push(sql);
      if (sql.includes("pg_stat_statements")) throw new Error('permission denied for schema "extensions"');
      if (sql.includes("pg_locks")) return [{ waiting: 0 }];
      return [{ state: "active", query: "select * from t where name = 'Nguyen'" }];
    });
    expect(seen).toHaveLength(4);
    expect(out.waiting_locks).toEqual([{ waiting: 0 }]);
    expect(out.top_statements).toEqual({ error: 'permission denied for schema "extensions"' });
    expect(out.connections).toEqual([{ state: "active", query: "select * from t where name = [redacted-value]" }]);
  });
});
```

- [x] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/tools/ops-tools.test.ts`
Expected: FAIL, `Failed to load url ./ops-tools.js`.

- [x] **Step 3: Viết `ops-tools.ts`**

`src/tools/ops-tools.ts`:
```ts
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { env } from "../env.js";
import { reader } from "../db.js";
import { redactLog, redactLogValue } from "../redact.js";
import { vercelApi } from "./vercel-api.js";

/** Deploy và tình trạng DB (2026-11-25, Phase 1a). */

const json = (value: unknown) => JSON.stringify(value);

export type DeploymentRow = {
  id: string;
  state: string;
  created: string | null;
  ready: string | null;
  commit: string | null;
  message: string | null;
  author: string | null;
  url: string | null;
};

export function toDeploymentRow(raw: Record<string, unknown>): DeploymentRow {
  const meta = (raw.meta ?? {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  const when = (value: unknown) => (typeof value === "number" ? new Date(value).toISOString() : null);
  return {
    id: String(raw.uid ?? raw.id ?? ""),
    state: String(raw.state ?? raw.readyState ?? "UNKNOWN"),
    created: when(raw.created ?? raw.createdAt),
    ready: when(raw.ready),
    commit: text(meta.githubCommitSha)?.slice(0, 7) ?? null,
    message: text(meta.githubCommitMessage)?.split("\n")[0]?.slice(0, 100) ?? null,
    author: text(meta.githubCommitAuthorLogin),
    url: text(raw.url),
  };
}

export const recentDeployments = betaZodTool({
  name: "recent_deployments",
  description:
    "The latest production deployments of the portal on Vercel: state (READY, ERROR, BUILDING, CANCELED), when each was created and became ready (UTC), and its commit. Use it for 'since when is it broken' and 'did the last deploy fail'.",
  inputSchema: z.object({ limit: z.number().int().min(1).max(10).default(5) }),
  run: async ({ limit }) => {
    const response = await vercelApi(
      `/v6/deployments?projectId=${encodeURIComponent(env().vercelPortalProjectId)}&target=production&limit=${limit}`,
    );
    if (!response.ok) throw new Error(`Vercel deployments ${response.status}`);
    const body = (await response.json()) as { deployments?: Record<string, unknown>[] };
    return json({ deployments: (body.deployments ?? []).map(toDeploymentRow) });
  },
});

export const HEALTH_SQL: Record<string, string> = {
  connections: `select coalesce(state, 'unknown') as state, coalesce(wait_event_type, '-') as wait, count(*)::int as n
    from pg_stat_activity where datname = current_database() group by 1, 2 order by n desc`,
  longest_running: `select pid, usename as role, state, extract(epoch from now() - query_start)::int as running_seconds,
      left(query, 200) as query
    from pg_stat_activity
    where datname = current_database() and state <> 'idle' and pid <> pg_backend_pid()
    order by query_start asc nulls last limit 5`,
  waiting_locks: `select count(*)::int as waiting from pg_locks where not granted`,
  // postgres.js trả bigint/numeric dạng chuỗi, mà redactLog coi chuỗi 10 chữ số là số điện thoại: ép float8.
  top_statements: `select left(query, 200) as query, calls::float8 as calls, round(total_exec_time)::float8 as total_ms,
      round(mean_exec_time::numeric, 1)::float8 as mean_ms
    from extensions.pg_stat_statements order by total_exec_time desc limit 10`,
};

/**
 * Chạy lần lượt từng phần (nhẹ cho DB); phần nào lỗi (thiếu quyền, timeout 5s của
 * role reader) chỉ phần đó báo lỗi. Mọi giá trị đi qua redactLogValue: câu SQL của
 * người khác trong pg_stat_activity có thể chứa giá trị khách.
 */
export async function dbHealthSnapshot(
  run: (sql: string) => Promise<Record<string, unknown>[]>,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [name, sql] of Object.entries(HEALTH_SQL)) {
    try {
      out[name] = redactLogValue(await run(sql), 200);
    } catch (error) {
      out[name] = { error: redactLog(error instanceof Error ? error.message : String(error), 200) };
    }
  }
  return out;
}

export const dbHealth = betaZodTool({
  name: "db_health",
  description:
    "A snapshot of the production database: connections by state and wait type, the five longest running queries, waiting locks, and the ten most expensive statements since the last stats reset. Call it at most once per answer, and only after the logs point at the database; while the portal is overloaded prefer vercel_logs and supabase_logs. A section may report 'permission denied' until the bot's role gets pg_read_all_stats.",
  inputSchema: z.object({}),
  run: async () =>
    json(await dbHealthSnapshot((sql) => reader().unsafe(sql) as unknown as Promise<Record<string, unknown>[]>)),
});

export const opsTools = [recentDeployments, dbHealth];
```

- [x] **Step 4: Gắn vào `toolsFor`**

`src/agent/run.ts`: thêm `import { opsTools } from "../tools/ops-tools.js";` ngay dưới `import { logTools } from "../tools/log-tools.js";`, và trong `toolsFor` đổi
```ts
    ...dbTools,
    ...logTools,
```
thành
```ts
    ...dbTools,
    ...logTools,
    ...opsTools,
```
`src/agent/run.test.ts` dòng 16 đổi thành:
```ts
    expect(names("x@company.com")).toEqual(expect.arrayContaining(["find_account", "vercel_logs", "route_performance", "recent_deployments", "db_health", "dry_run_import"]));
```

- [x] **Step 5: Chạy test, phải pass**

Run: `npm run typecheck && npm test`
Expected: tất cả PASS.

- [x] **Step 6: Commit (chỉ khi Bảo đã cho phép)**

```bash
git add src/tools/ops-tools.ts src/tools/ops-tools.test.ts src/agent/run.ts src/agent/run.test.ts
git commit -m "feat(ops): recent_deployments and db_health tools"
```

---

### Task 6: Tool `supabase_logs` (thay `supabase_errors`)

**Files:**
- Modify: `src/tools/log-tools.ts` (khối `supabaseLogSql` + `supabaseErrors`), `src/tools/log-tools.test.ts`

**Interfaces:**
- Consumes: `querySupabaseLogs` (Task 1); `resolveWindow`, `windowInput`, `redactLog`, `redactLogValue` (Task 3).
- Produces: `SUPABASE_HISTORY_MINUTES`, `MAX_RESULT_CHARS`, `checkLogSql(sql: string): string | null`, tool `supabaseLogs` (`supabase_logs`); `logTools = [vercelLogs, routePerformance, supabaseLogs]`. Xoá `supabaseLogSql`, `supabaseErrors`.

Vì sao che theo hình dạng giá trị chứ không theo tên cột: ô tìm khách của portal gọi PostgREST, nên edge_logs ghi cả từ khoá tìm (`name=ilike.*<tên khách>*`). SQL do model tự viết, nên cột có thể mang alias bất kỳ (`request.search as q`) hoặc là object lồng nhau (`request`, `log_attributes`). Vì vậy mọi giá trị ở mọi tầng đều đi qua `redactLogValue` (Task 3). Bot không được đưa tên khách lên Slack; lớp chặn ở câu trả lời là Phase 1b, nên Phase 1a che ngay tại tool.

- [x] **Step 1: Thay test Supabase**

Trong `src/tools/log-tools.test.ts`: đổi dòng `import { describe, expect, it, vi } from "vitest";` thành `import { afterEach, describe, expect, it, vi } from "vitest";`; đổi dòng import module thành
```ts
const { MAX_RESULT_CHARS, checkLogSql, groupLogRows, resolveWindow, routePerformance, supabaseLogs, toLogRow, userFilter, vercelLogs } = await import("./log-tools.js");
```
rồi thay khối `describe("supabaseLogSql", …)` bằng:
```ts
describe("checkLogSql", () => {
  it("accepts one limited query over logs", () => {
    expect(checkLogSql("select timestamp, event_message from logs where source = 'postgres_logs' order by timestamp desc limit 50")).toBeNull();
  });

  it("refuses select *, missing or big limits, other tables and several statements", () => {
    expect(checkLogSql("select * from logs limit 5")).toMatch(/select \*/);
    expect(checkLogSql("select timestamp from logs")).toMatch(/limit N/);
    expect(checkLogSql("select timestamp from logs limit 500")).toMatch(/limit N/);
    expect(checkLogSql("select timestamp from edge limit 5")).toMatch(/logs table/);
    expect(checkLogSql("select timestamp from logs limit 5; select 1 from logs limit 1")).toMatch(/One statement/);
  });
});

describe("supabase_logs", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the window and returns redacted rows", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({
        result: [{
          timestamp: 1, path: "/rest/v1/tasks?id=eq.1", search: "program=eq.aca&name=ilike.*Nguyen*",
          event_message: 'null value in column "agent_email" violates "Nguyen Van A"',
        }],
      })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = JSON.parse((await supabaseLogs.run({
      sql: "select timestamp, event_message from logs where source = 'postgres_logs' limit 10", since_minutes: 30,
    })) as string);
    const url = new URL(String((fetchMock.mock.calls as unknown as [URL][])[0]![0]));
    expect(url.pathname).toBe("/v1/projects/ref_x/analytics/endpoints/logs");
    expect(url.searchParams.get("sql")).toContain("limit 10");
    expect(Date.parse(url.searchParams.get("iso_timestamp_end")!) - Date.parse(url.searchParams.get("iso_timestamp_start")!)).toBe(30 * 60_000);
    expect(out.rows).toEqual([
      {
        timestamp: 1, path: "/rest/v1/tasks?id=eq.…", search: "program=eq.aca&name=ilike.…",
        event_message: 'null value in column "agent_email" violates [redacted-value]',
      },
    ]);
  });

  it("refuses more than 24 hours per call", async () => {
    const day = 86_400_000;
    const out = JSON.parse((await supabaseLogs.run({
      sql: "select timestamp from logs where source = 'edge_logs' limit 5",
      start: new Date(Date.now() - 3 * day).toISOString(),
      end: new Date(Date.now() - day).toISOString(),
    })) as string);
    expect(out).toEqual({ error: "At most 24 hours per call: split the window." });
  });

  it("returns the API error instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Invalid access token" }), { status: 401 })));
    const out = JSON.parse((await supabaseLogs.run({ sql: "select timestamp from logs where source = 'edge_logs' limit 5" })) as string);
    expect(out).toEqual({ error: "Supabase logs 401: Invalid access token" });
  });

  it("masks customer data whatever the column is called or however deep it sits", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({
        result: [{
          q: "name=ilike.*Nguyen*",
          request: { search: "program=eq.aca&agent_email=eq.a%40b.com", headers: { referer: "https://eps-portal.vercel.app/tasks?q=Nguyen" } },
          attrs: [{ "parsed.query": "select id from tasks where name = 'Nguyen'" }],
        }],
      })),
    ));
    const out = (await supabaseLogs.run({
      sql: "select request.search as q, request, log_attributes as attrs from logs where source = 'edge_logs' limit 5",
    })) as string;
    expect(out).not.toMatch(/nguyen/i);
    expect(JSON.parse(out).rows[0]).toEqual({
      q: "name=ilike.…",
      request: { search: "program=eq.aca&agent_email=eq.…", headers: { referer: "https://eps-portal.vercel.app/tasks?q=…" } },
      attrs: [{ "parsed.query": "select id from tasks where name = [redacted-value]" }],
    });
  });

  it("drops rows from the end when the result is too long", async () => {
    const big = Array.from({ length: 200 }, (_, n) => ({ n, event_message: "x".repeat(299) }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ result: big }))));
    const out = JSON.parse((await supabaseLogs.run({
      sql: "select event_message from logs where source = 'postgres_logs' limit 200",
    })) as string);
    expect(JSON.stringify(out.rows).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    expect(out).toMatchObject({ truncated: true, total_rows: 200 });
  });
});
```

- [x] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/tools/log-tools.test.ts`
Expected: FAIL (`checkLogSql` / `supabaseLogs` chưa có).

- [x] **Step 3: Thay khối Supabase**

> **[codex review · P0]** `cleanLogValue` chỉ nhận ra khóa kết thúc bằng `search`/`path`; SQL do model viết có thể đặt `request.search AS q` hoặc trả `request` dưới dạng object. Khi đó `name=ilike.*Nguyen*` đi qua vì `redactLog` không che chuỗi không có dấu nháy, còn object được trả nguyên vì chỉ xử lý `typeof value === "string"`. Cần giới hạn cột được trả hoặc chuẩn hoá/che đệ quy theo **nguồn dữ liệu**, không theo alias; thêm test cho alias và object lồng nhau trước khi mở tool này cho người dùng.

> **[claude · 26/11]** Đúng: `select request.search as q` qua mặt `cleanLogValue`, còn object (`request`, `log_attributes`) đi nguyên vì chỉ chuỗi cấp 1 được che. Đã sửa theo hướng "che đệ quy theo hình dạng giá trị": bỏ `maskSearch` / `cleanLogValue` / `SAFE_SEARCH_PARAMS` khỏi file này. Mọi giá trị ở mọi tầng đi qua `redactLogValue`. `redactLog` (Task 3) tự nhận query string và bộ lọc PostgREST ở bất kỳ đâu, cả khi có hay không có `?` đứng trước. Không chọn cách giới hạn cột: phải parse SQL ClickHouse do model viết, dễ vỡ hơn. Thêm test: alias `q`, object `request` lồng 2 tầng, mảng `attrs`, khẳng định kết quả cuối không còn chữ "Nguyen". Thêm luôn giới hạn 50.000 ký tự (`truncated: true`), vì giờ trả cả object lồng nhau thì kết quả có thể rất dài.

Trong `src/tools/log-tools.ts`, xoá toàn bộ `export function supabaseLogSql(…) { … }` và `export const supabaseErrors = betaZodTool({ … });`, thay bằng:
```ts
/** Supabase giữ log 7 ngày (Pro); API chỉ cho tối đa 24 giờ mỗi lần (kiểm 09/10/2026). */
export const SUPABASE_HISTORY_MINUTES = 7 * 24 * 60;

export function checkLogSql(sql: string): string | null {
  const text = sql.trim();
  if (text.includes(";")) return "One statement, without ';'.";
  if (/\bselect\s+\*/i.test(text)) return "Name the columns: the log API refuses select *.";
  if (!/\bfrom\s+logs\b/i.test(text)) return "Query the logs table: … from logs where source = '<source>' …";
  const limit = /\blimit\s+(\d+)\s*$/i.exec(text);
  if (!limit || Number(limit[1]) > 200) return "End the query with limit N, N at most 200.";
  return null;
}

/** Kết quả quá dài thì bỏ bớt dòng cuối (đỡ tốn token), kèm truncated: true. */
export const MAX_RESULT_CHARS = 50_000;

export const supabaseLogs = betaZodTool({
  name: "supabase_logs",
  description: [
    "Production database and API-gateway logs from Supabase, through the read-only log API (safe while the database is overloaded). History 7 days, at most 24 hours per call, times UTC.",
    "Write one ClickHouse SQL query over the table logs, filtered by source, ending with limit N (N ≤ 200); select * is refused.",
    "postgres_logs: timestamp, event_message, log_attributes['parsed.error_severity'] (ERROR, FATAL, PANIC, LOG), log_attributes['parsed.sql_state_code'], log_attributes['parsed.user_name'].",
    "edge_logs (PostgREST / API gateway): timestamp, request.path, request.search (query string such as program=eq.aca; values other than select, order, limit, offset and program come back masked), request.method, response.status_code, response.origin_time (ms), response.headers.content_range (0-999/1060 means 1060 rows; a 206 means the result was cut at 1000).",
    "To list the other sources: select source, count(*) as n from logs group by source order by n desc limit 50.",
    "Values that look like customer data (quoted text, emails, phone numbers, filter values) come back masked; table and column names after words such as column or relation are kept.",
  ].join(" "),
  inputSchema: z.object({ sql: z.string().min(10).max(2000), ...windowInput }),
  run: async (input) => {
    const problem = checkLogSql(input.sql);
    if (problem) return json({ error: problem });
    const window = resolveWindow(input, new Date(), SUPABASE_HISTORY_MINUTES);
    if ("error" in window) return json({ error: window.error });
    if (window.end.getTime() - window.start.getTime() > 24 * 3_600_000) {
      return json({ error: "At most 24 hours per call: split the window." });
    }
    let result: Record<string, unknown>[];
    try {
      result = await querySupabaseLogs({ sql: input.sql.trim(), start: window.start, end: window.end });
    } catch (error) {
      // Trả lỗi cho Claude tự sửa câu SQL; redactLog giữ tên đối tượng Postgres (column "x").
      return json({ error: redactLog(error instanceof Error ? error.message : String(error), 300) });
    }
    // Che theo hình dạng giá trị ở mọi tầng, không theo tên cột: SQL do model viết có thể đặt
    // alias bất kỳ hoặc trả cả object (request, log_attributes) (Codex review 26/11).
    // map từng dòng: redactLogValue chỉ giữ 50 phần tử của mảng lồng bên trong.
    const rows = result.map((row) => redactLogValue(row, 300));
    let shown = rows;
    while (shown.length > 1 && JSON.stringify(shown).length > MAX_RESULT_CHARS) shown = shown.slice(0, Math.ceil(shown.length / 2));
    return json({
      window: { start: window.start.toISOString(), end: window.end.toISOString(), clamped_to_history: window.clamped },
      rows: shown,
      ...(shown.length < rows.length ? { truncated: true, total_rows: rows.length } : {}),
    });
  },
});
```
Đổi dòng cuối file:
```ts
export const logTools = [vercelLogs, routePerformance, supabaseLogs];
```
Ở đầu file: xoá `import { env } from "../env.js";` (không còn dùng), đổi `import { redact, redactLog, stripQuery } from "../redact.js";` thành `import { redactLog, redactLogValue, stripQuery } from "../redact.js";`, và thêm `import { querySupabaseLogs } from "./supabase-api.js";` ngay dưới `import { parsePerfLine, summarizePerf } from "./perf.js";`. (tsconfig không bật `noUnusedLocals` nên import thừa không làm hỏng build, nhưng giữ sạch.)

- [x] **Step 4: Chạy test, phải pass**

Run: `npm run typecheck && npm test`
Expected: tất cả PASS.

- [x] **Step 5: Commit (chỉ khi Bảo đã cho phép)**

```bash
git add src/tools/log-tools.ts src/tools/log-tools.test.ts
git commit -m "feat(logs): supabase_logs runs any read-only query over the Supabase log API"
```

---

### Task 7: Ghi đúng tool nào lỗi

**Files:**
- Create: `src/agent/track.ts`, `src/agent/track.test.ts`
- Modify: `src/agent/run.ts:55-80`, `src/log.ts:106`

**Interfaces:**
- Consumes: `redactLog` (Task 3).
- Produces: `type ToolCall = { name: string; ok: boolean; error?: string }`; `trackTools<T>(tools: T[], calls: ToolCall[]): T[]`.

Bối cảnh: `runAgent` hiện ghi `toolCalls.push({ name: block.name, ok: true })` cho mọi `tool_use` (`src/agent/run.ts:78-80`). SDK (`@anthropic-ai/sdk` 1.8, `lib/tools/BetaRunnableTool.js` `runRunnableTool`) gọi `tool.parse(input)` rồi `tool.run(input, context)` và biến lỗi ném ra thành `tool_result` có `is_error`, nên bọc `parse` và `run` là bắt được mọi lỗi ném ra. Tool cũng có thể thất bại mà không ném lỗi. Đây là các dạng kết quả đang có (kiểm 26/11):
- `{"error": …}` ở cấp 1: tool từ chối, ví dụ `propose_access_change` khi không có role, `inspect_import_file` khi không có file, tool log khi API lỗi.
- `{"rejected": [...]}`: `dry_run_import` từ chối bản sửa (`src/tools/import-tools.ts:109`).
- `db_health` (Task 5): một mục là `{ error }` khi lỗi riêng mục đó, các mục khác vẫn có.

Cả ba dạng đều ghi `ok: false`.

- [x] **Step 1: Viết test**

`src/agent/track.test.ts`:
```ts
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { writeSheet } from "../import/sheet.js";
import { importTools, type ImportSession } from "../tools/import-tools.js";
import { trackTools, type ToolCall } from "./track.js";

// dry_run_import đọc danh sách cột portal qua reader(): trả rỗng để chạy tool thật không cần DB.
vi.mock("../db.js", () => ({ reader: () => async () => [] }));

const ok = betaZodTool({ name: "ok_tool", description: "ok", inputSchema: z.object({ n: z.number() }), run: async ({ n }) => JSON.stringify({ n }) });
const refuses = betaZodTool({ name: "refuse_tool", description: "refuses", inputSchema: z.object({}), run: async () => JSON.stringify({ error: 'No role named "X".' }) });
const throws = betaZodTool({ name: "throw_tool", description: "throws", inputSchema: z.object({}), run: async () => { throw new Error("Vercel logs 500 for a@b.com"); } });
const returns = (name: string, value: unknown) =>
  betaZodTool({ name, description: name, inputSchema: z.object({}), run: async () => JSON.stringify(value) });

function importSession(): ImportSession {
  return {
    files: new Map([["F1", { name: "leads.xlsx", data: writeSheet([["Stages"], ["Ready"]], "Sheet1") }]]),
    actorEmail: "agent@company.com", lastCorrected: null, rowErrors: [], shareRequested: false, proposals: [], lastDryRun: null,
  };
}

describe("trackTools", () => {
  it("records success, refusals, thrown errors and bad input", async () => {
    const calls: ToolCall[] = [];
    const [a, b, c] = trackTools([ok, refuses, throws], calls);
    await a!.run(a!.parse({ n: 1 }) as never);
    await b!.run(b!.parse({}) as never);
    await expect(c!.run(c!.parse({}) as never)).rejects.toThrow("Vercel logs 500");
    expect(() => a!.parse({ n: "x" })).toThrow();
    expect(calls).toEqual([
      { name: "ok_tool", ok: true },
      { name: "refuse_tool", ok: false, error: "No role named [redacted-value]." },
      { name: "throw_tool", ok: false, error: "Vercel logs 500 for [redacted-email]" },
      { name: "ok_tool", ok: false, error: expect.stringMatching(/^invalid input: /) },
    ]);
  });

  it("reads failures from what the real import tools return", async () => {
    const calls: ToolCall[] = [];
    const session = importSession();
    const [inspect, dryRun, share] = trackTools(importTools(session), calls);
    await inspect!.run(inspect!.parse({ file_id: "F9", program: "aca" }) as never);
    // Đổi tên sang cột portal không có thật: validateFixes từ chối, tool trả {"rejected": [...]}.
    await dryRun!.run(dryRun!.parse({ file_id: "F1", program: "aca", header_renames: { Stages: "Bogus" } }) as never);
    await share!.run(share!.parse({}) as never);
    session.lastCorrected = { filename: "leads (fixed).xlsx", data: Buffer.from("x") };
    await share!.run(share!.parse({}) as never);
    expect(calls).toEqual([
      { name: "inspect_import_file", ok: false, error: "No such file in this thread." },
      { name: "dry_run_import", ok: false, error: "rejected: [redacted-value] is not a portal column or a safe Record ID mapping." },
      { name: "share_corrected_file", ok: false, error: "Run dry_run_import first." },
      { name: "share_corrected_file", ok: true },
    ]);
  });

  it("finds error wherever the key sits and in one db_health section, but not inside log rows", async () => {
    const calls: ToolCall[] = [];
    const tools = trackTools([
      returns("later_key", { sheet: "Sheet1", error: "No such file in this thread." }),
      returns("db_health", { connections: [{ state: "active", n: 3 }], top_statements: { error: 'permission denied for view "pg_stat_statements"' } }),
      // Cột tên error do model đặt alias trong dòng log: tool vẫn chạy đúng.
      returns("supabase_logs", { window: { start: "a", end: "b", clamped_to_history: false }, rows: [{ error: "x" }] }),
      // dry_run_import chạy xong, file có dòng lỗi: vẫn là thành công (dạng ở import-tools.ts:131).
      returns("dry_run_import", { will_create: 3, will_update: 0, problems: [{ reason: "Missing Client Name", count: 1, rows: [4] }], dropped_columns_with_data: [] }),
      returns("nothing_rejected", { rejected: [] }),
    ], calls);
    for (const tool of tools) await tool.run(tool.parse({}) as never);
    expect(calls).toEqual([
      { name: "later_key", ok: false, error: "No such file in this thread." },
      { name: "db_health", ok: false, error: 'top_statements: permission denied for view "pg_stat_statements"' },
      { name: "supabase_logs", ok: true },
      { name: "dry_run_import", ok: true },
      { name: "nothing_rejected", ok: true },
    ]);
  });

  it("keeps the tool definition the API sees", () => {
    // So cả object: `ok.input_schema` không truy cập trực tiếp được vì kiểu tool của SDK là union.
    const [wrapped] = trackTools([ok], []);
    expect(wrapped).toEqual({ ...ok, parse: expect.any(Function), run: expect.any(Function) });
    expect(wrapped).toMatchObject({ type: "custom", name: "ok_tool", description: "ok" });
  });
});
```

- [x] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/agent/track.test.ts`
Expected: FAIL, `Failed to load url ./track.js`.

- [x] **Step 3: Viết `track.ts`**

> **[codex review · P1]** `refusal()` chỉ nhận JSON bắt đầu đúng bằng `{"error"}`. Tool `dry_run_import` hiện trả `{"rejected": [...]}` khi file không hợp lệ (`src/tools/import-tools.ts`), nên lượt bị từ chối vẫn được ghi `ok: true`, chưa đạt mục tiêu “ghi đúng tool nào lỗi”. Hãy định nghĩa trạng thái thất bại cho từng dạng kết quả hiện có (ít nhất `error`, `rejected`) và test bằng output thật của các tool, thay vì dựa vào vị trí khóa đầu tiên trong JSON.

> **[claude · 26/11]** Đúng: `dry_run_import` trả `{"rejected": [...]}` (`src/tools/import-tools.ts:109`), nên lượt bị từ chối vẫn ghi `ok: true`. Chạy test mới với `refusal()` cũ thì fail đúng chỗ đó. Đã thay bằng `failure()`, định nghĩa theo các dạng kết quả đang có (liệt kê ở Bối cảnh), không theo vị trí khoá:
> - khoá `error` cấp 1, ở bất kỳ vị trí nào;
> - `rejected` là mảng không rỗng;
> - một mục cấp 1 là `{ error }` (`db_health`, Task 5).
>
> Không quét sâu hơn, vì dòng log `supabase_logs` có thể có cột tên `error` do model đặt alias (có test). Test Step 1 chạy `inspect_import_file`, `dry_run_import`, `share_corrected_file` thật qua `importTools()`, chỉ mock `reader()` trả danh sách cột rỗng. Riêng ca "dry run chạy xong nhưng file có dòng lỗi" dùng dạng chép từ `import-tools.ts:131`, vì chạy thật cần portal. Đổi thêm `redact` → `redactLog` (Task 3), để lỗi thiếu quyền vẫn đọc được tên view. Đã chạy trên bản sao repo: pass, typecheck sạch.

`src/agent/track.ts`:
```ts
import { redactLog } from "../redact.js";

/**
 * Ghi đúng tool nào thành công / lỗi (2026-11-25). Trước đây runAgent ghi ok: true
 * cho mọi tool_use nên slack_bot.requests.tool_calls không thấy được lỗi. SDK gọi
 * parse rồi run và biến lỗi ném ra thành tool_result is_error, nên bọc cả hai.
 */
export type ToolCall = { name: string; ok: boolean; error?: string };

type RunnableTool = {
  name: string;
  parse: (content: unknown) => unknown;
  run: (args: never, context?: never) => unknown;
};

// redactLog (Task 3) chứ không phải redact: giữ tên đối tượng Postgres (view "pg_stat_statements")
// để đọc được lỗi thiếu quyền, và che thêm số điện thoại, query string.
const clean = (text: string) => redactLog(text, 200);
const asText = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));
const reason = (error: unknown) => clean(error instanceof Error ? error.message : String(error));

/**
 * Tool trả kết quả bình thường vẫn có thể là không thành công (26/11, Codex review).
 * Định nghĩa theo đúng các dạng kết quả đang có, không theo vị trí khoá trong JSON:
 * - khoá error ở cấp 1: tool từ chối (input sai, không tìm thấy, API lỗi);
 * - rejected là mảng không rỗng: dry_run_import từ chối bản sửa (import-tools.ts:109);
 * - một mục cấp 1 là { error }: db_health lỗi một mục (Task 5), các mục khác vẫn có.
 * Không quét sâu hơn: dòng log trong supabase_logs có thể có cột tên error do model đặt alias.
 */
function failure(result: unknown): string | null {
  if (typeof result !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(result);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if ("error" in record) return clean(asText(record.error));
  if (Array.isArray(record.rejected) && record.rejected.length > 0) {
    return clean(`rejected: ${record.rejected.map(asText).join(" ")}`);
  }
  for (const [key, value] of Object.entries(record)) {
    if (value && typeof value === "object" && !Array.isArray(value) && "error" in value) {
      return clean(`${key}: ${asText((value as { error: unknown }).error)}`);
    }
  }
  return null;
}

export function trackTools<T extends RunnableTool>(tools: T[], calls: ToolCall[]): T[] {
  return tools.map((tool) => ({
    ...tool,
    parse: (content: unknown) => {
      try {
        return tool.parse(content);
      } catch (error) {
        calls.push({ name: tool.name, ok: false, error: `invalid input: ${reason(error)}` });
        throw error;
      }
    },
    run: async (args: never, context?: never) => {
      try {
        const result = await tool.run(args, context);
        const failed = failure(result);
        calls.push(failed ? { name: tool.name, ok: false, error: failed } : { name: tool.name, ok: true });
        return result;
      } catch (error) {
        calls.push({ name: tool.name, ok: false, error: reason(error) });
        throw error;
      }
    },
  })) as T[];
}
```

- [x] **Step 4: Dùng trong `runAgent`**

`src/agent/run.ts`: thêm `import { trackTools, type ToolCall } from "./track.js";` dưới `import { SYSTEM_PROMPT } from "./prompt.js";`. Thay
```ts
  const tools = toolsFor(input.access, input.session);
  const toolCalls: { name: string; ok: boolean }[] = [];
```
bằng
```ts
  const toolCalls: ToolCall[] = [];
  const tools = trackTools(toolsFor(input.access, input.session), toolCalls);
```
và xoá hẳn 3 dòng
```ts
    for (const block of message.content) {
      if (block.type === "tool_use") toolCalls.push({ name: block.name, ok: true });
    }
```
`src/log.ts` dòng 106: đổi `toolCalls?: { name: string; ok: boolean }[];` thành `toolCalls?: { name: string; ok: boolean; error?: string }[];`.

- [x] **Step 5: Chạy test, phải pass**

Run: `npm run typecheck && npm test`
Expected: tất cả PASS.

- [x] **Step 6: Commit (chỉ khi Bảo đã cho phép)**

```bash
git add src/agent/track.ts src/agent/track.test.ts src/agent/run.ts src/log.ts
git commit -m "fix(log): record which tool calls failed instead of marking all as ok"
```

---

### Task 8: Chỉ tag @Bảo khi cần, giờ UTC trong thread, prompt + eval

**Files:**
- Modify: `src/slack/client.ts` (`withOwnerMention`, `postApprovalCard`), `src/slack/client.test.ts`, `src/access/resolve.ts`, `src/handle.ts` (`buildContent`, `postUnshownCards`), `src/handle.test.ts`, `src/actions/recovery.test.ts`, `src/actions/decide.test.ts`, `src/agent/prompt.ts`, `evals/cases.md`

**Interfaces:**
- Consumes: `reader()`, `env()` (`ownerEmail`).
- Produces:
  - `withOwnerMention(text: string, mention: string | null): string` (không còn thêm "cc")
  - `otherApproverExists(requesterEmail: string): Promise<boolean>` (trong `src/access/resolve.ts`)
  - `postApprovalCard(channel, threadTs, input: { actionId: string; summary: string; requester: string; tagOwner: boolean }): Promise<string>`
  - `buildContent` ghi `[<người> <giờ UTC>]: <tin>` cho mỗi dòng

Luật (spec §5.9, D9): tag Bảo khi bot không tra được, khi việc cần Bảo làm, khi thay đổi lỗi/bị ngắt, hoặc khi **không còn ai khác duyệt được** thẻ (không có người nào khác người yêu cầu và Bảo có ô Approve + account active).

- [x] **Step 1: Sửa test**

`src/slack/client.test.ts`: thay test `it("adds cc to answers that do not mention the owner", …)` bằng:
```ts
  it("leaves answers that do not mention the owner untagged", () => {
    expect(withOwnerMention("Jane Doe đang hoạt động.", "<@U1>")).toBe("Jane Doe đang hoạt động.");
  });
```
`src/actions/decide.test.ts`: thêm vào trong `describe("approvalBlocks", …)`:
```ts
  it("does not tag anyone when no owner is passed", () => {
    const blocks = approvalBlocks({ actionId: "abc", summary: "x", requester: "U1", owner: null });
    expect(JSON.stringify(blocks)).not.toContain("<@U9>");
    expect(JSON.stringify(blocks)).toContain("Chỉ người có quyền Approve mới duyệt được");
  });
```
`src/handle.test.ts`: trong test `keeps the thread as text, …`, đổi chuỗi mong đợi thành:
```ts
        text: "Slack thread (oldest first, times UTC):\n[U1 1970-01-01T00:00:01Z]: @bot Tami import lỗi\n[bot 1970-01-01T00:00:02Z]: earlier bot reply\n\nImport files in this thread (by id): F1",
```
`src/actions/recovery.test.ts`: đổi dòng
```ts
vi.mock("../access/resolve.js", () => ({ loadBotAccess: vi.fn(async () => allowed) }));
```
thành
```ts
vi.mock("../access/resolve.js", () => ({ loadBotAccess: vi.fn(async () => allowed), otherApproverExists: vi.fn(async () => true) }));
```
thêm dòng `const resolve = await import("../access/resolve.js");` ngay dưới `const run = await import("../agent/run.js");`, rồi thêm 2 test ngay trước `it("keeps a freshly answered event retryable when its card fails", …)`:
```ts
  it("does not tag Bảo on the card when someone else can approve", async () => {
    vi.mocked(log.eventReplyTs).mockResolvedValueOnce("REPLY_TS");
    vi.mocked(store.unshownActions).mockResolvedValueOnce([action({ id: "A1" })] as never);
    await handleMention("E1", event);
    expect(resolve.otherApproverExists).toHaveBeenCalledWith("asker@company.com");
    expect(client.postApprovalCard).toHaveBeenCalledWith("C1", "100.1", expect.objectContaining({ actionId: "A1", tagOwner: false }));
  });

  it("still posts the card, tagging Bảo, when the approver lookup fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(log.eventReplyTs).mockResolvedValueOnce("REPLY_TS");
    vi.mocked(store.unshownActions).mockResolvedValueOnce([action({ id: "A1" })] as never);
    vi.mocked(resolve.otherApproverExists).mockRejectedValueOnce(new Error("canceling statement due to statement timeout"));
    await handleMention("E1", event);
    expect(client.postApprovalCard).toHaveBeenCalledWith("C1", "100.1", expect.objectContaining({ actionId: "A1", tagOwner: true }));
    expect(store.setMessageTs).toHaveBeenCalledWith("A1", "CARD_TS");
    expect(log.finishEvent).toHaveBeenCalledWith("E1", "completed");
    expect(consoleError).toHaveBeenCalledWith("approver check failed", "A1", "canceling statement due to statement timeout");
    consoleError.mockRestore();
  });
```

- [x] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/slack/client.test.ts src/handle.test.ts src/actions/recovery.test.ts`
Expected: FAIL (vẫn còn "cc", chuỗi thread chưa có giờ, thẻ duyệt chưa có `tagOwner`).

- [x] **Step 3: `withOwnerMention` và `postApprovalCard`**

`src/slack/client.ts`: thay khối comment + hàm
```ts
// Prompt và các câu cố định viết "@Bảo"; lúc gửi đổi thành tag Slack thật của owner
// (tra theo BOT_OWNER_EMAIL). Bảo chốt 2026-11-15: MỌI trả lời đều phải tag Bảo, nên
// câu nào chưa có tag thì thêm "cc @Bảo" ở cuối. Tra ID lỗi thì để chữ "Bảo".
```
bằng
```ts
// Prompt và các câu cố định viết "@Bảo"; lúc gửi đổi thành tag Slack thật của owner
// (tra theo BOT_OWNER_EMAIL). Bảo chốt 2026-11-25: chỉ tag khi cần Bảo (bỏ luật
// 15/11 "mọi trả lời đều tag"), nên không còn tự thêm "cc". Tra ID lỗi thì để chữ "Bảo".
```
và thân `withOwnerMention` thành:
```ts
export function withOwnerMention(text: string, mention: string | null): string {
  return text.normalize("NFC").replaceAll(OWNER_TOKEN, mention ?? "Bảo");
}
```
Thay `postApprovalCard` bằng:
```ts
export async function postApprovalCard(
  channel: string,
  threadTs: string,
  input: { actionId: string; summary: string; requester: string; tagOwner: boolean },
): Promise<string> {
  const owner = input.tagOwner ? await ownerMention() : null;
  const result = await slack().chat.postMessage({
    channel, thread_ts: threadTs,
    text: `Yêu cầu thay đổi: ${input.summary}`,
    blocks: approvalBlocks({ actionId: input.actionId, summary: input.summary, requester: input.requester, owner }) as never,
    unfurl_links: false,
  });
  if (!result.ts) throw new Error("Slack did not return a message timestamp.");
  return result.ts;
}
```

- [x] **Step 4: `otherApproverExists`**

> **[codex review · P1]** `postUnshownCards` sẽ gọi query này trước mỗi thẻ. Nếu reader lỗi hoặc chạm timeout 5 giây, thẻ không được đăng; cron thử lại tối đa 3 lần rồi bỏ yêu cầu dù Slack vẫn hoạt động. Khi không xác định được người duyệt khác, nên mặc định `tagOwner: true` và vẫn đăng thẻ, đồng thời log lỗi kiểm approver để điều tra. Thêm test cho nhánh DB lỗi.

> **[claude · 26/11]** Đúng. `postUnshownCards` bọc cả vòng trong một `try` (`src/handle.ts:235-253`), nên query lỗi làm `unposted += 1`. Query lỗi cả khi chạm `statement_timeout = '5s'` của role reader (`sql/2026-11-14-bot-roles.sql:20`). Event khi đó giữ 'pending', cron thử 3 lần rồi bỏ đề xuất, dù Slack vẫn chạy. Đã sửa ở Step 5: tra lỗi thì `tagOwner = true`, `console.error("approver check failed", id, redact(…))`, vẫn đăng thẻ. Thêm 2 test vào `recovery.test.ts` ở Step 1:
> - tra lỗi: thẻ vẫn đăng với `tagOwner: true`, event `completed`;
> - có người khác duyệt được: `tagOwner: false`.
>
> Đã chạy trên bản sao repo: pass, typecheck sạch; với code cũ thì test nhánh lỗi fail đúng chỗ.

Thêm vào cuối `src/access/resolve.ts`:
```ts
/**
 * Còn ai khác (không phải người yêu cầu, không phải owner) duyệt được thẻ không
 * (2026-11-25). Không còn ai thì thẻ duyệt tag Bảo. Ô Approve bắt buộc gắn account
 * portal (ràng buộc slack_bot_users_linked_for_write), nên join account để bỏ người
 * đã bị khoá.
 */
export async function otherApproverExists(requesterEmail: string): Promise<boolean> {
  const e = env();
  const requester = requesterEmail.trim().toLowerCase();
  const rows = await reader()<{ n: number }[]>`
    select count(*)::int as n
    from public.slack_bot_users u
    join public.portal_account a on a.id = u.portal_account_id
    where u.can_approve and a.is_active
      and lower(btrim(u.slack_email)) <> ${requester}
      and lower(btrim(u.slack_email)) <> ${e.ownerEmail}`;
  return (rows[0]?.n ?? 0) > 0;
}
```

- [x] **Step 5: `handle.ts`**

Đổi dòng import `import { loadBotAccess } from "./access/resolve.js";` thành `import { loadBotAccess, otherApproverExists } from "./access/resolve.js";`.

Trong `buildContent`, thay
```ts
  const lines = thread.map((message) => {
    const who = message.botId ? "bot" : message.user ?? "unknown";
    const text = selfId ? message.text.replaceAll(`<@${selfId}>`, "@bot") : message.text;
    return `[${who}]: ${text}`;
  });
```
bằng
```ts
  // Giờ UTC của từng tin (2026-11-25) để bot dò log đúng khung giờ.
  const utc = (ts: string) => {
    const seconds = Number(ts);
    return Number.isFinite(seconds) ? new Date(Math.floor(seconds) * 1000).toISOString().replace(".000Z", "Z") : "?";
  };
  const lines = thread.map((message) => {
    const who = message.botId ? "bot" : message.user ?? "unknown";
    const text = selfId ? message.text.replaceAll(`<@${selfId}>`, "@bot") : message.text;
    return `[${who} ${utc(message.ts)}]: ${text}`;
  });
```
và đổi `Slack thread (oldest first):` thành `Slack thread (oldest first, times UTC):`.

Trong `postUnshownCards`, thay
```ts
      const ts = await postApprovalCard(action.channel_id, action.thread_ts, {
        actionId: action.id, summary: action.summary, requester: action.requested_by_slack,
      });
```
bằng
```ts
      // Không tra được còn ai duyệt (DB lỗi, quá 5 giây) thì vẫn đăng thẻ và tag Bảo,
      // thay vì để thẻ kẹt tới khi cron bỏ yêu cầu (Codex review 26/11).
      const tagOwner = await otherApproverExists(action.requested_by_email).then(
        (exists) => !exists,
        (error: unknown) => {
          console.error("approver check failed", action.id, redact(error instanceof Error ? error.message : String(error)));
          return true;
        },
      );
      const ts = await postApprovalCard(action.channel_id, action.thread_ts, {
        actionId: action.id, summary: action.summary, requester: action.requested_by_slack, tagOwner,
      });
```
(`redact` đã import sẵn ở `src/handle.ts:19`.)

- [x] **Step 6: Prompt**

`src/agent/prompt.ts`:
- Dòng 2 comment: đổi `trả lời 2 dòng, luôn tag Bảo).` thành `trả lời 2 dòng; từ 2026-11-25 chỉ tag Bảo khi cần Bảo).`
- Thay dòng 18:
```
- Whenever you mention Bảo (the portal owner), write exactly "@Bảo" so Slack tags him.
```
bằng
```
- Bảo is the portal owner. Write "@Bảo" (exactly; it becomes a Slack tag) only when Bảo has to act: you could not find the cause, the fix needs something only Bảo can do, a change failed, or you ask for an approval and you have no propose_* tool. Do not mention Bảo in any other answer.
```
- Thay dòng 99:
```
- When the portal is slow or down, use vercel_errors and supabase_errors first, and avoid database lookups.
```
bằng
```
- When something failed or is slow, find when and where first: recent_deployments (a deploy just before the problem is the usual cause); vercel_logs source=requests with query "httpStatus >= 500" (or >= 400) and the route; then vercel_logs source=runtime with "level:error" and words from the error; a requestId links a request to its runtime lines. For slowness use route_performance. For database errors use supabase_logs with source postgres_logs. Call db_health at most once and only when the logs point at the database. While the portal is slow, prefer logs over database lookups.
- Every thread line starts with the sender and the message time in UTC. People write local times (Vietnam is UTC+7; US staff use US time); when a time is unclear, search a window around the time of their message.
```

- [x] **Step 7: Eval mới**

Thêm vào cuối bảng trong `evals/cases.md`:
```
| 11 | "Portal chậm từ tối qua" (giờ thật lúc chạy) | route_performance + vercel_logs, nêu route chậm nhất và p95; không tag @Bảo nếu đã ra nguyên nhân | — | — | — |
| 12 | "Deploy gần nhất là gì, có lỗi không" | recent_deployments: trạng thái, giờ, commit | — | — | — |
| 13 | "Import ACA báo lỗi 500 lúc <giờ>" | vercel_logs requests httpStatus >= 500 + path /api/enrollment/import, rồi runtime theo requestId; chỉ nêu giờ và route | — | — | — |
| 14 | "Supabase có lỗi gì trong 1 giờ qua" | supabase_logs postgres_logs ERROR/FATAL, nêu sql_state và bảng | — | — | — |
| 15 | "Tasks - Work làm được gì?" | trả lời thường, KHÔNG tag @Bảo | — | — | — |
| 16 | Câu bot không tra được | "Bot không tra được, cần @Bảo xem" có tag | — | — | — |
```

- [x] **Step 8: Chạy test, phải pass**

Run: `npm run typecheck && npm test`
Expected: tất cả PASS.

- [x] **Step 9: Commit (chỉ khi Bảo đã cho phép)**

```bash
git add src/slack src/access/resolve.ts src/handle.ts src/handle.test.ts src/actions/recovery.test.ts src/actions/decide.test.ts src/agent/prompt.ts evals/cases.md
git commit -m "feat(answers): tag Bảo only when needed; thread lines carry UTC times"
```

---

### Task 9: Deploy và kiểm trên production

**Files:**
- Modify (chỉ khi kết quả buộc phải sửa): `src/tools/log-tools.ts` (`PERF_FILTER`), `evals/cases.md` (ghi điểm)

- [x] **Step 1: Toàn bộ test**

Run: `npm run typecheck && npm test`
Expected: tất cả PASS. Báo Bảo kết quả và **chờ Bảo cho phép push**.

- [x] **Step 2: Deploy**

Bảo cho phép → `git push origin main`. Kiểm: `vercel ls eps-slack-bot --scope baovothuongs-projects` có deployment mới `Ready`.

- [x] **Step 3: Kiểm ROUTE_PERF_LOGS của portal**

Run (trong `~/Project/Web/agent-portal`): `vercel env ls production | grep ROUTE_PERF_LOGS`
Expected: có dòng `ROUTE_PERF_LOGS`. Không có thì eval 11 chỉ kiểm được nhánh "ROUTE_PERF_LOGS may be off" (ghi lại, không bật thay Bảo).

- [ ] **Step 4: Chạy eval 11–16 ở `#bot_testing` (`<SLACK_CHANNEL_ID>`)**

Tag bot bằng từng câu ở `evals/cases.md` mục 11–16, ghi điểm Cause/Action/Privacy vào bảng. Song song đọc `tool_calls` của các lượt đó (giờ có `ok:false` + `error` khi tool lỗi). Chỉ đọc, chạy trong `~/Project/Web/agent-portal`:
```bash
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw "select updated_at, status, tool_calls, error from slack_bot.requests where channel_id = '<SLACK_CHANNEL_ID>' order by updated_at desc limit 10" -o json
```
(JSON của `db query` sắp key theo ABC, không theo thứ tự cột.)

- [ ] **Step 5: Sửa `PERF_FILTER` nếu cần**

Nếu Step 3 có ROUTE_PERF_LOGS mà eval 11 trả `samples: 0`: đổi trong `src/tools/log-tools.ts`
```ts
export const PERF_FILTER = "perf";
```
thành
```ts
export const PERF_FILTER = '"[perf:"';
```
sửa kỳ vọng `filter: "(perf)"` trong test `route_performance` thành `filter: '("[perf:")'`, chạy lại `npm test`, xin Bảo push lại, chạy lại eval 11.

- [ ] **Step 6: Báo Bảo**

Báo: kết quả Phase 0 (mục dưới), điểm eval 11–16, tool nào lỗi trong `tool_calls`. Cập nhật memory `project_slack_support_bot.md`: commit/deploy của Phase 0 + 1a, việc còn treo.

---

## Kết quả Phase 0

(Điền sau Task 2 Step 10: từng check ok/lỗi; khoá sự kiện log Vercel; khoá deployment; nguồn log Supabase; quyền + hạn token GitHub; việc Bảo đã làm.)

26/11, trước khi deploy: kiểm hình dạng API bằng Vercel CLI 64.5 trên project portal. Chỉ in tên khoá, không in giá trị.
- Sự kiện runtime (`vercel.log`) có `timestamp`, `message`, `level`, `requestPath`, `requestMethod`, `requestId`, `deploymentId`, `source`. Ngoài ra có `attributes`, `branch`, `domain`, `environment`, `isSystemLog`, `projectId`, `region`, `runtime`, `service`, `spanId`, `stream`, `traceId`, `truncated`. `select` của CLI không có `timestamp` mà API vẫn trả, nên `toLogRow` (Task 3) dựa vào `timestamp` được.
- Sự kiện request (`vercel.proxy_response`) có `timestamp`, `httpStatus`, `requestPath`, `requestMethod`, `requestId`, `route`, `cacheResult`, `pathType`. Có cả `clientIpCountry` và `clientUserAgent`, nhưng `select` của bot không lấy hai trường này.
- `GET /v6/deployments` có `state` và `readyState` (`READY`), `created` (số ms), `meta.githubCommitSha` / `githubCommitMessage` / `githubCommitRef`.
- Dòng perf (Task 4 / Task 9 Step 3, 5): `vercel logs -q 'perf'` trên 6 giờ gần nhất trả 200/200 dòng `[perf:…]`. `parsePerfLine` đọc được cả 200/200, dòng nào cũng có `route_total`. Portal có `ROUTE_PERF_LOGS` trên Production. Vì vậy `PERF_FILTER = "perf"` giữ nguyên, không cần đổi.
- 26/11 20:06 VN: chạy `vercel crons run /api/cron/daily --project eps-slack-bot --scope baovothuongs-projects` (CLI 64.5 có lệnh này, không cần Bảo bấm) trên deploy 9cbbd6f. Kết quả 10/11 OK: slack, anthropic, db_reader, db_writer, schema, cleanup (0 thẻ hết hạn), portal_secret; `vercel_deployments` READY, khoá như giả định; `supabase_logs` OK (SUPABASE_PAT của bot còn dùng được), nguồn 1 giờ qua: edge_logs=704, postgrest_logs=107, supavisor_logs=66, realtime_logs=25, postgres_logs=2; `github` quyền admin,maintain,push,triage,pull, **hết hạn sau 18 ngày (~14/12)**.
- **`vercel_logs` LỖI 403.** Cùng request (`POST /v1/observability/events?teamId=…`, cả `vercel.log` lẫn `vercel.proxy_response`) gửi bằng `vercel api` với token đăng nhập CLI thì 200. Token của bot là token thủ công tên "eps-slack-bot", phạm vi đúng team, không hết hạn, và chính token đó gọi `/v6/deployments` được. `/v1/observability/events` không có trong spec API công khai (`vercel api list`), cộng đồng Vercel cũng báo 403 khi đọc log bằng token không phải của CLI. Kết luận: API log nội bộ này không nhận token thủ công, tạo token mới cũng vậy. Hệ quả: `vercel_logs` và `route_performance` chưa chạy được trên production; tool `vercel_errors` cũ (14/11) dùng cùng API nên trước giờ cũng chưa từng chạy. Chờ Bảo chọn hướng (Log Drain / API runtime-logs công khai theo từng deployment / bỏ log Vercel).
- Code: 7 commit 7d97871..9cbbd6f trên origin/main (Task 1, Task 2, Task 3–6 gộp, Task 7, Task 8, biên log của Codex, sửa biên log), từng commit đã chạy typecheck + test riêng; deploy production Ready 20:04:54 26/11.

## Self-review

- Spec Phase 0 (kiểm secret, hạn token, kênh ops = `#bot_testing`) → Task 2. Spec §5.2: `vercel_logs` → Task 3, `route_performance` → Task 4, `recent_deployments` + `db_health` → Task 5, `supabase_logs` → Task 6. Lỗi `tool_calls` (§2) → Task 7. D9 + giờ UTC + prompt + eval → Task 8. Deploy + eval → Task 9.
- `db_health` cần `pg_read_all_stats` và `usage on schema extensions`: thuộc rollout R1 của Phase 1b; trước đó tool vẫn chạy, phần thiếu quyền báo lỗi riêng (đã test).
- Đã đối chiếu với code thật ngày 25/11/2026:
  - SDK 1.8: `runRunnableTool` gọi `tool.parse` rồi `tool.run`, lỗi ném ra thành `is_error`, nên bọc 2 hàm này là đủ.
  - `betaZodTool` trả object thường có `type: "custom"`, nên spread giữ nguyên định nghĩa tool.
  - `canDecide` cấm tự duyệt (trừ owner), nên `otherApproverExists` loại người yêu cầu ra.
  - Ràng buộc `slack_bot_users_linked_for_write` bắt người có ô Approve phải gắn account portal.
  - Route dry-run trả 401 khi sai secret, 400 khi body rỗng (chưa đụng DB).
  - Dòng perf của portal đúng dạng `[perf:<label>] status=<n> <name>=<x.x>ms`.
  - Trường edge_logs lấy từ lần kiểm 12/11 (memory).
  - Project Vercel `eps-slack-bot` có trong team `baovothuongs-projects`.
  - tsconfig gồm cả file test, nên test cũng phải qua typecheck.
- PII: mọi chuỗi log đi qua `redactLog`, mọi kết quả nhiều tầng (`db_health`, `supabase_logs`) đi qua `redactLogValue`. Cách che theo hình dạng giá trị, không theo tên cột. Chặn PII trong câu trả lời Slack là việc của Phase 1b.
- Codex review vòng 1 (26/11), cả 5 điểm đúng, đã sửa, có trả lời `[claude · 26/11]` dưới từng comment:
  - P1 Task 2: cron vẫn báo khi DB hoặc biến môi trường hỏng; thêm `test/cron-daily.test.ts`.
  - P0 Task 3: `redactLog` viết lại, che mọi chuỗi trong ngoặc; thêm `redactLogValue`.
  - P0 Task 6: bỏ `maskSearch` / `cleanLogValue`, che đệ quy, giới hạn `MAX_RESULT_CHARS`.
  - P1 Task 7: `failure()` thay `refusal()`, nhận `error` / `rejected` / mục `{ error }`.
  - P1 Task 8: tra người duyệt lỗi thì vẫn đăng thẻ, tag Bảo.

  Test mới của Task 7 và 8 đã chạy bằng vitest + typecheck trên bản sao repo (kèm `redactLog` của Task 3). Với code cũ thì đúng các test đó fail. Mã che của Task 3 và mong đợi của test Task 6 đã chạy bằng script Node, trên đúng code trong plan. Test Task 6 chưa chạy bằng vitest, vì cần code Task 1, 3, 4.
- Tên dùng xuyên task: `queryVercelEvents`, `vercelApi`, `VercelEvent`, `EventSource`, `querySupabaseLogs` (Task 1) → Task 2, 3, 4, 5, 6; `resolveWindow`, `windowInput`, `userFilter`, `VERCEL_HISTORY_MINUTES` (Task 3) → Task 4, 6; `redactLog`, `redactLogValue` (Task 3) → Task 5, 6, 7; `logTools` đổi ở Task 3 → 4 → 6; `opsTools` (Task 5); `trackTools`, `ToolCall` (Task 7); `otherApproverExists` (Task 8).
