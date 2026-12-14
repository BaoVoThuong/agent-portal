"use client";

// Bấm một con số trong bảng → danh sách đúng những task / enrollment làm ra con số đó, ngay dưới bảng.
import { useEffect, useRef, useState } from "react";
import { enrollmentDisplayKey } from "@/lib/enrollment/helpers";
import { dayOfEpoch } from "@/lib/staff-performance/cohort";
import { formatDay } from "@/lib/staff-performance/dates";
import type { EnrollmentItem, StaffSnapshot, TaskItem } from "@/lib/staff-performance/types";
import { taskDisplayKey } from "@/lib/tasks/sorting";
import { DataTable, NOBODY, PROGRAM_LABELS, TASK_STAGE_LABELS, formatDays, formatInt, type Column } from "./staff-ui";

const DAY = 86_400;
const LINK = "font-semibold text-[#1f5b96] hover:underline";

/** Cột nào bấm được, tên danh sách, và món nào thuộc con số của cột đó. */
export type CellLists<Item> = Record<string, { title: string; has: (item: Item) => boolean }>;

type DrillRow<Item> = { key: string; label: string; items: Item[] };

export function DrillTable<Item, Row extends DrillRow<Item>>({
  lists,
  listColumns,
  itemKey,
  unit,
  total,
  rows,
  ...table
}: {
  lists: CellLists<Item>;
  listColumns: Column<Item>[];
  itemKey: (item: Item) => string;
  /** "tasks" / "enrollments" */
  unit: [one: string, many: string];
  columns: Column<Row>[];
  rows: Row[];
  total?: Row;
  initialSort: string;
  selectedKey?: string | null;
  onRowClick?: (row: Row) => void;
  maxHeight?: number | "none";
  fit?: boolean;
}) {
  const [picked, setPicked] = useState<{ row: string; column: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Không dùng h3: .pc-numbered-sections đánh số mọi tiêu đề trong mục.
  // Danh sách nằm dưới bảng dài: cuộn tới cho thấy ngay sau khi bấm.
  useEffect(() => {
    if (picked) listRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [picked]);

  const row = picked ? (total?.key === picked.row ? total : rows.find((item) => item.key === picked.row)) : undefined;
  const list = picked ? lists[picked.column] : undefined;
  const items = row && list ? row.items.filter(list.has) : [];

  return (
    <>
      <DataTable
        {...table}
        rows={rows}
        total={total}
        rowKey={(item) => item.key}
        canOpenCell={(item, column) => Boolean(lists[column] && item.items.some(lists[column].has))}
        activeCell={picked}
        onCellClick={(item, column) => setPicked((current) => (current?.row === item.key && current.column === column ? null : { row: item.key, column }))}
      />
      {row && list && items.length ? (
        <div ref={listRef} className="mt-4 scroll-mb-6 scroll-mt-36">
          <div className="mb-2 flex items-center justify-between gap-3">
            <div role="heading" aria-level={3} className="text-sm font-semibold text-slate-900">
              {row.label} · {list.title} <span className="font-normal text-slate-500">({formatInt(items.length)} {items.length === 1 ? unit[0] : unit[1]})</span>
            </div>
            <button type="button" onClick={() => setPicked(null)} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              Close
            </button>
          </div>
          <DataTable key={`${row.key}:${picked?.column}`} columns={listColumns} rows={items} rowKey={itemKey} initialSort="action" maxHeight={420} limit={200} fit />
        </div>
      ) : null}
    </>
  );
}

const agoColumn = <Item,>(seconds: (item: Item) => number | null): Column<Item> => ({
  key: "action",
  label: "Last action",
  hint: "Time since someone last edited it, moved its stage, reassigned it, commented or attached a file.",
  render: (item) => {
    const value = seconds(item);
    return value === null ? "–" : `${formatDays(value / DAY)} ago`;
  },
  sort: seconds,
});

const createdColumn = (label: string): Column<{ createdEpoch: number }> => ({
  key: "created",
  label,
  render: (item) => formatDay(dayOfEpoch(item.createdEpoch), true),
  sort: (item) => item.createdEpoch,
});

export function taskListColumns(nameOf: (key: string) => string, categoryName: (id: string | null) => string, nowEpoch: number): Column<TaskItem>[] {
  const people = (task: TaskItem) => (task.owners.length ? task.owners : [NOBODY]).map(nameOf).join(", ");
  // Task đã đóng: tính từ lúc đóng.
  const inStage = (task: TaskItem) => (task.outcome === "open" ? task.secondsInStage : task.closedEpoch === null ? null : Math.max(0, nowEpoch - task.closedEpoch));
  return [
    {
      key: "number",
      label: "#",
      left: true,
      render: (task) => (
        <a href={`/tasks?task=${task.id}`} target="_blank" rel="noreferrer" className={`${LINK} whitespace-nowrap`}>
          {taskDisplayKey(task.number)}
        </a>
      ),
      sort: (task) => task.number,
    },
    { key: "title", label: "Task", left: true, render: (task) => task.title || "–", sort: (task) => task.title },
    { key: "category", label: "Category", left: true, render: (task) => categoryName(task.categoryId), sort: (task) => categoryName(task.categoryId) },
    { key: "person", label: "Person", left: true, render: people, sort: people },
    { key: "stage", label: "Stage", left: true, render: (task) => TASK_STAGE_LABELS[task.status], sort: (task) => TASK_STAGE_LABELS[task.status] },
    createdColumn("Created"),
    { key: "inStage", label: "In this\nstage for", render: (task) => { const value = inStage(task); return formatDays(value === null ? null : value / DAY); }, sort: inStage },
    agoColumn((task) => task.secondsSinceAction),
  ];
}

export function enrollmentListColumns(nameOf: (key: string) => string, snapshot: Pick<StaffSnapshot, "stages" | "clients">): Column<EnrollmentItem>[] {
  const stageLabels = new Map(snapshot.stages.map((stage) => [stage.id, stage.label]));
  const client = (item: EnrollmentItem) => snapshot.clients[item.id];
  const stage = (item: EnrollmentItem) => (item.stageId ? (stageLabels.get(item.stageId) ?? "Unknown stage") : "No stage");
  const responsible = (item: EnrollmentItem) => nameOf(item.responsible || NOBODY);
  const agent = (item: EnrollmentItem) => (item.agent ? nameOf(item.agent) : "No Agent");
  return [
    {
      key: "number",
      label: "#",
      left: true,
      render: (item) => {
        const found = client(item);
        if (!found) return <span className="text-slate-400">–</span>;
        return (
          <a href={`/enrollment?program=${item.program}&record=${item.id}`} target="_blank" rel="noreferrer" className={`${LINK} whitespace-nowrap`}>
            {enrollmentDisplayKey(found[0], item.program)}
          </a>
        );
      },
      sort: (item) => client(item)?.[0] ?? null,
    },
    {
      key: "client",
      label: "Client",
      left: true,
      // Ngoài quyền xem Enrollment của người đang mở trang thì không có tên.
      render: (item) => {
        const found = client(item);
        return found ? found[1] || "–" : <span className="text-slate-400">Not shared with you</span>;
      },
      sort: (item) => client(item)?.[1] ?? null,
    },
    { key: "program", label: "Program", left: true, render: (item) => PROGRAM_LABELS[item.program], sort: (item) => PROGRAM_LABELS[item.program] },
    { key: "stage", label: "Stage", left: true, render: stage, sort: stage },
    { key: "responsible", label: "Responsible Enroll", left: true, render: responsible, sort: responsible },
    { key: "agent", label: "Agent", left: true, render: agent, sort: agent },
    createdColumn("Added"),
    { key: "inStage", label: "In this\nstage for", render: (item) => formatDays(item.secondsInStage / DAY), sort: (item) => item.secondsInStage },
    agoColumn((item) => item.secondsSinceAction),
  ];
}
