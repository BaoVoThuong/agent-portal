# Knowledge base cho bot DA (Phase 1b-1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Soạn knowledge base (`kb/`) trong repo bot `eps-slack-bot` để bot hiểu DB portal và nghiệp vụ như một Data Analyst thật. Số Health/P&C tính theo KB phải khớp đúng số trên dashboard portal.

**Architecture:** 4 lớp trong `kb/`:
1. `kb/schema/` — tự sinh bằng `scripts/kb-snapshot.mjs`, chỉ đọc DB.
2. `kb/domains/` — nghiệp vụ theo mảng, viết tay.
3. `kb/metrics.md` — mỗi khái niệm một SQL chuẩn, có trạng thái ✅/⏳.
4. `kb/queries/` — câu hỏi mẫu đã kiểm.

SQL metric Health/P&C được kiểm bằng cách chạy cả SQL lẫn hàm tính của dashboard portal (`aggregateHealthRows`, `aggregatePcRows`) trên cùng data. Plan này **không đổi code bot đang chạy** và không ghi gì vào production. Tool `kb_read` và việc đóng gói `kb/` vào Vercel thuộc plan 1b-2.

**Tech Stack:** Node 22 (ESM `.mjs`), `postgres` 4.1.1 (đã có trong repo), Supabase CLI 2.120 (đã `supabase login` trên máy Bảo), vitest 2.

**Spec:** `agent-portal/docs/superpowers/specs/2026-11-25-slack-bot-on-call-design.md` §5.10a, D12–D15, Phụ lục B (cột PII).

## Global Constraints

- **Không ghi production.** Mọi câu SQL là `select`, kể cả lúc kiểm.
- **Không ghi giá trị PII vào `kb/`.** `kb/` sẽ được commit vào repo bot (private).
  - Cột PII lấy theo Phụ lục B của spec, cộng luật tên cột trong `scripts/kb/lib.mjs`.
  - Cột chữ tự do (body, note, description…) cũng không ghi giá trị.
- **Data có PII dump ra để kiểm** (Task 4–5) chỉ nằm trong scratchpad và phải xoá ở bước cuối của task đó.
- **Không commit, không push** khi Bảo chưa bảo. Mỗi task kết thúc bằng bước "chờ Bảo" thay cho commit. Trạng thái: ĐÃ XONG (repo eps-slack-bot, 594602a, 06/12/2026).
- **Ngôn ngữ:**
  - `kb/` viết tiếng Việt, vì Bảo duyệt.
  - Tên bảng, cột, SQL giữ nguyên tiếng Anh.
  - Tiền ghi dạng USD `$1,234.56`.
- **Lệnh chạy:**
  - Chạy từ `~/Project/Web/eps-slack-bot`, với `export PATH=$HOME/.nvm/versions/node/v22.12.0/bin:$PATH`.
  - Supabase CLI chạy từ thư mục repo bot. Chạy trong `agent-portal/` sẽ lỗi `failed to parse environment file: .env.local`. CLI tạo `supabase/.temp/`, thư mục này đã được gitignore.
- **Project ref Supabase:** `cxdgupxfhvtsitmcmpiw`.
- **Repo dùng chung với Codex.** Trước khi sửa: `git fetch && git status -sb`. `main` phải sạch và bằng `origin/main`.
- **Nguồn Health đang đổi:** rollout `agent-portal/supabase/rollouts/2026-12-06-health-raw-data-switch-source.sql` chuyển nguồn sync sang file Health Data mới.
  - Trước Task 2, hỏi Bảo rollout đã chạy chưa.
  - Nếu chạy sau khi KB xong thì chạy lại Task 2 và Task 4 bước kiểm.

---

## File Structure

Repo bot `~/Project/Web/eps-slack-bot`:

| File | Việc |
|---|---|
| `scripts/kb/lib.mjs` (mới) | Hàm thuần: bảng nào bỏ qua, cột nào là PII / chữ tự do, loại cột, sinh SQL thống kê, chọn cột liệt kê giá trị, render markdown + JSON |
| `scripts/kb/lib.test.mjs` (mới) | Test vitest cho `lib.mjs` |
| `scripts/kb/db.mjs` (mới) | `runSql(text)`: chạy qua `KB_DB_URL` (postgres.js) hoặc Supabase CLI |
| `scripts/kb-snapshot.mjs` (mới) | Gọi DB, ghi `kb/schema/*.md` + `kb/schema/_snapshot.json` |
| `vitest.config.ts` (sửa) | Thêm `scripts/**/*.test.mjs` vào `include` |
| `package.json` (sửa) | Script `kb:snapshot` |
| `kb/README.md` (mới) | Mục lục + cách dùng KB + quy ước |
| `kb/schema/*.md`, `kb/schema/_snapshot.json` (sinh) | Lớp 1 |
| `kb/domains/{health,pc,enrollment,tasks,leads,providers,licensing,time-off,people,sync}.md` (mới) | Lớp 2 |
| `kb/metrics.md` (mới) | Lớp 3 |
| `kb/queries/*.md` (mới) | Lớp 4 |

Portal `~/Project/Web/agent-portal`: chỉ có **file test tạm** `src/lib/ai/__kb_verify__.test.ts`, tạo ở Task 4 và xoá ở cuối Task 5. File này không bao giờ commit.

---

### Task 1: Thư viện snapshot (hàm thuần, TDD)

**Files:**
- Create: `scripts/kb/lib.mjs`
- Create: `scripts/kb/lib.test.mjs`
- Modify: `vitest.config.ts` (dòng `include`)

**Interfaces:**
- Produces (dùng ở Task 2):
  - `SKIP_TABLE: RegExp`
  - `isPiiColumn(table: string, column: string): boolean`
  - `isFreeText(column: string): boolean`
  - `columnKind(dataType: string): "number"|"time"|"bool"|"text"|"id"|"json"|"array"|"other"`
  - `statsSql(table: string, columns: {name,kind}[]): string`
  - `pickValueColumns(columns: ColumnInfo[]): ColumnInfo[]`
  - `topValuesSql(table: string, columns: {name}[]): string | null`
  - `renderTableMarkdown(info: TableInfo, date: string): string`
  - `snapshotJson(tables: TableInfo[], date: string): object`
- Kiểu dữ liệu (JSDoc):
  - `ColumnInfo = { name, type, kind, nullable, pii, freeText, nonNull, distinct|null, min|null, max|null, values?: {val: string|null, n: number}[] }`
  - `TableInfo = { table, kind: "table"|"view", rows, columns: ColumnInfo[], primaryKey: string[], foreignKeys: {columns: string[], refTable: string, refColumns: string[]}[] }`

- [ ] **Step 1: Sửa vitest để chạy test trong `scripts/`**

`vitest.config.ts`, thay dòng `include`:

```ts
    include: ["src/**/*.test.ts", "test/**/*.test.ts", "scripts/**/*.test.mjs"],
```

- [ ] **Step 2: Viết test (sẽ fail vì chưa có `lib.mjs`)**

`scripts/kb/lib.test.mjs`:

```js
import { describe, expect, it } from "vitest";
import {
  SKIP_TABLE, columnKind, isFreeText, isPiiColumn, pickValueColumns, renderTableMarkdown, snapshotJson, statsSql, topValuesSql,
} from "./lib.mjs";

describe("SKIP_TABLE", () => {
  it("skips backups, sync staging and push keys only", () => {
    expect(SKIP_TABLE.test("_bk_20261112_provider_qdi")).toBe(true);
    expect(SKIP_TABLE.test("sheet_sync_staging")).toBe(true);
    expect(SKIP_TABLE.test("push_subscriptions")).toBe(true);
    expect(SKIP_TABLE.test("health_mart")).toBe(false);
  });
});

describe("isPiiColumn", () => {
  it("follows the spec's PII list (appendix B)", () => {
    expect(isPiiColumn("health_mart", "deal_name")).toBe(true);
    expect(isPiiColumn("health_mart", "primary_member_id")).toBe(true);
    expect(isPiiColumn("pc_mart", "insured_name")).toBe(true);
    expect(isPiiColumn("enrollment_records", "custom_values")).toBe(true);
    expect(isPiiColumn("task_comments", "body")).toBe(true);
    expect(isPiiColumn("enrollment_comment_edits", "previous_body")).toBe(true);
    expect(isPiiColumn("import_request_row", "anything")).toBe(true);
  });
  it("catches contact and identity columns by name", () => {
    expect(isPiiColumn("portal_account", "email")).toBe(true);
    expect(isPiiColumn("leads", "phone")).toBe(true);
    expect(isPiiColumn("provider_address", "address")).toBe(true);
    expect(isPiiColumn("x", "customer_name")).toBe(true);
    expect(isPiiColumn("x", "member_id")).toBe(true);
  });
  it("keeps business columns readable", () => {
    expect(isPiiColumn("health_mart", "agent")).toBe(false);
    expect(isPiiColumn("health_mart", "carrier")).toBe(false);
    expect(isPiiColumn("health_mart", "plan_name")).toBe(false);
    expect(isPiiColumn("pc_mart", "agent_name")).toBe(false);
    expect(isPiiColumn("pc_mart", "zipcode")).toBe(false);
    expect(isPiiColumn("x", "shipping_status")).toBe(false);
  });
});

describe("isFreeText", () => {
  it("marks note-like columns", () => {
    expect(isFreeText("body")).toBe(true);
    expect(isFreeText("reason")).toBe(true);
    expect(isFreeText("stage_note")).toBe(true);
    expect(isFreeText("deal_stage")).toBe(false);
  });
});

describe("columnKind", () => {
  it("maps information_schema data types", () => {
    expect(columnKind("double precision")).toBe("number");
    expect(columnKind("integer")).toBe("number");
    expect(columnKind("date")).toBe("time");
    expect(columnKind("timestamp with time zone")).toBe("time");
    expect(columnKind("boolean")).toBe("bool");
    expect(columnKind("text")).toBe("text");
    expect(columnKind("USER-DEFINED")).toBe("text");
    expect(columnKind("uuid")).toBe("id");
    expect(columnKind("jsonb")).toBe("json");
    expect(columnKind("ARRAY")).toBe("array");
    expect(columnKind("bytea")).toBe("other");
  });
});

describe("statsSql", () => {
  it("counts non-null and distinct values, min/max only for numbers and times, and quotes names", () => {
    const sql = statsSql("health_mart", [
      { name: "carrier", kind: "text" }, { name: "report_month", kind: "time" },
      { name: "custom_values", kind: "json" }, { name: 'we"ird', kind: "number" },
    ]);
    expect(sql).toBe(
      'select count(*)::bigint as n, count("carrier")::bigint as nn_0, count(distinct "carrier")::bigint as d_0, ' +
      'count("report_month")::bigint as nn_1, count(distinct "report_month")::bigint as d_1, min("report_month")::text as min_1, max("report_month")::text as max_1, ' +
      'count("custom_values")::bigint as nn_2, ' +
      'count("we""ird")::bigint as nn_3, count(distinct "we""ird")::bigint as d_3, min("we""ird")::text as min_3, max("we""ird")::text as max_3 ' +
      'from public."health_mart"',
    );
  });
});

const col = (over) => ({
  name: "c", type: "text", kind: "text", nullable: true, pii: false, freeText: false,
  nonNull: 10, distinct: 3, min: null, max: null, ...over,
});

describe("pickValueColumns", () => {
  it("lists values only for safe, low-cardinality columns", () => {
    const picked = pickValueColumns([
      col({ name: "deal_stage" }),
      col({ name: "deal_name", pii: true }),
      col({ name: "reason", freeText: true }),
      col({ name: "carrier", distinct: 31 }),
      col({ name: "role_id", kind: "id", distinct: 5 }),
      col({ name: "empty", distinct: 0 }),
      col({ name: "report_month", kind: "time", distinct: 12 }),
      col({ name: "payload", kind: "json", distinct: null }),
    ]).map((c) => c.name);
    expect(picked).toEqual(["deal_stage", "report_month"]);
  });
});

describe("topValuesSql", () => {
  it("groups each picked column in one union query", () => {
    expect(topValuesSql("t", [{ name: "a" }, { name: "b'x" }])).toBe(
      "select 'a' as col, \"a\"::text as val, count(*)::bigint as n from public.\"t\" group by 2 union all " +
      "select 'b''x' as col, \"b'x\"::text as val, count(*)::bigint as n from public.\"t\" group by 2 order by 1, 3 desc",
    );
    expect(topValuesSql("t", [])).toBeNull();
  });
});

describe("renderTableMarkdown", () => {
  const info = {
    table: "health_mart", kind: "table", rows: 19766, primaryKey: ["id"],
    foreignKeys: [{ columns: ["agent_id"], refTable: "portal_account", refColumns: ["id"] }],
    columns: [
      col({ name: "deal_stage", nonNull: 19700, distinct: 2, values: [{ val: "ACTIVE", n: 19000 }, { val: null, n: 66 }, { val: "TERMINATED", n: 700 }] }),
      col({ name: "deal_name", pii: true, nonNull: 19766, distinct: 5210 }),
      col({ name: "carriers_messer_paid", type: "double precision", kind: "number", nonNull: 19766, distinct: 900, min: "-120.5", max: "980" }),
    ],
  };
  const md = renderTableMarkdown(info, "2026-12-06");
  it("shows the header, keys and a row per column", () => {
    expect(md).toContain("# health_mart");
    expect(md).toContain("Số dòng: 19,766");
    expect(md).toContain("Khoá chính: `id`");
    expect(md).toContain("`agent_id` → `portal_account.id`");
    expect(md).toContain("| `carriers_messer_paid` | double precision | 100% | 900 | -120.5 | 980 |  |");
  });
  it("never prints values of PII columns", () => {
    expect(md).toContain("| `deal_name` | text | 100% | 5,210 |  |  | PII: không ghi giá trị |");
  });
  it("lists real values with counts and shows null as (trống)", () => {
    expect(md).toContain("**`deal_stage`**: `ACTIVE` (19,000) · `TERMINATED` (700) · (trống) (66)");
  });
});

describe("snapshotJson", () => {
  it("keeps only table kind and column types", () => {
    expect(snapshotJson([{ table: "t", kind: "table", columns: [{ name: "a", type: "text" }] }], "2026-12-06"))
      .toEqual({ generatedAt: "2026-12-06", tables: { t: { kind: "table", columns: { a: "text" } } } });
  });
});
```

- [ ] **Step 3: Chạy test, xác nhận fail**

Run: `npx vitest run scripts/kb/lib.test.mjs`
Expected: FAIL, `Failed to load url ./lib.mjs` (hoặc "Cannot find module").

- [ ] **Step 4: Viết `scripts/kb/lib.mjs`**

```js
/**
 * Hàm thuần cho `npm run kb:snapshot` (Phase 1b-1, 2026-12-06): sinh SQL thống kê bảng
 * và render kb/schema/<bảng>.md. Không gọi DB ở đây (xem db.mjs).
 * KHÔNG BAO GIỜ ghi giá trị cột PII hay chữ tự do: kb/ được commit vào repo.
 */

/** Bảng không đưa vào KB: bản sao lưu, staging sync (dữ liệu thô tạm), khoá push. */
export const SKIP_TABLE = /^_bk_|^sheet_sync_staging$|^push_subscriptions$/;

/** Phụ lục B của spec 2026-11-25-slack-bot-on-call-design.md. */
const PII_COLUMNS = new Set([
  "enrollment_records.client_name", "enrollment_records.description", "enrollment_records.custom_values",
  "health_entries.customer_name", "health_entries.policy_id",
  "health_mart.deal_name", "health_mart.primary_member_id",
  "health_raw_data.deal_name", "health_raw_data.primary_member_id",
  "health_payment_summary.customer_name", "health_payment_summary.customer_id",
  "pc_entries.insured_name", "pc_entries.policy_number", "pc_entries.address",
  "pc_mart.insured_name", "pc_mart.policy_number", "pc_raw_data.insured_name", "pc_raw_data.policy_number",
  "leads.full_name", "leads.phone", "leads.email", "leads.description", "leads.custom_values",
  "lead_events.notes", "lead_interactions.note", "login_attempts.ip",
  "tasks.description", "tasks.custom_values",
]);

/** Cột liên lạc / định danh / bí mật theo tên, ở bất kỳ bảng nào. */
const PII_NAME = /(^|_)(email|phone|ssn|dob|birth|birthday|birthdate|address|ip|password|token|secret|endpoint|p256dh)($|_)|(client|customer|insured|full|deal|member)_name$|(^|_)member_id$|(^|_)policy_(number|id)$/i;

/** Chữ tự do: có thể chứa tên khách, không liệt kê giá trị. */
const FREE_TEXT = /(^|_)(body|note|notes|description|comment|reason|message|detail|details|text|previous_body)$/i;

export function isPiiColumn(table, column) {
  if (table === "import_request_row") return true;
  if (PII_COLUMNS.has(`${table}.${column}`)) return true;
  if (/_comments$/.test(table) && column === "body") return true;
  if (/_comment_edits$/.test(table) && column === "previous_body") return true;
  return PII_NAME.test(column);
}

export function isFreeText(column) {
  return FREE_TEXT.test(column);
}

export function columnKind(dataType) {
  if (/^(integer|bigint|smallint|numeric|real|double precision)$/.test(dataType)) return "number";
  if (/^(date|timestamp|time)/.test(dataType)) return "time";
  if (dataType === "boolean") return "bool";
  if (/^(text|character varying|character|USER-DEFINED)$/.test(dataType)) return "text";
  if (dataType === "uuid") return "id";
  if (/^jsonb?$/.test(dataType)) return "json";
  if (dataType === "ARRAY") return "array";
  return "other";
}

const ident = (name) => `"${name.replaceAll('"', '""')}"`;
const literal = (text) => `'${text.replaceAll("'", "''")}'`;

/** Một câu: số dòng, số ô có giá trị, số giá trị khác nhau, min/max (số và ngày). */
export function statsSql(table, columns) {
  const parts = ["count(*)::bigint as n"];
  columns.forEach((column, i) => {
    const c = ident(column.name);
    parts.push(`count(${c})::bigint as nn_${i}`);
    if (!["json", "array", "other"].includes(column.kind)) parts.push(`count(distinct ${c})::bigint as d_${i}`);
    if (column.kind === "number" || column.kind === "time") parts.push(`min(${c})::text as min_${i}`, `max(${c})::text as max_${i}`);
  });
  return `select ${parts.join(", ")} from public.${ident(table)}`;
}

/** Liệt kê giá trị khi cột không nhạy cảm, có 1–30 giá trị khác nhau và là chữ/số/bool/ngày. */
export const MAX_LISTED_VALUES = 30;
export function pickValueColumns(columns) {
  return columns.filter((c) =>
    !c.pii && !c.freeText && ["text", "number", "bool", "time"].includes(c.kind)
    && typeof c.distinct === "number" && c.distinct >= 1 && c.distinct <= MAX_LISTED_VALUES);
}

export function topValuesSql(table, columns) {
  if (columns.length === 0) return null;
  return columns
    .map((c) => `select ${literal(c.name)} as col, ${ident(c.name)}::text as val, count(*)::bigint as n from public.${ident(table)} group by 2`)
    .join(" union all ") + " order by 1, 3 desc";
}

const int = (n) => Number(n).toLocaleString("en-US");
const pct = (part, whole) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");
const cut = (text, max = 80) => (text.length > max ? `${text.slice(0, max)}…` : text);
const cell = (text) => String(text).replaceAll("|", "\\|").replaceAll("\n", " ");

export function renderTableMarkdown(info, date) {
  const lines = [
    `# ${info.table}`,
    "",
    `> Tự sinh bởi \`npm run kb:snapshot\` ngày ${date}. Đừng sửa tay: nghiệp vụ viết ở \`kb/domains/\`, định nghĩa ở \`kb/metrics.md\`.`,
    "",
    `- Loại: ${info.kind === "view" ? "view" : "bảng"} · Số dòng: ${int(info.rows)}`,
  ];
  if (info.primaryKey.length) lines.push(`- Khoá chính: ${info.primaryKey.map((c) => `\`${c}\``).join(", ")}`);
  for (const fk of info.foreignKeys) {
    lines.push(`- Khoá ngoại: ${fk.columns.map((c) => `\`${c}\``).join(", ")} → \`${fk.refTable}.${fk.refColumns.join(", ")}\``);
  }
  lines.push("", "| Cột | Kiểu | Có giá trị | Khác nhau | Nhỏ nhất | Lớn nhất | Ghi chú |", "|---|---|---|---|---|---|---|");
  for (const c of info.columns) {
    const note = c.pii ? "PII: không ghi giá trị" : c.freeText ? "chữ tự do: không ghi giá trị" : "";
    const distinct = c.distinct === null || c.distinct === undefined ? "" : int(c.distinct);
    lines.push(`| \`${c.name}\` | ${c.type} | ${pct(c.nonNull, info.rows)} | ${distinct} | ${cell(c.min ?? "")} | ${cell(c.max ?? "")} | ${note} |`);
  }
  const listed = info.columns.filter((c) => c.values && c.values.length);
  if (listed.length) {
    lines.push("", `## Giá trị thật (cột có ≤ ${MAX_LISTED_VALUES} giá trị khác nhau)`, "");
    for (const c of listed) {
      const sorted = [...c.values].sort((a, b) => (a.val === null) - (b.val === null) || b.n - a.n);
      const shown = sorted.map((v) => (v.val === null ? `(trống) (${int(v.n)})` : `\`${cell(cut(v.val))}\` (${int(v.n)})`));
      lines.push(`**\`${c.name}\`**: ${shown.join(" · ")}`, "");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function snapshotJson(tables, date) {
  return {
    generatedAt: date,
    tables: Object.fromEntries(tables.map((t) => [
      t.table, { kind: t.kind, columns: Object.fromEntries(t.columns.map((c) => [c.name, c.type])) },
    ])),
  };
}
```

- [ ] **Step 5: Chạy test, xác nhận pass**

Run: `npx vitest run scripts/kb/lib.test.mjs`
Expected: PASS (11 test).

Run: `npx vitest run && npx tsc --noEmit`
Expected: mọi test cũ vẫn pass, tsc sạch. `scripts/` không nằm trong `tsconfig.include` nên tsc không kiểm `.mjs`.

- [ ] **Step 6: Chờ Bảo** (không commit). Ghi lại: Task 1 xong, số test pass.

---

### Task 2: Script snapshot + chạy trên DB thật

**Files:**
- Create: `scripts/kb/db.mjs`
- Create: `scripts/kb-snapshot.mjs`
- Modify: `package.json` (thêm script)
- Sinh: `kb/schema/*.md`, `kb/schema/_snapshot.json`

**Interfaces:**
- Consumes: mọi export của `scripts/kb/lib.mjs` (Task 1).
- Produces:
  - `runSql(text: string): Promise<Record<string, unknown>[]>`
  - `closeDb(): Promise<void>`
  - Lệnh `npm run kb:snapshot`
  - Thư mục `kb/schema/`: một file mỗi bảng, kèm `_snapshot.json`

- [ ] **Step 1: Viết `scripts/kb/db.mjs`**

```js
import { execFileSync } from "node:child_process";
import postgres from "postgres";

/**
 * Chạy một câu SQL chỉ đọc cho kb:snapshot.
 * - Có KB_DB_URL: postgres.js (sau rollout R1 của plan 1b-2 thì dùng DB_READER_URL của bot).
 * - Không có: Supabase CLI `db query --linked` (login role tạm của CLI, đọc được mọi bảng).
 *   Cần KB_PROJECT_REF và đã `supabase login`. Chạy từ thư mục repo bot.
 * max_pipeline: 1 vì pooler Supabase làm treo câu gửi nối đuôi (84b6782).
 */
let sql = null;

export async function runSql(text) {
  if (process.env.KB_DB_URL) {
    sql ??= postgres(process.env.KB_DB_URL, { prepare: false, max: 1, max_pipeline: 1, connect_timeout: 10 });
    return [...(await sql.unsafe(text))];
  }
  const ref = process.env.KB_PROJECT_REF;
  if (!ref) throw new Error("Đặt KB_DB_URL, hoặc KB_PROJECT_REF để chạy qua Supabase CLI.");
  const out = execFileSync("supabase", ["db", "query", "--linked", "--project-ref", ref, text], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
  });
  const start = out.indexOf("{");
  if (start < 0) throw new Error(`Supabase CLI không trả JSON: ${out.slice(0, 200)}`);
  return JSON.parse(out.slice(start)).rows;
}

export async function closeDb() {
  await sql?.end();
}
```

- [ ] **Step 2: Viết `scripts/kb-snapshot.mjs`**

```js
#!/usr/bin/env node
/**
 * Sinh lớp 1 của knowledge base: kb/schema/<bảng>.md + kb/schema/_snapshot.json.
 * Chỉ đọc. Chạy: KB_PROJECT_REF=<ref> npm run kb:snapshot (hoặc KB_DB_URL=…).
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { closeDb, runSql } from "./kb/db.mjs";
import {
  SKIP_TABLE, columnKind, isFreeText, isPiiColumn, pickValueColumns, renderTableMarkdown, snapshotJson, statsSql, topValuesSql,
} from "./kb/lib.mjs";

const OUT = fileURLToPath(new URL("../kb/schema/", import.meta.url));
const date = new Date().toISOString().slice(0, 10);
const num = (value) => (value === null || value === undefined ? null : Number(value));

const tables = (await runSql(`
  select c.relname::text as name, case when c.relkind in ('v', 'm') then 'view' else 'table' end as kind
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
  order by 1`)).filter((t) => !SKIP_TABLE.test(t.name));

const columnRows = await runSql(`
  select table_name::text, column_name::text, data_type::text, is_nullable::text
  from information_schema.columns where table_schema = 'public'
  order by table_name, ordinal_position`);

const keyRows = await runSql(`
  select con.conrelid::regclass::text as table_name, con.contype::text as type,
    (select array_agg(a.attname::text order by k.ord) from unnest(con.conkey) with ordinality k(attnum, ord)
       join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) as cols,
    con.confrelid::regclass::text as ref_table,
    (select array_agg(a.attname::text order by k.ord) from unnest(con.confkey) with ordinality k(attnum, ord)
       join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum) as ref_cols
  from pg_constraint con join pg_namespace n on n.oid = con.connamespace
  where n.nspname = 'public' and con.contype in ('p', 'f')`);

mkdirSync(OUT, { recursive: true });
const infos = [];
for (const t of tables) {
  const columns = columnRows.filter((r) => r.table_name === t.name).map((r) => ({
    name: r.column_name, type: r.data_type, kind: columnKind(r.data_type), nullable: r.is_nullable === "YES",
    pii: isPiiColumn(t.name, r.column_name), freeText: isFreeText(r.column_name),
    nonNull: 0, distinct: null, min: null, max: null,
  }));
  const [stats] = await runSql(statsSql(t.name, columns));
  columns.forEach((c, i) => {
    c.nonNull = num(stats[`nn_${i}`]) ?? 0;
    c.distinct = num(stats[`d_${i}`]);
    c.min = stats[`min_${i}`] ?? null;
    c.max = stats[`max_${i}`] ?? null;
  });
  const picked = pickValueColumns(columns);
  const valuesSql = topValuesSql(t.name, picked);
  if (valuesSql) {
    for (const row of await runSql(valuesSql)) {
      const c = columns.find((x) => x.name === row.col);
      (c.values ??= []).push({ val: row.val ?? null, n: Number(row.n) });
    }
  }
  const keys = keyRows.filter((k) => k.table_name === t.name);
  const info = {
    table: t.name, kind: t.kind, rows: num(stats.n) ?? 0, columns,
    primaryKey: keys.find((k) => k.type === "p")?.cols ?? [],
    foreignKeys: keys.filter((k) => k.type === "f").map((k) => ({ columns: k.cols, refTable: k.ref_table, refColumns: k.ref_cols })),
  };
  infos.push(info);
  writeFileSync(`${OUT}${t.name}.md`, renderTableMarkdown(info, date));
  console.log(`${t.name}: ${info.rows} dòng, ${columns.length} cột, ${picked.length} cột liệt kê giá trị`);
}

// Bảng đã bị xoá khỏi DB thì xoá file cũ.
const keep = new Set(infos.map((i) => `${i.table}.md`));
for (const file of readdirSync(OUT)) if (file.endsWith(".md") && !keep.has(file)) rmSync(`${OUT}${file}`);
writeFileSync(`${OUT}_snapshot.json`, `${JSON.stringify(snapshotJson(infos, date), null, 2)}\n`);
console.log(`Xong: ${infos.length} bảng, ${infos.reduce((s, i) => s + i.columns.filter((c) => c.pii).length, 0)} cột PII không ghi giá trị.`);
await closeDb();
```

- [ ] **Step 3: Thêm script vào `package.json`**

Trong khối `"scripts"`, thêm dòng:

```json
    "kb:snapshot": "node scripts/kb-snapshot.mjs",
```

- [ ] **Step 4: Hỏi Bảo rollout Health đã chạy chưa** (Global Constraints). Ghi câu trả lời vào báo cáo task.

- [ ] **Step 5: Chạy snapshot trên DB thật (chỉ đọc)**

Run:
```bash
cd ~/Project/Web/eps-slack-bot && export PATH=$HOME/.nvm/versions/node/v22.12.0/bin:$PATH
KB_PROJECT_REF=cxdgupxfhvtsitmcmpiw npm run kb:snapshot
rm -rf supabase/.temp
```
Expected:
- Khoảng 85 dòng `<bảng>: N dòng, …`, rồi dòng `Xong: … bảng, … cột PII không ghi giá trị.`
- Thời gian: mỗi bảng 2 lần gọi CLI, mỗi lần khoảng 1–2 giây, tổng khoảng 3–6 phút.
- Nếu một bảng lỗi (ví dụ `count(distinct)` trên kiểu lạ): ghi lỗi lại, sửa `columnKind` để đưa kiểu đó vào `"other"`, thêm test ở Task 1, rồi chạy lại.

- [ ] **Step 6: Soát PII trong output**

Run:
```bash
grep -rnE "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}" kb/schema | grep -v "noreply" | head
grep -rnE "\(?[0-9]{3}\)?[-. ][0-9]{3}[-. ][0-9]{4}" kb/schema | head
grep -rn "PII: không ghi giá trị" kb/schema | wc -l
```
Expected:
- Lệnh 1 và 2 không ra dòng nào. Có thì đó là lỗ: thêm cột đó vào `PII_COLUMNS` hoặc `PII_NAME`, thêm test, chạy lại Step 5.
- Lệnh 3 ra khoảng ≥ 30.

Rồi đọc tay `kb/schema/health_mart.md`, `pc_mart.md`, `enrollment_records.md`, `leads.md`, `tasks.md`, đảm bảo không có tên khách hay member ID.

- [ ] **Step 7: Chạy test + tsc**

Run: `npx vitest run && npx tsc --noEmit`
Expected: pass, sạch.

- [ ] **Step 8: Chờ Bảo** (không commit). Báo: số bảng, số cột PII, 3 bảng lớn nhất, bảng nào lỗi.

---

### Task 3: Khung KB (`kb/README.md`, mẫu domain, mẫu metric, mẫu câu hỏi)

**Files:**
- Create: `kb/README.md`
- Create: `kb/metrics.md` (khung)
- Create: `kb/queries/README.md`

**Interfaces:**
- Produces: quy ước mà Task 4–10 phải theo. Cụ thể là mẫu domain, mẫu metric với anchor `### <mảng>.<metric>`, và mẫu câu hỏi.

- [ ] **Step 1: Viết `kb/README.md`**

```markdown
# Knowledge base của bot (DA)

Bot đọc file ở đây bằng tool `kb_read` trước khi viết SQL. Mục lục này được chép vào mô tả tool.

## Cách dùng (bot làm theo thứ tự)
1. Xác định mảng: Health, P&C, Enrollment, Task, Lead, Provider, Licensing, Time-off, nhân sự.
2. Đọc `domains/<mảng>.md`: một dòng là gì, join, bẫy.
3. Đọc `metrics.md`: lấy SQL chuẩn của khái niệm được hỏi. Định nghĩa ⏳ thì phải nói "đang hiểu X là …".
4. Cần chi tiết cột hoặc giá trị thật thì đọc `schema/<bảng>.md`.
5. Câu hỏi giống mẫu thì xem `queries/`.

## Mục lục
- `domains/health.md`: commission Health từ statement Messer (`health_mart`, `health_raw_data`)
- `domains/pc.md`: policy P&C, waterfall commission DP/TWFG (`pc_mart`, `pc_raw_data`)
- `domains/enrollment.md`: hồ sơ ACA / Medicare / Medicaid / Other service (`enrollment_records` và bảng con)
- `domains/tasks.md`: task CS, SLA, quá hạn
- `domains/leads.md`: lead, trạng thái, phân công
- `domains/providers.md`: danh bạ bác sĩ / nhà thuốc
- `domains/licensing.md`: giấy phép agent theo bang
- `domains/time-off.md`: nghỉ phép
- `domains/people.md`: account, role, position, manager, agent–assistant
- `domains/sync.md`: Google Sheet → raw → mart, trễ bao lâu, lỗi sync
- `metrics.md`: định nghĩa + SQL chuẩn
- `schema/`: một file mỗi bảng (tự sinh, `npm run kb:snapshot`)
- `queries/`: câu hỏi mẫu đã kiểm

## Quy ước
- Tiền: USD, trả lời dạng `$1,234.56`.
- Tháng: `YYYY-MM`.
- Health lọc theo `report_month` (tháng statement), không phải ngày hiệu lực.
- P&C lọc theo `effective_date`.
- ✅ = Bảo đã duyệt (kèm ngày). ⏳ = chưa duyệt.
- Không có PII trong KB. Danh sách có PII chỉ đi qua `export_sheet`.
```

- [ ] **Step 2: Viết khung `kb/metrics.md`**

```markdown
# Định nghĩa metric

Mỗi mục: nghĩa bằng lời · SQL chuẩn · nguồn · trạng thái.
Health: mọi metric chạy trên CTE `eligible` (mục `health.eligible`), trừ khi ghi khác.
Bot chép SQL rồi chỉ thêm bộ lọc (tháng, carrier, agent…), không viết lại logic.

<!-- Mẫu mỗi mục:
### <mảng>.<tên_metric>
- Nghĩa: …
- Nguồn: <file:dòng code dashboard | bot cũ | Bảo ngày …>
- Trạng thái: ✅ Bảo duyệt YYYY-MM-DD | ⏳ chưa duyệt (cách hiểu đang dùng: …)
- Kiểm: khớp `aggregateHealthRows` ngày YYYY-MM-DD (giá trị lúc kiểm: …) | kiểm tay
```sql
…
```
-->
```

- [ ] **Step 3: Viết `kb/queries/README.md`**

````markdown
# Câu hỏi mẫu đã kiểm

Mỗi file một câu: tên file `<mảng>-<slug>.md`.

```markdown
# <câu hỏi như người dùng hỏi>
- Mảng: … · Metric: `kb/metrics.md` → `### <mảng>.<metric>`
- Kiểm: YYYY-MM-DD, <khớp dashboard | khớp tay bằng cách …>
- Kết quả lúc kiểm: <số, không PII>
```sql
…
```
- Ghi chú: <bẫy đã tránh>
```
````

- [ ] **Step 4: Chờ Bảo** (không commit).

---

### Task 4: Health: domain + metric + kiểm khớp dashboard

**Files:**
- Create: `kb/domains/health.md`
- Modify: `kb/metrics.md` (thêm mục Health)
- Create (tạm, xoá ở Step 9): `agent-portal/src/lib/ai/__kb_verify__.test.ts`
- Scratchpad (xoá ở Step 9): `$SCRATCH/health_rows.json`, `$SCRATCH/health_sql.json`. `$SCRATCH` = thư mục scratchpad của phiên (không phải trong repo).

**Interfaces:**
- Consumes:
  - `kb/schema/health_mart.md`, `health_raw_data.md`, `health_payment_summary.md`, `health_entries.md` (Task 2)
  - Mẫu ở Task 3
- Produces: các mục `### health.eligible`, `### health.policy_count`, `### health.client_count`, `### health.active_policy_count`, `### health.paid_policy_count`, `### health.unpaid_policy_count`, `### health.sum_agent_commission`, `### health.sum_eps_commission`, `### health.sum_eps_override`, `### health.sum_eps_split`, `### health.sum_carrier_paid`, `### health.agent_commission_rate`, `### health.eps_commission_rate`.

**Nguồn phải đọc (theo thứ tự):**
1. `agent-portal/src/lib/ai/health-aggregate.ts`: hàm `buildEligibleRows`, `policyBuckets`, `metricValue`. Đây là chuẩn số; đoạn trích ở Step 3.
2. `agent-portal/src/lib/ai/prompts/health-query.system.ts`: định nghĩa bằng lời đã khớp dashboard.
3. `agent-portal/src/app/(authed)/sales-dashboard/health/HealthSalesDashboard.tsx` và `agent-portal/src/app/(authed)/dashboard/health/AgentHealthDashboard.tsx`: card, bộ lọc, "active".
4. `agent-portal/src/lib/health-paid-period.ts`: nhãn kỳ paid.
5. `agent-portal/supabase/schema.sql`:
   - `refresh_health_mart()` (khoảng dòng 1770): mart được dựng từ raw thế nào.
   - `parse_health_date*`, `parse_health_money`: cách đọc ô Sheet.
   - `replace_health_payment_summary` (khoảng dòng 1884).
6. `~/Project/Slack Bot EPS/src/knowledge_base.py` → `health_mart_summary()`: KB của bot cũ (BigQuery).
7. `_private-docs/apps-script/health-data/*.gs` và rollout `agent-portal/supabase/rollouts/2026-12-06-health-raw-data-switch-source.sql`: nguồn sync mới.

- [ ] **Step 1: Đọc nguồn 1–7. Ghi nháp các ý sẽ vào `domains/health.md`.**

- [ ] **Step 2: Viết `kb/domains/health.md` theo mẫu**

```markdown
# Health

> Nguồn đã đọc: <liệt kê file>. Kiểm với DB ngày <YYYY-MM-DD>.

## Một dòng là gì
## Data đến từ đâu (và trễ bao lâu)
## Bảng và cột chính
## Join
## Bẫy hay gặp
## Câu hỏi hay gặp → metric
```

Bắt buộc có các ý sau (đã biết từ nguồn, phải kiểm lại bằng DB):
- `health_mart`: một dòng = một dòng statement của một member trong một `report_month`. Một member xuất hiện lại mỗi tháng.
- Policy = `primary_member_id` duy nhất trên cả kỳ. **Không cộng số policy theo tháng.**
- Dòng hợp lệ: có `report_month`, có member id, tháng effective (`broker_effective_date`) ≤ tháng report. Trong cùng (tháng report, member), chọn effective mới nhất; hoà thì chọn `carriers_messer_paid` lớn hơn.
- Paid = `paid_to_date` có giá trị. Unpaid policy = member **không tháng nào** được trả trong kỳ hỏi.
- 4 loại tiền tách riêng:
  - agent = `agent_received`
  - EPS = `carriers_messer_paid − agent_received`
  - EPS override = `eps_override_received`
  - EPS split = `eps_split`
- Mọi rate chia cho `carriers_messer_paid`.
- Active = report month mới nhất **có data**, không phải tháng lịch hiện tại.
- Tên agent viết hoa đủ họ tên (ví dụ `NAM NGUYEN`), nên so bằng `upper()` / `ilike`.
- `deal_stage`: liệt kê giá trị thật lấy từ `kb/schema/health_mart.md`.
- Tiền âm, nếu có: ghi số dòng âm và ý nghĩa đang đoán (chargeback?). Đánh dấu ⏳ để hỏi Bảo ở Task 9.

- [ ] **Step 3: Viết mục Health trong `kb/metrics.md`**

Chuẩn số (trích nguyên văn `health-aggregate.ts`):

```ts
function buildEligibleRows(rows) {               // 1 dòng / (report_month, member)
  for (const row of rows) {
    const report = monthKey(row.report_month);
    const effective = monthKey(row.broker_effective_date);
    const memberId = cleanText(row.primary_member_id).toUpperCase();
    if (!report || !effective || !memberId) continue;
    if (effective.localeCompare(report) > 0) continue;
    const key = `${report}${memberId}`;           // giữ dòng có effective mới nhất,
    ...                                           // hoà thì carriers_messer_paid lớn hơn
  }
}
function policyBuckets(rows) {                    // policy = trim(primary_member_id)
  cur.paid = cur.paid || isPaid(row);             // isPaid: paid_to_date có giá trị
  cur.clients = Math.max(cur.clients, row.num_client ?? 0);
}
// sum_eps_commission: Σ(carriers_messer_paid − agent_received); null → 0
// active_*: chỉ dòng của report month lớn nhất trong tập
// unpaid_policy_count = policy_count − paid_policy_count (paid theo member, không lọc dòng)
```

SQL chuẩn (cột ngày là kiểu `date`). Ghi vào `metrics.md` dưới `### health.eligible`:

```sql
with eligible as (
  select distinct on (to_char(report_month, 'YYYY-MM'), upper(btrim(primary_member_id))) *
  from public.health_mart
  where report_month is not null
    and broker_effective_date is not null
    and nullif(btrim(primary_member_id), '') is not null
    and to_char(broker_effective_date, 'YYYY-MM') <= to_char(report_month, 'YYYY-MM')
    -- bộ lọc của câu hỏi đặt ở đây, ví dụ:
    -- and to_char(report_month, 'YYYY-MM') between '2026-01' and '2026-03'
    -- and upper(agent) = 'NAM NGUYEN'
  order by to_char(report_month, 'YYYY-MM'), upper(btrim(primary_member_id)),
           broker_effective_date desc, coalesce(carriers_messer_paid, 0) desc
),
members as (
  select btrim(primary_member_id) as member,
         bool_or(paid_to_date is not null) as paid,
         max(coalesce(num_client, 0)) as clients
  from eligible
  group by 1
)
```

Các mục còn lại, mỗi mục một khối `### health.<metric>` (dùng 2 CTE trên):

| Mục | SQL sau CTE |
|---|---|
| `health.policy_count` | `select count(*) from members` |
| `health.client_count` | `select coalesce(sum(clients), 0) from members` |
| `health.paid_policy_count` | `select count(*) filter (where paid) from members` |
| `health.unpaid_policy_count` | `select count(*) filter (where not paid) from members` |
| `health.active_policy_count` | `select count(distinct btrim(primary_member_id)) from eligible where to_char(report_month, 'YYYY-MM') = (select max(to_char(report_month, 'YYYY-MM')) from eligible)` |
| `health.sum_agent_commission` | `select coalesce(sum(coalesce(agent_received, 0)), 0) from eligible` |
| `health.sum_eps_commission` | `select coalesce(sum(coalesce(carriers_messer_paid, 0) - coalesce(agent_received, 0)), 0) from eligible` |
| `health.sum_eps_override` | `select coalesce(sum(coalesce(eps_override_received, 0)), 0) from eligible` |
| `health.sum_eps_split` | `select coalesce(sum(coalesce(eps_split, 0)), 0) from eligible` |
| `health.sum_carrier_paid` | `select coalesce(sum(coalesce(carriers_messer_paid, 0)), 0) from eligible` |
| `health.agent_commission_rate` | `select 100.0 * sum(coalesce(agent_received, 0)) / nullif(sum(coalesce(carriers_messer_paid, 0)), 0) from eligible` |
| `health.eps_commission_rate` | `select 100.0 * sum(coalesce(carriers_messer_paid, 0) - coalesce(agent_received, 0)) / nullif(sum(coalesce(carriers_messer_paid, 0)), 0) from eligible` |

Mọi mục ghi: `Nguồn: agent-portal/src/lib/ai/health-aggregate.ts` và `Trạng thái: ✅ theo dashboard (Bảo xác nhận dashboard đúng)`. Ngày kiểm điền ở Step 8.

- [ ] **Step 4: Dump data Health để kiểm (scratchpad, có PII, xoá ở Step 9)**

```bash
cd ~/Project/Web/eps-slack-bot
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw "select deal_name, state, carrier, plan_name, primary_member_id, agent, broker_effective_date::text, paid_to_date::text, report_month::text, carriers_messer_paid, agent_received, eps_override_received, eps_split, num_client from public.health_mart" 2>/dev/null \
  | python3 -c 'import sys,json; s=sys.stdin.read(); print(json.dumps(json.loads(s[s.index("{"):])["rows"]))' > "$SCRATCH/health_rows.json"
python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))))' "$SCRATCH/health_rows.json"
rm -rf supabase/.temp
```
Expected: số in ra bằng số dòng `health_mart` trong `kb/schema/health_mart.md`.

- [ ] **Step 5: Chạy SQL chuẩn, ghi kết quả**

Ghép 2 CTE ở Step 3 với một câu `select` trả mọi metric trong một dòng. Đặt tên cột đúng bằng tên metric:

```sql
<CTE eligible + members ở Step 3, không thêm bộ lọc>
select
  (select count(*) from members) as policy_count,
  (select coalesce(sum(clients), 0) from members) as client_count,
  (select count(*) filter (where paid) from members) as paid_policy_count,
  (select count(*) filter (where not paid) from members) as unpaid_policy_count,
  (select count(distinct btrim(primary_member_id)) from eligible
     where to_char(report_month, 'YYYY-MM') = (select max(to_char(report_month, 'YYYY-MM')) from eligible)) as active_policy_count,
  (select coalesce(sum(coalesce(agent_received, 0)), 0) from eligible) as sum_agent_commission,
  (select coalesce(sum(coalesce(carriers_messer_paid, 0) - coalesce(agent_received, 0)), 0) from eligible) as sum_eps_commission,
  (select coalesce(sum(coalesce(eps_override_received, 0)), 0) from eligible) as sum_eps_override,
  (select coalesce(sum(coalesce(eps_split, 0)), 0) from eligible) as sum_eps_split,
  (select coalesce(sum(coalesce(carriers_messer_paid, 0)), 0) from eligible) as sum_carrier_paid,
  (select 100.0 * sum(coalesce(agent_received, 0)) / nullif(sum(coalesce(carriers_messer_paid, 0)), 0) from eligible) as agent_commission_rate,
  (select 100.0 * sum(coalesce(carriers_messer_paid, 0) - coalesce(agent_received, 0)) / nullif(sum(coalesce(carriers_messer_paid, 0)), 0) from eligible) as eps_commission_rate
```

Lưu câu này vào `$SCRATCH/health_metrics.sql`, rồi chạy:

```bash
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw "$(cat "$SCRATCH/health_metrics.sql")" 2>/dev/null \
  | python3 -c 'import sys,json; s=sys.stdin.read(); r=json.loads(s[s.index("{"):])["rows"][0]; print(json.dumps({k: float(v) for k,v in r.items()}))' > "$SCRATCH/health_sql.json"
cat "$SCRATCH/health_sql.json"; rm -rf supabase/.temp
```
Expected: một object JSON gồm 12 số.

- [ ] **Step 6: Viết test tạm trong portal so SQL với hàm dashboard**

`agent-portal/src/lib/ai/__kb_verify__.test.ts`:

```ts
// TẠM (plan 2026-12-06 KB bot): so SQL trong kb/metrics.md với hàm tính của dashboard.
// KHÔNG commit. Xoá sau khi kiểm.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aggregateHealthRows, type HealthMartRow } from "./health-aggregate";

const scratch = process.env.KB_SCRATCH ?? "";
const healthRows: HealthMartRow[] = scratch ? JSON.parse(readFileSync(`${scratch}/health_rows.json`, "utf8")) : [];
const healthSql: Record<string, number> = scratch ? JSON.parse(readFileSync(`${scratch}/health_sql.json`, "utf8")) : {};

describe.skipIf(!scratch)("kb Health metrics = dashboard", () => {
  for (const [metric, expected] of Object.entries(healthSql)) {
    it(metric, () => {
      const got = aggregateHealthRows(healthRows, { metric: metric as never, filters: {} }).total;
      // Tiền: sai số 1 cent; đếm: phải bằng.
      expect(Math.abs(got - expected)).toBeLessThanOrEqual(0.011);
    });
  }
});
```

- [ ] **Step 7: Chạy test kiểm**

```bash
cd ~/Project/Web/agent-portal
KB_SCRATCH="$SCRATCH" npx vitest run src/lib/ai/__kb_verify__.test.ts
```
Expected: PASS cả 12.

Nếu trượt:
- Đếm lệch: so `distinct on` với `buildEligibleRows`. Hay gặp nhất là hoà effective + carrier paid bằng nhau → JS giữ dòng gặp trước. Ghi ca này vào "Bẫy" và nới so sánh tiền lên 0,1%. **Không được** sửa SQL để ra số khác dashboard.
- Tiền lệch: kiểm `null` → 0 ở cả hai bên.

Sửa SQL trong `metrics.md` rồi chạy lại Step 5 và Step 7.

- [ ] **Step 8: Điền ngày kiểm và giá trị lúc kiểm vào từng mục Health trong `metrics.md`**

Ví dụ: `Kiểm: khớp aggregateHealthRows 2026-12-06 (policy_count = 1,234)`. Giá trị lấy từ `health_sql.json`.

- [ ] **Step 9: Dọn data có PII**

```bash
rm -f "$SCRATCH/health_rows.json" "$SCRATCH/health_sql.json" "$SCRATCH/health_metrics.sql"
```
Giữ `__kb_verify__.test.ts` cho Task 5; xoá ở cuối Task 5.

- [ ] **Step 10: Chờ Bảo** (không commit).

---

### Task 5: P&C: domain + metric + kiểm khớp dashboard

**Files:**
- Create: `kb/domains/pc.md`
- Modify: `kb/metrics.md` (thêm mục P&C)
- Modify (tạm), rồi Delete ở Step 8: `agent-portal/src/lib/ai/__kb_verify__.test.ts`
- Scratchpad (xoá ở Step 8): `$SCRATCH/pc_rows.json`, `$SCRATCH/pc_sql.json`

**Interfaces:**
- Consumes: `kb/schema/pc_mart.md`, `pc_raw_data.md`, `pc_entries.md`; mẫu ở Task 3.
- Produces: `### pc.positive`, `### pc.count`, `### pc.active_count`, `### pc.renewal_count`, `### pc.sum_premium`, `### pc.sum_agent_commission`, `### pc.sum_total_commission`, `### pc.sum_eps_commission`, `### pc.unpaid`.

**Nguồn phải đọc:**
1. `agent-portal/src/lib/ai/pc-aggregate.ts`: `premiumOf`, `isActive`, `isUnpaid`, `applyBusinessFilters`, `uniquePolicyCount`, `metricValue`, `estimateAgentCommission`.
2. `agent-portal/src/lib/ai/prompts/pc-query.system.ts`.
3. `agent-portal/src/app/(authed)/sales-dashboard/pc/PcSalesDashboard.tsx`, `agent-portal/src/app/(authed)/dashboard/pc/AgentPcDashboard.tsx`.
4. `agent-portal/supabase/schema.sql` → `refresh_pc_mart()` (khoảng dòng 1550), `parse_pc_date`. Rollout `2026-11-09-pc-line-normalize.sql` (chuẩn hoá Line of Service).
5. `~/Project/Slack Bot EPS/src/knowledge_base.py` → `pc_mart_summary()`.

- [ ] **Step 1: Đọc nguồn.**

- [ ] **Step 2: Viết `kb/domains/pc.md`** theo mẫu domain ở Task 4 Step 2.

Bắt buộc có các ý sau (kiểm lại bằng DB):
- Một dòng = một policy (key `policy_number`). Kiểm có trùng không bằng `count(*)` so với `count(distinct policy_number)`.
- Dashboard chỉ tính dòng premium dương: premium = `coalesce(true_premium, premium)`, kẹp ≥ 0. Premium âm = huỷ / chargeback.
- Commission tính theo `true_premium`:
  - DP: carrier × premium × 0,75
  - TWFG: carrier × premium × 0,80
  - Agent nhận theo tỉ lệ trong cấu hình, có một agent tỉ lệ riêng. EPS giữ phần còn lại.
  - Kiểm lại agency và agent thật trong `kb/schema/pc_mart.md`.
- Active = `expired_date` sau hôm nay. Renewal = `status = 'RENEWAL'`. Unpaid = `paid_producer` trống.
- Ngày mặc định: `effective_date` (tháng `effective_month_year`).
- Tên agent và agency viết hoa (ví dụ agency `DP`, `TWFG`). Phải kiểm lại với DB.

- [ ] **Step 3: Viết mục P&C trong `metrics.md`**

```sql
-- ### pc.positive (mọi metric P&C dùng CTE này)
with base as (
  select *, greatest(coalesce(true_premium, premium, 0), 0) as prem, row_number() over () as rn
  from public.pc_mart
  -- bộ lọc câu hỏi đặt ở đây, ví dụ: where effective_month_year between '2026-01' and '2026-03'
),
pos as (
  select *, coalesce(nullif(btrim(policy_number), ''), '__null_' || rn) as policy_key
  from base where prem > 0
)
```

| Mục | SQL sau CTE |
|---|---|
| `pc.count` | `select count(distinct policy_key) from pos` |
| `pc.active_count` | `select count(distinct policy_key) from pos where expired_date > current_date` |
| `pc.renewal_count` | `select count(distinct policy_key) from pos where upper(btrim(status)) = 'RENEWAL'` |
| `pc.sum_premium` | `select coalesce(sum(prem), 0) from pos` |
| `pc.sum_agent_commission` | `select coalesce(sum(coalesce(agent_commission_amount, 0)), 0) from pos` |
| `pc.sum_total_commission` | `select coalesce(sum(coalesce(total_commission, 0)), 0) from pos` |
| `pc.sum_eps_commission` | `select coalesce(sum(coalesce(eps_commission_amount, 0)), 0) from pos` |
| `pc.unpaid` (bộ lọc) | `… from pos where nullif(btrim(paid_producer), '') is null` |

Vì sao active dùng `expired_date > current_date`: `isActive` so `expired_date` lúc 00:00 UTC với `new Date()`. Policy hết hạn hôm nay đã không còn active sau 00:00 UTC. DB chạy giờ UTC; kiểm bằng `show timezone` và ghi kết quả vào "Bẫy".

- [ ] **Step 4: Dump data P&C (scratchpad)**

```bash
cd ~/Project/Web/eps-slack-bot
supabase db query --linked --project-ref cxdgupxfhvtsitmcmpiw "select agent_name, agency_name, insured_name, type, company, policy_number, premium, true_premium, carrier_commission, agent_commission_amount, total_commission, eps_commission_amount, effective_date::text, expired_date::text, status, paid_producer, state, city from public.pc_mart" 2>/dev/null \
  | python3 -c 'import sys,json; s=sys.stdin.read(); print(json.dumps(json.loads(s[s.index("{"):])["rows"]))' > "$SCRATCH/pc_rows.json"
rm -rf supabase/.temp
```

- [ ] **Step 5: Chạy SQL chuẩn (một dòng, tên cột = tên metric của `aggregatePcRows`)**

```sql
<CTE base + pos ở Step 3, không lọc>
select
  (select count(distinct policy_key) from pos) as count,
  (select count(distinct policy_key) from pos where expired_date > current_date) as active_count,
  (select count(distinct policy_key) from pos where upper(btrim(status)) = 'RENEWAL') as renewal_count,
  (select coalesce(sum(prem), 0) from pos) as sum_premium,
  (select coalesce(sum(coalesce(agent_commission_amount, 0)), 0) from pos) as sum_agent_commission,
  (select coalesce(sum(coalesce(total_commission, 0)), 0) from pos) as sum_total_commission,
  (select coalesce(sum(coalesce(eps_commission_amount, 0)), 0) from pos) as sum_eps_commission
```
Chạy y như Task 4 Step 5, ghi ra `$SCRATCH/pc_sql.json`.

- [ ] **Step 6: Thêm khối P&C vào test tạm**

Nối vào cuối `agent-portal/src/lib/ai/__kb_verify__.test.ts`:

```ts
import { aggregatePcRows, type PcMartRow } from "./pc-aggregate";

const pcRows: PcMartRow[] = scratch ? JSON.parse(readFileSync(`${scratch}/pc_rows.json`, "utf8")) : [];
const pcSql: Record<string, number> = scratch ? JSON.parse(readFileSync(`${scratch}/pc_sql.json`, "utf8")) : {};

describe.skipIf(!scratch)("kb P&C metrics = dashboard", () => {
  for (const [metric, expected] of Object.entries(pcSql)) {
    it(metric, () => {
      const got = aggregatePcRows(pcRows, { metric: metric as never, filters: {} }).total;
      expect(Math.abs(got - expected)).toBeLessThanOrEqual(0.011);
    });
  }
});
```
Chuyển dòng `import` mới lên đầu file, cạnh các import cũ.

Run: `cd ~/Project/Web/agent-portal && KB_SCRATCH="$SCRATCH" npx vitest run src/lib/ai/__kb_verify__.test.ts`
Expected: PASS 7 test P&C. 12 test Health chỉ chạy được khi còn file Health; Task 4 đã xoá nên bỏ qua (nếu cần, dump lại).

Trượt thì xử lý như Task 4 Step 7. Riêng P&C, lưu ý `isActive`: chạy test gần nửa đêm UTC có thể lệch đúng các policy hết hạn hôm đó.

- [ ] **Step 7: Điền ngày kiểm + giá trị vào mục P&C trong `metrics.md`.**

- [ ] **Step 8: Dọn**

```bash
rm -f "$SCRATCH/pc_rows.json" "$SCRATCH/pc_sql.json"
rm -f ~/Project/Web/agent-portal/src/lib/ai/__kb_verify__.test.ts
cd ~/Project/Web/agent-portal && git status --short src/lib/ai
```
Expected: lệnh cuối không in gì.

- [ ] **Step 9: Chờ Bảo** (không commit).

---

### Task 6: Enrollment

**Files:**
- Create: `kb/domains/enrollment.md`
- Modify: `kb/metrics.md` (mục `enrollment.*`)
- Create: `kb/queries/enrollment-*.md` (≥ 3)

**Nguồn phải đọc:**
- `agent-portal/src/lib/enrollment/scope.ts`, `access.ts`, `carrier-family.ts`, và các file khác trong `src/lib/enrollment/`
- Trang Overview dashboard của Enrollment: tìm bằng `grep -rln "Reached Enrolled" agent-portal/src`
- `agent-portal/AGENTS.md`
- Bảng `enrollment_option_sets` / `enrollment_options`, các bảng con `enrollment_stage_cycles`, `enrollment_stage_history`, `enrollment_activity`, `enrollment_comments`, `enrollment_attachments`
- `table_column` scope enrollment (cột tự thêm, giá trị nằm trong `custom_values`)
- Các file `kb/schema/enrollment_*.md`

**Bắt buộc có:**
- 4 chương trình: `aca`, `medicare`, `medicaid`, `other_service` (mã hiển thị `OTH-*`), và `display_number`.
- Danh sách stage thật mỗi chương trình (lấy từ DB).
- Đã enroll = stage số ≥ 6. Terminated không tự tính. Medicaid tính mốc Approved. Kiểm lại trong code Overview, ghi file:dòng.
- Payment Status (option set `payment_status`): Auto pay, $0, Selfpay, Need make manually, Need auto pay. Ý nghĩa từng giá trị để ⏳ chờ Bảo duyệt.
- Carrier gộp về hãng gốc theo `carrier-family.ts`.
- Archived (`archived_at`) không tính, trừ khi câu hỏi nói rõ.
- Cột tự thêm (`custom_values`) là PII: chỉ đếm, không đọc giá trị.
- Join với người: agent / CS / assistant qua `portal_account`, `agent_members`.

**Metric tối thiểu** (mỗi mục có SQL + trạng thái):
- `enrollment.count_by_stage`
- `enrollment.enrolled` (✅ nếu khớp code Overview)
- `enrollment.new_in_period` (theo `created_at`)
- `enrollment.time_in_stage` (từ `enrollment_stage_cycles`)
- `enrollment.by_payment_status`

**Kiểm:** mỗi metric chạy SQL một lần (chỉ đọc) và so với số trên trang Overview hoặc Enrollment list. Bảo mở portal đọc số giúp nếu cần. Ghi giá trị lúc kiểm.

- [ ] **Step 1: Đọc nguồn**
- [ ] **Step 2: Viết `domains/enrollment.md`** (mẫu domain, Task 4 Step 2)
- [ ] **Step 3: Viết các mục `enrollment.*` trong `metrics.md`**, chạy từng SQL bằng `supabase db query` (chỉ đọc), ghi giá trị
- [ ] **Step 4: Viết ≥ 3 file `kb/queries/enrollment-*.md`** theo mẫu Task 3 Step 3. Ví dụ: "bao nhiêu hồ sơ ACA đang ở từng stage", "tháng này enroll được bao nhiêu Medicare", "hồ sơ nào kẹt ở stage X quá 7 ngày (chỉ đếm)"
- [ ] **Step 5: Chờ Bảo**

---

### Task 7: Tasks + Leads

**Files:**
- Create: `kb/domains/tasks.md`, `kb/domains/leads.md`
- Modify: `kb/metrics.md` (`tasks.*`, `leads.*`)
- Create: `kb/queries/tasks-*.md`, `kb/queries/leads-*.md` (≥ 2 mỗi mảng)

**Nguồn:**
- `agent-portal/src/lib/tasks/` (`access.ts`, `membership.ts`, SLA, overdue). Hàm SQL `tasks_visible_to_worker`, `search_visible_task_content` trong `supabase/schema.sql`.
- Bảng `task_sla_rules`, `task_overdue_events`, `task_stage_cycles`, `task_assignment_cycles`, `task_categories`.
- `agent-portal/src/lib/leads/` (`access.ts` …), bảng `lead_statuses`, `lead_assignment_history`, `lead_events`, `lead_interactions`.
- File `kb/schema/` tương ứng.

**Bắt buộc có:**
- Tasks:
  - Stage thật, quá hạn được tính thế nào (`overdue_at`, cron, reopen reason), soft-delete.
  - Ai là responsible / assignee / participant.
  - Billing time (`billing_seconds`).
- Leads:
  - Trạng thái thật.
  - Lịch sử phân công.
  - Lead type.
  - `full_name` / `phone` / `email` là PII.

**Metric tối thiểu:**
- `tasks.open_by_stage`
- `tasks.overdue_now`
- `tasks.overdue_events_in_period`
- `tasks.avg_resolution_time`
- `leads.count_by_status`
- `leads.new_in_period`
- `leads.assigned_by_person`

**Kiểm:** chạy từng SQL (chỉ đọc), so với số trên Task Board / trang Leads nếu có.

- [ ] **Step 1: Đọc nguồn**
- [ ] **Step 2: Viết 2 file domain**
- [ ] **Step 3: Viết metric + chạy SQL, ghi giá trị**
- [ ] **Step 4: Viết ≥ 4 file `queries/`**
- [ ] **Step 5: Chờ Bảo**

---

### Task 8: Providers, Licensing, Time-off, People, Sync

**Files:**
- Create: `kb/domains/providers.md`, `licensing.md`, `time-off.md`, `people.md`, `sync.md`
- Modify: `kb/metrics.md` (`people.*`, `sync.*`, và metric của 3 mảng còn lại nếu có câu hay hỏi)

**Nguồn:**

| Mảng | Đọc |
|---|---|
| providers | `src/lib/provider-finder/`, `src/lib/providers/`. Bảng `provider_directory`, `provider_address`, `provider_comments`. Backlog / Verified (cột `pending`). |
| licensing | `src/lib/health-licensing/`. Bảng `licensing_appointments`, `licensing_appointment_agents`, `licensing_events`. Trang `/health/licensing`. |
| time-off | `src/lib/time-off/`. Bảng `time_off_*`. |
| people | `src/lib/people/`, `src/lib/rbac/`, `src/lib/agent-name.ts`. Bảng `portal_account`, `positions`, `roles`, `user_roles`, `role_permissions`, `permissions`, `agent_members`, `slack_bot_users`. |
| sync | `src/lib/sheets.ts`, `supabase/schema.sql` (`refresh_health_mart`, `refresh_pc_mart`, `parse_*`). Bảng `sheet_sync_runs`. `_private-docs/apps-script/{original,health-data}/*.gs`. Rollout `2026-12-06-health-raw-data-switch-source.sql`. |

**Bắt buộc có:**
- people:
  - Mỗi account đúng 1 role.
  - Role tên `Admin` khác `Restricted Admin`.
  - Agent ↔ assistant qua `agent_members` (`is_assistant`).
  - Manager qua `manager_id`.
  - Position.
  - Một người có thể có 2 email (ví dụ <một agent> có 2 account Agent cùng tên). Khi gộp theo tên phải cẩn thận.
  - Tên agent trong mart (viết hoa) khớp `portal_account` thế nào (xem `agent-name.ts`).
- sync:
  - Lịch chạy.
  - Bảng nào được làm mới.
  - Trễ bao lâu.
  - Đọc `sheet_sync_runs` để biết lần sync cuối và lỗi.
  - Nguồn Health đổi ngày 2026-12-06.

**Metric tối thiểu:**
- `people.active_by_role`
- `people.agents_and_assistants`
- `sync.last_success_by_source`
- `providers.count_by_status`
- `licensing.active_by_state`
- `time_off.pending_requests`

- [ ] **Step 1: Đọc nguồn**
- [ ] **Step 2: Viết 5 file domain**
- [ ] **Step 3: Viết metric + chạy SQL, ghi giá trị**
- [ ] **Step 4: Chờ Bảo**

---

### Task 9: Khái niệm chờ Bảo chốt (unpaid, pending, chargeback, "còn bảo hiểm")

**Files:**
- Modify: `kb/metrics.md` (mục `concepts.*`, tất cả ⏳)
- Create: `kb/queries/health-unpaid-pending-chargeback-still-insured.md` (câu hỏi gốc ngày 06/12)
- Create: `$SCRATCH/concepts-review.md`. Đây là bản tóm tắt để gửi Bảo, không vào repo.

**Bối cảnh:** câu hỏi gốc trên Slack ngày 06/12 là "các member unpaid/pending/chargeback mà vẫn còn bảo hiểm, so các tháng, để Hà đối chiếu với carrier". Bot cũ từ chối. Chưa có định nghĩa chung cho 4 khái niệm này giữa Health và Enrollment.

- [ ] **Step 1: Soi data để biết mỗi khái niệm có thể nằm ở đâu** (chỉ đọc, chỉ đếm, không lấy tên)

```sql
-- Health: tiền âm (chargeback?) theo tháng
select to_char(report_month, 'YYYY-MM') as m,
       count(*) filter (where carriers_messer_paid < 0) as carrier_neg,
       count(*) filter (where agent_received < 0) as agent_neg,
       round(sum(carriers_messer_paid) filter (where carriers_messer_paid < 0)::numeric, 2) as carrier_neg_sum
from public.health_mart group by 1 order by 1;

-- Health: deal_stage và paid theo tháng mới nhất
select deal_stage, count(*) as rows, count(*) filter (where paid_to_date is null) as unpaid_rows
from public.health_mart
where report_month = (select max(report_month) from public.health_mart)
group by 1 order by 2 desc;

-- Enrollment: payment status theo chương trình
select r.program, o.label as payment_status, count(*)
from public.enrollment_records r
left join public.enrollment_options o on o.id = r.payment_status_id
where r.archived_at is null
group by 1, 2 order by 1, 3 desc;
```
Thêm câu soi nếu `domains/health.md` hoặc `domains/enrollment.md` chỉ ra cột khác, ví dụ `health_payment_summary`, `paid_to_date_raw`, stage Terminated.

- [ ] **Step 2: Mỗi khái niệm viết 2–3 cách hiểu, mỗi cách có SQL + số đếm thật**

| Khái niệm | Cách hiểu cần đưa ra (ít nhất) |
|---|---|
| unpaid | (a) Health dashboard: member không tháng nào có `paid_to_date` trong kỳ. (b) Member có tháng mới nhất chưa paid. (c) Enrollment payment status "Need make manually" / "Need auto pay". |
| pending | (a) Enrollment ở stage chưa xong (liệt kê stage). (b) Health dòng có `paid_to_date_raw` mang chữ pending (kiểm). (c) Theo `deal_stage`. |
| chargeback | (a) Health: dòng tiền âm (`carriers_messer_paid < 0` hoặc `agent_received < 0`). (b) P&C: premium âm. |
| còn bảo hiểm | (a) Member có trong report month mới nhất. (b) `deal_stage` không phải Terminated. (c) Enrollment chưa Terminated. |

Ghi vào `metrics.md` dưới `### concepts.unpaid`, `### concepts.pending`, `### concepts.chargeback`, `### concepts.still_insured`, trạng thái `⏳ chưa duyệt`. Ghi rõ cách bot đang dùng mặc định: cách (a) của mỗi mục.

- [ ] **Step 3: Viết `kb/queries/health-unpaid-pending-chargeback-still-insured.md`**

Câu SQL ra **danh sách** (sẽ đi `export_sheet`) theo cách hiểu mặc định, so 2 tháng gần nhất. Ghi số dòng lúc kiểm, không ghi tên.

- [ ] **Step 4: Viết `$SCRATCH/concepts-review.md` cho Bảo**

Mỗi khái niệm: các cách hiểu + số đếm. Hỏi "chọn cách nào, hay định nghĩa khác?". Gửi nội dung này trong chat cho Bảo.

- [ ] **Step 5: Chờ Bảo chốt.** Đổi ⏳ → `✅ Bảo duyệt YYYY-MM-DD` cho mục được chốt, sửa SQL theo lời Bảo.

---

### Task 10: Soát toàn bộ KB + bàn giao

**Files:** toàn bộ `kb/`.

- [ ] **Step 1: Soát PII lần cuối**

```bash
cd ~/Project/Web/eps-slack-bot
grep -rnE "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}" kb | head
grep -rnE "\(?[0-9]{3}\)?[-. ][0-9]{3}[-. ][0-9]{4}" kb | head
grep -rnEi "member_id *= *'[^']+'|deal_name *(=|ilike) *'[^%']+'" kb | head
```
Expected: không có dòng nào. Riêng `noreply`/ví dụ email giả thì được.

- [ ] **Step 2: Soát nhất quán**
- Mọi `### <mảng>.<metric>` được nhắc trong `domains/` và `queries/` đều có thật trong `metrics.md`: `grep -o "### [a-z_]*\.[a-z_]*" kb/metrics.md | sort -u` so với các chỗ nhắc.
- Mỗi `domains/*.md` có đủ 6 mục của mẫu.
- Mỗi mục metric có `Nguồn`, `Trạng thái`, `Kiểm`.

- [ ] **Step 3: Đo kích thước** (để plan 1b-2 biết đóng gói thế nào)

Run: `du -sh kb && find kb -name "*.md" | wc -l && wc -c kb/metrics.md kb/domains/*.md | tail -1`
Ghi kết quả vào báo cáo.

- [ ] **Step 4: Báo Bảo**
- Số bảng, số metric ✅/⏳, số câu mẫu.
- Những gì còn ⏳.
- Kích thước KB.
- Đề nghị bước tiếp: viết plan 1b-2 (R1 + tool `kb_read`/`describe_tables`/`query_database`/`profile_column` + đóng gói `kb/` vào function Vercel bằng `includeFiles`).

Commit `kb/` + `scripts/kb*` + `vitest.config.ts` + `package.json` **chỉ khi Bảo bảo**. Lúc đó thêm dòng `Co-Authored-By` theo luật repo.

---

## Self-review (đã chạy khi viết plan)

- **Spec §5.10a:**
  - Lớp 1 → Task 1–2.
  - Lớp 2 → Task 4–8.
  - Lớp 3 → Task 4–9.
  - Lớp 4 → Task 4–9.
  - `README` → Task 3.
  - Kiểm khớp dashboard → Task 4–5.
  - PII không vào KB → Global + Task 2 Step 6 + Task 10 Step 1.
- **Để cho plan sau:**
  - Cron so `_snapshot.json`, tool `kb_read`, đóng gói Vercel → 1b-2 (cần R1 để role reader đọc được `information_schema` của mọi bảng).
  - Eval `cases.yaml` → 1b-3. Các file `queries/` ở đây là đầu vào cho eval.
- **Tên dùng xuyên task:**
  - `runSql`, `closeDb`, `statsSql`, `topValuesSql`, `pickValueColumns`, `renderTableMarkdown`, `snapshotJson`, `isPiiColumn`, `isFreeText`, `columnKind`, `SKIP_TABLE`, `MAX_LISTED_VALUES` — khớp giữa Task 1 và Task 2.
  - Anchor metric `### <mảng>.<metric>` dùng thống nhất.
