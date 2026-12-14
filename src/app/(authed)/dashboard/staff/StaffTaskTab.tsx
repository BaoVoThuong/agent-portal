"use client";

import { useCallback, useMemo, useState } from "react";
import { countByPeriod, personStock, stageStock, type Grain, groupBy, share, summarizeTasks, taskInsights, type TaskSummary } from "@/lib/staff-performance/cohort";
import type { TaskItem } from "@/lib/staff-performance/types";
import { addDays } from "@/lib/staff-performance/dates";
import { TASK_STATUSES } from "@/lib/tasks/types";
import { OutcomeChart, WaitingChart } from "./StaffCharts";
import { DrillTable, taskListColumns, type CellLists } from "./StaffItemLists";
import {
  Alert,
  COLORS,
  Change,
  DataTable,
  Empty,
  GrainSwitch,
  InsightsCard,
  OutcomeBar,
  Section,
  StageStockTable,
  CompareSwitch,
  PersonStageTable,
  daysText,
  StatCard,
  TASK_STAGE_LABELS,
  TEXT,
  formatDays,
  formatInt,
  formatPct,
  NOBODY,
  type Column,
  type StaffTabProps,
} from "./staff-ui";

const OUTCOME_SERIES = [
  { key: "ontime", name: "Done on time", color: COLORS.green },
  { key: "late", name: "Done late", color: COLORS.orange },
  { key: "open", name: "Still open", color: COLORS.blue },
  { key: "cancel", name: "Cancelled", color: COLORS.gray },
];

const OPEN_ORDER = ["backlog", "todo", "in_progress", "waiting", "billing"] as const;

type Row = { key: string; label: string; s: TaskSummary; items: TaskItem[] };

const DONE = { title: "Done", has: (task: TaskItem) => task.outcome === "done" };

/** Bấm số nào thì hiện những task nào. */
function cellLists(stuckDays: number): CellLists<TaskItem> {
  return {
    added: { title: "New tasks", has: () => true },
    done: DONE,
    rate: DONE,
    days: DONE,
    ontime: { title: "Done on time", has: (task) => task.outcome === "done" && !task.doneLate },
    open: { title: "Still open", has: (task) => task.outcome === "open" },
    overdue: { title: "Overdue now", has: (task) => task.overdue },
    stuck: { title: `Stuck over ${daysText(stuckDays)}`, has: (task) => task.stuck },
    noAction: { title: `No action over ${daysText(stuckDays)}`, has: (task) => task.noAction },
    reopened: { title: "Reopened", has: (task) => task.reopened > 0 },
  };
}

function outcomeKey(task: TaskItem): string {
  if (task.outcome === "done") return task.doneLate ? "late" : "ontime";
  return task.outcome;
}

function outcomeParts(s: TaskSummary) {
  return [
    { value: s.done - s.doneLate, color: COLORS.green, label: "Done on time" },
    { value: s.doneLate, color: COLORS.orange, label: "Done late" },
    { value: s.open, color: COLORS.blue, label: "Still open" },
    { value: s.cancelled, color: COLORS.gray, label: "Cancelled" },
  ];
}

function columns(first: string, countLabel: string, waitingDays: number | null = null): Column<Row>[] {
  return [
    { key: "label", label: first, left: true, render: (row) => row.label, sort: (row) => row.label },
    { key: "added", label: countLabel, render: (row) => formatInt(row.s.added), sort: (row) => row.s.added },
    { key: "done", label: "Done", render: (row) => formatInt(row.s.done), sort: (row) => row.s.done },
    {
      key: "rate",
      label: "% Done",
      render: (row) => <b className="font-semibold text-slate-900">{formatPct(share(row.s.done, row.s.added))}</b>,
      sort: (row) => share(row.s.done, row.s.added),
    },
    {
      key: "ontime",
      label: "Done\non time",
      hint: "Share of Done tasks that never went past SLA and were finished by their Due Date.",
      render: (row) => formatPct(share(row.s.done - row.s.doneLate, row.s.done)),
      sort: (row) => share(row.s.done - row.s.doneLate, row.s.done),
    },
    { key: "open", label: "Still\nopen", render: (row) => formatInt(row.s.open), sort: (row) => row.s.open },
    { key: "overdue", label: "Overdue\nnow", hint: "Still open and past SLA or Due Date.", render: (row) => <Alert value={row.s.overdue} />, sort: (row) => row.s.overdue },
    ...(waitingDays === null
      ? []
      : [
          {
            key: "stuck",
            label: `Stuck\nover ${daysText(waitingDays)}`,
            hint: `Still open and has sat in its current stage for more than ${daysText(waitingDays)}. Backlog never counts.`,
            render: (row: Row) => <Alert value={row.s.stuck} />,
            sort: (row: Row) => row.s.stuck,
          },
          {
            key: "noAction",
            label: `No action\nover ${daysText(waitingDays)}`,
            hint: `Still open and nobody has edited it, moved its stage, reassigned it, commented or attached a file for more than ${daysText(waitingDays)}. Backlog never counts; automatic system updates do not count as action.`,
            render: (row: Row) => <Alert value={row.s.noAction} />,
            sort: (row: Row) => row.s.noAction,
          },
        ]),
    { key: "reopened", label: "Reopened", hint: "Tasks that were reopened after being Done.", render: (row) => <Alert value={row.s.reopened} />, sort: (row) => row.s.reopened },
    {
      key: "days",
      label: "Days to\nDone",
      hint: "Middle value of the time from created to Done.",
      render: (row) => formatDays(row.s.medianDaysToDone),
      sort: (row) => row.s.medianDaysToDone,
    },
    { key: "bar", label: "Where they are now", render: (row) => <OutcomeBar parts={outcomeParts(row.s)} /> },
  ];
}

export function StaffTaskTab({
  snapshot,
  staff,
  selectStaff,
  nameOf,
  previousLabel,
  items,
  previousItems,
  stuckDays,
}: StaffTabProps & { items: TaskItem[]; previousItems: TaskItem[] | null }) {
  const { today, categories, nowEpoch } = snapshot;
  const categoryName = useMemo(() => {
    const byId = new Map(categories.map((category) => [category.id, category.name]));
    return (id: string | null) => (id ? (byId.get(id) ?? "Unknown category") : "No category");
  }, [categories]);
  const ownersOf = useCallback((task: TaskItem) => (task.owners.length ? task.owners : [NOBODY]), []);

  const shown = useMemo(() => (staff ? items.filter((task) => ownersOf(task).includes(staff)) : items), [items, staff, ownersOf]);
  const shownBefore = useMemo(() => (previousItems && staff ? previousItems.filter((task) => ownersOf(task).includes(staff)) : previousItems), [previousItems, staff, ownersOf]);
  const all = useMemo(() => summarizeTasks(shown), [shown]);

  const insights = useMemo(() => taskInsights(shown, shownBefore, categoryName, { nameOf, previousLabel, stuckDays }), [shown, shownBefore, categoryName, nameOf, previousLabel, stuckDays]);
  const [grain, setGrain] = useState<Grain>("week");
  const [moveGrain, setMoveGrain] = useState<Grain>("day");
  const days = useMemo(() => countByPeriod(shown, outcomeKey, grain), [shown, grain]);
  const people = useMemo(() => [...groupBy(items, ownersOf)].map(([key, list]) => ({ key, label: nameOf(key), s: summarizeTasks(list), items: list })), [items, ownersOf, nameOf]);
  const total = useMemo<Row>(() => ({ key: "all", label: "All tasks", s: summarizeTasks(items), items }), [items]);
  const byCategory = useMemo(
    () => [...groupBy(shown, (task) => task.categoryId ?? "")].map(([key, list]) => ({ key, label: categoryName(key || null), s: summarizeTasks(list), items: list })),
    [shown, categoryName],
  );
  const waiting = useMemo(
    () =>
      OPEN_ORDER.map((status) => {
        const list = shown.filter((task) => task.outcome === "open" && task.status === status);
        return { label: TASK_STAGE_LABELS[status], n: list.length, stuck: list.filter((task) => task.stuck).length };
      }).filter((row) => row.n > 0),
    [shown],
  );
  const overdue = useMemo(() => shown.filter((task) => task.overdue).sort((a, b) => a.createdEpoch - b.createdEpoch), [shown]);

  const stockStages = useMemo(() => TASK_STATUSES.map((status, index) => ({ key: index, label: TASK_STAGE_LABELS[status] })), []);
  const stock = useMemo(() => {
    const list = shown.map((task) => ({ id: task.id, createdDay: task.createdDay, current: TASK_STATUSES.indexOf(task.status) }));
    return stageStock(list, snapshot.moves.task, snapshot.moves.days, moveGrain, today);
  }, [shown, snapshot.moves, moveGrain, today]);

  // Bảng theo người: mọi người (không lọc theo người đang chọn).
  const [compareDays, setCompareDays] = useState(1);
  const personRows = useMemo(() => {
    const list = items.map((task) => ({ id: task.id, createdDay: task.createdDay, current: TASK_STATUSES.indexOf(task.status), people: [...ownersOf(task), "__all__"] }));
    const rows = personStock(list, snapshot.moves.task, snapshot.moves.days, today, addDays(today, -compareDays));
    return { all: rows.find((row) => row.key === "__all__"), rows: rows.filter((row) => row.key !== "__all__") };
  }, [items, snapshot.moves, today, compareDays, ownersOf]);

  const drill = useMemo(
    () => ({ lists: cellLists(stuckDays), listColumns: taskListColumns(nameOf, categoryName, nowEpoch), itemKey: (task: TaskItem) => task.id, unit: ["task", "tasks"] as [string, string] }),
    [stuckDays, nameOf, categoryName, nowEpoch],
  );

  if (items.length === 0) return <Empty>No tasks were created in this period.</Empty>;

  const overdueColumns: Column<TaskItem>[] = [
    { key: "number", label: "#", left: true, render: (task) => (task.number ? `#${task.number}` : "–") },
    { key: "title", label: "Task", left: true, render: (task) => <span className="block max-w-[360px] truncate" title={task.title}>{task.title}</span> },
    { key: "category", label: "Category", left: true, render: (task) => categoryName(task.categoryId) },
    { key: "owner", label: "Person", left: true, render: (task) => ownersOf(task).map(nameOf).join(", ") },
    { key: "stage", label: "Stage", left: true, render: (task) => TASK_STAGE_LABELS[task.status] },
    { key: "age", label: "Open for", render: (task) => formatDays((nowEpoch - task.createdEpoch) / 86_400), sort: (task) => nowEpoch - task.createdEpoch },
  ];

  return (
    <div className="pc-numbered-sections grid gap-6">
      <InsightsCard title={staff ? `What stands out for ${nameOf(staff)}` : "What stands out"} insights={insights} />

      <section className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-md:gap-2">
        <StatCard
          label="New tasks"
          value={formatInt(all.added)}
          color={TEXT.violet}
          detail={
            <>
              <Change now={all.added} before={shownBefore?.length ?? null} label={previousLabel} />
              {previousLabel ? <br /> : null}
              {formatInt(all.cancelled)} cancelled{all.backlog ? ` · ${formatInt(all.backlog)} still in Backlog` : ""}
            </>
          }
        />
        <StatCard
          label="Done"
          value={formatInt(all.done)}
          color={TEXT.green}
          note={`${formatPct(share(all.done, all.added))} of ${formatInt(all.added)}`}
          detail={<>Usually {formatDays(all.medianDaysToDone)} from created to Done.</>}
        />
        <StatCard
          label="Still open"
          value={formatInt(all.open)}
          color={TEXT.blue}
          note={`${formatPct(share(all.open, all.added))} of ${formatInt(all.added)}`}
          detail={
            <>
              <b className={all.overdue > 0 ? "font-semibold text-[#c23333]" : "font-semibold"}>{formatInt(all.overdue)}</b> overdue (SLA or Due Date) ·{" "}
              <b className={all.stuck > 0 ? "font-semibold text-[#c23333]" : "font-semibold"}>{formatInt(all.stuck)}</b> stuck in one stage over {daysText(stuckDays)}
            </>
          }
        />
        <StatCard
          label="Done on time"
          value={formatPct(share(all.done - all.doneLate, all.done))}
          color={TEXT.green}
          note={`${formatInt(all.done - all.doneLate)} of ${formatInt(all.done)} Done`}
          detail={
            <>
              {formatInt(all.doneLate)} went past SLA or Due Date.
              <br />
              {formatInt(all.reopened)} reopened after Done.
            </>
          }
        />
      </section>

      <Section title="New tasks over time" note="Each bar is the tasks created in that day, week (Monday to Sunday) or month, colored by where they are now. Periods with no new tasks are left out." toolbar={<GrainSwitch grain={grain} onChange={setGrain} />}>
        <OutcomeChart grain={grain} ariaLabel="New tasks over time" days={days} series={OUTCOME_SERIES} today={today} unit="Tasks" />
      </Section>

      <Section
        title="Tasks in each stage over time"
        toolbar={<GrainSwitch grain={moveGrain} onChange={setMoveGrain} />}
        note="Each column is a picture taken at the end of that day, week (its last day, Sunday) or month: how many of these tasks were in each stage then. A column adds up to every one created by that day. The number in brackets is the change from the column to its right."
      >
        {stock.length ? <StageStockTable stages={stockStages} columns={stock} grain={moveGrain} today={today} /> : <Empty>No history yet.</Empty>}
      </Section>

      <Section
        title="Each person's tasks by stage"
        toolbar={<CompareSwitch days={compareDays} onChange={setCompareDays} />}
        note={`How many of these tasks each person has in each stage now. The number in brackets is the change compared with the end of ${compareDays === 1 ? "yesterday" : `the day ${compareDays} days ago`}. Every task is counted under who holds it now (or who was assigned when it was Done), even if someone else had it then. A task shared by two people counts for each; Everyone counts it once. Darker = a bigger share of that person's tasks. Click a name to see only their numbers.`}
      >
        {personRows.all ? (
          <PersonStageTable
            stages={stockStages}
            rows={personRows.rows}
            all={personRows.all}
            nameOf={nameOf}
            compareLabel={compareDays === 1 ? "yesterday" : `${compareDays} days ago`}
            selectedKey={staff}
            onSelect={(key) => selectStaff(key === staff ? null : key)}
          />
        ) : (
          <Empty>No tasks yet.</Empty>
        )}
      </Section>

      <Section
        title="By person"
        note="Tasks from this period by the person who worked them (who was assigned when it was Done, or who holds it now). A task shared by two people counts for each; the top row counts every task once. Click a number to list those tasks below. Click a name to see only their numbers."
      >
        <DrillTable
          {...drill}
          columns={columns("Person", "Tasks", stuckDays)}
          rows={people}
          total={total}
          initialSort="done"
          selectedKey={staff}
          onRowClick={(row) => selectStaff(row.key === staff ? null : row.key)}
          maxHeight="none"
          fit
        />
      </Section>

      <Section title="By category">
        <DrillTable {...drill} columns={columns("Category", "New tasks")} rows={byCategory} initialSort="added" maxHeight={420} />
      </Section>

      <Section
        title="Where open tasks are waiting"
        note={`Tasks from this period that are still open, by their current stage. Red = in that stage for more than ${daysText(stuckDays)} (Backlog never counts).`}
      >
        {waiting.length ? <WaitingChart ariaLabel="Open tasks by stage" rows={waiting} unit="Tasks" stuckLabel={`Over ${daysText(stuckDays)}`} /> : <Empty>No open tasks.</Empty>}
      </Section>

      {overdue.length ? (
        <Section title="Overdue tasks" note="Open tasks from this period that are past SLA or Due Date, oldest first.">
          <DataTable columns={overdueColumns} rows={overdue} rowKey={(task) => task.id} initialSort="age" maxHeight={420} />
        </Section>
      ) : null}
    </div>
  );
}
