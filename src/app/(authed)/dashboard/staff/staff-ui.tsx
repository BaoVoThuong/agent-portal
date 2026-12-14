"use client";

// Mảnh UI dùng chung của Staff Performance: định dạng số, thẻ số, khung nhận xét, bảng.
import { useMemo, useState, type ReactNode } from "react";
import type { TaskStatus } from "@/lib/tasks/types";
import type { EnrollmentProgram } from "@/lib/enrollment/types";
import { periodEnd, type Grain, type Insight, type PersonStock, type StockColumn } from "@/lib/staff-performance/cohort";
import type { StaffSnapshot } from "@/lib/staff-performance/types";
import { formatDay, formatWeekday } from "@/lib/staff-performance/dates";
import { CARD_CLASS } from "../../_dashboard-shared/PcOverviewScoreCards";

/** Khoá người trong bộ lọc cho "chưa có ai" (task chưa giao, enrollment chưa có Responsible Enroll). */
export const NOBODY = "none";

export type StaffTabProps = {
  snapshot: StaffSnapshot;
  staff: string | null;
  selectStaff: (key: string | null) => void;
  nameOf: (key: string) => string;
  /** "Nov 19 – Nov 30" — khoảng liền trước để so; null khi All time. */
  previousLabel: string | null;
  /** Kẹt = nằm ở một stage quá số ngày này. */
  stuckDays: number;
};

export const TASK_STAGE_LABELS: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "To do",
  in_progress: "In progress",
  waiting: "Waiting",
  billing: "Billing",
  done: "Done",
  cancel: "Cancelled",
};

export const PROGRAM_LABELS: Record<EnrollmentProgram, string> = {
  aca: "ACA",
  medicare: "Medicare",
  medicaid: "Medicaid",
  other_service: "Other Service",
};

// Màu từ bảng đã kiểm của dataviz (cùng bộ với PcOverviewScoreCards).
export const COLORS = {
  green: "#1baf7a",
  blue: "#2a78d6",
  orange: "#eb6834",
  red: "#d03b3b",
  gray: "#cbd5e1",
  violet: "#6250d6",
};

export const TEXT = {
  green: "#0a7a52",
  blue: "#256abf",
  orange: "#b8491b",
  red: "#c23333",
  violet: "#5a48c9",
  slate: "#0f172a",
};

const intFormatter = new Intl.NumberFormat("en-US");

export function formatInt(value: number | null | undefined): string {
  return value === null || value === undefined ? "–" : intFormatter.format(Math.round(value));
}

/** 0.873 → "87%"; 0.003 → "<1%"; null → "–". */
export function formatPct(value: number | null | undefined): string {
  if (value && value > 0 && value < 0.005) return "<1%";
  return value === null || value === undefined || !Number.isFinite(value) ? "–" : `${Math.round(value * 100)}%`;
}

/** Số ngày → "5 h", "2.4 d", "12 d". */
export function formatDays(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (value < 1) return `${Math.max(1, Math.round(value * 24))} h`;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} d`;
}

export function Section({ title, note, toolbar, children }: { title: string; note?: ReactNode; toolbar?: ReactNode; children: ReactNode }) {
  return (
    <section className="pc-section">
      {toolbar ? (
        <div className="pc-section-head">
          <h2>{title}</h2>
          <div className="pc-section-toolbar">{toolbar}</div>
        </div>
      ) : (
        <h2>{title}</h2>
      )}
      {note ? <p className="pc-section-note">{note}</p> : null}
      {children}
    </section>
  );
}

const GRAINS: Array<{ value: Grain; label: string }> = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

/** Nhóm nút chọn một (kiểu nút Task / Enrollment). */
export function ChoiceSwitch<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div className="inline-flex h-8 overflow-hidden rounded-lg border border-slate-300 bg-white p-0.5 shadow-sm">
      {options.map((item) => (
        <button
          key={item.value}
          type="button"
          aria-pressed={value === item.value}
          onClick={() => onChange(item.value)}
          className={`inline-flex min-w-[56px] items-center justify-center whitespace-nowrap rounded-md px-2.5 text-sm font-semibold transition ${
            value === item.value ? "bg-[#1f5b96] text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** Nút chọn gom theo ngày / tuần / tháng. */
export function GrainSwitch({ grain, onChange }: { grain: Grain; onChange: (grain: Grain) => void }) {
  return <ChoiceSwitch value={grain} options={GRAINS} onChange={onChange} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-200 px-4 py-10 text-center text-sm text-slate-500">{children}</div>;
}

const TONE_DOT: Record<Insight["tone"], string> = { good: COLORS.green, bad: COLORS.red, neutral: "#94a3b8" };

/** Vài câu nhận xét tự động ở đầu tab. */
export function InsightsCard({ title, insights }: { title: string; insights: Insight[] }) {
  if (insights.length === 0) return null;
  return (
    <section className={`${CARD_CLASS} px-5 py-4`}>
      <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
      <ul className="mt-2 grid gap-1.5 text-sm leading-6 text-slate-700">
        {insights.map((insight) => (
          <li key={insight.text} className="flex gap-2.5">
            <i className="mt-[9px] inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: TONE_DOT[insight.tone] }} aria-hidden />
            <span>{insight.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Thẻ số: tên, số lớn, câu giải thích ngay cạnh, và một dòng phụ. */
export function StatCard({ label, value, color, note, detail }: { label: string; value: string; color: string; note?: ReactNode; detail?: ReactNode }) {
  return (
    <article className={`${CARD_CLASS} flex flex-col px-[18px] py-4 max-md:p-3`}>
      <div className="text-[13px] font-semibold text-slate-600">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="text-[34px] font-bold leading-[1.1] max-md:text-2xl" style={{ color }}>
          {value}
        </span>
        {note ? <span className="text-sm text-slate-500">{note}</span> : null}
      </div>
      {detail ? <div className="mt-2 text-xs leading-5 text-slate-500">{detail}</div> : null}
    </article>
  );
}

/** "▲ 12 vs Nov 19–30 (40)" — tăng là xanh. */
export function Change({ now, before, label }: { now: number; before: number | null; label: string | null }) {
  if (before === null || label === null) return null;
  const diff = now - before;
  if (diff === 0) return <span>Same as {label}</span>;
  return (
    <span>
      <b className="font-semibold" style={{ color: diff > 0 ? TEXT.green : TEXT.red }}>
        {diff > 0 ? "▲" : "▼"} {formatInt(Math.abs(diff))}
      </b>{" "}
      vs {label} ({formatInt(before)})
    </span>
  );
}

export function Alert({ value }: { value: number }) {
  return value > 0 ? <span className="font-semibold text-[#c23333]">{formatInt(value)}</span> : <span className="text-slate-400">0</span>;
}

export function Legend({ items }: { items: Array<{ label: string; color: string }> }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <i className="inline-block size-2.5 rounded-sm" style={{ backgroundColor: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

/** Thanh 100% chia đoạn theo kết quả (đã xong / đang làm / mất). */
export function OutcomeBar({ parts }: { parts: Array<{ value: number; color: string; label: string }> }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (total === 0) return <div className="h-2 rounded-full bg-slate-100" />;
  return (
    <div className="flex h-2 min-w-[100px] gap-[2px] overflow-hidden rounded-full">
      {parts
        .filter((part) => part.value > 0)
        .map((part) => (
          <div
            key={part.label}
            className="h-full first:rounded-l-full last:rounded-r-full"
            style={{ width: `${(part.value / total) * 100}%`, backgroundColor: part.color }}
            title={`${part.label}: ${formatInt(part.value)} (${formatPct(part.value / total)})`}
          />
        ))}
    </div>
  );
}

export function daysText(days: number): string {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

export type Column<Row> = {
  key: string;
  label: string;
  /** Câu giải thích khi rê chuột lên tên cột. */
  hint?: string;
  render: (row: Row) => ReactNode;
  /** Có thì cột sắp xếp được. */
  sort?: (row: Row) => number | string | null;
  left?: boolean;
};

const TH = "sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-600 whitespace-nowrap";
const TD = "border-b border-slate-100 px-3 py-2.5 tabular-nums text-slate-700 whitespace-nowrap";

/** Bảng sắp xếp được; dòng tổng cố định ở đầu, dòng đang chọn tô xanh. */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  total,
  initialSort,
  selectedKey,
  onRowClick,
  maxHeight = 560,
}: {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  total?: Row;
  initialSort: string;
  selectedKey?: string | null;
  onRowClick?: (row: Row) => void;
  /** "none" = hiện hết, không cuộn bên trong. */
  maxHeight?: number | "none";
}) {
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: initialSort, desc: true });
  const sorted = useMemo(() => {
    const column = columns.find((item) => item.key === sort.key);
    if (!column?.sort) return rows;
    const value = column.sort;
    return [...rows].sort((a, b) => {
      const left = value(a);
      const right = value(b);
      if (left === right) return 0;
      if (left === null) return 1;
      if (right === null) return -1;
      const order = typeof left === "string" && typeof right === "string" ? left.localeCompare(right) : (left as number) - (right as number);
      return sort.desc ? -order : order;
    });
  }, [columns, rows, sort]);

  return (
    <div className="overflow-auto rounded-lg border border-slate-200" style={{ maxHeight }}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} className={`${TH} ${column.left ? "text-left" : "text-right"}`} title={column.hint}>
                {column.sort ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                    onClick={() => setSort((current) => ({ key: column.key, desc: current.key === column.key ? !current.desc : true }))}
                  >
                    {column.label}
                    <span className={sort.key === column.key ? "text-slate-900" : "text-slate-300"} aria-hidden>
                      {sort.key === column.key && !sort.desc ? "↑" : "↓"}
                    </span>
                  </button>
                ) : (
                  column.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {total ? (
            <tr className="bg-slate-50 font-semibold">
              {columns.map((column) => (
                <td key={column.key} className={`${TD} text-slate-900 ${column.left ? "text-left" : "text-right"}`}>
                  {column.render(total)}
                </td>
              ))}
            </tr>
          ) : null}
          {sorted.map((row) => {
            const key = rowKey(row);
            return (
              <tr
                key={key}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`${onRowClick ? "cursor-pointer hover:bg-slate-50" : ""} ${selectedKey === key ? "!bg-[#eaf2fc]" : ""}`}
              >
                {columns.map((column) => (
                  <td key={column.key} className={`${TD} ${column.left ? "text-left" : "text-right"}`}>
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export type StageColumn = { key: number; label: string; group?: string };

/** Ô càng đậm khi stage chiếm phần càng lớn của cột (một tông xanh, nhạt → đậm). */
function heat(share: number): { backgroundColor?: string; color?: string } {
  if (share <= 0) return {};
  const alpha = 0.08 + 0.8 * Math.sqrt(Math.min(1, share));
  return { backgroundColor: `rgba(42, 120, 214, ${alpha.toFixed(2)})`, color: alpha > 0.55 ? "#fff" : TEXT.slate };
}

const monthHeader = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** Tiêu đề cột: ngày chụp; tuần ghi ngày cuối tuần (Chủ nhật); tháng ghi tên tháng. */
function columnHeader(column: StockColumn, grain: Grain, today: string): { top: string; sub: string } {
  const running = column.asOf === today && periodEnd(column.start, grain) > today;
  if (grain === "month") return { top: monthHeader.format(new Date(`${column.start}T00:00:00Z`)), sub: running ? "so far" : "month end" };
  if (grain === "week") return { top: formatDay(periodEnd(column.start, "week")), sub: running ? "so far" : "week end" };
  return { top: column.asOf === today ? "Today" : formatDay(column.asOf), sub: formatWeekday(column.asOf) };
}

function ChangeText({ value, light }: { value: number | undefined; light: boolean }) {
  if (!value) return <div className="h-4" />;
  return <div className={`text-[11px] font-semibold leading-4 ${light ? "text-white/85" : value > 0 ? "text-[#0a7a52]" : "text-[#c23333]"}`}>{value > 0 ? `+${value}` : `−${-value}`}</div>;
}

/**
 * Bảng "đang ở stage nào": hàng là stage (theo thứ tự quy trình, gom theo chương trình),
 * mỗi cột chụp lúc cuối ngày / tuần / tháng — mới nhất bên trái. Ô = số đang nằm ở stage
 * đó lúc chụp, số nhỏ bên dưới = thay đổi so với cột bên phải (lần chụp trước).
 */
export function StageStockTable({ stages, columns, grain, today }: { stages: StageColumn[]; columns: StockColumn[]; grain: Grain; today: string }) {
  const used = new Set(columns.flatMap((column) => [...column.counts.keys(), ...column.change.keys()]));
  const shown = stages.filter((stage) => used.has(stage.key));
  const showGroups = new Set(shown.map((stage) => stage.group ?? "")).size > 1;

  const nameCell = "sticky left-0 z-[6] w-[210px] min-w-[210px] max-w-[210px] truncate border-b border-r border-slate-200 bg-white px-3 py-1.5 text-left text-slate-700";
  const head = "border-b border-slate-200 bg-slate-50 px-1.5 py-2 text-xs font-semibold text-slate-600";
  const cell = "min-w-[60px] border-b border-r border-white px-1.5 pb-1 pt-1.5 text-center tabular-nums leading-5";
  const rows: ReactNode[] = [];
  let group: string | null = null;
  for (const stage of shown) {
    if (showGroups && stage.group !== group) {
      group = stage.group ?? "";
      rows.push(
        <tr key={`group-${group}`}>
          <td className={`${nameCell} !bg-slate-100 font-semibold text-slate-900`}>{group}</td>
          <td colSpan={columns.length} className="border-b border-slate-200 bg-slate-100" />
        </tr>,
      );
    }
    rows.push(
      <tr key={stage.key}>
        <td className={nameCell} title={stage.label}>
          {stage.label}
        </td>
        {columns.map((column) => {
          const value = column.counts.get(stage.key) ?? 0;
          const style = heat(column.total ? value / column.total : 0);
          return (
            <td
              key={column.start}
              className={cell}
              style={style}
              title={value ? `${stage.label}: ${formatInt(value)} of ${formatInt(column.total)} (${formatPct(value / column.total)})` : undefined}
            >
              {value ? formatInt(value) : <span className="text-slate-300">0</span>}
              <ChangeText value={column.change.get(stage.key)} light={Boolean(style.color === "#fff")} />
            </td>
          );
        })}
      </tr>,
    );
  }

  return (
    <div className="max-h-[640px] overflow-auto rounded-lg border border-slate-200">
      <table className="border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-10">
          <tr>
            <th className={`${head} sticky left-0 z-[11] w-[210px] min-w-[210px] border-r text-left`}>Stage</th>
            {columns.map((column) => {
              const label = columnHeader(column, grain, today);
              return (
                <th key={column.start} className={`${head} min-w-[60px] whitespace-nowrap text-center leading-4`} title={`As of the end of ${formatDay(column.asOf, true)}`}>
                  {label.top}
                  <div className="font-normal text-slate-400">{label.sub}</div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          <tr className="font-semibold">
            <td className={`${nameCell} !bg-slate-50 text-slate-900`}>All stages</td>
            {columns.map((column) => (
              <td key={column.start} className={`${cell} bg-slate-50 text-slate-900`}>
                {formatInt(column.total)}
                <ChangeText value={column.totalChange} light={false} />
              </td>
            ))}
          </tr>
          {rows}
        </tbody>
      </table>
    </div>
  );
}

export const COMPARE_DAYS = [1, 3, 7, 30] as const;

/** Chọn so với mấy ngày trước. */
export function CompareSwitch({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-slate-500">Compare with</span>
      <ChoiceSwitch
        value={String(days)}
        onChange={(value) => onChange(Number(value))}
        options={COMPARE_DAYS.map((value) => ({ value: String(value), label: value === 1 ? "1 day ago" : `${value} days ago` }))}
      />
    </div>
  );
}

/**
 * Bảng theo người: hàng là người, cột là stage. Ô = số đang ở stage đó lúc cuối hôm nay,
 * số nhỏ bên dưới = thay đổi so với lúc cuối ngày so sánh. Hàng đầu là cả nhóm (mỗi món tính một lần).
 */
export function PersonStageTable({
  stages,
  rows,
  all,
  nameOf,
  compareLabel,
  selectedKey,
  onRowClick,
}: {
  stages: StageColumn[];
  rows: PersonStock[];
  all: PersonStock;
  nameOf: (key: string) => string;
  compareLabel: string;
  selectedKey: string | null;
  onRowClick: (key: string) => void;
}) {
  const used = new Set([...all.now.keys(), ...all.before.keys()]);
  const shown = stages.filter((stage) => used.has(stage.key));
  const groups: Array<{ label: string; span: number }> = [];
  for (const stage of shown) {
    const label = stage.group ?? "";
    if (groups.at(-1)?.label === label) groups[groups.length - 1].span += 1;
    else groups.push({ label, span: 1 });
  }
  const showGroups = groups.length > 1;

  const nameCell = "sticky left-0 z-[6] w-[200px] min-w-[200px] max-w-[200px] truncate border-b border-r border-slate-200 bg-white px-3 py-1.5 text-left";
  const head = "border-b border-slate-200 bg-slate-50 px-1.5 py-2 text-xs font-semibold text-slate-600";
  const cell = "min-w-[72px] border-b border-r border-white px-1.5 pb-1 pt-1.5 text-center tabular-nums leading-5";

  const line = (row: PersonStock, label: string, top: boolean) => {
    const selected = row.key === selectedKey;
    return (
      <tr
        key={top ? "__all__" : row.key}
        className={top ? "font-semibold" : `cursor-pointer hover:bg-slate-50 ${selected ? "bg-[#eef5fc]" : ""}`}
        onClick={top ? undefined : () => onRowClick(row.key)}
      >
        <td className={`${nameCell} ${top ? "!bg-slate-50 text-slate-900" : selected ? "!bg-[#eef5fc] font-semibold text-[#1f5b96]" : "text-slate-700"}`} title={label}>
          {label}
        </td>
        <td className={`${cell} ${top ? "bg-slate-50" : "bg-slate-50/60"} font-semibold text-slate-900`} title={`${label}: ${formatInt(row.totalBefore)} ${compareLabel}`}>
          {formatInt(row.total)}
          <ChangeText value={row.total - row.totalBefore} light={false} />
        </td>
        {shown.map((stage) => {
          const value = row.now.get(stage.key) ?? 0;
          const before = row.before.get(stage.key) ?? 0;
          const style = top ? {} : heat(row.total ? value / row.total : 0);
          return (
            <td
              key={stage.key}
              className={`${cell} ${top ? "bg-slate-50 text-slate-900" : ""}`}
              style={style}
              title={`${label} · ${stage.label}: ${formatInt(value)} now, ${formatInt(before)} ${compareLabel}`}
            >
              {value ? formatInt(value) : <span className={top ? "text-slate-400" : "text-slate-300"}>0</span>}
              <ChangeText value={value - before} light={Boolean(style.color === "#fff")} />
            </td>
          );
        })}
      </tr>
    );
  };

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          {showGroups ? (
            <tr>
              <th className={`${head} sticky left-0 z-[11] border-r`} />
              <th className={`${head} border-r`} />
              {groups.map((group, index) => (
                <th key={`${group.label}-${index}`} colSpan={group.span} className={`${head} border-r border-slate-200 text-center text-slate-900`}>
                  {group.label}
                </th>
              ))}
            </tr>
          ) : null}
          <tr>
            <th className={`${head} sticky left-0 z-[11] w-[200px] min-w-[200px] border-r !px-3 text-left`}>Person</th>
            <th className={`${head} min-w-[72px] text-center`}>Total</th>
            {shown.map((stage) => (
              <th key={stage.key} className={`${head} min-w-[72px] max-w-[120px] text-center leading-4`} title={stage.label}>
                {stage.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {line(all, "Everyone", true)}
          {rows.map((row) => line(row, nameOf(row.key), false))}
        </tbody>
      </table>
    </div>
  );
}
