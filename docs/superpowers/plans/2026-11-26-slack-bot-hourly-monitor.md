# Slack bot — canh lỗi mỗi giờ (Supabase + Vercel) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mỗi giờ bot tự xem log Supabase, log Vercel (nếu API cho đọc), deploy và portal còn trả lời không. Lỗi vượt ngưỡng thì mở một sự cố ở kênh ops: một tin cho mỗi loại lỗi, sửa số tại chỗ, tự đóng khi hết. Sự cố mới được bot tự chẩn đoán; nếu là lỗi code portal thì bot tự mở PR sửa (tối đa 1 PR/ngày) để Bảo review rồi merge.

**Architecture:** Repo `eps-slack-bot` (Vercel Functions, TypeScript) cộng 1 file SQL chạy trên DB production. Cron mới `api/cron/monitor.ts` chạy phút 5 mỗi giờ và đọc giờ tròn vừa qua. `src/monitor/` có 3 lớp: bộ thu tín hiệu (`collect.ts`, `vercel-runtime.ts`: chỉ gọi API, trả trường kỹ thuật đã che), luật thuần (`rules.ts`: ngưỡng, dấu vân tay, quyết định mở / cập nhật / báo lại / đóng), lớp tác dụng (`store.ts` bảng `slack_bot.incidents`, `message.ts` tin Slack, `run.ts` điều phối, `diagnose.ts` đưa sự cố mới cho đúng bot trả lời nhanh `runAgent`, `mute.ts` nút Mute). Đề xuất sửa code đi qua workflow `slack-bot-code-change.yml` có sẵn trong repo portal: mở PR, không merge.

**Tech Stack:** Node 22, TypeScript strict (`noUncheckedIndexedAccess`), vitest 2, `postgres` (postgres.js), `@slack/web-api`, `@vercel/functions` (`waitUntil`), Anthropic SDK 1.8 qua `runAgent` có sẵn, Supabase Management API (log), Vercel REST API.

Nguồn: spec `agent-portal/docs/superpowers/specs/2026-11-25-slack-bot-on-call-design.md` §5.6 và Phase 4 (viết cho cron 5 phút); §5.4 (điều tra sâu) chưa làm. Bảo chốt 26/11/2026: "hourly check lỗi supabase hay vercel rồi fix luôn"; thử API log công khai của Vercel trước (Task 1); "2 oke" = viết plan code này trước khi code. Trạng thái: ĐÃ DEPLOY (repo eps-slack-bot, 251eaa5, 26/11/2026); phần tự mở PR sửa lỗi xem spec.

Toàn bộ code dưới đây đã chạy thử (26/11): áp lần lượt Task 1 → 11 lên bản sạch 9cbbd6f, sau mỗi task `tsc --noEmit` sạch và `vitest run` xanh, số test ghi ở từng task.

## Global Constraints

- Mọi lệnh giả định `export PATH=$HOME/.nvm/versions/node/v22.12.0/bin:/opt/homebrew/bin:$PATH` (Node 22, `vercel`, `gh`, `supabase`) và đang ở `~/Project/Web/eps-slack-bot-oncall` (worktree nhánh `feat/on-call-phase-0-1a`; gốc 9cbbd6f = `origin/main` = bản bot đang chạy).
- **Không commit, không push khi Bảo chưa bảo.** Bước Commit chỉ chạy khi Bảo đã cho phép. Push `main` của eps-slack-bot = deploy production của bot. Trước mỗi lần push: `git fetch origin && git log --oneline HEAD..origin/main` phải rỗng (Codex cũng push repo này); có commit lạ thì dừng, báo Bảo.
- **SQL trên production chỉ chạy khi Bảo OK** (Task 11 Step 1). Không chạy query dò hay vòng lặp lên DB lúc prod đang nghẽn.
- **Không đăng PII ra Slack.** Tin sự cố chỉ dựng từ `IncidentDetail`: mức lỗi, SQLSTATE, mã HTTP, method, route mẫu, role DB có trong `DB_ROLES`, id deploy, loại commit. Không chữ log, không path thô, không email, không tên. Đề bài gửi model cũng chỉ có các trường đó.
- Cron không đọc bảng portal (chỉ API log và bảng `slack_bot.*`), nên vẫn chạy được lúc DB portal nghẽn (luật Bảo 07/11).
- Không trả tiền phút GitHub Actions (Bảo chốt 25/11): bot tự mở PR tối đa `MONITOR_AUTOFIX_PER_DAY` lần mỗi ngày (mặc định 1), quá thì thành thẻ Approve.
- Merge luôn do người bấm. Khi tự chạy, bot không merge, không deploy, không sửa data, không đổi quyền, không import.
- Chỉ tag @Bảo khi nặng (Bảo chốt 25/11). Kênh báo = `OPS_CHANNEL_ID` (#bot_testing).
- Giờ trong tin Slack ghi UTC, như mọi chỗ khác của bot. Hạn mức theo ngày dùng ngày Chicago (`TODAY` trong `src/log.ts`).
- Comment trong code tiếng Việt, có ngày. Tên test tiếng Anh. Đề bài cho model trong `incidentBrief` viết tiếng Việt để model trả lời tiếng Việt. README tiếng Anh như phần còn lại của README.
- Dữ liệu trong test là dữ liệu giả.

## Khác spec §5.6 (đã chọn; Bảo đổi được)

| Spec (cron 5 phút) | Plan này (mỗi giờ) | Lý do |
|---|---|---|
| Cron 5 phút, cửa sổ 10 phút | Phút 5 mỗi giờ, đọc giờ tròn vừa qua | Bảo chọn mỗi giờ (26/11); trễ 5 phút để log kịp vào |
| 5xx theo route từ `vercel.proxy_response` | 5xx của Supabase API (edge_logs) luôn có; 5xx và lỗi server của portal chỉ khi Task 10 làm được | Observability API trả 403 cho token thủ công của bot |
| Lỗi runtime / Postgres theo message đã chuẩn hoá | Theo loại lỗi cố định (`errorKind`), SQLSTATE, route mẫu, role DB | Chữ log có thể chứa dữ liệu khách |
| Báo lại khi gấp 5 lần hoặc sau 1 giờ | Gấp 5 lần hoặc sau 6 giờ | Mỗi giờ mới có một lượt: "sau 1 giờ" thành báo mỗi lượt |
| Tag khi 5xx ≥ 20 trong 10 phút | ≥ 20 trong 1 giờ trên một route | Chỉ có số theo giờ |
| Tag khi kéo dài > 30 phút mà điều tra chưa ra | Lần báo lại của sự cố đã mở ≥ 3 giờ thì tag | Chưa có điều tra sâu (Phase 2) để biết "chưa ra" |
| Tự điều tra sâu (Phase 2) | Chẩn đoán 1 lượt bằng bot trả lời nhanh; đề xuất sửa code thì tự mở PR (≤ 1/ngày) | Phase 2 chưa có; Bảo chốt #4 (25/11): mở PR không cần duyệt, chỉ merge cần |
| Mute cho người có Approve hoặc Merge code | Chỉ Approve | Ô Merge code tới Phase 3 mới có |
| Bảng B3: `sample text`, không có `uptime` | `detail jsonb` (chỉ trường đã che); thêm kind `uptime`, `muted_by_slack`, `diagnosed_at`, `resolved_at`; quyền thêm `delete`; `investigation_id` để Phase 2 thêm | Không lưu chữ log; dọn dòng test |
| — | Thêm tín hiệu portal không trả lời (uptime) | Sự cố 06–07/11: portal treo mà không ai được báo |
| Bot tự canh chính nó (`handleMention` lỗi ≥ 3 lần / 30 phút) | Không thêm | Đã có: mỗi lỗi `handleMention` đều báo kênh ops (`src/handle.ts:178`), event hết 3 lần thử cũng báo (`api/cron/retry.ts:29`) |
| "Xong khi": lỗi giả trên bản preview | Lỗi giả vô hại trên production: 6 lần `select 1/0` bằng role `slack_bot_reader` | Cron chỉ chạy trên production; lỗi này không đụng dữ liệu |

## File Structure

| File | Trách nhiệm | Task |
|---|---|---|
| `src/monitor/sql.ts` (mới) | 2 câu SQL log Supabase: Postgres lỗi, edge 5xx | 1 |
| `src/health/checks.ts` | Thêm phép thử: SQL của bộ canh lỗi, API runtime-logs Vercel, quyền chạy workflow | 1 |
| `src/tools/vercel-api.ts` | `sampleRuntimeLogs`: đọc luồng runtime-logs có giới hạn giờ / dòng | 1 (đã có trong worktree) |
| `src/tools/safe-log.ts` | export `DB_ROLES` | 1 |
| `sql/2026-11-26-incidents.sql` (mới) | Bảng `slack_bot.incidents` | 2 |
| `src/monitor/rules.ts` (mới) | Kiểu, ngưỡng, khung giờ, gộp tín hiệu, quyết định mở / cập nhật / đóng (hàm thuần) | 3 |
| `src/monitor/collect.ts` (mới) | Bộ thu: Postgres, edge 5xx, deploy, uptime; chạy song song | 4, 10 |
| `src/monitor/store.ts` (mới) | Đọc / ghi `slack_bot.incidents` | 5, 7, 8, 9 |
| `src/monitor/message.ts` (mới) | Chữ và block của tin sự cố; đăng, sửa, báo trong thread | 5 |
| `src/monitor/run.ts` (mới) | Một lượt canh lỗi | 6, 7 |
| `api/cron/monitor.ts` (mới), `vercel.json` | Cron mỗi giờ | 6 |
| `src/actions/requester.ts` (mới) | Người yêu cầu "monitor", không tag ai | 7 |
| `src/monitor/diagnose.ts` (mới) | Chẩn đoán sự cố mới; tự mở PR | 7, 8 |
| `src/actions/decide.ts`, `api/github/callback.ts`, `src/handle.ts`, `src/env.ts`, `src/log.ts` | Export để dùng lại; 2 biến môi trường hạn mức | 7, 8 |
| `src/monitor/mute.ts` (mới), `api/slack/interactions.ts` | Nút Mute 24h | 9 |
| `src/monitor/vercel-runtime.ts` (mới) | Lỗi của portal từ API runtime-logs (chỉ khi Kết quả Task 1 cho phép) | 10 |
| `test/integration/incidents.test.ts` (mới), `README.md` | Test store trên production; tài liệu | 11 |

## Code có sẵn mà plan dùng (trích từ 9cbbd6f)

```ts
// src/agent/run.ts — đúng bot trả lời nhanh: Claude + tool tra DB / log / code, trả 2 dòng
type Allowed = Extract<BotAccess, { kind: "allowed" }>;
export async function runAgent(input: { access: Allowed; session: ImportSession; content: Anthropic.Beta.BetaContentBlockParam[] })
// trả { text: string; usage: { input: number; output: number; cacheRead: number }; toolCalls: { name: string; ok: boolean; error?: string }[] }

// src/access/resolve.ts
export type BotAccess =
  | { kind: "none"; reason: "not_listed" | "account_disabled" }
  | { kind: "allowed"; email: string; isOwner: boolean; ask: true; diagnose: boolean; changeAccess: boolean;
      editCode: boolean; approve: boolean; portalEmail: string | null };
export async function loadBotAccess(slackEmail: string): Promise<BotAccess>

// src/tools/import-tools.ts — session của một lượt; propose_code_change đẩy đề xuất vào session.proposals
export type ImportSession = { files: Map<string, { name: string; data: Buffer }>; actorEmail: string | null;
  lastCorrected: { filename: string; data: Buffer } | null; rowErrors: { row: number; reason: string }[];
  shareRequested: boolean } & ProposalSession;   // ProposalSession = { proposals: …[]; lastDryRun: … }

// src/handle.ts (hiện là hàm nội bộ; Task 7 export)
async function persistProposals(eventId: string, session: ImportSession,
  input: { event: EventPayload; threadTs: string; access: Allowed }): Promise<string[]>   // lưu đề xuất vào slack_bot.pending_actions
async function postUnshownCards(eventId: string, options: { missingFileNotice: boolean }): Promise<number>  // đăng thẻ Approve còn thiếu

// src/log.ts — hạn mức theo ngày Chicago, một dòng slack_bot.requests mỗi lượt
export type EventPayload = { user: string; channel: string; ts: string; thread_ts?: string };
export async function reserveRequest(input: { eventId: string; slackUserId: string; email: string; channelId: string;
  threadTs: string; limit: number | null }): Promise<string | null>   // null = hết hạn mức hôm nay; cùng eventId không tốn lượt mới
export async function finishRequest(id: string, outcome: { status: "answered" | "error";
  toolCalls?: { name: string; ok: boolean; error?: string }[]; usage?: { input: number; output: number; cacheRead: number }; error?: string }): Promise<void>

// src/actions/store.ts — đề xuất chờ duyệt
export type PendingAction = { id: string; kind: ActionKind; summary: string; payload: Record<string, unknown>;
  requested_by_slack: string; requested_by_email: string; requester_portal_email: string | null;
  channel_id: string; thread_ts: string; message_ts: string | null; status: ActionStatus };
export type ClaimResult = { kind: "claimed"; action: PendingAction } | { kind: "gone" } | { kind: "duplicate" };
export async function unshownActions(eventId: string): Promise<PendingAction[]>
export async function claimDecision(id: string, decision: "approved" | "rejected", by: { slack: string; email: string }): Promise<ClaimResult>
export async function finishAction(id: string, status: "running" | "done" | "failed" | "interrupted", result: string): Promise<void>

// src/actions/decide.ts (hiện là hàm nội bộ; Task 8 export). Workflow lấy dòng đầu của request làm tiêu đề PR.
async function dispatchCodeChange(action: PendingAction): Promise<string>  // POST …/actions/workflows/slack-bot-code-change.yml/dispatches, trả link workflow

// src/slack/client.ts
export function slack(): WebClient
export async function slackEmailOf(userId: string): Promise<string | null>
export function ownerMention(): Promise<string | null>           // "<@U…>" của BOT_OWNER_EMAIL, có cache
export async function reply(channel: string, threadTs: string, text: string, eventId: string): Promise<string>  // đổi "@Bảo" thành tag thật
export async function whisper(channel: string, user: string, text: string): Promise<void>                    // tin chỉ người đó thấy

// src/tools/*.ts
export async function querySupabaseLogs(input: { sql: string; start: Date; end: Date }): Promise<Record<string, unknown>[]>  // ném "Supabase logs <status>: …"
export async function vercelApi(path: string, init?: { method?: "GET" | "POST"; body?: unknown; reason?: string }): Promise<Response>  // tự thêm teamId
export function toDeploymentRow(raw: Record<string, unknown>): { id: string; state: string; created: string | null; ready: string | null;
  commit: string | null; commit_type: string | null; author: string | null; url: string | null }
export function safeLogMessage(value: string): string   // "[log text redacted; kind=<loại>; sqlstate=<mã>]"
export function safeLogPath(value: string): string      // "/api/tasks/[redacted-segment]"; path không phải API → "[redacted-path]"
export function redact(text: string, maxLength = 300): string

// src/health/checks.ts — cron hằng ngày (api/cron/daily.ts, 13:00 UTC) chạy mọi Check, log "[health]", chỉ báo Slack khi có lỗi / cảnh báo
export type Check = { name: string; run: () => Promise<{ detail: string; warn?: boolean }> };
```

Postgres phía bot: `writer()` (`src/db.ts`) là postgres.js với role `slack_bot_writer`, chỉ thấy schema `slack_bot`; `timestamptz` trả về `Date`, `jsonb` trả về object. Log Supabase đọc qua `GET /v1/projects/<ref>/analytics/endpoints/logs` (ClickHouse SQL trên bảng `logs`, tối đa 24 giờ mỗi lần, giữ 7 ngày). Trường đã kiểm 09/11 và 12/11: Postgres `log_attributes['parsed.error_severity' | 'parsed.sql_state_code' | 'parsed.user_name']`; edge `log_attributes['request.method' | 'request.path' | 'response.status_code']` (status là chuỗi); cột `event_message`, `timestamp`.

---

### Task 1: Phép thử trong cron hằng ngày (deploy trước, ghi kết quả)

Trước khi viết bộ canh lỗi, cần biết chắc 4 điều trên production, bằng chính token của bot:

- (a) 2 câu SQL log Supabase có chạy được không, và cột giờ trả về dạng gì.
- (b) 23 giờ qua có bao nhiêu lỗi nền, để chỉnh ngưỡng.
- (c) API runtime-logs công khai của Vercel có nhận token của bot không, và có trả log cũ không. Điều này quyết định có làm Task 10 hay không.
- (d) Token GitHub có được chạy workflow sửa code không (cần cho Task 8).

Phần (c) đã code trong worktree theo lựa chọn của Bảo ngày 26/11, chưa commit. Task này thêm (a), (b) và (d).

**Files:**
- Create: `src/monitor/sql.ts`
- Modify: `src/tools/safe-log.ts` (export `DB_ROLES`), `src/health/checks.ts`, `src/health/checks.test.ts`
- Đã có trong worktree (Step 0): `src/tools/vercel-api.ts`, `src/tools/vercel-api.test.ts`, phần `vercel_runtime_logs` của `src/health/checks.ts`

**Interfaces:**
- Consumes: `querySupabaseLogs`, `vercelApi`, `env().githubToken`, `env().portalRepo`, `Check` (trích ở trên).
- Produces:
  - `POSTGRES_ERRORS_SQL: string` với cột ra `severity, sql_state, db_role, sample_message, n, first_ts, last_ts`. `sample_message` chỉ dùng để phân loại bằng `errorKind`, không ra khỏi `collect.ts`.
  - `EDGE_5XX_SQL: string` với cột ra `method, path, status_code, n, first_ts, last_ts`.
  - `export const DB_ROLES: Set<string>`.
  - `sampleRuntimeLogs(deploymentId: string, maxMs = 8_000, maxLines = 200): Promise<{ status: number; entries: Record<string, unknown>[] }>`. `status` 0 nghĩa là không có phản hồi trong `maxMs`.
  - `describeRuntimeSample(entries: Record<string, unknown>[], now: Date): string`.
  - `describeMonitorRows(pg: Record<string, unknown>[], edge: Record<string, unknown>[]): string`.
  - Check mới `vercel_runtime_logs`, `supabase_monitor_sql`, `github_dispatch`.

- [ ] **Step 0: Phần dò Vercel (chỉ khi bắt đầu từ 9cbbd6f sạch)**

Trong worktree `eps-slack-bot-oncall` phần này đã có: `git diff --stat` hiện đúng 4 file `src/health/checks.test.ts`, `src/health/checks.ts`, `src/tools/vercel-api.test.ts`, `src/tools/vercel-api.ts` (153 dòng thêm, 3 dòng bỏ). Bắt đầu từ bản sạch thì áp 4 diff dưới (`git apply` hoặc sửa tay).

`sampleRuntimeLogs` gọi `GET /v1/projects/{id}/deployments/{dep}/runtime-logs`. API này trả JSON Lines và không tự đóng luồng, nên đọc tới `maxMs` hoặc `maxLines` thì huỷ cả request lẫn reader. Spec công khai liệt kê các trường: `level` (debug, error, fatal, info, trace, warning), `message`, `requestMethod`, `requestPath`, `responseStatusCode`, `source` (delimiter, edge-function, edge-middleware, request, serverless), `timestampInMs`. Spec không có tham số thời gian, nên chưa biết API có trả log cũ hay không.

<!-- plan-file: w0 diff src/tools/vercel-api.ts -->
```diff
--- a/src/tools/vercel-api.ts
+++ b/src/tools/vercel-api.ts
@@ -79,6 +79,75 @@
 }
 
 /**
+ * API log công khai theo từng deployment: GET /v1/projects/{id}/deployments/{dep}/runtime-logs
+ * (2026-11-26). Lý do thử: /v1/observability/events ở trên không có trong spec công khai và trả
+ * 403 cho token thủ công của bot. Spec của API này không có tham số thời gian, trả một luồng
+ * JSON Lines không tự đóng, nên chỉ đọc tối đa `maxMs` ms hoặc `maxLines` dòng rồi cắt.
+ * status 0 = không có phản hồi trong `maxMs`.
+ */
+export async function sampleRuntimeLogs(
+  deploymentId: string,
+  maxMs = 8_000,
+  maxLines = 200,
+): Promise<{ status: number; entries: Record<string, unknown>[] }> {
+  const e = env();
+  const url = new URL(
+    `/v1/projects/${encodeURIComponent(e.vercelPortalProjectId)}/deployments/${encodeURIComponent(deploymentId)}/runtime-logs`,
+    API_BASE,
+  );
+  url.searchParams.set("teamId", e.vercelTeamId);
+  const controller = new AbortController();
+  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
+  // Hết giờ thì huỷ cả request lẫn reader: read() đang chờ sẽ trả done thay vì treo.
+  const timer = setTimeout(() => {
+    controller.abort();
+    void reader?.cancel().catch(() => undefined);
+  }, maxMs);
+  const entries: Record<string, unknown>[] = [];
+  try {
+    let response: Response;
+    try {
+      response = await fetch(url, { headers: { Authorization: `Bearer ${e.vercelToken}` }, signal: controller.signal });
+    } catch (error) {
+      if (controller.signal.aborted) return { status: 0, entries };
+      throw error;
+    }
+    if (!response.ok || !response.body) {
+      await response.body?.cancel().catch(() => undefined);
+      return { status: response.status, entries };
+    }
+    reader = response.body.getReader();
+    const decoder = new TextDecoder();
+    let buffer = "";
+    while (entries.length < maxLines && !controller.signal.aborted) {
+      let chunk: ReadableStreamReadResult<Uint8Array>;
+      try {
+        chunk = await reader.read();
+      } catch {
+        break; // fetch thật báo AbortError khi hết giờ
+      }
+      if (chunk.done) break;
+      buffer += decoder.decode(chunk.value, { stream: true });
+      for (let newline = buffer.indexOf("\n"); newline >= 0; newline = buffer.indexOf("\n")) {
+        const line = buffer.slice(0, newline).trim();
+        buffer = buffer.slice(newline + 1);
+        if (!line || entries.length >= maxLines) continue;
+        try {
+          const parsed: unknown = JSON.parse(line);
+          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) entries.push(parsed as Record<string, unknown>);
+        } catch {
+          // Dòng không phải JSON: bỏ.
+        }
+      }
+    }
+    await reader.cancel().catch(() => undefined);
+    return { status: response.status, entries };
+  } finally {
+    clearTimeout(timer);
+  }
+}
+
+/**
  * Lật trang (100 sự kiện/trang) tới khi giữ được `want` sự kiện, hết trang, hoặc
  * hết `maxPages`. `keep` bỏ sự kiện nhiễu trước khi đếm.
  */
```
<!-- plan-file: w0 diff src/tools/vercel-api.test.ts -->
```diff
--- a/src/tools/vercel-api.test.ts
+++ b/src/tools/vercel-api.test.ts
@@ -4,8 +4,44 @@
   env: () => ({ vercelToken: "tok", vercelTeamId: "team_x", vercelPortalProjectId: "prj_x" }),
 }));
 
-const { composeFilter, eventsBody, queryVercelEvents } = await import("./vercel-api.js");
+const { composeFilter, eventsBody, queryVercelEvents, sampleRuntimeLogs } = await import("./vercel-api.js");
 
+describe("sampleRuntimeLogs (public per-deployment log API)", () => {
+  afterEach(() => vi.unstubAllGlobals());
+
+  const stream = (chunks: string[], close: boolean) =>
+    new ReadableStream<Uint8Array>({
+      start(controller) {
+        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
+        if (close) controller.close();
+      },
+    });
+
+  it("reads JSON lines split across chunks, from the right deployment", async () => {
+    const fetchMock = vi.fn(async (_url: URL, _init?: RequestInit) =>
+      new Response(stream(['{"timestampInMs":1,"le', 'vel":"error"}\n{"timestampInMs":2}\n', "not json\n"], true)),
+    );
+    vi.stubGlobal("fetch", fetchMock);
+    expect(await sampleRuntimeLogs("dpl_1", 1_000)).toEqual({
+      status: 200,
+      entries: [{ timestampInMs: 1, level: "error" }, { timestampInMs: 2 }],
+    });
+    expect(String(fetchMock.mock.calls[0]![0])).toBe(
+      "https://api.vercel.com/v1/projects/prj_x/deployments/dpl_1/runtime-logs?teamId=team_x",
+    );
+  });
+
+  it("stops at the time limit when the stream stays open", async () => {
+    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream(['{"timestampInMs":5}\n'], false))));
+    expect(await sampleRuntimeLogs("dpl_1", 30)).toEqual({ status: 200, entries: [{ timestampInMs: 5 }] });
+  });
+
+  it("returns only the status when the token is refused", async () => {
+    vi.stubGlobal("fetch", vi.fn(async () => new Response("You do not have permission to access this resource.", { status: 403 })));
+    expect(await sampleRuntimeLogs("dpl_1", 1_000)).toEqual({ status: 403, entries: [] });
+  });
+});
+
 describe("composeFilter (same shape as the Vercel CLI)", () => {
   it("pins production and passes the query through", () => {
     expect(composeFilter("runtime", "level:error")).toBe('(environment:"production") AND (level:error)');
```
<!-- plan-file: w0 diff src/health/checks.ts -->
```diff
--- a/src/health/checks.ts
+++ b/src/health/checks.ts
@@ -3,7 +3,7 @@
 import { slack } from "../slack/client.js";
 import { redact } from "../redact.js";
 import { querySupabaseLogs } from "../tools/supabase-api.js";
-import { queryVercelEvents, vercelApi } from "../tools/vercel-api.js";
+import { queryVercelEvents, sampleRuntimeLogs, vercelApi } from "../tools/vercel-api.js";
 
 /**
  * Kiểm sức khoẻ hằng ngày (Phase 0, 2026-11-25): mỗi secret / kết nối bot cần còn
@@ -43,6 +43,18 @@
   return Math.floor((time - now.getTime()) / 86_400_000);
 }
 
+/**
+ * Kết quả thử API log công khai: dòng cũ nhất cách đây bao lâu cho biết API trả cả log cũ hay
+ * chỉ log mới tới (theo dõi trực tiếp). Chỉ có số dòng, tuổi và tên khoá, không có chữ log.
+ */
+export function describeRuntimeSample(entries: Record<string, unknown>[], now: Date): string {
+  const times = entries.map((entry) => entry.timestampInMs).filter((time): time is number => typeof time === "number");
+  if (times.length === 0) return `${entries.length} lines`;
+  const minutesAgo = (time: number) => ((now.getTime() - time) / 60_000).toFixed(1);
+  const keys = [...new Set(entries.flatMap((entry) => Object.keys(entry)))].sort().join(",");
+  return `${entries.length} lines; oldest ${minutesAgo(Math.min(...times))} min ago, newest ${minutesAgo(Math.max(...times))} min ago; keys: ${keys}`;
+}
+
 export function formatHealthReport(results: CheckResult[]): string | null {
   const bad = results.filter((result) => !result.ok || result.warn);
   if (bad.length === 0) return null;
@@ -103,6 +115,23 @@
       },
     },
     {
+      // Thử 26/11 (Bảo chọn): API log công khai có nhận token của bot không, và có trả log cũ
+      // không. Nếu chỉ có log mới tới thì không dùng được cho việc quét lỗi một giờ qua.
+      name: "vercel_runtime_logs",
+      run: async () => {
+        const response = await vercelApi(
+          `/v6/deployments?projectId=${encodeURIComponent(e.vercelPortalProjectId)}&target=production&state=READY&limit=1`,
+        );
+        if (!response.ok) throw new Error(`deployments HTTP ${response.status}`);
+        const body = (await response.json()) as { deployments?: { uid?: string }[] };
+        const deploymentId = body.deployments?.[0]?.uid;
+        if (!deploymentId) return { detail: "no ready production deployment", warn: true };
+        const sample = await sampleRuntimeLogs(deploymentId);
+        if (sample.status !== 200) throw new Error(sample.status === 0 ? "no response within 8 s" : `HTTP ${sample.status}`);
+        return { detail: describeRuntimeSample(sample.entries, new Date()) };
+      },
+    },
+    {
       name: "supabase_logs",
       run: async () => {
         const rows = await querySupabaseLogs({
```
<!-- plan-file: w0 diff src/health/checks.test.ts -->
```diff
--- a/src/health/checks.test.ts
+++ b/src/health/checks.test.ts
@@ -1,6 +1,22 @@
 import { describe, expect, it } from "vitest";
-import { daysUntil, formatHealthReport, runChecks } from "./checks.js";
+import { daysUntil, describeRuntimeSample, formatHealthReport, runChecks } from "./checks.js";
 
+describe("describeRuntimeSample", () => {
+  it("says how old the streamed lines are, without any log text", () => {
+    const now = new Date("2026-11-26T13:30:00Z");
+    expect(
+      describeRuntimeSample(
+        [
+          { timestampInMs: Date.parse("2026-11-26T12:30:00Z"), level: "error", message: "Customer Nguyen" },
+          { timestampInMs: Date.parse("2026-11-26T13:29:30Z"), level: "info", message: "x" },
+        ],
+        now,
+      ),
+    ).toBe("2 lines; oldest 60.0 min ago, newest 0.5 min ago; keys: level,message,timestampInMs");
+    expect(describeRuntimeSample([], now)).toBe("0 lines");
+  });
+});
+
 describe("runChecks", () => {
   it("reports passes, warnings, failures and hangs separately", async () => {
     const results = await runChecks(
```

Run: `npx vitest run src/tools/vercel-api.test.ts src/health/checks.test.ts`
Expected: `Tests 14 passed (14)`

- [ ] **Step 1: Viết test cho phần mới**

Test có 3 phần:

- Tóm tắt dòng runtime log ghi thêm thứ tự dòng (tăng / giảm / lẫn), số dòng theo `source` / `level` và số dòng 5xx. Giá trị lạ đếm vào `other`, để chữ tự do không lọt ra.
- Tóm tắt 2 câu SQL chỉ giữ mức lỗi, SQLSTATE, role có trong danh sách, mã HTTP, số đếm và dạng cột giờ.
- Email và tên giả trong dữ liệu không được có trong kết quả.

<!-- plan-file: w1 diff src/health/checks.test.ts -->
```diff
--- a/src/health/checks.test.ts
+++ b/src/health/checks.test.ts
@@ -1,22 +1,44 @@
 import { describe, expect, it } from "vitest";
-import { daysUntil, describeRuntimeSample, formatHealthReport, runChecks } from "./checks.js";
+import { daysUntil, describeMonitorRows, describeRuntimeSample, formatHealthReport, runChecks } from "./checks.js";
 
 describe("describeRuntimeSample", () => {
-  it("says how old the streamed lines are, without any log text", () => {
+  it("says how old and in what order the streamed lines are, without any log text", () => {
     const now = new Date("2026-11-26T13:30:00Z");
     expect(
       describeRuntimeSample(
         [
-          { timestampInMs: Date.parse("2026-11-26T12:30:00Z"), level: "error", message: "Customer Nguyen" },
-          { timestampInMs: Date.parse("2026-11-26T13:29:30Z"), level: "info", message: "x" },
+          { timestampInMs: Date.parse("2026-11-26T12:30:00Z"), level: "error", source: "serverless", responseStatusCode: 500, message: "Customer Nguyen" },
+          { timestampInMs: Date.parse("2026-11-26T13:29:30Z"), level: "info", source: "Nguyen", responseStatusCode: 200, message: "x" },
         ],
         now,
       ),
-    ).toBe("2 lines; oldest 60.0 min ago, newest 0.5 min ago; keys: level,message,timestampInMs");
+    ).toBe(
+      "2 lines; oldest 60.0 min ago, newest 0.5 min ago; order ascending; source: other=1,serverless=1; level: error=1,info=1; 5xx: 1; keys: level,message,responseStatusCode,source,timestampInMs",
+    );
     expect(describeRuntimeSample([], now)).toBe("0 lines");
   });
 });
 
+describe("describeMonitorRows", () => {
+  it("keeps only levels, SQLSTATEs, known roles, HTTP codes, counts and the time shape", () => {
+    expect(
+      describeMonitorRows(
+        [
+          { severity: "ERROR", sql_state: "23505", db_role: "authenticator", sample_message: "Key (email)=(a@b.com)", n: 7, first_ts: "2026-11-26 10:00:00.123456" },
+          { severity: "FATAL", sql_state: "28P01", db_role: "nguyen_van_a", sample_message: "x", n: 1, first_ts: "x" },
+        ],
+        [
+          { method: "GET", path: "/storage/v1/object/docs/Nguyen.pdf", status_code: "503", n: 4 },
+          { method: "POST", path: "/rest/v1/tasks", status_code: "500", n: 1 },
+        ],
+      ),
+    ).toBe(
+      "postgres 23h: 2 groups (ERROR 23505 authenticator n=7, FATAL 28P01 other n=1); edge 5xx 23h: 2 groups (503 n=4, 500 n=1); first_ts string:9999-99-99 99:99:99.999999",
+    );
+    expect(describeMonitorRows([], [])).toBe("postgres 23h: 0 groups; edge 5xx 23h: 0 groups");
+  });
+});
+
 describe("runChecks", () => {
   it("reports passes, warnings, failures and hangs separately", async () => {
     const results = await runChecks(
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/health/checks.test.ts`
Expected: FAIL, `Tests 2 failed | 4 passed (6)`: `describeRuntimeSample` lệch chuỗi (`AssertionError … Object.is equality`) và `TypeError: describeMonitorRows is not a function`.

- [ ] **Step 3: Viết 2 câu SQL**

Mỗi câu gộp theo khoá của dấu vân tay (Task 4), nên một giờ lỗi chỉ trả vài dòng (`limit 200`). Postgres chỉ lấy ERROR / FATAL / PANIC. Edge lấy mọi mã `5xx`.

<!-- plan-file: t1 new src/monitor/sql.ts -->
```ts
/**
 * Hai câu SQL của bộ canh lỗi trên API log Supabase (ClickHouse, bảng `logs`), 2026-11-26.
 * Tên trường đã chạy được ngày 09/11 và 12/11/2026: log_attributes['parsed.error_severity'],
 * ['parsed.sql_state_code'], ['parsed.user_name'], ['request.method'], ['request.path'],
 * ['response.status_code'] (giá trị là chuỗi), event_message, timestamp.
 * Chỉ dùng count, min, max và like để khỏi phụ thuộc hàm riêng của ClickHouse.
 * Kết quả có chữ log thô (sample_message, path): chỉ code của bot đọc, rồi rút về trường
 * kỹ thuật (src/monitor/collect.ts). Không đưa nguyên văn cho model hay Slack.
 */

export const POSTGRES_ERRORS_SQL = `select log_attributes['parsed.error_severity'] as severity,
  log_attributes['parsed.sql_state_code'] as sql_state,
  log_attributes['parsed.user_name'] as db_role,
  min(event_message) as sample_message,
  count(*) as n,
  min(timestamp) as first_ts,
  max(timestamp) as last_ts
from logs
where source = 'postgres_logs'
  and log_attributes['parsed.error_severity'] in ('ERROR', 'FATAL', 'PANIC')
group by severity, sql_state, db_role
order by n desc
limit 200`;

export const EDGE_5XX_SQL = `select log_attributes['request.method'] as method,
  log_attributes['request.path'] as path,
  log_attributes['response.status_code'] as status_code,
  count(*) as n,
  min(timestamp) as first_ts,
  max(timestamp) as last_ts
from logs
where source = 'edge_logs'
  and log_attributes['response.status_code'] like '5%'
group by method, path, status_code
order by n desc
limit 200`;
```

> [codex review · P1] Hai truy vấn lấy tối đa 200 nhóm theo `n`, nhưng Task 4 đánh dấu `pg`/`edge` là `covered: true` chỉ vì API trả thành công. Khi có hơn 200 nhóm, một sự cố đang mở có thể vắng khỏi kết quả dù lỗi vẫn xảy ra; `planIncidents` sẽ đóng nhầm sự cố đó. Cần phát hiện kết quả bị cắt (ví dụ lấy 201 nhóm hoặc đếm tổng nhóm) và không cho đóng sự cố của nguồn đó, hoặc truy vấn riêng các fingerprint đang mở. Thêm test với một fingerprint đang mở nằm ngoài giới hạn.

- [ ] **Step 4: export DB_ROLES (danh sách role DB được phép hiện tên)**

<!-- plan-file: t1 diff src/tools/safe-log.ts -->
```diff
--- a/src/tools/safe-log.ts
+++ b/src/tools/safe-log.ts
@@ -137,7 +137,7 @@
   "active", "idle", "idle in transaction", "idle in transaction (aborted)", "fastpath function call", "disabled", "unknown",
 ]);
 const WAIT_TYPES = new Set(["-", "Activity", "BufferPin", "Client", "Extension", "InjectionPoint", "IO", "IPC", "Lock", "LWLock", "Timeout"]);
-const DB_ROLES = new Set(`
+export const DB_ROLES = new Set(`
   postgres authenticator anon authenticated service_role pgbouncer dashboard_user supabase_admin
   supabase_auth_admin supabase_storage_admin supabase_realtime_admin supabase_replication_admin
   supabase_read_only_user supabase_functions_admin slack_bot_reader slack_bot_writer
```

- [ ] **Step 5: Thêm 2 check và phần tóm tắt**

- `supabase_monitor_sql` chạy 2 câu SQL trên 23 giờ qua (API log tối đa 24 giờ mỗi lần).
- `github_dispatch` gọi dispatch với một nhánh không tồn tại. GitHub kiểm quyền trước (trả 403 hoặc 404), rồi mới kiểm ref (trả 422). Vì vậy 422 nghĩa là token được phép chạy workflow, và không có gì chạy.
- `vercel_runtime_logs` đọc tối đa 8 giây hoặc 2.000 dòng.

<!-- plan-file: w1 diff src/health/checks.ts -->
```diff
--- a/src/health/checks.ts
+++ b/src/health/checks.ts
@@ -3,7 +3,9 @@
 import { slack } from "../slack/client.js";
 import { redact } from "../redact.js";
 import { querySupabaseLogs } from "../tools/supabase-api.js";
+import { DB_ROLES } from "../tools/safe-log.js";
 import { queryVercelEvents, sampleRuntimeLogs, vercelApi } from "../tools/vercel-api.js";
+import { EDGE_5XX_SQL, POSTGRES_ERRORS_SQL } from "../monitor/sql.js";
 
 /**
  * Kiểm sức khoẻ hằng ngày (Phase 0, 2026-11-25): mỗi secret / kết nối bot cần còn
@@ -43,18 +45,66 @@
   return Math.floor((time - now.getTime()) / 86_400_000);
 }
 
+const RUNTIME_SOURCES = new Set(["delimiter", "edge-function", "edge-middleware", "request", "serverless"]);
+const RUNTIME_LEVELS = new Set(["debug", "error", "fatal", "info", "trace", "warning"]);
+
 /**
  * Kết quả thử API log công khai: dòng cũ nhất cách đây bao lâu cho biết API trả cả log cũ hay
- * chỉ log mới tới (theo dõi trực tiếp). Chỉ có số dòng, tuổi và tên khoá, không có chữ log.
+ * chỉ log mới tới (theo dõi trực tiếp); thứ tự dòng, số dòng theo source / level (giá trị cố
+ * định của spec) và số dòng 5xx cho biết bộ canh lỗi đọc được gì. Không có chữ log.
  */
 export function describeRuntimeSample(entries: Record<string, unknown>[], now: Date): string {
   const times = entries.map((entry) => entry.timestampInMs).filter((time): time is number => typeof time === "number");
   if (times.length === 0) return `${entries.length} lines`;
   const minutesAgo = (time: number) => ((now.getTime() - time) / 60_000).toFixed(1);
+  const tally = (key: string, allowed: Set<string>) => {
+    const counts = new Map<string, number>();
+    for (const entry of entries) {
+      const raw = entry[key];
+      const value = typeof raw === "string" && allowed.has(raw) ? raw : "other";
+      counts.set(value, (counts.get(value) ?? 0) + 1);
+    }
+    return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([value, n]) => `${value}=${n}`).join(",");
+  };
+  const ascending = times.every((time, index) => index === 0 || time >= times[index - 1]!);
+  const descending = times.every((time, index) => index === 0 || time <= times[index - 1]!);
+  const order = ascending ? "ascending" : descending ? "descending" : "mixed";
+  const failures = entries.filter((entry) => typeof entry.responseStatusCode === "number" && entry.responseStatusCode >= 500).length;
   const keys = [...new Set(entries.flatMap((entry) => Object.keys(entry)))].sort().join(",");
-  return `${entries.length} lines; oldest ${minutesAgo(Math.min(...times))} min ago, newest ${minutesAgo(Math.max(...times))} min ago; keys: ${keys}`;
+  return [
+    `${entries.length} lines`,
+    `oldest ${minutesAgo(Math.min(...times))} min ago, newest ${minutesAgo(Math.max(...times))} min ago`,
+    `order ${order}`,
+    `source: ${tally("source", RUNTIME_SOURCES)}`,
+    `level: ${tally("level", RUNTIME_LEVELS)}`,
+    `5xx: ${failures}`,
+    `keys: ${keys}`,
+  ].join("; ");
 }
 
+/**
+ * Kết quả chạy thử 2 câu SQL của bộ canh lỗi (src/monitor/sql.ts) trên log thật: chỉ mức lỗi,
+ * SQLSTATE, role DB có trong danh sách, mã HTTP, số đếm và hình dạng cột giờ (chữ số thay
+ * bằng 9). Chi tiết này có thể lên kênh ops nên không có chữ log hay path.
+ */
+export function describeMonitorRows(pg: Record<string, unknown>[], edge: Record<string, unknown>[]): string {
+  const level = (value: unknown) => (value === "ERROR" || value === "FATAL" || value === "PANIC" ? value : "?");
+  const sqlState = (value: unknown) => (typeof value === "string" && /^[0-9A-Z]{5}$/.test(value) ? value : "?");
+  const role = (value: unknown) => (typeof value === "string" && DB_ROLES.has(value) ? value : "other");
+  const status = (value: unknown) => (/^5\d\d$/.test(String(value)) ? String(value) : "?");
+  const shape = (value: unknown) => `${typeof value}:${String(value).replace(/\d/g, "9").slice(0, 32)}`;
+  const pgText = pg.slice(0, 10).map((row) => `${level(row.severity)} ${sqlState(row.sql_state)} ${role(row.db_role)} n=${Number(row.n)}`).join(", ");
+  const byStatus = new Map<string, number>();
+  for (const row of edge) byStatus.set(status(row.status_code), (byStatus.get(status(row.status_code)) ?? 0) + Number(row.n));
+  const edgeText = [...byStatus].map(([code, n]) => `${code} n=${n}`).join(", ");
+  const sample = pg[0] ?? edge[0];
+  return [
+    `postgres 23h: ${pg.length} groups${pgText ? ` (${pgText})` : ""}`,
+    `edge 5xx 23h: ${edge.length} groups${edgeText ? ` (${edgeText})` : ""}`,
+    ...(sample ? [`first_ts ${shape(sample.first_ts)}`] : []),
+  ].join("; ");
+}
+
 export function formatHealthReport(results: CheckResult[]): string | null {
   const bad = results.filter((result) => !result.ok || result.warn);
   if (bad.length === 0) return null;
@@ -126,12 +176,49 @@
         const body = (await response.json()) as { deployments?: { uid?: string }[] };
         const deploymentId = body.deployments?.[0]?.uid;
         if (!deploymentId) return { detail: "no ready production deployment", warn: true };
-        const sample = await sampleRuntimeLogs(deploymentId);
+        const sample = await sampleRuntimeLogs(deploymentId, 8_000, 2_000);
         if (sample.status !== 200) throw new Error(sample.status === 0 ? "no response within 8 s" : `HTTP ${sample.status}`);
         return { detail: describeRuntimeSample(sample.entries, new Date()) };
       },
     },
     {
+      // Thử 26/11: hai câu SQL của bộ canh lỗi mỗi giờ chạy được trên log thật không, và
+      // 23 giờ qua có bao nhiêu lỗi (để chỉnh ngưỡng trước khi bật báo).
+      name: "supabase_monitor_sql",
+      run: async () => {
+        const start = new Date(now.getTime() - 23 * 3_600_000);
+        const [pg, edge] = await Promise.all([
+          querySupabaseLogs({ sql: POSTGRES_ERRORS_SQL, start, end: now }),
+          querySupabaseLogs({ sql: EDGE_5XX_SQL, start, end: now }),
+        ]);
+        return { detail: describeMonitorRows(pg, edge) };
+      },
+    },
+    {
+      // Token có được chạy workflow sửa code không (bộ canh lỗi tự mở PR). Gọi dispatch với một
+      // nhánh không tồn tại: GitHub kiểm quyền trước (403/404) rồi mới kiểm ref (422), nên 422
+      // nghĩa là được phép, và không có gì chạy.
+      name: "github_dispatch",
+      run: async () => {
+        if (!e.githubToken) return { detail: "GITHUB_TOKEN not set: no code changes", warn: true };
+        const response = await fetch(
+          `https://api.github.com/repos/${e.portalRepo}/actions/workflows/slack-bot-code-change.yml/dispatches`,
+          {
+            method: "POST",
+            headers: {
+              Authorization: `Bearer ${e.githubToken}`, Accept: "application/vnd.github+json",
+              "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "eps-slack-bot",
+            },
+            body: JSON.stringify({ ref: "eps-slack-bot-permission-probe", inputs: {} }),
+            signal: AbortSignal.timeout(10_000),
+          },
+        );
+        await response.body?.cancel().catch(() => undefined);
+        if (response.status === 422) return { detail: "token can start the code-change workflow (422 for the probe ref, nothing ran)" };
+        throw new Error(`token cannot start the code-change workflow (HTTP ${response.status}); needs Actions: Read and write`);
+      },
+    },
+    {
       name: "supabase_logs",
       run: async () => {
         const rows = await querySupabaseLogs({
```

- [ ] **Step 6: Chạy toàn bộ**

Run: `npx tsc --noEmit && npx vitest run`
Expected: typecheck không lỗi; `Tests 148 passed (148)` (bản gốc 143).

- [ ] **Step 7: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/monitor/sql.ts src/tools/safe-log.ts src/tools/vercel-api.ts src/tools/vercel-api.test.ts src/health/checks.ts src/health/checks.test.ts
git commit -m "feat(health): probe the monitor's log queries, the public Vercel runtime-logs API and workflow dispatch" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 8: Deploy và chạy phép thử (chỉ khi Bảo bảo push)**

```bash
git fetch origin && git log --oneline HEAD..origin/main      # phải rỗng
git push origin HEAD:main
vercel ls eps-slack-bot --scope baovothuongs-projects          # đợi deployment mới Ready
date -u +%Y-%m-%dT%H:%M:%SZ                                    # ghi lại làm <ISO>
vercel crons run /api/cron/daily --project eps-slack-bot --scope baovothuongs-projects
vercel logs --project eps-slack-bot --scope baovothuongs-projects --environment production --since <ISO> -q 'health' --json
```

Expected: có một dòng `[health]` chứa kết quả của `vercel_runtime_logs`, `supabase_monitor_sql`, `github_dispatch`. Cron trả 500 khi có check lỗi (cố ý); check lỗi cũng hiện ở #bot_testing. Cron hằng ngày lúc 13:00 UTC chạy lại các check này, không cần làm gì thêm.

- [ ] **Step 9: Ghi kết quả vào mục "Kết quả Task 1" cuối plan, rồi chọn nhánh**

| Check | Kết quả | Làm gì |
|---|---|---|
| `supabase_monitor_sql` | OK, `first_ts string:9999-99-99 99:99:99.999999` hoặc `number:` 16 chữ số | `parseLogTime` (Task 3) đọc được cả hai: giữ nguyên |
| | OK nhưng dạng khác | Thêm dạng đó vào `parseLogTime` và test của nó trước Task 4 |
| | `Supabase logs 400: …` | Sửa câu SQL trong `src/monitor/sql.ts`, deploy, chạy lại Step 8 |
| | Có nhóm `n` ≥ 115 (≥ 5 lần/giờ suốt 23 giờ) | Lỗi nền. Hỏi Bảo trước khi bật cron: nâng `THRESHOLDS` hay để nó thành một sự cố mở dài |
| `vercel_runtime_logs` | HTTP 200, `oldest` ≥ 65 phút trước, số dòng < 2000 | API trả log cũ đủ 1 giờ: làm Task 10 |
| | `oldest` < 60 phút (chỉ có log mới tới), HTTP 403, hoặc không trả lời | Bỏ Task 10, ghi lý do. Lỗi riêng của code portal (route 500 không do Supabase) khi đó không được canh; README ghi rõ (Task 11 Step 3) |
| | Đủ 2000 dòng mà `oldest` < 60 phút (log 1 giờ nhiều hơn trần) | Hỏi Bảo: nâng trần của phép thử để đo lại, hoặc bỏ Task 10 |
| `github_dispatch` | OK (422) | Task 8 chạy được |
| | Lỗi 403 / 404 | Bảo tạo token mới (fine-grained, repo portal, Contents: Read, Actions: Read and write; token cũ hết hạn khoảng 14/12) và cập nhật `GITHUB_TOKEN` trên Vercel. Trong lúc chờ, đặt `MONITOR_AUTOFIX_PER_DAY=0` |

Task 2 → 9 code được trước khi có kết quả. Chỉ chỉnh hằng số theo bảng trên trước Task 11.

---

### Task 2: Bảng `slack_bot.incidents`

**Files:**
- Create: `sql/2026-11-26-incidents.sql`

**Interfaces:**
- Produces: bảng `slack_bot.incidents` gồm `id, fingerprint, kind, severity, status, detail, first_seen, last_seen, count_total, count_at_last_notice, last_notified_at, ops_message_ts, muted_until, muted_by_slack, diagnosed_at, resolved_at, created_at, updated_at`. Index duy nhất `incidents_open_idx (fingerprint) where status <> 'resolved'`. Role `slack_bot_writer` có quyền select, insert, update, delete. Kiểu `Incident` (Task 3) đọc đúng 15 cột đầu.

- [ ] **Step 1: Viết file**

<!-- plan-file: t2 new sql/2026-11-26-incidents.sql -->
```sql
-- =====================================================================
-- Slack bot Phase 4 (2026-11-26): bảng sự cố của bộ canh lỗi mỗi giờ
-- (api/cron/monitor.ts). Chạy trên Portal production sau
-- 2026-11-15-pending-actions.sql. Idempotent.
--
-- Một dòng cho mỗi sự cố, khoá bằng dấu vân tay lỗi:
--   pg|ERROR|23505|authenticator, edge|503|GET|/storage/v1/object,
--   vercel|500|PATCH|/api/tasks/[redacted-segment], deploy|dpl_…, uptime|portal.
-- Mỗi dấu vân tay có tối đa một dòng chưa 'resolved' (incidents_open_idx): hai
-- lượt cron chạy chồng cũng không mở trùng (insert … on conflict do nothing).
-- detail chỉ có trường kỹ thuật đã che (mức lỗi, SQLSTATE, mã HTTP, route mẫu,
-- role DB có trong danh sách, id deploy). KHÔNG có chữ log, KHÔNG có dữ liệu khách.
-- Khác spec B3: detail jsonb thay cho sample text; thêm kind 'uptime',
-- muted_by_slack, diagnosed_at, resolved_at; investigation_id để Phase 2 thêm.
-- =====================================================================

begin;

create table if not exists slack_bot.incidents (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null,
  kind text not null check (kind in ('postgres', 'http_5xx', 'runtime', 'deploy', 'uptime')),
  severity text not null check (severity in ('normal', 'high')),
  status text not null default 'open' check (status in ('open', 'muted', 'resolved')),
  detail jsonb not null default '{}'::jsonb,
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  count_total integer not null check (count_total > 0),
  count_at_last_notice integer not null,
  last_notified_at timestamptz not null default now(),
  ops_message_ts text,
  muted_until timestamptz,
  muted_by_slack text,
  diagnosed_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists incidents_open_idx on slack_bot.incidents (fingerprint) where status <> 'resolved';

-- delete: dọn sự cố cũ và dòng của test tích hợp (test/integration/incidents.test.ts).
grant select, insert, update, delete on slack_bot.incidents to slack_bot_writer;

commit;
```

- [ ] **Step 2: Đọc lại, không chạy**

Task này KHÔNG chạy file lên production; Task 11 Step 1 chạy sau khi Bảo OK. Kiểm bằng mắt hai điều:

- Vị từ `on conflict (fingerprint) where status <> 'resolved'` ở `createIncident` (Task 5) phải trùng đúng vị từ của `incidents_open_idx`, Postgres mới chọn được index này cho `on conflict`.
- Mọi giá trị `kind` / `severity` / `status` mà code ghi đều nằm trong các `check`.

- [ ] **Step 3: Commit (chỉ khi Bảo cho phép)**

```bash
git add sql/2026-11-26-incidents.sql
git commit -m "feat(monitor): incidents table for the hourly error watch" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Luật (hàm thuần)

Mọi quyết định của bộ canh lỗi nằm ở đây, không gọi mạng:

- **Khung giờ:** giờ tròn vừa qua.

> [codex review · P1] `monitorWindow(now)` chỉ đọc giờ ngay trước lúc chạy. Nếu cron lúc `:05` không chạy, chạy muộn qua giờ kế tiếp, hoặc lượt trước lỗi giữa chừng, giờ bị bỏ qua vĩnh viễn; lần sau còn có thể đóng sự cố vì chỉ nhìn một giờ mới. Cần lưu checkpoint cho nguồn log có thể truy vấn lịch sử, xử lý bù các giờ chưa hoàn tất, và tránh đóng sự cố khi một giờ chưa được quan sát. Thêm test cho cron bỏ lỡ một giờ và chạy lại sau ranh giới giờ.

- **Dấu vân tay:** `<nguồn>|…`. Đoạn đầu (`pg`, `edge`, `vercel`, `deploy`, `uptime`) cho biết nguồn.
- **Ngưỡng mở:** Postgres ERROR 5 lần/giờ; FATAL / PANIC 1 lần, luôn nặng; 5xx 5 lần/giờ, từ 20 lần là nặng; lỗi server portal 3 lần/giờ.
- **Mở mới:** nặng trước, nhiều trước, tối đa 5 sự cố mỗi lượt; phần còn lại gộp một dòng.
- **Báo lại trong thread:** khi nặng lên, khi tổng gấp 5 lần lần báo trước, hoặc sau 6 giờ. Đang Mute thì chỉ cộng số.
- **Tag:** sự cố nặng, hoặc lần báo lại của sự cố đã mở ≥ 3 giờ.
- **Đóng:** một giờ không thấy lỗi thì đóng, nhưng chỉ khi nguồn của nó đọc được trọn giờ đó (`covered`). API log hỏng thì không đóng nhầm.

**Files:**
- Create: `src/monitor/rules.ts`
- Test: `src/monitor/rules.test.ts`

**Interfaces:**
- Consumes: `safeLogMessage` (`src/tools/safe-log.ts`).
- Produces:
  - `type IncidentKind = "postgres" | "http_5xx" | "runtime" | "deploy" | "uptime"`; `type Severity = "normal" | "high"`; `type MonitorSource = "pg" | "edge" | "vercel" | "deploy" | "uptime"`.
  - `type IncidentDetail = { source: MonitorSource; level?; sql_state?; error_kind?; db_role?; status?: number; method?; route?; deployment?; commit?: string | null; commit_type?: string | null }`. Các trường có `?` mà không ghi kiểu là `string`.
  - `type Window = { start: Date; end: Date }`.
  - `type Occurrence = { fingerprint; kind; detail; count; first: Date; last: Date }`; `type Signal = Occurrence & { severity: Severity; opens: boolean }`.
  - `type Incident = { id; fingerprint; kind; severity; status: "open" | "muted"; detail; first_seen: Date; last_seen: Date; count_total; count_at_last_notice; last_notified_at: Date; muted_until: Date | null; muted_by_slack: string | null; ops_message_ts: string | null; diagnosed_at: Date | null }`.
  - `type Update = { incident; signal; severity; status: "open" | "muted"; notify: { tag: boolean } | null }`; `type Plan = { create: Signal[]; skipped: Signal[]; update: Update[]; resolve: Incident[] }`.
  - `THRESHOLDS = { pgErrors: 5, http5xx: 5, high5xx: 20, runtimeErrors: 3 }`, `MAX_NEW_PER_RUN = 5`, `RENOTIFY_FACTOR = 5`, `RENOTIFY_AFTER_MS` (6 giờ), `ESCALATE_AFTER_MS` (3 giờ), `HTTP_METHODS: Set<string>`.
  - `monitorWindow(now: Date): Window`; `sourceOf(fingerprint: string): MonitorSource`; `errorKind(message: string): string`.
  - `parseLogTime(value: unknown): Date | null`; `timeIn(value: unknown, window: Window, fallback: "start" | "end"): Date`.
  - `toSignals(occurrences: Occurrence[], rule: { opensAt: number; highAt: number | null }): Signal[]`.
  - `planIncidents(input: { signals: Signal[]; open: Incident[]; covered: ReadonlySet<MonitorSource>; now: Date }): Plan`.

- [ ] **Step 1: Viết test**

<!-- plan-file: t3 new src/monitor/rules.test.ts -->
```ts
import { describe, expect, it } from "vitest";
import {
  errorKind, monitorWindow, parseLogTime, planIncidents, timeIn, toSignals,
  type Incident, type MonitorSource, type Signal,
} from "./rules.js";

const at = (iso: string) => new Date(iso);
const window = { start: at("2026-11-26T10:00:00Z"), end: at("2026-11-26T11:00:00Z") };
const now = at("2026-11-26T11:05:00Z");

const signal = (over: Partial<Signal> = {}): Signal => ({
  fingerprint: "pg|ERROR|23505|authenticator", kind: "postgres",
  detail: { source: "pg", level: "ERROR", sql_state: "23505", error_kind: "unique_violation", db_role: "authenticator" },
  count: 6, first: at("2026-11-26T10:03:00Z"), last: at("2026-11-26T10:58:00Z"),
  severity: "normal", opens: true, ...over,
});

const incident = (over: Partial<Incident> = {}): Incident => ({
  id: "I1", fingerprint: "pg|ERROR|23505|authenticator", kind: "postgres", severity: "normal", status: "open",
  detail: { source: "pg", level: "ERROR", sql_state: "23505", error_kind: "unique_violation", db_role: "authenticator" },
  first_seen: at("2026-11-26T09:10:00Z"), last_seen: at("2026-11-26T09:50:00Z"),
  count_total: 6, count_at_last_notice: 6, last_notified_at: at("2026-11-26T10:05:00Z"),
  muted_until: null, muted_by_slack: null, ops_message_ts: "111.1", diagnosed_at: null, ...over,
});

const all = new Set<MonitorSource>(["pg", "edge", "deploy", "uptime", "vercel"]);

describe("monitorWindow", () => {
  it("reads the last full clock hour", () => {
    expect(monitorWindow(at("2026-11-26T11:05:42Z"))).toEqual(window);
    expect(monitorWindow(at("2026-11-26T11:00:00Z"))).toEqual(window);
  });
});

describe("parseLogTime / timeIn", () => {
  it("reads Supabase and Vercel time shapes", () => {
    expect(parseLogTime("2026-11-26 10:03:07.123456")?.toISOString()).toBe("2026-11-26T10:03:07.123Z");
    expect(parseLogTime("2026-11-26 10:03:07+00")?.toISOString()).toBe("2026-11-26T10:03:07.000Z");
    expect(parseLogTime(1795687387123456)?.toISOString()).toBe("2026-11-26T10:03:07.123Z");
    expect(parseLogTime(1795687387123)?.toISOString()).toBe("2026-11-26T10:03:07.123Z");
    expect(parseLogTime("1795687387123456")?.toISOString()).toBe("2026-11-26T10:03:07.123Z");
    expect(parseLogTime("soon")).toBeNull();
    expect(parseLogTime(null)).toBeNull();
  });

  it("clamps into the window and falls back to its edges", () => {
    expect(timeIn("2026-11-26 09:59:00", window, "start")).toEqual(window.start);
    expect(timeIn("2026-11-26 11:00:00", window, "end")).toEqual(at("2026-11-26T10:59:59.999Z"));
    expect(timeIn("?", window, "end")).toEqual(at("2026-11-26T10:59:59.999Z"));
  });
});

describe("errorKind", () => {
  it("keeps only the fixed category of a log line", () => {
    expect(errorKind('duplicate key value violates unique constraint "tasks_pkey"')).toBe("unique_violation");
    expect(errorKind("canceling statement due to statement timeout")).toBe("timeout");
    expect(errorKind("division by zero")).toBe("unclassified");
  });
});

describe("toSignals", () => {
  it("merges the same fingerprint and applies the thresholds", () => {
    const base = { kind: "http_5xx" as const, detail: { source: "edge" as const, status: 503 } };
    const signals = toSignals(
      [
        { ...base, fingerprint: "edge|503|GET|/rest/v1/tasks", count: 12, first: at("2026-11-26T10:20:00Z"), last: at("2026-11-26T10:30:00Z") },
        { ...base, fingerprint: "edge|503|GET|/rest/v1/tasks", count: 9, first: at("2026-11-26T10:05:00Z"), last: at("2026-11-26T10:25:00Z") },
        { ...base, fingerprint: "edge|500|POST|/rest/v1/leads", count: 2, first: at("2026-11-26T10:40:00Z"), last: at("2026-11-26T10:41:00Z") },
      ],
      { opensAt: 5, highAt: 20 },
    );
    expect(signals).toEqual([
      expect.objectContaining({ fingerprint: "edge|503|GET|/rest/v1/tasks", count: 21, opens: true, severity: "high", first: at("2026-11-26T10:05:00Z"), last: at("2026-11-26T10:30:00Z") }),
      expect.objectContaining({ fingerprint: "edge|500|POST|/rest/v1/leads", count: 2, opens: false, severity: "normal" }),
    ]);
  });
});

describe("planIncidents", () => {
  it("opens only signals over the threshold, severe and frequent first, at most five", () => {
    const signals = [
      signal({ fingerprint: "pg|ERROR|A0001|other", count: 2, opens: false }),
      ...["B", "C", "D", "E", "F"].map((x, i) => signal({ fingerprint: `pg|ERROR|${x}0001|other`, count: 10 + i })),
      signal({ fingerprint: "deploy|dpl_1", kind: "deploy", count: 1, severity: "high" }),
    ];
    const plan = planIncidents({ signals, open: [], covered: all, now });
    expect(plan.create.map((s) => s.fingerprint)).toEqual([
      "deploy|dpl_1", "pg|ERROR|F0001|other", "pg|ERROR|E0001|other", "pg|ERROR|D0001|other", "pg|ERROR|C0001|other",
    ]);
    expect(plan.skipped.map((s) => s.fingerprint)).toEqual(["pg|ERROR|B0001|other"]);
  });

  it("only edits the count when an open incident grows a little", () => {
    const plan = planIncidents({ signals: [signal({ count: 3 })], open: [incident()], covered: all, now });
    expect(plan.create).toEqual([]);
    expect(plan.update).toEqual([expect.objectContaining({ severity: "normal", status: "open", notify: null })]);
  });

  it("notifies again when the total grew five times, after six hours, or when it turns severe", () => {
    const grew = planIncidents({ signals: [signal({ count: 24 })], open: [incident()], covered: all, now });
    expect(grew.update[0]!.notify).toEqual({ tag: false });
    const late = planIncidents({ signals: [signal({ count: 1 })], open: [incident({ last_notified_at: at("2026-11-26T05:00:00Z") })], covered: all, now });
    expect(late.update[0]!.notify).toEqual({ tag: false });
    const severe = planIncidents({ signals: [signal({ count: 1, severity: "high" })], open: [incident()], covered: all, now });
    expect(severe.update[0]).toEqual(expect.objectContaining({ severity: "high", notify: { tag: true } }));
  });

  it("tags Bảo on a repeat notice once an incident has lasted three hours", () => {
    const plan = planIncidents({
      signals: [signal({ count: 30 })],
      open: [incident({ first_seen: at("2026-11-26T08:00:00Z") })],
      covered: all, now,
    });
    expect(plan.update[0]!.notify).toEqual({ tag: true });
  });

  it("stays quiet while muted and speaks again once the mute is over", () => {
    const muted = incident({ status: "muted", muted_until: at("2026-11-27T09:00:00Z") });
    expect(planIncidents({ signals: [signal({ count: 100 })], open: [muted], covered: all, now }).update[0]).toEqual(
      expect.objectContaining({ status: "muted", notify: null }),
    );
    const expired = incident({ status: "muted", muted_until: at("2026-11-26T11:00:00Z") });
    expect(planIncidents({ signals: [signal({ count: 100 })], open: [expired], covered: all, now }).update[0]).toEqual(
      expect.objectContaining({ status: "open", notify: { tag: false } }),
    );
  });

  it("resolves an incident absent for the whole hour, unless its source could not be read", () => {
    expect(planIncidents({ signals: [], open: [incident()], covered: all, now }).resolve.map((i) => i.id)).toEqual(["I1"]);
    expect(planIncidents({ signals: [], open: [incident()], covered: new Set(["edge"]), now }).resolve).toEqual([]);
  });
});
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/monitor/rules.test.ts`
Expected: FAIL, `Error: Failed to load url ./rules.js … Does the file exist?`

- [ ] **Step 3: Viết luật**

<!-- plan-file: t3 new src/monitor/rules.ts -->
```ts
import { safeLogMessage } from "../tools/safe-log.js";

/**
 * Luật của bộ canh lỗi mỗi giờ (Phase 4, 2026-11-26). Chỉ có hàm thuần: khung giờ, gộp tín
 * hiệu theo dấu vân tay, ngưỡng, và quyết định mở / cập nhật / báo lại / đóng sự cố.
 * Spec §5.6 viết cho cron 5 phút; Bảo chọn mỗi giờ (26/11) nên ngưỡng tính trên 1 giờ.
 */

export type IncidentKind = "postgres" | "http_5xx" | "runtime" | "deploy" | "uptime";
export type Severity = "normal" | "high";
/** Nguồn đọc tín hiệu, cũng là đoạn đầu của dấu vân tay (pg|…, edge|…). */
export type MonitorSource = "pg" | "edge" | "vercel" | "deploy" | "uptime";

/** Chỉ trường kỹ thuật đã che. Không bao giờ có chữ log thô hay giá trị người dùng nhập. */
export type IncidentDetail = {
  source: MonitorSource;
  level?: string;
  sql_state?: string;
  error_kind?: string;
  db_role?: string;
  status?: number;
  method?: string;
  route?: string;
  deployment?: string;
  commit?: string | null;
  commit_type?: string | null;
};

export type Window = { start: Date; end: Date };

export type Occurrence = {
  fingerprint: string;
  kind: IncidentKind;
  detail: IncidentDetail;
  count: number;
  first: Date;
  last: Date;
};

export type Signal = Occurrence & {
  severity: Severity;
  /** Đủ ngưỡng để mở sự cố mới. Sự cố đang mở thì số nào lớn hơn 0 cũng được cập nhật. */
  opens: boolean;
};

/** Một dòng slack_bot.incidents chưa 'resolved'. */
export type Incident = {
  id: string;
  fingerprint: string;
  kind: IncidentKind;
  severity: Severity;
  status: "open" | "muted";
  detail: IncidentDetail;
  first_seen: Date;
  last_seen: Date;
  count_total: number;
  count_at_last_notice: number;
  last_notified_at: Date;
  muted_until: Date | null;
  muted_by_slack: string | null;
  ops_message_ts: string | null;
  diagnosed_at: Date | null;
};

export const THRESHOLDS = {
  /** Postgres ERROR theo (SQLSTATE, role) trong 1 giờ. FATAL / PANIC: 1 lần là mở, luôn nặng. */
  pgErrors: 5,
  /** 5xx theo (mã, method, route) trong 1 giờ, của Supabase API hoặc của portal. */
  http5xx: 5,
  /** Từ mức này 5xx là nặng (tag Bảo). */
  high5xx: 20,
  /** Lỗi runtime Vercel theo (route, loại lỗi) trong 1 giờ (Task 10). */
  runtimeErrors: 3,
};

/** Mỗi lượt đăng tối đa ngần này sự cố mới; phần còn lại gộp một dòng. */
export const MAX_NEW_PER_RUN = 5;
/** Báo lại trong thread khi tổng số lần gấp ngần này lần so với lần báo trước. */
export const RENOTIFY_FACTOR = 5;
/** …hoặc khi đã ngần này lâu chưa báo lại. */
export const RENOTIFY_AFTER_MS = 6 * 3_600_000;
/** Sự cố mở quá ngần này mà vẫn còn thì lần báo lại tag Bảo (spec: "kéo dài mà điều tra chưa ra"). */
export const ESCALATE_AFTER_MS = 3 * 3_600_000;

/** Method HTTP giữ trong dấu vân tay; method lạ ghi OTHER. */
export const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

const HOUR = 3_600_000;

/** Giờ tròn vừa qua: cron chạy phút 5 mỗi giờ và đọc [HH-1:00, HH:00) để log kịp vào. */
export function monitorWindow(now: Date): Window {
  const end = new Date(Math.floor(now.getTime() / HOUR) * HOUR);
  return { start: new Date(end.getTime() - HOUR), end };
}

export function sourceOf(fingerprint: string): MonitorSource {
  return fingerprint.split("|", 1)[0] as MonitorSource;
}

/** Loại lỗi cố định (unique_violation, timeout…) rút từ chữ log; chữ log không đi tiếp. */
export function errorKind(message: string): string {
  return /kind=([A-Za-z_]+)/.exec(safeLogMessage(message))?.[1] ?? "unclassified";
}

/**
 * Giờ trong log: Supabase trả "2026-11-26 10:03:07.123456" hoặc số micro giây, Vercel trả
 * mili giây. Không đọc được thì null.
 */
export function parseLogTime(value: unknown): Date | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return new Date(value > 1e14 ? Math.floor(value / 1000) : value);
  }
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.trim();
  if (/^\d+$/.test(text)) return parseLogTime(Number(text));
  const iso = text.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
  const time = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`);
  return Number.isFinite(time) ? new Date(time) : null;
}

/** Giờ của một dòng, kẹp trong khung; không đọc được thì lấy mép khung. */
export function timeIn(value: unknown, window: Window, fallback: "start" | "end"): Date {
  const last = new Date(window.end.getTime() - 1);
  const time = parseLogTime(value);
  if (!time) return fallback === "start" ? window.start : last;
  if (time < window.start) return window.start;
  return time > last ? last : time;
}

/** Gộp các lần cùng dấu vân tay rồi áp ngưỡng: `opensAt` để mở, `highAt` (nếu có) để thành nặng. */
export function toSignals(occurrences: Occurrence[], rule: { opensAt: number; highAt: number | null }): Signal[] {
  const merged = new Map<string, Occurrence>();
  for (const occurrence of occurrences) {
    const seen = merged.get(occurrence.fingerprint);
    if (!seen) {
      merged.set(occurrence.fingerprint, { ...occurrence });
      continue;
    }
    seen.count += occurrence.count;
    if (occurrence.first < seen.first) seen.first = occurrence.first;
    if (occurrence.last > seen.last) seen.last = occurrence.last;
  }
  return [...merged.values()].map((occurrence): Signal => ({
    ...occurrence,
    opens: occurrence.count >= rule.opensAt,
    severity: rule.highAt !== null && occurrence.count >= rule.highAt ? "high" : "normal",
  }));
}

export type Update = {
  incident: Incident;
  signal: Signal;
  severity: Severity;
  status: "open" | "muted";
  /** null: chỉ sửa số đếm trong tin cũ, không thông báo. */
  notify: { tag: boolean } | null;
};

export type Plan = { create: Signal[]; skipped: Signal[]; update: Update[]; resolve: Incident[] };

/**
 * - Tín hiệu mới đủ ngưỡng → mở sự cố (nặng trước, nhiều trước, tối đa MAX_NEW_PER_RUN).
 * - Sự cố đang mở có tín hiệu → cộng số; báo lại khi nặng lên, khi tổng gấp RENOTIFY_FACTOR
 *   lần lần báo trước, hoặc sau RENOTIFY_AFTER_MS. Đang tắt báo (muted) thì chỉ cộng số.
 * - Sự cố đang mở không có tín hiệu cả giờ → đóng, nhưng chỉ khi nguồn của nó đọc được giờ
 *   này (`covered`): API log lỗi thì không đóng nhầm.
 */
export function planIncidents(input: {
  signals: Signal[];
  open: Incident[];
  covered: ReadonlySet<MonitorSource>;
  now: Date;
}): Plan {
  const openByFingerprint = new Map(input.open.map((incident) => [incident.fingerprint, incident]));
  const seen = new Set<string>();
  const fresh: Signal[] = [];
  const update: Update[] = [];
  const now = input.now.getTime();
  for (const signal of input.signals) {
    if (signal.count <= 0) continue;
    const incident = openByFingerprint.get(signal.fingerprint);
    if (!incident) {
      if (signal.opens) fresh.push(signal);
      continue;
    }
    seen.add(signal.fingerprint);
    const muted = incident.status === "muted" && incident.muted_until !== null && incident.muted_until.getTime() > now;
    const severity: Severity = incident.severity === "high" || signal.severity === "high" ? "high" : "normal";
    const total = incident.count_total + signal.count;
    const due =
      severity !== incident.severity ||
      total >= RENOTIFY_FACTOR * incident.count_at_last_notice ||
      now - incident.last_notified_at.getTime() >= RENOTIFY_AFTER_MS;
    const tag = severity === "high" || now - incident.first_seen.getTime() >= ESCALATE_AFTER_MS;
    update.push({ incident, signal, severity, status: muted ? "muted" : "open", notify: !muted && due ? { tag } : null });
  }
  const resolve = input.open.filter(
    (incident) => !seen.has(incident.fingerprint) && input.covered.has(sourceOf(incident.fingerprint)),
  );
  fresh.sort((a, b) => (a.severity === b.severity ? b.count - a.count : a.severity === "high" ? -1 : 1));
  return { create: fresh.slice(0, MAX_NEW_PER_RUN), skipped: fresh.slice(MAX_NEW_PER_RUN), update, resolve };
}
```

- [ ] **Step 4: Chạy lại**

Run: `npx vitest run src/monitor/rules.test.ts` → Expected: `Tests 11 passed (11)`
Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 159 passed (159)`

- [ ] **Step 5: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/monitor/rules.ts src/monitor/rules.test.ts
git commit -m "feat(monitor): rules for the hourly error watch" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Bộ thu tín hiệu

Dòng log thô chỉ nằm trong file này. Ra ngoài chỉ có `Signal` với trường đã che:

- **SQLSTATE** phải có đúng dạng 5 ký tự, nếu không thì ghi `unknown`.
- **Role DB** phải có trong `DB_ROLES`, nếu không thì ghi `other`.
- **Route của Supabase API** chỉ giữ tên bảng / hàm RPC (định danh của schema), bỏ tên file và id.

> [codex review · P0] `edgeRoute` bên dưới coi mọi chuỗi khớp regex định danh là tên bảng/RPC đáng tin, nhưng `request.path` do client gửi. Ví dụ `/rest/v1/nguyen` hoặc `/rest/v1/rpc/nguyen` vẫn được đưa nguyên vào fingerprint, DB, Slack và đề bài model nếu sinh 5xx. Chỉ giữ tên nằm trong allowlist bảng/RPC lấy từ schema đã biết; tên lạ phải thành `[redacted]`. Test thêm tên thường viết chữ thường, không chứa dấu cách hay ký tự mã hóa.

- **Uptime** gọi route dry-run của portal với body rỗng. Route này trả 400 mà không đụng DB; Phase 0 đã kiểm. Chỉ tính là sập khi 5xx hoặc không trả lời trong 15 giây, hai lần cách nhau 10 giây.
- **Chạy nguồn:** mỗi nguồn chạy song song. Nguồn nào lỗi thì chỉ nguồn đó mất, và nó không nằm trong `covered`.

**Files:**
- Create: `src/monitor/collect.ts`
- Test: `src/monitor/collect.test.ts`

**Interfaces:**
- Consumes: `POSTGRES_ERRORS_SQL`, `EDGE_5XX_SQL` (Task 1); `DB_ROLES`; `querySupabaseLogs`; `vercelApi`; `toDeploymentRow`; `redact`; `env().portalBaseUrl`, `env().botPortalSecret`, `env().vercelPortalProjectId`; từ Task 3: `errorKind`, `HTTP_METHODS`, `THRESHOLDS`, `timeIn`, `toSignals`, các kiểu.
- Produces:
  - `postgresSignals(rows: Record<string, unknown>[], window: Window): Signal[]`, dấu vân tay `pg|<LEVEL>|<SQLSTATE>|<role>`.
  - `edgeRoute(path: string): string`.
  - `edgeSignals(rows: Record<string, unknown>[], window: Window): Signal[]`, dấu vân tay `edge|<status>|<METHOD>|<route>`.
  - `deploySignals(deployments: Record<string, unknown>[], now: Date): Signal[]`, dấu vân tay `deploy|<uid>`.
  - `portalStatus(): Promise<number>`; `collectUptime(now: Date, wait?: (ms: number) => Promise<void>): Promise<Signal[]>`, dấu vân tay `uptime|portal`.
  - `type Collector = { source: MonitorSource; run: () => Promise<{ signals: Signal[]; covered: boolean }> }`.
  - `type Collected = { signals: Signal[]; covered: Set<MonitorSource>; errors: { source: MonitorSource; error: string }[] }`.
  - `collectors(window: Window, now: Date): Collector[]`; `collectAll(list: Collector[]): Promise<Collected>`.

- [ ] **Step 1: Viết test**

<!-- plan-file: t4 new src/monitor/collect.test.ts -->
```ts
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../env.js", () => ({
  env: () => ({ portalBaseUrl: "https://portal.test", botPortalSecret: "s", vercelPortalProjectId: "prj" }),
}));

const { collectAll, collectUptime, deploySignals, edgeRoute, edgeSignals, postgresSignals } = await import("./collect.js");

const window = { start: new Date("2026-11-26T10:00:00Z"), end: new Date("2026-11-26T11:00:00Z") };
const now = new Date("2026-11-26T11:05:00Z");

describe("postgresSignals", () => {
  it("keys errors by level, SQLSTATE and known role, and never keeps the log text", () => {
    const signals = postgresSignals(
      [
        { severity: "ERROR", sql_state: "23505", db_role: "authenticator", sample_message: 'duplicate key value violates unique constraint "tasks_pkey" Key (email)=(a@b.com)', n: 7, first_ts: "2026-11-26 10:03:07.1", last_ts: "2026-11-26 10:58:00.2" },
        { severity: "ERROR", sql_state: "57014", db_role: "nguyen_van_a", sample_message: "canceling statement due to statement timeout", n: 2, first_ts: "2026-11-26 10:10:00", last_ts: "2026-11-26 10:11:00" },
        { severity: "FATAL", sql_state: "53300", db_role: "postgres", sample_message: "sorry, too many clients already", n: 1, first_ts: "2026-11-26 10:30:00", last_ts: "2026-11-26 10:30:00" },
        { severity: "LOG", sql_state: "00000", db_role: "postgres", sample_message: "checkpoint", n: 50, first_ts: "", last_ts: "" },
      ],
      window,
    );
    expect(signals).toEqual([
      {
        fingerprint: "pg|ERROR|23505|authenticator", kind: "postgres", severity: "normal", opens: true, count: 7,
        first: new Date("2026-11-26T10:03:07.100Z"), last: new Date("2026-11-26T10:58:00.200Z"),
        detail: { source: "pg", level: "ERROR", sql_state: "23505", error_kind: "unique_violation", db_role: "authenticator" },
      },
      expect.objectContaining({ fingerprint: "pg|ERROR|57014|other", opens: false, count: 2 }),
      expect.objectContaining({ fingerprint: "pg|FATAL|53300|postgres", opens: true, severity: "high" }),
    ]);
    expect(JSON.stringify(signals)).not.toContain("a@b.com");
    expect(JSON.stringify(signals)).not.toContain("nguyen");
  });
});

describe("edgeRoute / edgeSignals", () => {
  it("keeps table and RPC names, drops file names and ids", () => {
    expect(edgeRoute("/rest/v1/tasks")).toBe("/rest/v1/tasks");
    expect(edgeRoute("/rest/v1/rpc/tasks_visible_to_worker")).toBe("/rest/v1/rpc/tasks_visible_to_worker");
    expect(edgeRoute("/rest/v1/Nguyen%20Van%20A")).toBe("/rest/v1/[redacted]");
    expect(edgeRoute("/storage/v1/object/docs/Nguyen.pdf")).toBe("/storage/v1/object");
    expect(edgeRoute("/auth/v1/token?grant_type=password")).toBe("/auth/v1/token");
    expect(edgeRoute("/anything/else")).toBe("[redacted-path]");
  });

  it("counts 5xx by status, method and route; 20 or more is severe", () => {
    const signals = edgeSignals(
      [
        { method: "GET", path: "/storage/v1/object/a/Nguyen.pdf", status_code: "503", n: 15, first_ts: "2026-11-26 10:01:00", last_ts: "2026-11-26 10:20:00" },
        { method: "GET", path: "/storage/v1/object/b/Tran.pdf", status_code: "503", n: 6, first_ts: "2026-11-26 10:05:00", last_ts: "2026-11-26 10:40:00" },
        { method: "POST", path: "/rest/v1/rpc/patch_task_atomic", status_code: "500", n: 3, first_ts: "2026-11-26 10:30:00", last_ts: "2026-11-26 10:31:00" },
        { method: "GET", path: "/rest/v1/tasks", status_code: "404", n: 99, first_ts: "", last_ts: "" },
      ],
      window,
    );
    expect(signals).toEqual([
      expect.objectContaining({ fingerprint: "edge|503|GET|/storage/v1/object", count: 21, severity: "high", opens: true, last: new Date("2026-11-26T10:40:00Z") }),
      expect.objectContaining({ fingerprint: "edge|500|POST|/rest/v1/rpc/patch_task_atomic", count: 3, opens: false }),
    ]);
  });
});

describe("deploySignals", () => {
  it("raises a severe signal only when the newest production deployment failed", () => {
    const failed = { uid: "dpl_2", state: "ERROR", created: 1, meta: { githubCommitSha: "abcdef123", githubCommitMessage: "fix(import): Nguyen" } };
    const ready = { uid: "dpl_1", state: "READY", created: 0 };
    expect(deploySignals([failed, ready], now)).toEqual([
      expect.objectContaining({
        fingerprint: "deploy|dpl_2", severity: "high", opens: true,
        detail: { source: "deploy", deployment: "dpl_2", commit: "abcdef1", commit_type: "fix(import)" },
      }),
    ]);
    expect(deploySignals([ready, failed], now)).toEqual([]);
    expect(deploySignals([], now)).toEqual([]);
  });
});

describe("collectUptime", () => {
  afterEach(() => vi.unstubAllGlobals());
  const noWait = async () => undefined;

  it("is quiet while the portal answers, even with 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad request", { status: 400 })));
    expect(await collectUptime(now, noWait)).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("unauthorized", { status: 401 })));
    expect(await collectUptime(now, noWait)).toEqual([]);
  });

  it("raises a severe signal only when two tries in a row fail", async () => {
    const flaky = vi.fn().mockResolvedValueOnce(new Response("", { status: 504 })).mockResolvedValueOnce(new Response("", { status: 400 }));
    vi.stubGlobal("fetch", flaky);
    expect(await collectUptime(now, noWait)).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("connect ETIMEDOUT"); }));
    expect(await collectUptime(now, noWait)).toEqual([
      expect.objectContaining({ fingerprint: "uptime|portal", severity: "high", detail: { source: "uptime", status: 0 } }),
    ]);
  });
});

describe("collectAll", () => {
  it("keeps the sources that worked and records the ones that failed", async () => {
    const result = await collectAll([
      { source: "pg", run: async () => ({ signals: [], covered: true }) },
      { source: "edge", run: async () => { throw new Error("Supabase logs 401: [log text redacted; kind=permission_denied]"); } },
    ]);
    expect([...result.covered]).toEqual(["pg"]);
    expect(result.errors).toEqual([{ source: "edge", error: "Supabase logs 401: [log text redacted; kind=permission_denied]" }]);
  });
});
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/monitor/collect.test.ts`
Expected: FAIL, `Error: Failed to load url ./collect.js … Does the file exist?`

- [ ] **Step 3: Viết bộ thu**

<!-- plan-file: t4 new src/monitor/collect.ts -->
```ts
import { env } from "../env.js";
import { redact } from "../redact.js";
import { toDeploymentRow } from "../tools/ops-tools.js";
import { DB_ROLES } from "../tools/safe-log.js";
import { querySupabaseLogs } from "../tools/supabase-api.js";
import { vercelApi } from "../tools/vercel-api.js";
import { EDGE_5XX_SQL, POSTGRES_ERRORS_SQL } from "./sql.js";
import { errorKind, HTTP_METHODS, THRESHOLDS, timeIn, toSignals, type MonitorSource, type Occurrence, type Signal, type Window } from "./rules.js";

/**
 * Bộ thu tín hiệu của bộ canh lỗi mỗi giờ (2026-11-26). Chỉ đọc qua API (log Supabase, Vercel
 * deployments) và gọi một route nhẹ của portal; không query DB portal, nên chạy được cả lúc DB
 * nghẽn (luật Bảo 07/11). Dòng log thô chỉ ở trong hàm này; tín hiệu ra ngoài chỉ có trường
 * kỹ thuật (SQLSTATE, mã HTTP, route, role DB có trong danh sách, id deploy).
 */

const LEVELS = new Set(["ERROR", "FATAL", "PANIC"]);
const positive = (value: unknown) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/** Dòng của POSTGRES_ERRORS_SQL → tín hiệu theo (mức lỗi, SQLSTATE, role DB). */
export function postgresSignals(rows: Record<string, unknown>[], window: Window): Signal[] {
  const errors: Occurrence[] = [];
  const fatal: Occurrence[] = [];
  for (const row of rows) {
    const level = String(row.severity ?? "");
    const count = positive(row.n);
    if (!LEVELS.has(level) || count === 0) continue;
    const sqlState = /^[0-9A-Z]{5}$/.test(String(row.sql_state ?? "")) ? String(row.sql_state) : "unknown";
    const role = DB_ROLES.has(String(row.db_role ?? "")) ? String(row.db_role) : "other";
    const occurrence: Occurrence = {
      fingerprint: `pg|${level}|${sqlState}|${role}`,
      kind: "postgres",
      detail: { source: "pg", level, sql_state: sqlState, error_kind: errorKind(String(row.sample_message ?? "")), db_role: role },
      count,
      first: timeIn(row.first_ts, window, "start"),
      last: timeIn(row.last_ts, window, "end"),
    };
    (level === "ERROR" ? errors : fatal).push(occurrence);
  }
  return [
    ...toSignals(errors, { opensAt: THRESHOLDS.pgErrors, highAt: null }),
    ...toSignals(fatal, { opensAt: 1, highAt: 1 }),
  ];
}

const IDENT = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * Route của Supabase API gateway, đủ biết bảng / hàm RPC nào lỗi. Tên bảng, tên hàm là định
 * danh trong schema, không phải dữ liệu khách; phần sau (tên file storage, id) bị bỏ.
 */
export function edgeRoute(path: string): string {
  const parts = (path.split(/[?#]/, 1)[0] ?? "").split("/").filter(Boolean);
  const ident = (value: string | undefined) => (value && IDENT.test(value) ? value : "[redacted]");
  if (parts[0] === "rest" && parts[1] === "v1") {
    return parts[2] === "rpc" ? `/rest/v1/rpc/${ident(parts[3])}` : `/rest/v1/${ident(parts[2])}`;
  }
  if (["auth", "storage", "realtime", "functions", "graphql"].includes(parts[0] ?? "") && /^v\d+$/.test(parts[1] ?? "")) {
    return `/${parts[0]}/${parts[1]}/${ident(parts[2])}`;
  }
  return "[redacted-path]";
}

/** Dòng của EDGE_5XX_SQL → tín hiệu theo (mã 5xx, method, route). */
export function edgeSignals(rows: Record<string, unknown>[], window: Window): Signal[] {
  const occurrences: Occurrence[] = [];
  for (const row of rows) {
    const status = Number(row.status_code);
    const count = positive(row.n);
    if (!Number.isInteger(status) || status < 500 || status > 599 || count === 0) continue;
    const method = HTTP_METHODS.has(String(row.method ?? "")) ? String(row.method) : "OTHER";
    const route = edgeRoute(String(row.path ?? ""));
    occurrences.push({
      fingerprint: `edge|${status}|${method}|${route}`,
      kind: "http_5xx",
      detail: { source: "edge", status, method, route },
      count,
      first: timeIn(row.first_ts, window, "start"),
      last: timeIn(row.last_ts, window, "end"),
    });
  }
  return toSignals(occurrences, { opensAt: THRESHOLDS.http5xx, highAt: THRESHOLDS.high5xx });
}

/** Deployment production mới nhất (API trả mới nhất trước) bị ERROR → một tín hiệu nặng. */
export function deploySignals(deployments: Record<string, unknown>[], now: Date): Signal[] {
  const latest = deployments[0];
  if (!latest) return [];
  const row = toDeploymentRow(latest);
  if (row.state !== "ERROR" || !row.id) return [];
  return [{
    fingerprint: `deploy|${row.id}`, kind: "deploy", severity: "high", opens: true, count: 1, first: now, last: now,
    detail: { source: "deploy", deployment: row.id, commit: row.commit, commit_type: row.commit_type },
  }];
}

async function latestDeployments(): Promise<Record<string, unknown>[]> {
  const response = await vercelApi(
    `/v6/deployments?projectId=${encodeURIComponent(env().vercelPortalProjectId)}&target=production&limit=5`,
  );
  if (!response.ok) throw new Error(`Vercel deployments ${response.status}`);
  const body = (await response.json()) as { deployments?: Record<string, unknown>[] };
  return body.deployments ?? [];
}

/**
 * Mã HTTP portal trả cho route dry-run với body rỗng: 400 mà chưa đụng DB (kiểm Phase 0).
 * 0 = không trả lời trong 15 giây.
 */
export async function portalStatus(): Promise<number> {
  const e = env();
  try {
    const response = await fetch(`${e.portalBaseUrl}/api/enrollment/import/dry-run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${e.botPortalSecret}`, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(15_000),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.status;
  } catch {
    return 0;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Portal còn chạy không. Chỉ 5xx hoặc không trả lời mới tính là sập (401 = sai secret, cron
 * hằng ngày đã báo). Thử lại sau 10 giây để một lần khởi động chậm không thành báo động.
 */
export async function collectUptime(now: Date, wait: (ms: number) => Promise<void> = sleep): Promise<Signal[]> {
  const down = (status: number) => status === 0 || status >= 500;
  if (!down(await portalStatus())) return [];
  await wait(10_000);
  const status = await portalStatus();
  if (!down(status)) return [];
  return [{
    fingerprint: "uptime|portal", kind: "uptime", severity: "high", opens: true, count: 1, first: now, last: now,
    detail: { source: "uptime", status },
  }];
}

export type Collector = { source: MonitorSource; run: () => Promise<{ signals: Signal[]; covered: boolean }> };

export type Collected = {
  signals: Signal[];
  /** Nguồn đọc được trọn giờ này; sự cố của nguồn khác không bị đóng. */
  covered: Set<MonitorSource>;
  errors: { source: MonitorSource; error: string }[];
};

export function collectors(window: Window, now: Date): Collector[] {
  const whole = (signals: Signal[]) => ({ signals, covered: true });
  return [
    { source: "pg", run: async () => whole(postgresSignals(await querySupabaseLogs({ sql: POSTGRES_ERRORS_SQL, ...window }), window)) },
    { source: "edge", run: async () => whole(edgeSignals(await querySupabaseLogs({ sql: EDGE_5XX_SQL, ...window }), window)) },
    { source: "deploy", run: async () => whole(deploySignals(await latestDeployments(), now)) },
    { source: "uptime", run: async () => whole(await collectUptime(now)) },
  ];
}

/** Chạy song song; nguồn nào lỗi chỉ nguồn đó mất (ghi vào errors), các nguồn khác vẫn dùng. */
export async function collectAll(list: Collector[]): Promise<Collected> {
  const settled = await Promise.allSettled(list.map((collector) => collector.run()));
  const out: Collected = { signals: [], covered: new Set(), errors: [] };
  settled.forEach((result, index) => {
    const source = list[index]!.source;
    if (result.status === "fulfilled") {
      out.signals.push(...result.value.signals);
      if (result.value.covered) out.covered.add(source);
      return;
    }
    out.errors.push({ source, error: redact(result.reason instanceof Error ? result.reason.message : String(result.reason), 200) });
  });
  return out;
}
```

- [ ] **Step 4: Chạy lại**

Run: `npx vitest run src/monitor/collect.test.ts` → Expected: `Tests 7 passed (7)`
Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 166 passed (166)`

- [ ] **Step 5: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/monitor/collect.ts src/monitor/collect.test.ts
git commit -m "feat(monitor): collect signals from Supabase logs, deployments and the portal" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Lưu sự cố và tin Slack

Mỗi sự cố có một tin gốc ở kênh ops.

- **Mỗi giờ:** bot sửa tin gốc (`chat.update`, không thông báo) để cập nhật số lần.
- **Báo lại:** trả lời trong thread (có thông báo), câu cố định `monitor-notice:<id>`.
- **Biểu tượng:** 🟠 thường, 🔴 nặng, 🔕 đã tắt báo, ✅ đã hết.
- **Deploy và uptime:** không đếm theo số lần mà theo lần kiểm.
- **Tag Bảo:** chỉ gắn vào tin của sự cố nặng đang mở.
- **Nút Mute 24h:** chỉ có khi sự cố đang mở (`action_id` `incident_mute`, value = id sự cố). Task 9 xử lý nút này.

`store.ts` không có unit test (cần DB thật). Task 11 chạy test tích hợp trên production sau khi đã có bảng.

**Files:**
- Create: `src/monitor/store.ts`, `src/monitor/message.ts`
- Test: `src/monitor/message.test.ts`

**Interfaces:**
- Consumes: `writer()` (`src/db.ts`); `slack()`, `reply`, `ownerMention` (`src/slack/client.ts`); `env().opsChannelId`; các kiểu của Task 3.
- Produces:
  - `openIncidents(): Promise<Incident[]>`.
  - `createIncident(signal: Signal, now: Date): Promise<string | null>`. `null` nghĩa là một lượt khác vừa mở sự cố cùng dấu vân tay.
  - `setIncidentMessage(id: string, ts: string): Promise<void>`.
  - `updateIncident(input: { id: string; count: number; last: Date; severity: Severity; status: "open" | "muted"; notified: boolean; now: Date }): Promise<Incident | null>`.
  - `resolveIncident(id: string): Promise<void>`.
  - `type IncidentView = { kind; severity; detail; count_total; first_seen; last_seen; windowCount: number | null; window: Window; state: "open" | "muted" | "resolved"; mutedBy?: string | null }`.
  - `incidentTitle(kind: IncidentKind, detail: IncidentDetail): string`; `incidentText(view: IncidentView, owner: string | null): string`; `incidentBlocks(text: string, incidentId: string, state: IncidentView["state"]): Record<string, unknown>[]`.
  - `postIncident(incidentId: string, view: IncidentView): Promise<string>` (trả `ts`).
  - `updateIncidentMessage(incidentId: string, ts: string, view: IncidentView): Promise<void>`.
  - `notifyThread(incidentId: string, ts: string, view: IncidentView, tag: boolean): Promise<void>`.
  - `postOverflow(count: number, window: Window): Promise<void>`.

- [ ] **Step 1: Viết test cho chữ của tin**

<!-- plan-file: t5 new src/monitor/message.test.ts -->
```ts
import { describe, expect, it } from "vitest";
import { incidentBlocks, incidentText, incidentTitle, type IncidentView } from "./message.js";

const window = { start: new Date("2026-11-26T10:00:00Z"), end: new Date("2026-11-26T11:00:00Z") };
const view = (over: Partial<IncidentView> = {}): IncidentView => ({
  kind: "postgres", severity: "normal",
  detail: { source: "pg", level: "ERROR", sql_state: "23505", error_kind: "unique_violation", db_role: "authenticator" },
  count_total: 18, first_seen: new Date("2026-11-26T09:03:00Z"), last_seen: new Date("2026-11-26T10:58:00Z"),
  windowCount: 12, window, state: "open", ...over,
});

describe("incidentTitle", () => {
  it("names each kind from structured fields only", () => {
    expect(incidentTitle("postgres", view().detail)).toBe("Postgres ERROR `23505` (`unique_violation`), role `authenticator`");
    expect(incidentTitle("postgres", { source: "pg", level: "FATAL", sql_state: "53300", error_kind: "unclassified", db_role: "postgres" }))
      .toBe("Postgres FATAL `53300`, role `postgres`");
    expect(incidentTitle("http_5xx", { source: "edge", status: 503, method: "GET", route: "/rest/v1/tasks" }))
      .toBe("Supabase API trả `503` cho `GET /rest/v1/tasks`");
    expect(incidentTitle("http_5xx", { source: "vercel", status: 500, method: "POST", route: "/api/tasks/[redacted-segment]" }))
      .toBe("Portal trả `500` cho `POST /api/tasks/[redacted-segment]`");
    expect(incidentTitle("deploy", { source: "deploy", deployment: "dpl_2", commit: "abcdef1", commit_type: "fix(import)" }))
      .toBe("Deploy production mới nhất bị ERROR (commit `abcdef1`, `fix(import)`)");
    expect(incidentTitle("uptime", { source: "uptime", status: 0 })).toBe("Portal không trả lời (quá 15 giây)");
  });
});

describe("incidentText", () => {
  it("shows this hour and the total, and tags Bảo only for a severe open incident", () => {
    expect(incidentText(view(), "<@UOWNER>")).toBe(
      "🟠 Postgres ERROR `23505` (`unique_violation`), role `authenticator`: 12 lần trong giờ 10:00–11:00 UTC; tổng 18 lần từ 09:03 UTC 2026-11-26.",
    );
    expect(incidentText(view({ severity: "high" }), "<@UOWNER>")).toMatch(/^🔴 .* <@UOWNER>$/);
    expect(incidentText(view({ severity: "high", state: "muted", windowCount: null, mutedBy: "U7" }), "<@UOWNER>")).toBe(
      "🔕 Postgres ERROR `23505` (`unique_violation`), role `authenticator`: tổng 18 lần từ 09:03 UTC 2026-11-26. Đã tắt báo 24 giờ (<@U7>).",
    );
  });

  it("says when it is over", () => {
    expect(incidentText(view({ state: "resolved", window: { start: new Date("2026-11-26T11:00:00Z"), end: new Date("2026-11-26T12:00:00Z") } }), null)).toBe(
      "✅ Đã hết: Postgres ERROR `23505` (`unique_violation`), role `authenticator`. Tổng 18 lần, từ 09:03 UTC 2026-11-26 tới 10:58 UTC; giờ 11:00–12:00 UTC không còn.",
    );
  });

  it("does not count deploys and outages by occurrences", () => {
    expect(incidentText(view({ kind: "uptime", severity: "high", detail: { source: "uptime", status: 503 }, last_seen: new Date("2026-11-26T11:05:00Z") }), null)).toBe(
      "🔴 Portal không trả lời (HTTP 503): từ 09:03 UTC 2026-11-26, lần kiểm gần nhất 11:05 UTC.",
    );
  });
});

describe("incidentBlocks", () => {
  it("offers Mute only while the incident is open", () => {
    expect(incidentBlocks("x", "I1", "open")[1]).toEqual({
      type: "actions",
      elements: [{ type: "button", action_id: "incident_mute", value: "I1", text: { type: "plain_text", text: "Mute 24h" } }],
    });
    expect(incidentBlocks("x", "I1", "muted")).toHaveLength(1);
    expect(incidentBlocks("x", "I1", "resolved")).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/monitor/message.test.ts`
Expected: FAIL, `Error: Failed to load url ./message.js … Does the file exist?`

- [ ] **Step 3: Viết message.ts**

<!-- plan-file: t5 new src/monitor/message.ts -->
```ts
import { env } from "../env.js";
import { ownerMention, reply, slack } from "../slack/client.js";
import type { IncidentDetail, IncidentKind, Severity, Window } from "./rules.js";

/**
 * Tin Slack của bộ canh lỗi (kênh ops). Mỗi sự cố một tin gốc, sửa lại mỗi giờ (không thông
 * báo); báo lại thì trả lời trong thread. Chữ chỉ dựng từ IncidentDetail (đã che), không có
 * chữ log. Giờ ghi UTC như mọi chỗ khác của bot.
 */

export type IncidentView = {
  kind: IncidentKind;
  severity: Severity;
  detail: IncidentDetail;
  count_total: number;
  first_seen: Date;
  last_seen: Date;
  /** Số lần trong giờ vừa đọc; null khi không nói (tin vừa tắt báo). */
  windowCount: number | null;
  window: Window;
  state: "open" | "muted" | "resolved";
  mutedBy?: string | null;
};

const hhmm = (date: Date) => date.toISOString().slice(11, 16);
const day = (date: Date) => date.toISOString().slice(0, 10);
const code = (value: unknown) => `\`${String(value)}\``;
const hour = (window: Window) => `${hhmm(window.start)}–${hhmm(window.end)} UTC`;
/** Deploy và portal sập không đếm theo lần mà theo lần kiểm. */
const counted = (kind: IncidentKind) => kind !== "deploy" && kind !== "uptime";

export function incidentTitle(kind: IncidentKind, detail: IncidentDetail): string {
  switch (kind) {
    case "postgres": {
      const what = detail.error_kind && detail.error_kind !== "unclassified" ? ` (${code(detail.error_kind)})` : "";
      return `Postgres ${detail.level ?? "ERROR"} ${code(detail.sql_state ?? "unknown")}${what}, role ${code(detail.db_role ?? "other")}`;
    }
    case "http_5xx":
      return `${detail.source === "edge" ? "Supabase API" : "Portal"} trả ${code(detail.status)} cho ${code(`${detail.method ?? "?"} ${detail.route ?? "?"}`)}`;
    case "runtime":
      return `Lỗi server portal ${code(detail.error_kind ?? "unclassified")} ở ${code(detail.route ?? "?")}`;
    case "deploy":
      return `Deploy production mới nhất bị ERROR (commit ${code(detail.commit ?? "?")}${detail.commit_type ? `, ${code(detail.commit_type)}` : ""})`;
    case "uptime":
      return `Portal không trả lời (${detail.status ? `HTTP ${detail.status}` : "quá 15 giây"})`;
  }
}

/** Chữ tin gốc. `owner` (tag Bảo) chỉ gắn vào sự cố nặng đang mở. */
export function incidentText(view: IncidentView, owner: string | null): string {
  const title = incidentTitle(view.kind, view.detail);
  const since = `${hhmm(view.first_seen)} UTC ${day(view.first_seen)}`;
  if (view.state === "resolved") {
    const total = counted(view.kind) ? `Tổng ${view.count_total} lần, ` : "";
    return `✅ Đã hết: ${title}. ${total}từ ${since} tới ${hhmm(view.last_seen)} UTC; giờ ${hour(view.window)} không còn.`;
  }
  const icon = view.state === "muted" ? "🔕" : view.severity === "high" ? "🔴" : "🟠";
  const numbers = counted(view.kind)
    ? `${view.windowCount !== null ? `${view.windowCount} lần trong giờ ${hour(view.window)}; ` : ""}tổng ${view.count_total} lần từ ${since}`
    : `từ ${since}, lần kiểm gần nhất ${hhmm(view.last_seen)} UTC`;
  const muted = view.state === "muted" ? ` Đã tắt báo 24 giờ${view.mutedBy ? ` (<@${view.mutedBy}>)` : ""}.` : "";
  const tag = view.state === "open" && view.severity === "high" && owner ? ` ${owner}` : "";
  return `${icon} ${title}: ${numbers}.${muted}${tag}`;
}

export function incidentBlocks(text: string, incidentId: string, state: IncidentView["state"]): Record<string, unknown>[] {
  const blocks: Record<string, unknown>[] = [{ type: "section", text: { type: "mrkdwn", text } }];
  if (state === "open") {
    blocks.push({
      type: "actions",
      elements: [{ type: "button", action_id: "incident_mute", value: incidentId, text: { type: "plain_text", text: "Mute 24h" } }],
    });
  }
  return blocks;
}

export async function postIncident(incidentId: string, view: IncidentView): Promise<string> {
  const text = incidentText(view, view.severity === "high" ? await ownerMention() : null);
  const result = await slack().chat.postMessage({
    channel: env().opsChannelId, text, blocks: incidentBlocks(text, incidentId, view.state) as never, unfurl_links: false,
  });
  if (!result.ts) throw new Error("Slack did not return a message timestamp.");
  return result.ts;
}

export async function updateIncidentMessage(incidentId: string, ts: string, view: IncidentView): Promise<void> {
  const text = incidentText(view, view.severity === "high" ? await ownerMention() : null);
  await slack().chat.update({ channel: env().opsChannelId, ts, text, blocks: incidentBlocks(text, incidentId, view.state) as never });
}

/** Báo lại trong thread (có thông báo). `tag`: thêm "@Bảo", reply() đổi thành tag thật. */
export async function notifyThread(incidentId: string, ts: string, view: IncidentView, tag: boolean): Promise<void> {
  const text = counted(view.kind)
    ? `Vẫn còn: ${view.windowCount ?? 0} lần trong giờ ${hour(view.window)}, tổng ${view.count_total} lần.`
    : `Vẫn còn lúc ${hhmm(view.last_seen)} UTC.`;
  await reply(env().opsChannelId, ts, `${text}${tag ? " @Bảo xem giúp." : ""}`, `monitor-notice:${incidentId}`);
}

export async function postOverflow(count: number, window: Window): Promise<void> {
  await slack().chat.postMessage({
    channel: env().opsChannelId,
    text: `Còn ${count} loại lỗi khác trong giờ ${hour(window)} chưa báo riêng (mỗi giờ báo tối đa 5). Giờ sau còn thì bot báo tiếp; chi tiết trong log [monitor] của bot.`,
  });
}
```

- [ ] **Step 4: Viết store.ts**

`updateIncident` cộng dồn trong SQL (`count_total + $count`, `greatest(last_seen, $last)`), nên hai lượt chồng nhau không mất số. Nó chỉ dời mốc báo (`count_at_last_notice`, `last_notified_at`) khi lượt này có báo lại.

> [codex review · P1] Cộng dồn trong SQL tránh mất cập nhật đồng thời, nhưng chưa chống xử lý lại cùng một khung giờ: cron retry/chạy tay hoặc hai lượt chồng nhau đều cộng `signal.count` lần nữa. `createIncident ... on conflict do nothing` cũng không ghi nhận giờ đã xử lý. Cần khóa duy nhất theo `(fingerprint hoặc incident_id, window.start)` và cập nhật số đếm trong cùng transaction với việc đánh dấu giờ đã xử lý; test chạy cùng giờ hai lần và hai lượt song song.

<!-- plan-file: t5 new src/monitor/store.ts -->
```ts
import { writer } from "../db.js";
import type { Incident, Severity, Signal } from "./rules.js";

/** Bảng slack_bot.incidents (sql/2026-11-26-incidents.sql), ghi bằng role slack_bot_writer. */

const COLUMNS = [
  "id", "fingerprint", "kind", "severity", "status", "detail", "first_seen", "last_seen", "count_total",
  "count_at_last_notice", "last_notified_at", "muted_until", "muted_by_slack", "ops_message_ts", "diagnosed_at",
];

export async function openIncidents(): Promise<Incident[]> {
  const sql = writer();
  return sql<Incident[]>`
    select ${sql(COLUMNS)} from slack_bot.incidents where status <> 'resolved' order by created_at`;
}

/** Mở sự cố mới. null: một lượt khác vừa mở sự cố cùng dấu vân tay (incidents_open_idx). */
export async function createIncident(signal: Signal, now: Date): Promise<string | null> {
  const sql = writer();
  const rows = await sql<{ id: string }[]>`
    insert into slack_bot.incidents
      (fingerprint, kind, severity, detail, first_seen, last_seen, count_total, count_at_last_notice, last_notified_at)
    values (${signal.fingerprint}, ${signal.kind}, ${signal.severity}, ${sql.json(signal.detail as never)},
            ${signal.first}, ${signal.last}, ${signal.count}, ${signal.count}, ${now})
    on conflict (fingerprint) where status <> 'resolved' do nothing
    returning id`;
  return rows[0]?.id ?? null;
}

export async function setIncidentMessage(id: string, ts: string): Promise<void> {
  await writer()`update slack_bot.incidents set ops_message_ts = ${ts}, updated_at = now() where id = ${id}`;
}

/** Cộng số lần của giờ này. `notified`: lượt này báo lại trong thread, nên dời mốc báo. */
export async function updateIncident(input: {
  id: string;
  count: number;
  last: Date;
  severity: Severity;
  status: "open" | "muted";
  notified: boolean;
  now: Date;
}): Promise<Incident | null> {
  const sql = writer();
  const rows = await sql<Incident[]>`
    update slack_bot.incidents set
      count_total = count_total + ${input.count},
      last_seen = greatest(last_seen, ${input.last}),
      severity = ${input.severity},
      status = ${input.status},
      muted_until = case when ${input.status} = 'open' then null else muted_until end,
      count_at_last_notice = case when ${input.notified} then count_total + ${input.count} else count_at_last_notice end,
      last_notified_at = case when ${input.notified} then ${input.now} else last_notified_at end,
      updated_at = now()
    where id = ${input.id} and status <> 'resolved'
    returning ${sql(COLUMNS)}`;
  return rows[0] ?? null;
}

export async function resolveIncident(id: string): Promise<void> {
  await writer()`
    update slack_bot.incidents set status = 'resolved', resolved_at = now(), updated_at = now()
    where id = ${id} and status <> 'resolved'`;
}
```

- [ ] **Step 5: Chạy lại**

Run: `npx vitest run src/monitor/message.test.ts` → Expected: `Tests 5 passed (5)`
Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 171 passed (171)`

- [ ] **Step 6: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/monitor/store.ts src/monitor/message.ts src/monitor/message.test.ts
git commit -m "feat(monitor): incident store and Slack messages" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Cron mỗi giờ

Một lượt chạy theo thứ tự:

1. Đọc mọi nguồn.
2. Đọc các sự cố chưa đóng.
3. Lập kế hoạch bằng `planIncidents`.
4. Mở sự cố mới và đăng tin.
5. Gộp phần dư thành một dòng.
6. Cập nhật sự cố cũ: sửa tin, báo lại nếu tới hạn. Tin gốc nào lần trước chưa đăng được thì đăng bây giờ.
7. Đóng sự cố đã hết.

Ngoài ra:

- **Slack lỗi:** lỗi Slack của một sự cố không chặn các sự cố khác; nó được đếm vào `slackErrors`.
- **Không đọc được bảng sự cố** (DB của bot lỗi): bot vẫn đăng những gì thấy, tag Bảo, rồi ném lỗi.
- **Mã trả về:** endpoint trả 500 khi có nguồn lỗi hoặc Slack lỗi, để Vercel ghi lượt cron thất bại.
- **Log:** chỉ ra `[monitor]` một dòng JSON tóm tắt.

**Files:**
- Create: `src/monitor/run.ts`, `api/cron/monitor.ts`
- Modify: `vercel.json`
- Test: `src/monitor/run.test.ts`, `test/cron-monitor.test.ts`

**Interfaces:**
- Consumes: `collectAll`, `collectors` (Task 4); `planIncidents`, `monitorWindow` (Task 3); toàn bộ `store.ts` và `message.ts` (Task 5); `ownerMention`, `slack`; `env().cronSecret`, `env().opsChannelId`; `redact`.
- Produces:
  - `type MonitorSummary = { window: { start: string; end: string }; signals: number; created: string[]; updated: string[]; resolved: string[]; skipped: number; errors: { source: string; error: string }[]; slackErrors: number }`. Task 7 thêm `diagnosis: string`.
  - `runMonitor(now = new Date()): Promise<MonitorSummary>`.
  - `GET(request: Request): Promise<Response>` trong `api/cron/monitor.ts`.

- [ ] **Step 1: Viết test**

<!-- plan-file: t6 new src/monitor/run.test.ts -->
```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Incident, Signal } from "./rules.js";

const postMessage = vi.fn(async () => ({ ok: true }));
vi.mock("../env.js", () => ({ env: () => ({ opsChannelId: "COPS" }) }));
vi.mock("../slack/client.js", () => ({ slack: () => ({ chat: { postMessage } }), ownerMention: async () => "<@UOWNER>" }));
vi.mock("./collect.js", () => ({ collectors: () => [], collectAll: vi.fn() }));
vi.mock("./store.js", () => ({
  openIncidents: vi.fn(async () => []),
  createIncident: vi.fn(async () => "I_NEW"),
  setIncidentMessage: vi.fn(async () => undefined),
  updateIncident: vi.fn(),
  resolveIncident: vi.fn(async () => undefined),
}));
vi.mock("./message.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./message.js")>()),
  postIncident: vi.fn(async () => "TS_NEW"),
  updateIncidentMessage: vi.fn(async () => undefined),
  notifyThread: vi.fn(async () => undefined),
  postOverflow: vi.fn(async () => undefined),
}));

const collect = await import("./collect.js");
const store = await import("./store.js");
const message = await import("./message.js");
const { runMonitor } = await import("./run.js");

const now = new Date("2026-11-26T11:05:00Z");
const signal = (over: Partial<Signal> = {}): Signal => ({
  fingerprint: "pg|ERROR|23505|authenticator", kind: "postgres",
  detail: { source: "pg", level: "ERROR", sql_state: "23505", error_kind: "unique_violation", db_role: "authenticator" },
  count: 6, first: new Date("2026-11-26T10:03:00Z"), last: new Date("2026-11-26T10:58:00Z"), severity: "normal", opens: true, ...over,
});
const incident = (over: Partial<Incident> = {}): Incident => ({
  id: "I1", fingerprint: "pg|ERROR|23505|authenticator", kind: "postgres", severity: "normal", status: "open",
  detail: signal().detail, first_seen: new Date("2026-11-26T09:03:00Z"), last_seen: new Date("2026-11-26T09:58:00Z"),
  count_total: 6, count_at_last_notice: 6, last_notified_at: new Date("2026-11-26T10:05:00Z"),
  muted_until: null, muted_by_slack: null, ops_message_ts: "TS1", diagnosed_at: null, ...over,
});
const collected = (signals: Signal[], covered = ["pg", "edge", "deploy", "uptime"], errors: { source: string; error: string }[] = []) =>
  ({ signals, covered: new Set(covered), errors }) as Awaited<ReturnType<typeof collect.collectAll>>;

beforeEach(() => vi.clearAllMocks());

describe("runMonitor", () => {
  it("opens a new incident and posts it to the ops channel", async () => {
    vi.mocked(collect.collectAll).mockResolvedValueOnce(collected([signal()]));
    const summary = await runMonitor(now);
    expect(store.createIncident).toHaveBeenCalledWith(expect.objectContaining({ fingerprint: "pg|ERROR|23505|authenticator" }), now);
    expect(message.postIncident).toHaveBeenCalledWith("I_NEW", expect.objectContaining({ state: "open", windowCount: 6 }));
    expect(store.setIncidentMessage).toHaveBeenCalledWith("I_NEW", "TS_NEW");
    expect(summary).toMatchObject({ window: { start: "2026-11-26T10:00:00.000Z", end: "2026-11-26T11:00:00.000Z" }, created: ["pg|ERROR|23505|authenticator"] });
  });

  it("edits the old message, and replies in its thread when the incident grew a lot", async () => {
    vi.mocked(collect.collectAll).mockResolvedValueOnce(collected([signal({ count: 30 })]));
    vi.mocked(store.openIncidents).mockResolvedValueOnce([incident()]);
    vi.mocked(store.updateIncident).mockResolvedValueOnce(incident({ count_total: 36 }));
    await runMonitor(now);
    expect(store.updateIncident).toHaveBeenCalledWith(expect.objectContaining({ id: "I1", count: 30, notified: true }));
    expect(message.updateIncidentMessage).toHaveBeenCalledWith("I1", "TS1", expect.objectContaining({ count_total: 36, windowCount: 30 }));
    expect(message.notifyThread).toHaveBeenCalledWith("I1", "TS1", expect.anything(), false);
    expect(message.postIncident).not.toHaveBeenCalled();
  });

  it("closes an incident that did not come back, but not when its log source failed", async () => {
    vi.mocked(collect.collectAll).mockResolvedValueOnce(collected([]));
    vi.mocked(store.openIncidents).mockResolvedValueOnce([incident()]);
    await runMonitor(now);
    expect(store.resolveIncident).toHaveBeenCalledWith("I1");
    expect(message.updateIncidentMessage).toHaveBeenCalledWith("I1", "TS1", expect.objectContaining({ state: "resolved" }));

    vi.clearAllMocks();
    vi.mocked(collect.collectAll).mockResolvedValueOnce(collected([], ["edge"], [{ source: "pg", error: "Supabase logs 500" }]));
    vi.mocked(store.openIncidents).mockResolvedValueOnce([incident()]);
    const summary = await runMonitor(now);
    expect(store.resolveIncident).not.toHaveBeenCalled();
    expect(summary.errors).toEqual([{ source: "pg", error: "Supabase logs 500" }]);
  });

  it("keeps going when Slack fails for one incident", async () => {
    vi.mocked(collect.collectAll).mockResolvedValueOnce(collected([signal(), signal({ fingerprint: "pg|ERROR|57014|other" })]));
    vi.mocked(message.postIncident).mockRejectedValueOnce(new Error("slack 503"));
    const summary = await runMonitor(now);
    expect(message.postIncident).toHaveBeenCalledTimes(2);
    expect(summary.slackErrors).toBe(1);
  });

  it("still reports, tagging Bảo, when the incident table cannot be read", async () => {
    vi.mocked(collect.collectAll).mockResolvedValueOnce(collected([signal()]));
    vi.mocked(store.openIncidents).mockRejectedValueOnce(new Error('password authentication failed for user "slack_bot_writer"'));
    await expect(runMonitor(now)).rejects.toThrow("password authentication failed");
    const [posted] = postMessage.mock.calls[0] as unknown as [{ channel: string; text: string }];
    expect(posted.channel).toBe("COPS");
    expect(posted.text).toContain("<@UOWNER>");
    expect(posted.text).toContain("Postgres ERROR `23505`");
  });
});
```
<!-- plan-file: t6 new test/cron-monitor.test.ts -->
```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/env.js", () => ({ env: () => ({ cronSecret: "s" }) }));
vi.mock("../src/monitor/run.js", () => ({ runMonitor: vi.fn() }));

const { runMonitor } = await import("../src/monitor/run.js");
const { GET } = await import("../api/cron/monitor.js");
const call = (secret = "s") =>
  GET(new Request("https://bot.test/api/cron/monitor", { headers: { authorization: `Bearer ${secret}` } }));
const summary = {
  window: { start: "2026-11-26T10:00:00.000Z", end: "2026-11-26T11:00:00.000Z" },
  signals: 0, created: [], updated: [], resolved: [], skipped: 0, errors: [], slackErrors: 0,
};

beforeEach(() => vi.clearAllMocks());

describe("monitor cron", () => {
  it("refuses a wrong cron secret before reading anything", async () => {
    expect((await call("nope")).status).toBe(401);
    expect(runMonitor).not.toHaveBeenCalled();
  });

  it("returns 200 when every source and Slack call worked, 500 otherwise", async () => {
    vi.mocked(runMonitor).mockResolvedValueOnce(summary);
    expect((await call()).status).toBe(200);
    vi.mocked(runMonitor).mockResolvedValueOnce({ ...summary, errors: [{ source: "pg", error: "Supabase logs 500" }] });
    expect((await call()).status).toBe(500);
    vi.mocked(runMonitor).mockRejectedValueOnce(new Error("boom"));
    expect((await call()).status).toBe(500);
  });
});
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/monitor/run.test.ts test/cron-monitor.test.ts`
Expected: FAIL, `Failed to load url ./run.js` và `Failed to load url ../api/cron/monitor.js`.

- [ ] **Step 3: Viết run.ts và endpoint**

<!-- plan-file: t6 new src/monitor/run.ts -->
```ts
import { env } from "../env.js";
import { redact } from "../redact.js";
import { ownerMention, slack } from "../slack/client.js";
import { collectAll, collectors } from "./collect.js";
import { incidentTitle, notifyThread, postIncident, postOverflow, updateIncidentMessage, type IncidentView } from "./message.js";
import { monitorWindow, planIncidents, type Incident, type Signal, type Window } from "./rules.js";
import { createIncident, openIncidents, resolveIncident, setIncidentMessage, updateIncident } from "./store.js";

/**
 * Một lượt canh lỗi (cron mỗi giờ, api/cron/monitor.ts): đọc giờ tròn vừa qua, mở / cập nhật /
 * đóng sự cố trong slack_bot.incidents, đăng hoặc sửa tin ở kênh ops. Lỗi Slack của một sự
 * cố không chặn các sự cố khác (đếm vào slackErrors).
 */

export type MonitorSummary = {
  window: { start: string; end: string };
  signals: number;
  created: string[];
  updated: string[];
  resolved: string[];
  skipped: number;
  errors: { source: string; error: string }[];
  slackErrors: number;
};

const viewOf = (incident: Incident, window: Window, windowCount: number | null): IncidentView => ({
  kind: incident.kind, severity: incident.severity, detail: incident.detail, count_total: incident.count_total,
  first_seen: incident.first_seen, last_seen: incident.last_seen, windowCount, window, state: incident.status,
  mutedBy: incident.muted_by_slack,
});

export async function runMonitor(now = new Date()): Promise<MonitorSummary> {
  const window = monitorWindow(now);
  const collected = await collectAll(collectors(window, now));
  const summary: MonitorSummary = {
    window: { start: window.start.toISOString(), end: window.end.toISOString() },
    signals: collected.signals.length, created: [], updated: [], resolved: [], skipped: 0,
    errors: collected.errors, slackErrors: 0,
  };

  let open: Incident[];
  try {
    open = await openIncidents();
  } catch (error) {
    await reportWithoutDb(collected.signals, window).catch(() => undefined);
    throw error;
  }
  const plan = planIncidents({ signals: collected.signals, open, covered: collected.covered, now });

  const slackStep = async (label: string, step: () => Promise<void>) => {
    try {
      await step();
    } catch (error) {
      summary.slackErrors += 1;
      console.error("[monitor] slack", label, redact(error instanceof Error ? error.message : String(error), 200));
    }
  };

  for (const signal of plan.create) {
    const id = await createIncident(signal, now);
    if (!id) continue; // một lượt khác vừa mở sự cố này
    summary.created.push(signal.fingerprint);
    await slackStep(signal.fingerprint, async () => {
      const ts = await postIncident(id, {
        kind: signal.kind, severity: signal.severity, detail: signal.detail, count_total: signal.count,
        first_seen: signal.first, last_seen: signal.last, windowCount: signal.count, window, state: "open",
      });
      await setIncidentMessage(id, ts);
    });
  }
  summary.skipped = plan.skipped.length;
  if (plan.skipped.length > 0) await slackStep("overflow", () => postOverflow(plan.skipped.length, window));

  for (const item of plan.update) {
    const incident = await updateIncident({
      id: item.incident.id, count: item.signal.count, last: item.signal.last, severity: item.severity,
      status: item.status, notified: item.notify !== null, now,
    });
    if (!incident) continue;
    summary.updated.push(incident.fingerprint);
    const view = viewOf(incident, window, item.signal.count);
    const ts = incident.ops_message_ts;
    await slackStep(incident.fingerprint, async () => {
      // Tin gốc chưa đăng được ở lượt trước: đăng bây giờ.
      if (!ts) return setIncidentMessage(incident.id, await postIncident(incident.id, view));
      await updateIncidentMessage(incident.id, ts, view);
      if (item.notify) await notifyThread(incident.id, ts, view, item.notify.tag);
    });
  }

  for (const incident of plan.resolve) {
    await resolveIncident(incident.id);
    summary.resolved.push(incident.fingerprint);
    const ts = incident.ops_message_ts;
    if (ts) await slackStep(incident.fingerprint, () => updateIncidentMessage(incident.id, ts, { ...viewOf(incident, window, 0), state: "resolved" }));
  }

  return summary;
}

/** Không đọc được bảng sự cố (DB của bot lỗi): vẫn báo những gì thấy, không chống lặp, tag Bảo. */
async function reportWithoutDb(signals: Signal[], window: Window): Promise<void> {
  const hhmm = (date: Date) => date.toISOString().slice(11, 16);
  const owner = (await ownerMention()) ?? "Bảo";
  const lines = signals
    .filter((signal) => signal.opens)
    .slice(0, 10)
    .map((signal) => `• ${incidentTitle(signal.kind, signal.detail)}: ${signal.count} lần`);
  await slack().chat.postMessage({
    channel: env().opsChannelId,
    text: [
      `Bot canh lỗi không đọc được bảng sự cố (DB lỗi) nên không chống báo lặp được. Giờ ${hhmm(window.start)}–${hhmm(window.end)} UTC. ${owner} xem giúp.`,
      ...lines,
    ].join("\n"),
  });
}
```

> [codex review · P1] Trạng thái DB đang đi trước Slack: `updateIncident(notified: true)` dời mốc báo trước `notifyThread`; nếu `chat.update` hoặc `reply` lỗi thì lượt sau chưa đến hạn báo lại. `resolveIncident` cũng chạy trước khi sửa tin thành “đã hết”, nên lỗi Slack khiến tin cũ kẹt mãi. Khi đăng tin mới, Slack có thể đã nhận tin nhưng `setIncidentMessage` lỗi, lần sau có thể đăng trùng. Cần lưu trạng thái giao tin còn chờ và retry bằng khóa giao tin ổn định; chỉ xác nhận `last_notified_at` sau khi gửi thành công. Test riêng lỗi ở từng bước Slack/DB.

<!-- plan-file: t6 new api/cron/monitor.ts -->
```ts
import { env } from "../../src/env.js";
import { redact } from "../../src/redact.js";
import { runMonitor } from "../../src/monitor/run.js";

/**
 * Canh lỗi mỗi giờ (Phase 4, 2026-11-26; vercel.json: phút 5 mỗi giờ). Log "[monitor]" một
 * dòng tóm tắt (đọc bằng `vercel logs -q monitor`). Nguồn log hay Slack lỗi thì trả 500 để
 * Vercel ghi lượt cron này thất bại.
 */
export async function GET(request: Request): Promise<Response> {
  if (request.headers.get("authorization") !== `Bearer ${env().cronSecret}`) return new Response("unauthorized", { status: 401 });
  try {
    const summary = await runMonitor();
    console.info("[monitor]", JSON.stringify(summary));
    const failed = summary.errors.length > 0 || summary.slackErrors > 0;
    return Response.json(summary, { status: failed ? 500 : 200 });
  } catch (error) {
    const message = redact(error instanceof Error ? error.message : String(error), 300);
    console.error("[monitor] failed", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
```

- [ ] **Step 4: Đăng ký cron (phút 5 mỗi giờ, tối đa 300 giây)**

<!-- plan-file: t6 diff vercel.json -->
```diff
--- a/vercel.json
+++ b/vercel.json
@@ -9,6 +9,9 @@
     "api/cron/retry.ts": {
       "maxDuration": 300
     },
+    "api/cron/monitor.ts": {
+      "maxDuration": 300
+    },
     "api/slack/interactions.ts": {
       "maxDuration": 300
     },
@@ -24,6 +27,10 @@
     {
       "path": "/api/cron/retry",
       "schedule": "*/5 * * * *"
+    },
+    {
+      "path": "/api/cron/monitor",
+      "schedule": "5 * * * *"
     }
   ],
   "regions": [
```

- [ ] **Step 5: Chạy lại**

Run: `npx vitest run src/monitor/run.test.ts test/cron-monitor.test.ts` → Expected: `Tests 7 passed (7)`
Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 178 passed (178)`

- [ ] **Step 6: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/monitor/run.ts src/monitor/run.test.ts api/cron/monitor.ts test/cron-monitor.test.ts vercel.json
git commit -m "feat(monitor): hourly cron opens, updates and closes incidents" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Tự chẩn đoán sự cố mới

Cuối mỗi lượt, bot lấy một sự cố đang mở chưa chẩn đoán (nặng trước, nhiều lần trước) và chẩn đoán đúng một lần bằng `runAgent`, với quyền riêng `MONITOR_ACCESS`:

- **Được:** tra DB, log, code, đề xuất sửa code.
- **Không được:** đổi quyền, import, duyệt; không có account portal.

Cách làm:

- **Đề bài:** chỉ có trường kỹ thuật của sự cố và gợi ý tool / bộ lọc log nên tra trước.
- **Hạn mức:** `MONITOR_DIAGNOSES_PER_DAY` (mặc định 3, `0` = tắt), đếm trong `slack_bot.requests` với email `monitor`.
- **Thứ tự:** giữ hạn mức trước rồi mới giành lượt. Hết hạn mức thì sự cố không mất lượt chẩn đoán duy nhất của nó. Giành lượt (`diagnosed_at`) trước khi gọi model, nên mỗi sự cố chỉ được chẩn đoán một lần, kể cả khi function chết giữa chừng.
- **Tag:** sự cố thường thì bỏ "@Bảo" mà model tự viết (spec: sự cố thường không tag); sự cố nặng thì giữ.
- **Đề xuất của bot:** lưu với người yêu cầu `monitor`. Khi có kết quả, `requesterMention` không tag ai.

**Files:**
- Create: `src/actions/requester.ts`, `src/monitor/diagnose.ts`
- Modify: `src/actions/decide.ts`, `api/github/callback.ts`, `src/handle.ts`, `src/env.ts`, `src/monitor/store.ts`, `src/monitor/run.ts`
- Test: `src/monitor/diagnose.test.ts`, `src/env.test.ts`, `src/monitor/run.test.ts`, `test/cron-monitor.test.ts`

**Interfaces:**
- Consumes: `runAgent`, `persistProposals`, `postUnshownCards`, `reserveRequest`, `finishRequest`, `reply`, `slack().auth.test()`, `PendingAction` (trích ở trên); `incidentTitle` (Task 5).
- Produces:
  - `MONITOR_REQUESTER = "monitor"`; `requesterMention(action: Pick<PendingAction, "requested_by_slack" | "requested_by_email">): string`. Trả `""` cho bot canh lỗi, `"<@U…> "` cho người.
  - `export` cho `persistProposals` và `postUnshownCards` (`src/handle.ts`).
  - `env().monitorDiagnosesPerDay: number`, đọc từ `MONITOR_DIAGNOSES_PER_DAY`, số nguyên không âm, mặc định 3.
  - `nextUndiagnosed(): Promise<Incident | null>`; `claimDiagnosis(id: string): Promise<boolean>`.
  - `MONITOR_ACCESS: Allowed`; `incidentBrief(incident: Incident): string`.
  - `type DiagnosisResult = "off" | "none" | "quota" | "done" | "failed"`; `diagnoseNext(): Promise<DiagnosisResult>`.
  - `MonitorSummary.diagnosis: string`.

- [ ] **Step 1: Viết test**

<!-- plan-file: t7 diff src/env.test.ts -->
```diff
--- a/src/env.test.ts
+++ b/src/env.test.ts
@@ -27,6 +27,13 @@
     expect(env.ownerEmail).toBe("owner@gmail.com");
   });
 
+  it("reads the monitor diagnosis quota, falling back to the default", () => {
+    expect(readEnv(full)).toMatchObject({ monitorDiagnosesPerDay: 3 });
+    expect(readEnv({ ...full, MONITOR_DIAGNOSES_PER_DAY: " 0 " })).toMatchObject({ monitorDiagnosesPerDay: 0 });
+    expect(readEnv({ ...full, MONITOR_DIAGNOSES_PER_DAY: "many" })).toMatchObject({ monitorDiagnosesPerDay: 3 });
+    expect(readEnv({ ...full, MONITOR_DIAGNOSES_PER_DAY: "-1" })).toMatchObject({ monitorDiagnosesPerDay: 3 });
+  });
+
   it("lists every missing variable at once", () => {
     const { SLACK_BOT_TOKEN: _a, CRON_SECRET: _b, ...partial } = full;
     expect(() => readEnv(partial)).toThrow("Missing env: SLACK_BOT_TOKEN, CRON_SECRET");
```
<!-- plan-file: t7 new src/monitor/diagnose.test.ts -->
```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Incident } from "./rules.js";

const envValue = { opsChannelId: "COPS", monitorDiagnosesPerDay: 3 };
vi.mock("../env.js", () => ({ env: () => envValue }));
vi.mock("../slack/client.js", () => ({
  slack: () => ({ auth: { test: async () => ({ user_id: "UBOT" }) } }),
  reply: vi.fn(async () => "REPLY_TS"),
}));
vi.mock("../agent/run.js", () => ({ runAgent: vi.fn() }));
vi.mock("../handle.js", () => ({
  persistProposals: vi.fn(async () => []),
  postUnshownCards: vi.fn(async () => 0),
}));
vi.mock("../log.js", () => ({
  reserveRequest: vi.fn(async () => "REQ1"),
  finishRequest: vi.fn(async () => undefined),
}));
vi.mock("./store.js", () => ({
  nextUndiagnosed: vi.fn(),
  claimDiagnosis: vi.fn(async () => true),
}));

const client = await import("../slack/client.js");
const run = await import("../agent/run.js");
const handle = await import("../handle.js");
const log = await import("../log.js");
const store = await import("./store.js");
const { diagnoseNext, incidentBrief, MONITOR_ACCESS } = await import("./diagnose.js");

const incident = (over: Partial<Incident> = {}): Incident => ({
  id: "I1", fingerprint: "pg|ERROR|23505|authenticator", kind: "postgres", severity: "normal", status: "open",
  detail: { source: "pg", level: "ERROR", sql_state: "23505", error_kind: "unique_violation", db_role: "authenticator" },
  first_seen: new Date("2026-11-26T10:03:00Z"), last_seen: new Date("2026-11-26T10:58:00Z"),
  count_total: 12, count_at_last_notice: 12, last_notified_at: new Date("2026-11-26T11:05:00Z"),
  muted_until: null, muted_by_slack: null, ops_message_ts: "TS1", diagnosed_at: null, ...over,
});
const answer = (text: string) => ({ text, toolCalls: [{ name: "supabase_logs", ok: true }], usage: { input: 1, output: 2, cacheRead: 3 } });

beforeEach(() => {
  vi.clearAllMocks();
  envValue.monitorDiagnosesPerDay = 3;
});

describe("incidentBrief", () => {
  it("gives the model only structured fields and a log query to start from", () => {
    const brief = incidentBrief(incident());
    expect(brief).toContain("Lỗi: Postgres ERROR 23505 (unique_violation), role authenticator.");
    expect(brief).toContain("Số lần: 12, từ 10:03 tới 10:58 UTC ngày 2026-11-26.");
    expect(brief).toContain("log_attributes['parsed.sql_state_code'] = '23505'");
  });
});

describe("diagnoseNext", () => {
  it("does nothing when turned off or when nothing waits", async () => {
    envValue.monitorDiagnosesPerDay = 0;
    expect(await diagnoseNext()).toBe("off");
    envValue.monitorDiagnosesPerDay = 3;
    vi.mocked(store.nextUndiagnosed).mockResolvedValueOnce(null);
    expect(await diagnoseNext()).toBe("none");
    expect(run.runAgent).not.toHaveBeenCalled();
  });

  it("stops at the daily quota without spending the incident's only try", async () => {
    vi.mocked(store.nextUndiagnosed).mockResolvedValueOnce(incident());
    vi.mocked(log.reserveRequest).mockResolvedValueOnce(null);
    expect(await diagnoseNext()).toBe("quota");
    expect(store.claimDiagnosis).not.toHaveBeenCalled();
    expect(log.reserveRequest).toHaveBeenCalledWith(expect.objectContaining({ eventId: "monitor:I1", email: "monitor", slackUserId: "UBOT", limit: 3 }));
  });

  it("answers in the incident thread without tagging Bảo for a normal incident", async () => {
    vi.mocked(store.nextUndiagnosed).mockResolvedValueOnce(incident());
    vi.mocked(run.runAgent).mockResolvedValueOnce(answer("Lỗi do X.\nBot không tra được, cần @Bảo xem."));
    expect(await diagnoseNext()).toBe("done");
    expect(run.runAgent).toHaveBeenCalledWith(expect.objectContaining({ access: MONITOR_ACCESS }));
    expect(handle.persistProposals).toHaveBeenCalledWith("monitor:I1", expect.anything(), expect.objectContaining({ threadTs: "TS1" }));
    expect(client.reply).toHaveBeenCalledWith("COPS", "TS1", "Lỗi do X.\nBot không tra được, cần Bảo xem.", "monitor:I1");
    expect(handle.postUnshownCards).toHaveBeenCalledWith("monitor:I1", { missingFileNotice: false });
    expect(log.finishRequest).toHaveBeenCalledWith("REQ1", expect.objectContaining({ status: "answered" }));
  });

  it("keeps the tag for a severe incident", async () => {
    vi.mocked(store.nextUndiagnosed).mockResolvedValueOnce(incident({ severity: "high" }));
    vi.mocked(run.runAgent).mockResolvedValueOnce(answer("Lỗi do X.\nCần @Bảo xem."));
    await diagnoseNext();
    expect(client.reply).toHaveBeenCalledWith("COPS", "TS1", "Lỗi do X.\nCần @Bảo xem.", "monitor:I1");
  });

  it("says so in the thread when the model call fails", async () => {
    vi.mocked(store.nextUndiagnosed).mockResolvedValueOnce(incident());
    vi.mocked(run.runAgent).mockRejectedValueOnce(new Error("overloaded"));
    expect(await diagnoseNext()).toBe("failed");
    expect(client.reply).toHaveBeenCalledWith("COPS", "TS1", expect.stringContaining("không chẩn đoán được"), "monitor:I1:failed");
    expect(log.finishRequest).toHaveBeenCalledWith("REQ1", { status: "error", error: "overloaded" });
  });
});
```
<!-- plan-file: t7 diff src/monitor/run.test.ts -->
```diff
--- a/src/monitor/run.test.ts
+++ b/src/monitor/run.test.ts
@@ -5,6 +5,7 @@
 vi.mock("../env.js", () => ({ env: () => ({ opsChannelId: "COPS" }) }));
 vi.mock("../slack/client.js", () => ({ slack: () => ({ chat: { postMessage } }), ownerMention: async () => "<@UOWNER>" }));
 vi.mock("./collect.js", () => ({ collectors: () => [], collectAll: vi.fn() }));
+vi.mock("./diagnose.js", () => ({ diagnoseNext: vi.fn(async () => "none") }));
 vi.mock("./store.js", () => ({
   openIncidents: vi.fn(async () => []),
   createIncident: vi.fn(async () => "I_NEW"),
```
<!-- plan-file: t7 diff test/cron-monitor.test.ts -->
```diff
--- a/test/cron-monitor.test.ts
+++ b/test/cron-monitor.test.ts
@@ -9,7 +9,7 @@
   GET(new Request("https://bot.test/api/cron/monitor", { headers: { authorization: `Bearer ${secret}` } }));
 const summary = {
   window: { start: "2026-11-26T10:00:00.000Z", end: "2026-11-26T11:00:00.000Z" },
-  signals: 0, created: [], updated: [], resolved: [], skipped: 0, errors: [], slackErrors: 0,
+  signals: 0, created: [], updated: [], resolved: [], skipped: 0, errors: [], slackErrors: 0, diagnosis: "none",
 };
 
 beforeEach(() => vi.clearAllMocks());
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/env.test.ts src/monitor/diagnose.test.ts`
Expected: FAIL, `Failed to load url ./diagnose.js`, và `AssertionError: expected { slackBotToken: 'xoxb-1', …(19) } to match object { monitorDiagnosesPerDay: 3 }`.

- [ ] **Step 3: Người yêu cầu "monitor" không bị tag**

<!-- plan-file: t7 new src/actions/requester.ts -->
```ts
import type { PendingAction } from "./store.js";

/**
 * Người yêu cầu của đề xuất do bot canh lỗi tạo (2026-11-26): ghi vào requested_by_email và
 * slack_bot.requests.email thay cho email người thật; requested_by_slack là user id của bot.
 */
export const MONITOR_REQUESTER = "monitor";

/** Tag người yêu cầu ở đầu câu báo kết quả; đề xuất của bot canh lỗi thì không tag ai. */
export function requesterMention(action: Pick<PendingAction, "requested_by_slack" | "requested_by_email">): string {
  return action.requested_by_email === MONITOR_REQUESTER ? "" : `<@${action.requested_by_slack}> `;
}
```
<!-- plan-file: t7 diff src/actions/decide.ts -->
```diff
--- a/src/actions/decide.ts
+++ b/src/actions/decide.ts
@@ -4,6 +4,7 @@
 import { readSheet } from "../import/sheet.js";
 import { redact } from "../redact.js";
 import { claimDecision, claimInterruptedActions, finishAction, getPendingAction, type PendingAction } from "./store.js";
+import { requesterMention } from "./requester.js";
 
 /**
  * Xử lý nút Approve / Reject (giai đoạn 2 + 3, 2026-11-15).
@@ -166,7 +167,7 @@
   if (ts) {
     await closeApprovalCard(claimed.channel_id, ts, claimed.summary, `Approved bởi <@${click.userId}>. ${MARK[outcome.status]}.`);
   }
-  await reply(claimed.channel_id, claimed.thread_ts, `<@${claimed.requested_by_slack}> ${outcome.text}`, `action:${claimed.id}`);
+  await reply(claimed.channel_id, claimed.thread_ts, `${requesterMention(claimed)}${outcome.text}`, `action:${claimed.id}`);
   if (outcome.status === "failed" || outcome.status === "interrupted") {
     await slack().chat.postMessage({ channel: env().opsChannelId, text: `Bot: yêu cầu ${claimed.id} (${claimed.kind}) ${outcome.status}: ${outcome.text}` }).catch(() => undefined);
   }
@@ -197,7 +198,7 @@
     if (action.message_ts) {
       await closeApprovalCard(action.channel_id, action.message_ts, action.summary, `${MARK.interrupted}.`).catch(() => undefined);
     }
-    await reply(action.channel_id, action.thread_ts, `<@${action.requested_by_slack}> ${text}`, `action-interrupted:${action.id}`).catch(() => undefined);
+    await reply(action.channel_id, action.thread_ts, `${requesterMention(action)}${text}`, `action-interrupted:${action.id}`).catch(() => undefined);
     await slack().chat.postMessage({ channel: env().opsChannelId, text: `Bot: yêu cầu ${action.id} (${action.kind}) bị ngắt giữa chừng.` }).catch(() => undefined);
   }
   return actions.length;
```
<!-- plan-file: t7 diff api/github/callback.ts -->
```diff
--- a/api/github/callback.ts
+++ b/api/github/callback.ts
@@ -1,6 +1,7 @@
 import { timingSafeEqual, createHash } from "node:crypto";
 import { env } from "../../src/env.js";
 import { finishAction, getPendingAction } from "../../src/actions/store.js";
+import { requesterMention } from "../../src/actions/requester.js";
 import { reply, slack } from "../../src/slack/client.js";
 import { redact } from "../../src/redact.js";
 
@@ -45,7 +46,7 @@
     status = "failed";
   }
   await finishAction(action.id, status, text);
-  await reply(action.channel_id, action.thread_ts, `<@${action.requested_by_slack}> ${text}`, `action-done:${action.id}`);
+  await reply(action.channel_id, action.thread_ts, `${requesterMention(action)}${text}`, `action-done:${action.id}`);
   if (status === "failed") {
     await slack().chat.postMessage({ channel: e.opsChannelId, text: `Bot: sửa code ${action.id} không thành công. ${runUrl ?? ""}` }).catch(() => undefined);
   }
```

- [ ] **Step 4: Export 2 hàm của handle.ts và thêm biến môi trường**

<!-- plan-file: t7 diff src/handle.ts -->
```diff
--- a/src/handle.ts
+++ b/src/handle.ts
@@ -203,7 +203,7 @@
  * Lưu các đề xuất của lượt này (chưa đăng thẻ). Đề xuất chưa đăng của lần chạy trước
  * cùng event bị bỏ, vì lần đó chưa trả lời gì. Trả id các đề xuất import (chờ gắn file).
  */
-async function persistProposals(
+export async function persistProposals(
   eventId: string,
   session: ImportSession,
   input: { event: EventPayload; threadTs: string; access: Allowed },
@@ -234,7 +234,7 @@
  * thẻ đã đăng có message_ts nên không bị đăng lại. Trả số thẻ chưa đăng được, để
  * event được giữ lại cho cron retry.
  */
-async function postUnshownCards(eventId: string, options: { missingFileNotice: boolean }): Promise<number> {
+export async function postUnshownCards(eventId: string, options: { missingFileNotice: boolean }): Promise<number> {
   let unposted = 0;
   for (const action of await unshownActions(eventId)) {
     try {
```
<!-- plan-file: t7 diff src/env.ts -->
```diff
--- a/src/env.ts
+++ b/src/env.ts
@@ -40,8 +40,16 @@
   portalBranch: string;
   /** Không bắt buộc: GitHub Actions dùng để báo kết quả sửa code (api/github/callback). */
   githubCallbackSecret: string | null;
+  /** Bot canh lỗi (Phase 4): số lần tự chẩn đoán mỗi ngày (giờ Chicago); 0 = tắt. */
+  monitorDiagnosesPerDay: number;
 };
 
+/** Số nguyên không âm từ biến môi trường; thiếu hoặc sai thì dùng mặc định. */
+function whole(value: string | undefined, fallback: number): number {
+  const text = value?.trim();
+  return text && /^\d+$/.test(text) ? Number(text) : fallback;
+}
+
 export function readEnv(source: Record<string, string | undefined> = process.env): Env {
   const missing = NAMES.filter((name) => !source[name]?.trim());
   if (missing.length > 0) throw new Error(`Missing env: ${missing.join(", ")}`);
@@ -67,6 +75,7 @@
     portalRepo: source.PORTAL_REPO?.trim() || "BaoVoThuong/agent-portal-vercel",
     portalBranch: source.PORTAL_BRANCH?.trim() || "main",
     githubCallbackSecret: source.GITHUB_CALLBACK_SECRET?.trim() || null,
+    monitorDiagnosesPerDay: whole(source.MONITOR_DIAGNOSES_PER_DAY, 3),
   };
 }
 
```

- [ ] **Step 5: Store: lấy và giành sự cố cần chẩn đoán**

<!-- plan-file: t7 diff src/monitor/store.ts -->
```diff
--- a/src/monitor/store.ts
+++ b/src/monitor/store.ts
@@ -62,3 +62,22 @@
     update slack_bot.incidents set status = 'resolved', resolved_at = now(), updated_at = now()
     where id = ${id} and status <> 'resolved'`;
 }
+
+/** Sự cố đang mở, chưa chẩn đoán, đã có tin: nặng trước, nhiều lần trước. */
+export async function nextUndiagnosed(): Promise<Incident | null> {
+  const sql = writer();
+  const rows = await sql<Incident[]>`
+    select ${sql(COLUMNS)} from slack_bot.incidents
+    where status = 'open' and diagnosed_at is null and ops_message_ts is not null
+    order by (severity = 'high') desc, count_total desc
+    limit 1`;
+  return rows[0] ?? null;
+}
+
+/** Giành lượt chẩn đoán: mỗi sự cố chỉ một lần, kể cả khi function chết giữa chừng. */
+export async function claimDiagnosis(id: string): Promise<boolean> {
+  const rows = await writer()`
+    update slack_bot.incidents set diagnosed_at = now(), updated_at = now()
+    where id = ${id} and diagnosed_at is null returning id`;
+  return rows.length === 1;
+}
```

- [ ] **Step 6: Viết diagnose.ts và gọi ở cuối lượt**

<!-- plan-file: t7 new src/monitor/diagnose.ts -->
```ts
import type Anthropic from "@anthropic-ai/sdk";
import { env } from "../env.js";
import type { BotAccess } from "../access/resolve.js";
import { runAgent } from "../agent/run.js";
import { MONITOR_REQUESTER } from "../actions/requester.js";
import { persistProposals, postUnshownCards } from "../handle.js";
import { finishRequest, reserveRequest } from "../log.js";
import { redact } from "../redact.js";
import { reply, slack } from "../slack/client.js";
import type { ImportSession } from "../tools/import-tools.js";
import { incidentTitle } from "./message.js";
import type { Incident, IncidentDetail, MonitorSource } from "./rules.js";
import { claimDiagnosis, nextUndiagnosed } from "./store.js";

/**
 * Bot canh lỗi tự chẩn đoán sự cố mới (Phase 4, 2026-11-26) bằng đúng bot trả lời nhanh
 * (runAgent, cùng tool), rồi đăng 2 dòng vào thread của tin sự cố. Hạn mức
 * MONITOR_DIAGNOSES_PER_DAY lượt mỗi ngày, đếm trong slack_bot.requests như câu hỏi thường
 * (email = "monitor", event_id = "monitor:<incident id>").
 */

type Allowed = Extract<BotAccess, { kind: "allowed" }>;

/**
 * Quyền khi tự chẩn đoán: tra cứu (DB, log, code) và đề xuất sửa code. Không đổi quyền, không
 * import, không duyệt, không có account portal.
 */
export const MONITOR_ACCESS: Allowed = {
  kind: "allowed", email: MONITOR_REQUESTER, isOwner: false, ask: true,
  diagnose: true, changeAccess: false, editCode: true, approve: false, portalEmail: null,
};

const hhmm = (date: Date) => date.toISOString().slice(11, 16);

const HINTS: Record<MonitorSource, (detail: IncidentDetail) => string> = {
  pg: (d) => `supabase_logs trên postgres_logs, lọc log_attributes['parsed.sql_state_code'] = '${d.sql_state}'`,
  edge: (d) => `supabase_logs trên edge_logs, lọc log_attributes['response.status_code'] = '${d.status}'`,
  vercel: (d) => `search_portal_code và read_portal_file cho route ${d.route ?? "?"}; không gọi vercel_logs (API đó từ chối token của bot)`,
  deploy: () => "recent_deployments",
  uptime: () => "recent_deployments và supabase_logs",
};

/** Đề bài cho model: chỉ trường kỹ thuật của sự cố, viết tiếng Việt để model trả lời tiếng Việt. */
export function incidentBrief(incident: Incident): string {
  const d = incident.detail;
  return [
    "Bot canh lỗi (chạy mỗi giờ, không có ai hỏi) vừa thấy một lỗi mới trên production. Tìm nguyên nhân.",
    `Lỗi: ${incidentTitle(incident.kind, d).replaceAll("`", "")}.`,
    `Số lần: ${incident.count_total}, từ ${hhmm(incident.first_seen)} tới ${hhmm(incident.last_seen)} UTC ngày ${incident.first_seen.toISOString().slice(0, 10)}.`,
    `Tra: ${HINTS[d.source](d)}; recent_deployments; recent_portal_commits; search_portal_code; read_portal_file. Chữ log bị ẩn, chỉ có loại lỗi, SQLSTATE, mã HTTP và route.`,
    "Trả lời đúng 2 dòng bằng tiếng Việt như luật chung.",
    "Nếu lỗi do code portal và bạn đã đọc code, biết file và cách sửa: gọi propose_code_change một lần. Dòng 2 khi đó ghi: Đã gửi yêu cầu sửa code: <tiêu đề>.",
    "Nếu lỗi do chính bot (role slack_bot_reader, slack_bot_writer), do dữ liệu người dùng nhập, hoặc do Supabase / Vercel, nói rõ và không đề xuất sửa code.",
  ].join("\n");
}

const emptySession = (): ImportSession => ({
  files: new Map(), actorEmail: null, lastCorrected: null, rowErrors: [], shareRequested: false,
  proposals: [], lastDryRun: null,
});

export type DiagnosisResult = "off" | "none" | "quota" | "done" | "failed";

/** Chẩn đoán sự cố mở chưa chẩn đoán nặng nhất. Mỗi lượt cron tối đa một sự cố. */
export async function diagnoseNext(): Promise<DiagnosisResult> {
  const e = env();
  if (e.monitorDiagnosesPerDay <= 0) return "off";
  const incident = await nextUndiagnosed();
  if (!incident?.ops_message_ts) return "none";
  const threadTs = incident.ops_message_ts;
  const eventId = `monitor:${incident.id}`;
  const botId = (await slack().auth.test()).user_id ?? "bot";
  const requestId = await reserveRequest({
    eventId, slackUserId: botId, email: MONITOR_REQUESTER, channelId: e.opsChannelId, threadTs,
    limit: e.monitorDiagnosesPerDay,
  });
  if (!requestId) return "quota";
  if (!(await claimDiagnosis(incident.id))) return "none";
  try {
    const session = emptySession();
    const content: Anthropic.Beta.BetaContentBlockParam[] = [{ type: "text", text: incidentBrief(incident) }];
    const result = await runAgent({ access: MONITOR_ACCESS, session, content });
    // Lưu đề xuất trước khi trả lời, như handleMention.
    await persistProposals(eventId, session, {
      event: { user: botId, channel: e.opsChannelId, ts: threadTs }, threadTs, access: MONITOR_ACCESS,
    });
    // Spec §5.6: sự cố thường không tag Bảo, nên bỏ tag model tự viết; sự cố nặng thì giữ.
    const text = incident.severity === "high" ? result.text : result.text.normalize("NFC").replaceAll("@Bảo", "Bảo");
    await reply(e.opsChannelId, threadTs, text, eventId);
    await postUnshownCards(eventId, { missingFileNotice: false });
    await finishRequest(requestId, { status: "answered", toolCalls: result.toolCalls, usage: result.usage });
    return "done";
  } catch (error) {
    const message = redact(error instanceof Error ? error.message : String(error));
    await reply(e.opsChannelId, threadTs, "Bot không chẩn đoán được lỗi này (lỗi khi chạy, xem log [monitor] của bot).", `${eventId}:failed`)
      .catch(() => undefined);
    await finishRequest(requestId, { status: "error", error: message }).catch(() => undefined);
    return "failed";
  }
}
```
<!-- plan-file: t7 diff src/monitor/run.ts -->
```diff
--- a/src/monitor/run.ts
+++ b/src/monitor/run.ts
@@ -2,6 +2,7 @@
 import { redact } from "../redact.js";
 import { ownerMention, slack } from "../slack/client.js";
 import { collectAll, collectors } from "./collect.js";
+import { diagnoseNext } from "./diagnose.js";
 import { incidentTitle, notifyThread, postIncident, postOverflow, updateIncidentMessage, type IncidentView } from "./message.js";
 import { monitorWindow, planIncidents, type Incident, type Signal, type Window } from "./rules.js";
 import { createIncident, openIncidents, resolveIncident, setIncidentMessage, updateIncident } from "./store.js";
@@ -21,6 +22,8 @@
   skipped: number;
   errors: { source: string; error: string }[];
   slackErrors: number;
+  /** Kết quả tự chẩn đoán của lượt này (diagnoseNext). */
+  diagnosis: string;
 };
 
 const viewOf = (incident: Incident, window: Window, windowCount: number | null): IncidentView => ({
@@ -35,7 +38,7 @@
   const summary: MonitorSummary = {
     window: { start: window.start.toISOString(), end: window.end.toISOString() },
     signals: collected.signals.length, created: [], updated: [], resolved: [], skipped: 0,
-    errors: collected.errors, slackErrors: 0,
+    errors: collected.errors, slackErrors: 0, diagnosis: "none",
   };
 
   let open: Incident[];
@@ -95,6 +98,11 @@
     if (ts) await slackStep(incident.fingerprint, () => updateIncidentMessage(incident.id, ts, { ...viewOf(incident, window, 0), state: "resolved" }));
   }
 
+  // Chẩn đoán sau cùng: lượt model dài nhất, các bước trên đã xong dù function có bị cắt.
+  summary.diagnosis = await diagnoseNext().catch((error: unknown) => {
+    console.error("[monitor] diagnosis", redact(error instanceof Error ? error.message : String(error), 200));
+    return "failed";
+  });
   return summary;
 }
 
```

- [ ] **Step 7: Chạy lại**

Run: `npx vitest run src/env.test.ts src/monitor/diagnose.test.ts src/monitor/run.test.ts test/cron-monitor.test.ts` → Expected: `Tests 16 passed (16)`
Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 185 passed (185)`

- [ ] **Step 8: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/actions/requester.ts src/actions/decide.ts api/github/callback.ts src/handle.ts src/env.ts src/env.test.ts src/monitor/store.ts src/monitor/diagnose.ts src/monitor/diagnose.test.ts src/monitor/run.ts src/monitor/run.test.ts test/cron-monitor.test.ts
git commit -m "feat(monitor): diagnose each new incident once with the quick bot" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Tự mở PR sửa code (tối đa 1 lần mỗi ngày)

Bảo chốt ngày 25/11: mở PR không đụng production nên không cần duyệt, chỉ merge mới cần duyệt. Khi chẩn đoán xong mà model đã gọi `propose_code_change`, bot làm như sau:

1. **Tự duyệt đề xuất của mình:** `claimDecision`, người duyệt là `monitor`. Nhờ vậy tra lại được lượt nào bot tự mở.
2. **Chạy workflow có sẵn:** `dispatchCodeChange`. Câu `AUTOFIX_NOTE` được nối vào cuối đề bài, vì dòng đầu là tiêu đề PR.
3. **Báo trong thread** của sự cố.

Hạn mức là `MONITOR_AUTOFIX_PER_DAY`, mặc định 1. Quá hạn mức, hoặc đề xuất không phải sửa code, thì đăng thẻ Approve như thường. GitHub từ chối chạy workflow thì đánh dấu `failed` và tag Bảo trong thread.

Workflow chạy xong thì `api/github/callback.ts` báo link PR trong cùng thread, không tag ai (Task 7). PR có checks lỗi thì workflow mở thành draft `[checks failed]`.

**Files:**
- Modify: `src/actions/decide.ts` (export `dispatchCodeChange`), `src/log.ts` (export `TODAY`), `src/env.ts`, `src/monitor/store.ts`, `src/monitor/diagnose.ts`
- Test: `src/env.test.ts`, `src/monitor/diagnose.test.ts`

**Interfaces:**
- Consumes: `unshownActions`, `claimDecision`, `finishAction`, `dispatchCodeChange` (trích ở trên); `MONITOR_REQUESTER` (Task 7).
- Produces:
  - `env().monitorAutofixPerDay: number`, đọc từ `MONITOR_AUTOFIX_PER_DAY`, mặc định 1, `0` = luôn chờ Approve.
  - `export const TODAY: string` (SQL: đầu ngày Chicago).
  - `autofixesToday(): Promise<number>`.
  - `AUTOFIX_NOTE: string`.

- [ ] **Step 1: Viết test**

<!-- plan-file: t8 diff src/env.test.ts -->
```diff
--- a/src/env.test.ts
+++ b/src/env.test.ts
@@ -27,11 +27,12 @@
     expect(env.ownerEmail).toBe("owner@gmail.com");
   });
 
-  it("reads the monitor diagnosis quota, falling back to the default", () => {
-    expect(readEnv(full)).toMatchObject({ monitorDiagnosesPerDay: 3 });
-    expect(readEnv({ ...full, MONITOR_DIAGNOSES_PER_DAY: " 0 " })).toMatchObject({ monitorDiagnosesPerDay: 0 });
-    expect(readEnv({ ...full, MONITOR_DIAGNOSES_PER_DAY: "many" })).toMatchObject({ monitorDiagnosesPerDay: 3 });
-    expect(readEnv({ ...full, MONITOR_DIAGNOSES_PER_DAY: "-1" })).toMatchObject({ monitorDiagnosesPerDay: 3 });
+  it("reads the monitor quotas, falling back to the defaults", () => {
+    expect(readEnv(full)).toMatchObject({ monitorDiagnosesPerDay: 3, monitorAutofixPerDay: 1 });
+    expect(readEnv({ ...full, MONITOR_DIAGNOSES_PER_DAY: "0", MONITOR_AUTOFIX_PER_DAY: " 2 " }))
+      .toMatchObject({ monitorDiagnosesPerDay: 0, monitorAutofixPerDay: 2 });
+    expect(readEnv({ ...full, MONITOR_DIAGNOSES_PER_DAY: "many", MONITOR_AUTOFIX_PER_DAY: "-1" }))
+      .toMatchObject({ monitorDiagnosesPerDay: 3, monitorAutofixPerDay: 1 });
   });
 
   it("lists every missing variable at once", () => {
```
<!-- plan-file: t8 diff src/monitor/diagnose.test.ts -->
```diff
--- a/src/monitor/diagnose.test.ts
+++ b/src/monitor/diagnose.test.ts
@@ -1,7 +1,7 @@
 import { beforeEach, describe, expect, it, vi } from "vitest";
 import type { Incident } from "./rules.js";
 
-const envValue = { opsChannelId: "COPS", monitorDiagnosesPerDay: 3 };
+const envValue = { opsChannelId: "COPS", monitorDiagnosesPerDay: 3, monitorAutofixPerDay: 1 };
 vi.mock("../env.js", () => ({ env: () => envValue }));
 vi.mock("../slack/client.js", () => ({
   slack: () => ({ auth: { test: async () => ({ user_id: "UBOT" }) } }),
@@ -19,14 +19,25 @@
 vi.mock("./store.js", () => ({
   nextUndiagnosed: vi.fn(),
   claimDiagnosis: vi.fn(async () => true),
+  autofixesToday: vi.fn(async () => 0),
 }));
+vi.mock("../actions/store.js", () => ({
+  unshownActions: vi.fn(async () => []),
+  claimDecision: vi.fn(),
+  finishAction: vi.fn(async () => undefined),
+}));
+vi.mock("../actions/decide.js", () => ({
+  dispatchCodeChange: vi.fn(async () => "https://github.com/o/r/actions/workflows/slack-bot-code-change.yml"),
+}));
 
 const client = await import("../slack/client.js");
 const run = await import("../agent/run.js");
 const handle = await import("../handle.js");
 const log = await import("../log.js");
 const store = await import("./store.js");
-const { diagnoseNext, incidentBrief, MONITOR_ACCESS } = await import("./diagnose.js");
+const actions = await import("../actions/store.js");
+const decide = await import("../actions/decide.js");
+const { AUTOFIX_NOTE, diagnoseNext, incidentBrief, MONITOR_ACCESS } = await import("./diagnose.js");
 
 const incident = (over: Partial<Incident> = {}): Incident => ({
   id: "I1", fingerprint: "pg|ERROR|23505|authenticator", kind: "postgres", severity: "normal", status: "open",
@@ -40,8 +51,16 @@
 beforeEach(() => {
   vi.clearAllMocks();
   envValue.monitorDiagnosesPerDay = 3;
+  envValue.monitorAutofixPerDay = 1;
 });
 
+const codeChange = {
+  id: "A1", kind: "code_change" as const, summary: "Sửa code: *Fix X*", status: "pending" as const,
+  payload: { kind: "code_change", title: "Fix X", request: "Fix X\n\nIn src/lib/x.ts …", slug: "fix-x" },
+  requested_by_slack: "UBOT", requested_by_email: "monitor", requester_portal_email: null,
+  channel_id: "COPS", thread_ts: "TS1", message_ts: null,
+};
+
 describe("incidentBrief", () => {
   it("gives the model only structured fields and a log query to start from", () => {
     const brief = incidentBrief(incident());
@@ -95,3 +114,40 @@
     expect(log.finishRequest).toHaveBeenCalledWith("REQ1", { status: "error", error: "overloaded" });
   });
 });
+
+describe("diagnoseNext opening PRs by itself", () => {
+  const withProposal = () => {
+    vi.mocked(store.nextUndiagnosed).mockResolvedValueOnce(incident());
+    vi.mocked(run.runAgent).mockResolvedValueOnce(answer("Lỗi do X.\nĐã gửi yêu cầu sửa code: Fix X."));
+    vi.mocked(actions.unshownActions).mockResolvedValueOnce([codeChange]);
+  };
+
+  it("approves its own code change and starts the workflow while under the daily cap", async () => {
+    withProposal();
+    vi.mocked(actions.claimDecision).mockResolvedValueOnce({ kind: "claimed", action: { ...codeChange, status: "approved" } });
+    await diagnoseNext();
+    expect(actions.claimDecision).toHaveBeenCalledWith("A1", "approved", { slack: "UBOT", email: "monitor" });
+    const [dispatched] = vi.mocked(decide.dispatchCodeChange).mock.calls[0]!;
+    expect(String(dispatched.payload.request)).toBe(`Fix X\n\nIn src/lib/x.ts …\n\n${AUTOFIX_NOTE}`);
+    expect(actions.finishAction).toHaveBeenCalledWith("A1", "running", expect.stringContaining("tự mở PR"));
+    expect(client.reply).toHaveBeenCalledWith("COPS", "TS1", expect.stringContaining("Đang cho Claude Code sửa"), "monitor-fix:A1");
+  });
+
+  it("leaves an Approve card instead once today's cap is used", async () => {
+    withProposal();
+    vi.mocked(store.autofixesToday).mockResolvedValueOnce(1);
+    await diagnoseNext();
+    expect(actions.claimDecision).not.toHaveBeenCalled();
+    expect(decide.dispatchCodeChange).not.toHaveBeenCalled();
+    expect(handle.postUnshownCards).toHaveBeenCalledWith("monitor:I1", { missingFileNotice: false });
+  });
+
+  it("reports in the thread, tagging Bảo, when GitHub refuses the workflow", async () => {
+    withProposal();
+    vi.mocked(actions.claimDecision).mockResolvedValueOnce({ kind: "claimed", action: { ...codeChange, status: "approved" } });
+    vi.mocked(decide.dispatchCodeChange).mockRejectedValueOnce(new Error("GitHub refused to start the workflow (403): Resource not accessible"));
+    await diagnoseNext();
+    expect(actions.finishAction).toHaveBeenCalledWith("A1", "failed", expect.stringContaining("403"));
+    expect(client.reply).toHaveBeenCalledWith("COPS", "TS1", expect.stringContaining("@Bảo"), "monitor-fix:A1");
+  });
+});
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/env.test.ts src/monitor/diagnose.test.ts`
Expected: FAIL, `Tests 3 failed | 9 passed (12)` (thiếu `monitorAutofixPerDay`; `claimDecision` và `finishAction` chưa được gọi).

- [ ] **Step 3: Export để dùng lại; thêm biến môi trường**

<!-- plan-file: t8 diff src/actions/decide.ts -->
```diff
--- a/src/actions/decide.ts
+++ b/src/actions/decide.ts
@@ -55,7 +55,7 @@
   return { ok: response.ok, status: response.status, body };
 }
 
-async function dispatchCodeChange(action: PendingAction): Promise<string> {
+export async function dispatchCodeChange(action: PendingAction): Promise<string> {
   const e = env();
   if (!e.githubToken) throw new Error("GITHUB_TOKEN is not set, so the bot cannot start the code change.");
   const payload = action.payload as { request: string; slug: string };
```
<!-- plan-file: t8 diff src/log.ts -->
```diff
--- a/src/log.ts
+++ b/src/log.ts
@@ -2,7 +2,8 @@
 
 export type EventPayload = { user: string; channel: string; ts: string; thread_ts?: string };
 
-const TODAY = `(date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago')`;
+/** Đầu ngày hôm nay theo giờ Chicago (hạn mức theo ngày của bot). */
+export const TODAY = `(date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago')`;
 
 export async function claimEvent(eventId: string, payload: EventPayload): Promise<boolean> {
   const sql = writer();
```
<!-- plan-file: t8 diff src/env.ts -->
```diff
--- a/src/env.ts
+++ b/src/env.ts
@@ -42,6 +42,8 @@
   githubCallbackSecret: string | null;
   /** Bot canh lỗi (Phase 4): số lần tự chẩn đoán mỗi ngày (giờ Chicago); 0 = tắt. */
   monitorDiagnosesPerDay: number;
+  /** Bot canh lỗi tự mở PR sửa code tối đa ngần này lần mỗi ngày; 0 = luôn chờ Approve. */
+  monitorAutofixPerDay: number;
 };
 
 /** Số nguyên không âm từ biến môi trường; thiếu hoặc sai thì dùng mặc định. */
@@ -76,6 +78,7 @@
     portalBranch: source.PORTAL_BRANCH?.trim() || "main",
     githubCallbackSecret: source.GITHUB_CALLBACK_SECRET?.trim() || null,
     monitorDiagnosesPerDay: whole(source.MONITOR_DIAGNOSES_PER_DAY, 3),
+    monitorAutofixPerDay: whole(source.MONITOR_AUTOFIX_PER_DAY, 1),
   };
 }
 
```

- [ ] **Step 4: Đếm PR bot đã tự mở hôm nay**

<!-- plan-file: t8 diff src/monitor/store.ts -->
```diff
--- a/src/monitor/store.ts
+++ b/src/monitor/store.ts
@@ -1,4 +1,6 @@
 import { writer } from "../db.js";
+import { MONITOR_REQUESTER } from "../actions/requester.js";
+import { TODAY } from "../log.js";
 import type { Incident, Severity, Signal } from "./rules.js";
 
 /** Bảng slack_bot.incidents (sql/2026-11-26-incidents.sql), ghi bằng role slack_bot_writer. */
@@ -81,3 +83,13 @@
     where id = ${id} and diagnosed_at is null returning id`;
   return rows.length === 1;
 }
+
+/** Số PR sửa code bot canh lỗi đã tự mở hôm nay (giờ Chicago): đề xuất do chính bot duyệt. */
+export async function autofixesToday(): Promise<number> {
+  const rows = await writer().unsafe<{ n: number }[]>(
+    `select count(*)::int as n from slack_bot.pending_actions
+     where kind = 'code_change' and decided_by_email = $1 and decided_at >= ${TODAY}`,
+    [MONITOR_REQUESTER],
+  );
+  return rows[0]?.n ?? 0;
+}
```

- [ ] **Step 5: Tự mở PR**

<!-- plan-file: t8 diff src/monitor/diagnose.ts -->
```diff
--- a/src/monitor/diagnose.ts
+++ b/src/monitor/diagnose.ts
@@ -2,7 +2,9 @@
 import { env } from "../env.js";
 import type { BotAccess } from "../access/resolve.js";
 import { runAgent } from "../agent/run.js";
+import { dispatchCodeChange } from "../actions/decide.js";
 import { MONITOR_REQUESTER } from "../actions/requester.js";
+import { claimDecision, finishAction, unshownActions } from "../actions/store.js";
 import { persistProposals, postUnshownCards } from "../handle.js";
 import { finishRequest, reserveRequest } from "../log.js";
 import { redact } from "../redact.js";
@@ -10,7 +12,7 @@
 import type { ImportSession } from "../tools/import-tools.js";
 import { incidentTitle } from "./message.js";
 import type { Incident, IncidentDetail, MonitorSource } from "./rules.js";
-import { claimDiagnosis, nextUndiagnosed } from "./store.js";
+import { autofixesToday, claimDiagnosis, nextUndiagnosed } from "./store.js";
 
 /**
  * Bot canh lỗi tự chẩn đoán sự cố mới (Phase 4, 2026-11-26) bằng đúng bot trả lời nhanh
@@ -87,7 +89,7 @@
     // Spec §5.6: sự cố thường không tag Bảo, nên bỏ tag model tự viết; sự cố nặng thì giữ.
     const text = incident.severity === "high" ? result.text : result.text.normalize("NFC").replaceAll("@Bảo", "Bảo");
     await reply(e.opsChannelId, threadTs, text, eventId);
-    await postUnshownCards(eventId, { missingFileNotice: false });
+    await startFixes(eventId, botId, threadTs);
     await finishRequest(requestId, { status: "answered", toolCalls: result.toolCalls, usage: result.usage });
     return "done";
   } catch (error) {
@@ -98,3 +100,33 @@
     return "failed";
   }
 }
+
+/** Thêm vào cuối đề bài gửi Claude Code. Dòng đầu của đề bài là tiêu đề PR nên không chèn lên đầu. */
+export const AUTOFIX_NOTE = "(Bot canh lỗi tự đề xuất và tự mở PR này, chưa có người duyệt. Bảo review trước khi merge.)";
+
+/**
+ * Bảo chốt 25/11: mở PR không đụng production nên không cần duyệt, chỉ merge mới cần. Bot tự
+ * chạy workflow sửa code tối đa MONITOR_AUTOFIX_PER_DAY lần mỗi ngày (giữ phút GitHub Actions
+ * trong gói miễn phí); quá hạn mức thì đề xuất thành thẻ Approve như thường. Bot tự ghi mình là
+ * người duyệt (decided_by_email = "monitor") nên tra lại được lượt nào bot tự mở.
+ */
+async function startFixes(eventId: string, botId: string, threadTs: string): Promise<void> {
+  const e = env();
+  for (const action of await unshownActions(eventId)) {
+    if (action.kind !== "code_change" || (await autofixesToday()) >= e.monitorAutofixPerDay) continue;
+    const claim = await claimDecision(action.id, "approved", { slack: botId, email: MONITOR_REQUESTER });
+    if (claim.kind !== "claimed") continue;
+    const request = `${String(claim.action.payload.request ?? "")}\n\n${AUTOFIX_NOTE}`;
+    try {
+      const url = await dispatchCodeChange({ ...claim.action, payload: { ...claim.action.payload, request } });
+      await finishAction(action.id, "running", `Bot canh lỗi tự mở PR: ${url}`);
+      await reply(e.opsChannelId, threadTs, `Đang cho Claude Code sửa và mở PR (thường 5–15 phút), chưa đụng production. Theo dõi: ${url}`, `monitor-fix:${action.id}`);
+    } catch (error) {
+      const message = redact(error instanceof Error ? error.message : String(error), 200);
+      await finishAction(action.id, "failed", message);
+      await reply(e.opsChannelId, threadTs, `Bot không tự mở được PR (${message}). @Bảo xem giúp.`, `monitor-fix:${action.id}`);
+    }
+  }
+  // Còn lại (không phải sửa code, hoặc quá hạn mức hôm nay): thẻ Approve như thường.
+  await postUnshownCards(eventId, { missingFileNotice: false });
+}
```

> [codex review · P1] `autofixesToday()` rồi `claimDecision()` là hai thao tác rời. Hai lượt chẩn đoán chạy đồng thời đều có thể thấy `0`, cùng duyệt và dispatch hai workflow dù mặc định chỉ 1/ngày. Cần một chỗ giữ quota nguyên tử trong DB (unique slot theo ngày Chicago hoặc transaction có lock), rồi mới dispatch; test hai lượt đồng thời. Cũng cần xác định trạng thái khi dispatch đã thành công nhưng `finishAction`/`reply` thất bại để không báo nhầm là GitHub từ chối.

- [ ] **Step 6: Chạy lại**

Run: `npx vitest run src/env.test.ts src/monitor/diagnose.test.ts` → Expected: `Tests 12 passed (12)`
Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 188 passed (188)`

- [ ] **Step 7: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/actions/decide.ts src/log.ts src/env.ts src/env.test.ts src/monitor/store.ts src/monitor/diagnose.ts src/monitor/diagnose.test.ts
git commit -m "feat(monitor): open the fix PR without approval, at most once a day" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Nút Mute 24h

Slack gửi mọi lần bấm nút tới cùng Interactivity URL (`api/slack/interactions.ts`); URL này đã bật cho thẻ Approve, không cần sửa app Slack. Task này làm 3 việc:

- **Tách phần đọc payload:** đưa ra `readBlockAction`, dùng chung cho `parseClick` (Approve / Reject, giữ nguyên hành vi) và `parseMuteClick` mới.
- **Ai được tắt báo:** chỉ người có quyền Approve trong Slack Bot. Người khác nhận một tin chỉ mình thấy.
- **Khi tắt:** sự cố chuyển `muted` trong 24 giờ, tin được viết lại không còn nút. Bot vẫn cộng số nhưng không báo lại. Hết 24 giờ, lần thấy lỗi kế tiếp đưa sự cố về `open` (Task 3, `planIncidents`).

**Files:**
- Create: `src/monitor/mute.ts`
- Modify: `src/monitor/store.ts`, `api/slack/interactions.ts`
- Test: `src/monitor/mute.test.ts` (và `src/actions/decide.test.ts` có sẵn, phải vẫn xanh)

**Interfaces:**
- Consumes: `slackEmailOf`, `loadBotAccess`, `whisper` (trích ở trên); `updateIncidentMessage` (Task 5); `monitorWindow` (Task 3).
- Produces:
  - `muteIncident(id: string, slackUserId: string): Promise<Incident | null>`. `null` nghĩa là sự cố đã hết hoặc đã tắt báo.
  - `type MuteClick = { userId: string; channelId: string; incidentId: string }`; `handleMute(click: MuteClick, now = new Date()): Promise<void>`.
  - `parseMuteClick(rawBody: string): MuteClick | null`. `parseClick` giữ chữ ký cũ.

- [ ] **Step 1: Viết test**

<!-- plan-file: t9 new src/monitor/mute.test.ts -->
```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Incident } from "./rules.js";

vi.mock("../slack/client.js", () => ({
  slackEmailOf: vi.fn(async () => "approver@company.com"),
  whisper: vi.fn(async () => undefined),
}));
vi.mock("../access/resolve.js", () => ({ loadBotAccess: vi.fn() }));
vi.mock("./store.js", () => ({ muteIncident: vi.fn() }));
vi.mock("./message.js", () => ({ updateIncidentMessage: vi.fn(async () => undefined) }));

const client = await import("../slack/client.js");
const resolve = await import("../access/resolve.js");
const store = await import("./store.js");
const message = await import("./message.js");
const { handleMute } = await import("./mute.js");
const { parseMuteClick, parseClick } = await import("../../api/slack/interactions.js");

const id = "4f7a2c1e-8d3b-4c5a-9e6f-0a1b2c3d4e5f";
const click = { userId: "U7", channelId: "COPS", incidentId: id };
const allowed = (approve: boolean) => ({
  kind: "allowed" as const, email: "approver@company.com", isOwner: false, ask: true as const,
  diagnose: true, changeAccess: false, editCode: false, approve, portalEmail: "approver@company.com",
});
const incident: Incident = {
  id, fingerprint: "pg|ERROR|23505|authenticator", kind: "postgres", severity: "normal", status: "muted",
  detail: { source: "pg", level: "ERROR", sql_state: "23505", error_kind: "unique_violation", db_role: "authenticator" },
  first_seen: new Date("2026-11-26T10:03:00Z"), last_seen: new Date("2026-11-26T10:58:00Z"),
  count_total: 12, count_at_last_notice: 12, last_notified_at: new Date("2026-11-26T11:05:00Z"),
  muted_until: new Date("2026-11-27T11:20:00Z"), muted_by_slack: "U7", ops_message_ts: "TS1", diagnosed_at: null,
};

beforeEach(() => vi.clearAllMocks());

describe("parseMuteClick", () => {
  const body = (payload: unknown) => new URLSearchParams({ payload: JSON.stringify(payload) }).toString();

  it("reads a Mute click and leaves it out of the approval path", () => {
    const raw = body({ type: "block_actions", user: { id: "U7" }, channel: { id: "COPS" }, actions: [{ action_id: "incident_mute", value: id }] });
    expect(parseMuteClick(raw)).toEqual(click);
    expect(parseClick(raw)).toBeNull();
    expect(parseMuteClick(body({ type: "block_actions", user: { id: "U7" }, channel: { id: "COPS" }, actions: [{ action_id: "incident_mute", value: "x" }] }))).toBeNull();
  });
});

describe("handleMute", () => {
  it("lets only people with Approve mute", async () => {
    vi.mocked(resolve.loadBotAccess).mockResolvedValueOnce(allowed(false));
    await handleMute(click);
    expect(store.muteIncident).not.toHaveBeenCalled();
    expect(client.whisper).toHaveBeenCalledWith("COPS", "U7", expect.stringContaining("Approve"));
  });

  it("mutes for 24 hours and rewrites the message without the button", async () => {
    vi.mocked(resolve.loadBotAccess).mockResolvedValueOnce(allowed(true));
    vi.mocked(store.muteIncident).mockResolvedValueOnce(incident);
    await handleMute(click, new Date("2026-11-26T11:20:00Z"));
    expect(store.muteIncident).toHaveBeenCalledWith(id, "U7");
    expect(message.updateIncidentMessage).toHaveBeenCalledWith(id, "TS1", expect.objectContaining({ state: "muted", mutedBy: "U7", windowCount: null }));
  });

  it("says so when the incident is already over or muted", async () => {
    vi.mocked(resolve.loadBotAccess).mockResolvedValueOnce(allowed(true));
    vi.mocked(store.muteIncident).mockResolvedValueOnce(null);
    await handleMute(click);
    expect(client.whisper).toHaveBeenCalledWith("COPS", "U7", expect.stringContaining("đã hết"));
    expect(message.updateIncidentMessage).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/monitor/mute.test.ts`
Expected: FAIL, `Error: Failed to load url ./mute.js … Does the file exist?`

- [ ] **Step 3: Store: tắt báo**

<!-- plan-file: t9 diff src/monitor/store.ts -->
```diff
--- a/src/monitor/store.ts
+++ b/src/monitor/store.ts
@@ -93,3 +93,14 @@
   );
   return rows[0]?.n ?? 0;
 }
+
+/** Tắt báo 24 giờ (nút Mute). null: sự cố đã hết hoặc đã tắt báo. */
+export async function muteIncident(id: string, slackUserId: string): Promise<Incident | null> {
+  const sql = writer();
+  const rows = await sql<Incident[]>`
+    update slack_bot.incidents
+    set status = 'muted', muted_until = now() + interval '24 hours', muted_by_slack = ${slackUserId}, updated_at = now()
+    where id = ${id} and status = 'open'
+    returning ${sql(COLUMNS)}`;
+  return rows[0] ?? null;
+}
```

- [ ] **Step 4: Xử lý nút**

<!-- plan-file: t9 new src/monitor/mute.ts -->
```ts
import { loadBotAccess, type BotAccess } from "../access/resolve.js";
import { slackEmailOf, whisper } from "../slack/client.js";
import { updateIncidentMessage } from "./message.js";
import { monitorWindow } from "./rules.js";
import { muteIncident } from "./store.js";

/** Nút Mute 24h trên tin sự cố (spec §5.6). Spec cho cả người có Merge code; ô đó tới Phase 3 mới có. */
export type MuteClick = { userId: string; channelId: string; incidentId: string };

export async function handleMute(click: MuteClick, now = new Date()): Promise<void> {
  const email = await slackEmailOf(click.userId);
  const access: BotAccess = email ? await loadBotAccess(email) : { kind: "none", reason: "not_listed" };
  if (access.kind !== "allowed" || !access.approve) {
    return whisper(click.channelId, click.userId, "Chỉ người có quyền Approve trong Slack Bot mới tắt báo được.");
  }
  const incident = await muteIncident(click.incidentId, click.userId);
  if (!incident) return whisper(click.channelId, click.userId, "Sự cố này đã hết hoặc đã tắt báo rồi.");
  if (incident.ops_message_ts) {
    await updateIncidentMessage(incident.id, incident.ops_message_ts, {
      kind: incident.kind, severity: incident.severity, detail: incident.detail, count_total: incident.count_total,
      first_seen: incident.first_seen, last_seen: incident.last_seen, windowCount: null, window: monitorWindow(now),
      state: "muted", mutedBy: click.userId,
    });
  }
}
```
<!-- plan-file: t9 diff api/slack/interactions.ts -->
```diff
--- a/api/slack/interactions.ts
+++ b/api/slack/interactions.ts
@@ -2,12 +2,17 @@
 import { env } from "../../src/env.js";
 import { verifySlackSignature } from "../../src/slack/signature.js";
 import { handleDecision, type DecisionClick } from "../../src/actions/decide.js";
+import { handleMute, type MuteClick } from "../../src/monitor/mute.js";
 
 /**
- * Nút Approve / Reject trong Slack (Interactivity Request URL của app).
+ * Nút trong Slack (Interactivity Request URL của app): Approve / Reject của thẻ duyệt, và
+ * Mute 24h của tin sự cố (bộ canh lỗi, 2026-11-26).
  * Slack đòi trả lời trong 3 giây, nên chỉ kiểm chữ ký, đọc nút rồi xử lý nền.
  */
-export function parseClick(rawBody: string): DecisionClick | null {
+type BlockAction = { userId: string; channelId: string; actionId: string; value: string };
+
+/** Nút đầu tiên của payload block_actions; value phải là uuid (id thẻ duyệt hoặc id sự cố). */
+function readBlockAction(rawBody: string): BlockAction | null {
   const payloadText = new URLSearchParams(rawBody).get("payload");
   if (!payloadText) return null;
   let payload: Record<string, unknown>;
@@ -21,11 +26,23 @@
   const channel = (payload.channel as { id?: unknown } | undefined)?.id ?? (payload.container as { channel_id?: unknown } | undefined)?.channel_id;
   const action = (payload.actions as { action_id?: unknown; value?: unknown }[] | undefined)?.[0];
   if (typeof user?.id !== "string" || typeof channel !== "string" || !action) return null;
-  if (action.action_id !== "bot_approve" && action.action_id !== "bot_reject") return null;
+  if (typeof action.action_id !== "string") return null;
   if (typeof action.value !== "string" || !/^[0-9a-f-]{36}$/i.test(action.value)) return null;
-  return { userId: user.id, channelId: channel, actionId: action.action_id, pendingId: action.value };
+  return { userId: user.id, channelId: channel, actionId: action.action_id, value: action.value };
 }
 
+export function parseClick(rawBody: string): DecisionClick | null {
+  const action = readBlockAction(rawBody);
+  if (!action || (action.actionId !== "bot_approve" && action.actionId !== "bot_reject")) return null;
+  return { userId: action.userId, channelId: action.channelId, actionId: action.actionId, pendingId: action.value };
+}
+
+export function parseMuteClick(rawBody: string): MuteClick | null {
+  const action = readBlockAction(rawBody);
+  if (!action || action.actionId !== "incident_mute") return null;
+  return { userId: action.userId, channelId: action.channelId, incidentId: action.value };
+}
+
 export async function POST(request: Request): Promise<Response> {
   const rawBody = await request.text();
   const ok = verifySlackSignature({
@@ -42,5 +59,9 @@
       handleDecision(click).catch((error) => console.error("handleDecision failed", error instanceof Error ? error.message : error)),
     );
   }
+  const mute = parseMuteClick(rawBody);
+  if (mute) {
+    waitUntil(handleMute(mute).catch((error) => console.error("handleMute failed", error instanceof Error ? error.message : error)));
+  }
   return new Response("", { status: 200 });
 }
```

- [ ] **Step 5: Chạy lại**

Run: `npx vitest run src/monitor/mute.test.ts src/actions/decide.test.ts` → Expected: `Tests 13 passed (13)`
Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 192 passed (192)`

- [ ] **Step 6: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/monitor/store.ts src/monitor/mute.ts src/monitor/mute.test.ts api/slack/interactions.ts
git commit -m "feat(monitor): Mute 24h button on incident messages" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Lỗi của portal từ API runtime-logs (CHỈ khi Kết quả Task 1 cho phép)

**Điều kiện:** `vercel_runtime_logs` trong Kết quả Task 1 cho HTTP 200, `oldest` ≥ 65 phút trước và số dòng < 2000. Không đạt thì bỏ task này, sửa README theo Task 11 Step 3, và trong Self-review ghi "lỗi riêng của code portal chưa được canh".

Cách đọc:

- Đọc log của deployment production READY mới nhất, tối đa 20 giây / 5.000 dòng.
- **5xx của portal** theo (mã, method, route mẫu `safeLogPath`), ngưỡng như edge.
- **Lỗi server** (`level` error / fatal) theo (route, `errorKind`), ngưỡng 3. Bỏ nhiễu cảnh báo Node (DEP0169…), đúng như spec dặn.

Giờ đó chỉ tính là đọc trọn (`covered`, được đóng sự cố Vercel) khi đủ 3 điều kiện:

- Chưa chạm trần dòng.
- Dòng cũ nhất không muộn hơn đầu khung.
- Dòng mới nhất trong 15 phút cuối khung, tức deployment còn nhận request.

Có deploy giữa giờ hoặc rollback thì điều kiện này sai. Giờ đó bot chỉ mở và cộng số, không đóng sự cố nào, nên không bao giờ đóng nhầm. Cái giá là phần log của bản cũ trước lúc deploy bị bỏ qua.

**Files:**
- Create: `src/monitor/vercel-runtime.ts`
- Modify: `src/monitor/collect.ts`
- Test: `src/monitor/vercel-runtime.test.ts`

**Interfaces:**
- Consumes: `sampleRuntimeLogs` (Task 1); `safeLogPath`; từ Task 3: `errorKind`, `HTTP_METHODS`, `THRESHOLDS`, `toSignals`; `latestDeployments()` trong `collect.ts` (Task 4).
- Produces:
  - `RUNTIME_MAX_LINES = 5_000`, `RUNTIME_MAX_MS = 20_000`.
  - `servingDeployment(deployments: Record<string, unknown>[]): string | null`.
  - `runtimeSignals(entries: Record<string, unknown>[], window: Window): Signal[]`. Dấu vân tay `vercel|<status>|<METHOD>|<route>` và `vercel|runtime|<route>|<kind>`.
  - `collectVercelRuntime(deployments: Record<string, unknown>[], window: Window): Promise<{ signals: Signal[]; covered: boolean }>`.
  - Nguồn `vercel` trong `collectors()`.

- [ ] **Step 1: Viết test**

<!-- plan-file: t10 new src/monitor/vercel-runtime.test.ts -->
```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../tools/vercel-api.js", () => ({ sampleRuntimeLogs: vi.fn() }));

const vercel = await import("../tools/vercel-api.js");
const { collectVercelRuntime, RUNTIME_MAX_LINES, runtimeSignals, servingDeployment } = await import("./vercel-runtime.js");

const window = { start: new Date("2026-11-26T10:00:00Z"), end: new Date("2026-11-26T11:00:00Z") };
const at = (iso: string) => new Date(iso).getTime();
const request = (iso: string, status: number, path = "/api/tasks/4f7a2c1e-8d3b-4c5a-9e6f-0a1b2c3d4e5f") => ({
  source: "request", level: status >= 500 ? "error" : "info", timestampInMs: at(iso),
  requestMethod: "PATCH", requestPath: path, responseStatusCode: status, message: "",
});
const consoleError = (iso: string, message: string, path = "/api/enrollment/import/dry-run") => ({
  source: "serverless", level: "error", timestampInMs: at(iso), requestMethod: "POST", requestPath: path, responseStatusCode: 200, message,
});

beforeEach(() => vi.clearAllMocks());

describe("servingDeployment", () => {
  it("takes the newest READY production deployment", () => {
    expect(servingDeployment([{ uid: "dpl_3", state: "ERROR" }, { uid: "dpl_2", state: "READY" }, { uid: "dpl_1", state: "READY" }])).toBe("dpl_2");
    expect(servingDeployment([{ uid: "dpl_3", state: "BUILDING" }])).toBeNull();
  });
});

describe("runtimeSignals", () => {
  it("counts 5xx by route template and server errors by route and kind, inside the hour only", () => {
    const signals = runtimeSignals(
      [
        ...Array.from({ length: 6 }, (_, i) => request(`2026-11-26T10:${10 + i}:00Z`, 500)),
        request("2026-11-26T09:59:59Z", 500),
        request("2026-11-26T10:20:00Z", 404),
        ...Array.from({ length: 3 }, (_, i) => consoleError(`2026-11-26T10:3${i}:00Z`, 'duplicate key value violates unique constraint "x" Key (email)=(a@b.com)')),
        consoleError("2026-11-26T10:40:00Z", "(node:4) [DEP0169] DeprecationWarning: `url.parse()` behavior is not standardized"),
      ],
      window,
    );
    expect(signals).toEqual([
      expect.objectContaining({
        fingerprint: "vercel|500|PATCH|/api/tasks/[redacted-segment]", kind: "http_5xx", count: 6, opens: true, severity: "normal",
        first: new Date("2026-11-26T10:10:00Z"), last: new Date("2026-11-26T10:15:00Z"),
      }),
      expect.objectContaining({
        fingerprint: "vercel|runtime|/api/enrollment/import/dry-run|unique_violation", kind: "runtime", count: 3, opens: true,
        detail: { source: "vercel", level: "error", route: "/api/enrollment/import/dry-run", error_kind: "unique_violation" },
      }),
    ]);
    expect(JSON.stringify(signals)).not.toContain("a@b.com");
    expect(JSON.stringify(signals)).not.toContain("4f7a2c1e");
  });
});

describe("collectVercelRuntime", () => {
  const deployments = [{ uid: "dpl_2", state: "READY" }];
  const lines = [request("2026-11-26T09:58:00Z", 200), request("2026-11-26T10:30:00Z", 500), request("2026-11-26T11:04:00Z", 200)];

  it("counts the hour as read only when the sample spans it and stayed under the line cap", async () => {
    vi.mocked(vercel.sampleRuntimeLogs).mockResolvedValueOnce({ status: 200, entries: lines });
    expect(await collectVercelRuntime(deployments, window)).toMatchObject({ covered: true });
    expect(vercel.sampleRuntimeLogs).toHaveBeenCalledWith("dpl_2", 20_000, RUNTIME_MAX_LINES);

    vi.mocked(vercel.sampleRuntimeLogs).mockResolvedValueOnce({ status: 200, entries: lines.slice(1) });
    expect(await collectVercelRuntime(deployments, window)).toMatchObject({ covered: false });

    const full = Array.from({ length: RUNTIME_MAX_LINES }, () => lines[1]!);
    vi.mocked(vercel.sampleRuntimeLogs).mockResolvedValueOnce({ status: 200, entries: [lines[0]!, ...full.slice(2), lines[2]!] });
    expect(await collectVercelRuntime(deployments, window)).toMatchObject({ covered: false });
  });

  it("fails the source when the API refuses, so open Vercel incidents stay open", async () => {
    vi.mocked(vercel.sampleRuntimeLogs).mockResolvedValueOnce({ status: 403, entries: [] });
    await expect(collectVercelRuntime(deployments, window)).rejects.toThrow("Vercel runtime logs 403");
    expect(await collectVercelRuntime([], window)).toEqual({ signals: [], covered: false });
  });
});
```

- [ ] **Step 2: Chạy test, phải fail**

Run: `npx vitest run src/monitor/vercel-runtime.test.ts`
Expected: FAIL, `Error: Failed to load url ./vercel-runtime.js … Does the file exist?`

- [ ] **Step 3: Viết bộ thu và thêm vào danh sách nguồn**

<!-- plan-file: t10 new src/monitor/vercel-runtime.ts -->
```ts
import { safeLogPath } from "../tools/safe-log.js";
import { sampleRuntimeLogs } from "../tools/vercel-api.js";
import { errorKind, HTTP_METHODS, THRESHOLDS, toSignals, type Occurrence, type Signal, type Window } from "./rules.js";

/**
 * Lỗi của chính portal trên Vercel (Task 10 của plan 2026-11-26, chỉ làm khi phép thử Task 1
 * cho thấy API log công khai trả log cũ đủ 1 giờ). Dòng log thô chỉ ở trong file này; ra ngoài
 * chỉ có mã HTTP, method, route đã che (safeLogPath) và loại lỗi (errorKind).
 */

/** Trần mỗi lượt đọc. Chạm trần dòng = có thể chưa đọc hết giờ, nên giờ đó không đóng sự cố. */
export const RUNTIME_MAX_LINES = 5_000;
export const RUNTIME_MAX_MS = 20_000;
/** Dòng mới nhất phải trong ngần này trước cuối khung, tức deployment còn đang nhận request. */
const FRESH_MS = 15 * 60_000;
/** stderr của Node (cảnh báo deprecate…) Vercel ghi level error nhưng không phải lỗi (spec: bỏ nhiễu DEP0169). */
const NOISE = /\bDEP0\d{3}\b|DeprecationWarning|ExperimentalWarning/;

/** Deployment production READY mới nhất (danh sách của Vercel: mới nhất trước). */
export function servingDeployment(deployments: Record<string, unknown>[]): string | null {
  const ready = deployments.find((raw) => (raw.state ?? raw.readyState) === "READY" && typeof raw.uid === "string" && raw.uid);
  return ready ? String(ready.uid) : null;
}

/** Dòng runtime log → tín hiệu: 5xx theo (mã, method, route), lỗi server theo (route, loại lỗi). */
export function runtimeSignals(entries: Record<string, unknown>[], window: Window): Signal[] {
  const failures: Occurrence[] = [];
  const errors: Occurrence[] = [];
  for (const entry of entries) {
    const time = entry.timestampInMs;
    if (typeof time !== "number" || time < window.start.getTime() || time >= window.end.getTime()) continue;
    const at = new Date(time);
    const route = safeLogPath(String(entry.requestPath ?? ""));
    const status = entry.responseStatusCode;
    if (entry.source === "request" && typeof status === "number" && status >= 500 && status <= 599) {
      const method = HTTP_METHODS.has(String(entry.requestMethod ?? "")) ? String(entry.requestMethod) : "OTHER";
      failures.push({
        fingerprint: `vercel|${status}|${method}|${route}`, kind: "http_5xx",
        detail: { source: "vercel", status, method, route }, count: 1, first: at, last: at,
      });
      continue;
    }
    if (entry.level !== "error" && entry.level !== "fatal") continue;
    const message = String(entry.message ?? "");
    if (NOISE.test(message)) continue;
    const kind = errorKind(message);
    errors.push({
      fingerprint: `vercel|runtime|${route}|${kind}`, kind: "runtime",
      detail: { source: "vercel", level: String(entry.level), route, error_kind: kind }, count: 1, first: at, last: at,
    });
  }
  return [
    ...toSignals(failures, { opensAt: THRESHOLDS.http5xx, highAt: THRESHOLDS.high5xx }),
    ...toSignals(errors, { opensAt: THRESHOLDS.runtimeErrors, highAt: null }),
  ];
}

/**
 * Đọc log của deployment đang chạy. `covered` (được đóng sự cố Vercel) chỉ khi đọc trọn giờ:
 * chưa chạm trần dòng, dòng cũ nhất không muộn hơn đầu khung, dòng mới nhất gần cuối khung.
 * Deploy giữa giờ hoặc rollback làm điều kiện này sai, nên giờ đó chỉ mở / cộng, không đóng.
 */
export async function collectVercelRuntime(
  deployments: Record<string, unknown>[],
  window: Window,
): Promise<{ signals: Signal[]; covered: boolean }> {
  const id = servingDeployment(deployments);
  if (!id) return { signals: [], covered: false };
  const sample = await sampleRuntimeLogs(id, RUNTIME_MAX_MS, RUNTIME_MAX_LINES);
  if (sample.status !== 200) {
    throw new Error(sample.status === 0 ? "Vercel runtime logs: no response" : `Vercel runtime logs ${sample.status}`);
  }
  const times = sample.entries.map((entry) => entry.timestampInMs).filter((time): time is number => typeof time === "number");
  const covered =
    sample.entries.length < RUNTIME_MAX_LINES &&
    times.length > 0 &&
    Math.min(...times) <= window.start.getTime() &&
    Math.max(...times) >= window.end.getTime() - FRESH_MS;
  return { signals: runtimeSignals(sample.entries, window), covered };
}
```
<!-- plan-file: t10 diff src/monitor/collect.ts -->
```diff
--- a/src/monitor/collect.ts
+++ b/src/monitor/collect.ts
@@ -5,6 +5,7 @@
 import { querySupabaseLogs } from "../tools/supabase-api.js";
 import { vercelApi } from "../tools/vercel-api.js";
 import { EDGE_5XX_SQL, POSTGRES_ERRORS_SQL } from "./sql.js";
+import { collectVercelRuntime } from "./vercel-runtime.js";
 import { errorKind, HTTP_METHODS, THRESHOLDS, timeIn, toSignals, type MonitorSource, type Occurrence, type Signal, type Window } from "./rules.js";
 
 /**
@@ -160,6 +161,7 @@
     { source: "edge", run: async () => whole(edgeSignals(await querySupabaseLogs({ sql: EDGE_5XX_SQL, ...window }), window)) },
     { source: "deploy", run: async () => whole(deploySignals(await latestDeployments(), now)) },
     { source: "uptime", run: async () => whole(await collectUptime(now)) },
+    { source: "vercel", run: async () => collectVercelRuntime(await latestDeployments(), window) },
   ];
 }
 
```

- [ ] **Step 4: Chạy lại**

Run: `npx vitest run src/monitor/vercel-runtime.test.ts` → Expected: `Tests 4 passed (4)`
Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 196 passed (196)`

- [ ] **Step 5: Commit (chỉ khi Bảo cho phép)**

```bash
git add src/monitor/vercel-runtime.ts src/monitor/vercel-runtime.test.ts src/monitor/collect.ts
git commit -m "feat(monitor): portal 5xx and server errors from the Vercel runtime-logs API" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Chạy SQL, test store trên production, deploy, thử thật

**Files:**
- Create: `test/integration/incidents.test.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: mọi hàm của `src/monitor/store.ts` (Task 5, 7, 8, 9); `sql/2026-11-26-incidents.sql` (Task 2).
- Produces: bảng trên production; bot chạy cron mỗi giờ.

- [x] **Step 1: Chạy SQL trên production (Bảo đã cho phép dùng CLI)**

Chạy từ scratchpad, không chạy trong repo: CLI tạo thư mục `supabase/.temp/` ở thư mục đang đứng.

```bash
cd "$(mktemp -d)"   # thư mục tạm, không phải repo
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw -f ~/Project/Web/eps-slack-bot-oncall/sql/2026-11-26-incidents.sql -o json
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw "select count(*) as columns from information_schema.columns where table_schema = 'slack_bot' and table_name = 'incidents'" -o json
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw "select string_agg(privilege_type, ',' order by privilege_type) as grants from information_schema.role_table_grants where table_schema = 'slack_bot' and table_name = 'incidents' and grantee = 'slack_bot_writer'" -o json
```

Kết quả 26/11: CLI chạy thành công trên project `cxdgupxfhvtsitmcmpiw`. Bản triển khai có thêm cột `last_counted_window` và hai bảng chống chạy trùng/giữ hạn mức, nên `incidents` có 19 cột. Quyền writer: `incidents` = `DELETE,INSERT,SELECT,UPDATE`; `monitor_autofix_slots` = `DELETE,INSERT,SELECT`; `monitor_windows` = `INSERT,SELECT`.

- [x] **Step 2: Test store trên production**

Test ghi tạm 1 dòng với dấu vân tay `test|<giờ>`, rồi xoá. Nguồn `test` không phải nguồn thật, nên cron chạy cùng lúc không đóng, không báo, không chẩn đoán dòng này. Test chỉ cần `DB_WRITER_URL`, lấy từ `.env.local` của checkout chính (không in ra).

<!-- plan-file: t11 new test/integration/incidents.test.ts -->
```ts
import { afterAll, describe, expect, it, vi } from "vitest";

// Chỉ cần URL của role ghi; chạy bằng node --env-file (README, mục canh lỗi), không cần đủ env.
vi.mock("../../src/env.js", () => ({ env: () => ({ dbWriterUrl: process.env.DB_WRITER_URL }) }));

const { writer } = await import("../../src/db.js");
const store = await import("../../src/monitor/store.js");

// Nguồn "test" không phải nguồn thật: cron canh lỗi chạy cùng lúc không đóng, không báo, không chẩn đoán dòng này.
const fingerprint = `test|${Date.now()}`;
const signal = {
  fingerprint, kind: "postgres" as const, severity: "normal" as const, opens: true, count: 6,
  detail: { source: "pg" as const, level: "ERROR", sql_state: "22012", error_kind: "unclassified", db_role: "slack_bot_reader" },
  first: new Date("2026-11-26T10:03:00Z"), last: new Date("2026-11-26T10:58:00Z"),
};

afterAll(async () => {
  await writer()`delete from slack_bot.incidents where fingerprint = ${fingerprint}`;
  await writer().end();
});

describe("incident store against production (bot writer role)", () => {
  it("keeps one open incident per fingerprint and counts, mutes, claims and resolves it", async () => {
    const now = new Date();
    const id = await store.createIncident(signal, now);
    expect(id).not.toBeNull();
    expect(await store.createIncident(signal, now)).toBeNull();

    const open = (await store.openIncidents()).find((incident) => incident.fingerprint === fingerprint);
    expect(open).toMatchObject({ id, status: "open", severity: "normal", count_total: 6, count_at_last_notice: 6, detail: signal.detail });
    expect(open?.first_seen).toBeInstanceOf(Date);

    const grown = await store.updateIncident({ id: id!, count: 30, last: new Date("2026-11-26T11:58:00Z"), severity: "high", status: "open", notified: true, now });
    expect(grown).toMatchObject({ count_total: 36, count_at_last_notice: 36, severity: "high" });
    const quiet = await store.updateIncident({ id: id!, count: 2, last: new Date("2026-11-26T11:00:00Z"), severity: "high", status: "open", notified: false, now });
    expect(quiet).toMatchObject({ count_total: 38, count_at_last_notice: 36 });
    expect(quiet?.last_seen.toISOString()).toBe("2026-11-26T11:58:00.000Z");

    const muted = await store.muteIncident(id!, "UTEST");
    expect(muted).toMatchObject({ status: "muted", muted_by_slack: "UTEST" });
    expect(muted!.muted_until!.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(await store.muteIncident(id!, "UTEST")).toBeNull();

    expect(await store.claimDiagnosis(id!)).toBe(true);
    expect(await store.claimDiagnosis(id!)).toBe(false);
    expect(await store.autofixesToday()).toBeGreaterThanOrEqual(0);

    await store.resolveIncident(id!);
    expect((await store.openIncidents()).some((incident) => incident.fingerprint === fingerprint)).toBe(false);
    expect(await store.createIncident(signal, now)).not.toBeNull();
  });
});
```

Run: `INTEGRATION=1 node --env-file=$HOME/Project/Web/eps-slack-bot/.env.local node_modules/vitest/vitest.mjs run test/integration/incidents.test.ts`
Expected: `Tests 1 passed (1)`. Lỗi `on conflict` hoặc `permission denied` nghĩa là SQL ở Step 1 chưa chạy đúng.

Kết quả 26/11: `Tests 1 passed (1)` với `DB_WRITER_URL`; xác nhận sau test còn `0` dòng `test|%`.

- [ ] **Step 3: README**

<!-- plan-file: t11 diff README.md -->
```diff
--- a/README.md
+++ b/README.md
@@ -20,3 +20,15 @@
 - Permissions are independent: Diagnose, Change access or Edit code each give the lookup tools (DB, logs, code); Change access does not need Diagnose.
 
 Setup: run `sql/2026-11-15-pending-actions.sql`; in the Slack app turn on Interactivity with Request URL `https://eps-slack-bot.vercel.app/api/slack/interactions`; set `GITHUB_TOKEN` (Contents: Read, Actions: Read and write on the portal repo) and `GITHUB_CALLBACK_SECRET` here; in the portal repo set secrets `ANTHROPIC_API_KEY` and `BOT_CALLBACK_SECRET` (same value as `GITHUB_CALLBACK_SECRET`) and allow GitHub Actions to create pull requests.
+
+## Hourly error watch (phase 4)
+
+`api/cron/monitor.ts` runs at minute 5 of every hour and reads the previous clock hour (at 11:05 it reads 10:00–11:00 UTC). Design: `agent-portal/docs/superpowers/specs/2026-11-25-slack-bot-on-call-design.md` §5.6, adapted to hourly by `agent-portal/docs/superpowers/plans/2026-11-26-slack-bot-hourly-monitor.md`.
+
+- Signals: Postgres ERROR/FATAL/PANIC by level, SQLSTATE and DB role, and Supabase API 5xx by status, method and route, both from the Supabase log API; portal 5xx and server errors from the Vercel runtime-logs API (`src/monitor/vercel-runtime.ts`); the newest production deployment in ERROR; the portal not answering (`POST /api/enrollment/import/dry-run` with an empty body, twice 10 seconds apart). No query touches portal tables.
+- Thresholds per hour live in `src/monitor/rules.ts`: 5 Postgres errors of one kind, 5 responses with one 5xx status on one route (20 is severe), 3 server errors of one kind on one route. FATAL/PANIC, a failed deploy and a portal that does not answer open at once and are severe.
+- `slack_bot.incidents` keeps one open row per fingerprint. A new incident posts one message in `OPS_CHANNEL_ID` with a **Mute 24h** button (people with Approve). While it continues the bot edits the counts in place and replies in its thread when the total has grown 5 times or 6 hours have passed. An hour without it closes the incident. Only severe incidents tag the owner, plus a reminder for one still open after 3 hours.
+- The first time an incident appears, the normal bot diagnoses it once with the same tools and answers in the incident's thread (`MONITOR_DIAGNOSES_PER_DAY`, default 3, `0` turns it off; counted in `slack_bot.requests` as email `monitor`). When it proposes a code change it starts the code-change workflow itself, at most `MONITOR_AUTOFIX_PER_DAY` times a day (default 1; `0` always posts an Approve card instead). The pull request says no one approved it; merging stays with people.
+- Messages carry only structured fields (level, SQLSTATE, status, route template, known DB role, deployment id), never log text.
+
+Setup: run `sql/2026-11-26-incidents.sql`. The Interactivity URL set for approvals also carries the Mute button. Read a run with `vercel logs --project eps-slack-bot --scope baovothuongs-projects --environment production --since <ISO time> -q monitor --json`, or start one with `vercel crons run /api/cron/monitor --project eps-slack-bot --scope baovothuongs-projects`. Store test against production (writes one test row, then deletes it): `INTEGRATION=1 node --env-file=<.env.local with DB_WRITER_URL> node_modules/vitest/vitest.mjs run test/integration/incidents.test.ts`.
```

Bỏ Task 10 thì sửa README: trong mục "Signals" xoá đoạn sau (kể cả dấu cách cuối)

```text
portal 5xx and server errors from the Vercel runtime-logs API (`src/monitor/vercel-runtime.ts`); 
```

và thêm vào cuối mục đó câu

```text
Portal route errors that do not come from Supabase are not watched: the Vercel runtime-logs API did not return the past hour (plan Task 1).
```

Run: `npx tsc --noEmit && npx vitest run` → Expected: `Tests 196 passed (196)`; nếu bỏ Task 10 thì `Tests 192 passed (192)`.

- [ ] **Step 4: Commit (chỉ khi Bảo cho phép)**

```bash
git add test/integration/incidents.test.ts README.md
git commit -m "docs(monitor): README and production test for the incident store" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 5: Biến môi trường (chỉ khi cần đổi mặc định)**

Không đặt gì thì có 3 lượt chẩn đoán và 1 PR tự mở mỗi ngày. Nếu `github_dispatch` ở Task 1 lỗi, hoặc Bảo muốn mọi PR đều chờ Approve, thì Bảo đặt `MONITOR_AUTOFIX_PER_DAY=0` ở Vercel → eps-slack-bot → Settings → Environment Variables (Production), trước khi push.

- [ ] **Step 6: Deploy (chỉ khi Bảo bảo push)**

```bash
git fetch origin && git log --oneline HEAD..origin/main      # phải rỗng
git push origin HEAD:main
vercel ls eps-slack-bot --scope baovothuongs-projects          # đợi Ready
```

Lượt đầu có thể đăng các lỗi nền đang có (tối đa 5 tin + 1 dòng gộp). Kết quả Task 1 cho biết trước sẽ có những lỗi nào.

- [ ] **Step 7: Thử thật bằng lỗi giả vô hại (Bảo OK cùng lúc với push)**

Tạo 6 lỗi chia cho 0 bằng role chỉ-đọc của bot. Lỗi này không đụng dữ liệu nào và chỉ ra một dấu vân tay riêng.

```bash
node --env-file=$HOME/Project/Web/eps-slack-bot/.env.local --input-type=module -e '
import postgres from "postgres";
const sql = postgres(process.env.DB_READER_URL, { prepare: false, max: 1 });
let failed = 0;
for (let i = 0; i < 6; i++) await sql`select 1/0`.catch(() => { failed += 1; });
await sql.end();
console.log(`${failed} division_by_zero errors sent as slack_bot_reader`);'
```

Expected: `6 division_by_zero errors sent as slack_bot_reader`. Ghi lại giờ UTC lúc chạy.

- [ ] **Step 8: Đọc lượt cron của giờ kế tiếp**

Sau giờ tròn kế tiếp (ví dụ chạy Step 7 lúc 14:20 UTC thì đợi sau 15:00), có hai cách: chờ lượt tự chạy lúc :05, hoặc chạy ngay:

```bash
vercel crons run /api/cron/monitor --project eps-slack-bot --scope baovothuongs-projects
vercel logs --project eps-slack-bot --scope baovothuongs-projects --environment production --since <ISO 15 phút trước> -q monitor --json
```

Expected:

- **Log `[monitor]`:** `created` có `pg|ERROR|22012|slack_bot_reader`, và `diagnosis` = `done` (hoặc `quota` nếu hôm nay đã chẩn đoán 3 lần).
- **Tin mới ở #bot_testing**, có nút Mute 24h, không tag ai:

  ```text
  🟠 Postgres ERROR `22012`, role `slack_bot_reader`: 6 lần trong giờ 14:00–15:00 UTC; tổng 6 lần từ 14:20 UTC 2026-…
  ```

- **Thread của tin:** 2 dòng chẩn đoán nói lỗi do chính role của bot, không đề xuất sửa code.

Nếu Bảo muốn thử nút Mute: bấm trên tin này trước giờ kế tiếp. Tin đổi sang 🔕, không còn nút.

- [ ] **Step 9: Giờ sau nữa: tự đóng**

Lượt kế tiếp (không còn lỗi) sửa tin thành:

```text
✅ Đã hết: Postgres ERROR `22012`, role `slack_bot_reader`. Tổng 6 lần, từ 14:20 UTC 2026-… tới 14:20 UTC; giờ 15:00–16:00 UTC không còn.
```

Log `[monitor]` có `resolved` chứa dấu vân tay đó.

- [ ] **Step 10: Ghi lại**

- Ghi kết quả Step 7–9 vào cuối file plan này.
- Cập nhật memory `project_slack_support_bot.md`: đã deploy bộ canh lỗi, commit nào, Task 10 làm hay bỏ.
- Plan này chỉ vào git của agent-portal khi Bảo bảo commit (luật: plan vào git cùng lượt với code của nó).

---

## Kết quả Task 1

Chưa chạy: cần Bảo bảo push Task 1. Sau Step 8, chép nguyên `detail` của 3 check từ log `[health]` vào đây, mỗi check một dòng, kèm nhánh đã chọn ở bảng Step 9:

- `vercel_runtime_logs`:
- `supabase_monitor_sql`:
- `github_dispatch`:

## Self-review

**1. Spec §5.6 / Phase 4 → task**

- Cron + đọc log: Task 4 và Task 6. Lỗi portal trên Vercel nằm ở Task 10, có điều kiện.
- Ngưỡng: Task 3 (`THRESHOLDS`, chỉnh theo Kết quả Task 1).
- Chống báo lặp: bảng B3 (Task 2) và `planIncidents` (Task 3).
- Tin ops, sửa số, báo lại, tự đóng: Task 5 và Task 6.
- Mute 24h: Task 9.
- Tag khi nặng: Task 3 (`tag`) và Task 5 (tag trong tin gốc).
- Tự điều tra với hạn mức riêng: Task 7 (chẩn đoán) và Task 8 (tự mở PR). Điều tra sâu thật (Phase 2) chưa có.
- Bot tự canh chính nó: đã có sẵn, xem bảng "Khác spec".
- "Xong khi": Task 11 Step 7–9.
- Chi phí (§8):
  - Vercel: 24 lượt cron mỗi ngày, mỗi lượt vài chục giây, có Task 10 thì thêm 20 giây đọc log.
  - API log Supabase: miễn phí.
  - Anthropic: chỉ chạy khi có sự cố mới, tối đa 3 lượt mỗi ngày.
  - GitHub Actions: tối đa 1 PR mỗi ngày, ước 10–20 phút mỗi lượt. Tối đa khoảng 600 trong 2.000 phút miễn phí mỗi tháng, dùng chung với `portal-pr-checks`. Hết phút thì GitHub chặn chạy chứ không tính tiền, nhưng `portal-pr-checks` cũng bị chặn theo. Thấy sát thì đặt `MONITOR_AUTOFIX_PER_DAY=0`.

**2. Placeholder**

Mọi khối code được chèn từ đúng các file đã chạy thử. Chỗ còn trống duy nhất là mục "Kết quả Task 1", để ghi sau khi chạy thật.

**3. Kiểu nhất quán**

Đã kiểm bằng cách áp tuần tự Task 1 → 11 lên 9cbbd6f. Sau mỗi task `tsc` sạch, số test: 143 → 148 → 148 → 159 → 166 → 171 → 178 → 185 → 188 → 192 → 196 → 196. Trước mỗi task, test mới đều fail đúng lý do ghi ở Step 2.

**4. Rủi ro còn lại**

- **Lỗi nguồn không báo Slack:** khi API log Supabase hoặc Vercel lỗi, chỉ có log `[monitor]` và cron trả 500, không báo Slack mỗi giờ để tránh ồn. Token hỏng thì cron hằng ngày (13:00 UTC) báo.
- **Mất một lượt hạn mức:** hai lượt cron chồng nhau cùng giành một sự cố thì lượt thua giữ một dòng `slack_bot.requests` ở `processing`, tốn một lượt hạn mức hôm đó. Hiếm, vì cron chạy mỗi giờ.
- **Khi bỏ Task 10:** route portal lỗi 500 mà không do Supabase thì không được canh; portal sập hẳn vẫn thấy qua uptime.
