"use client";

import { useMemo, useState } from "react";
import { countByPeriod, personStock, stageStock, type Grain, enrollmentInsights, groupBy, share, summarizeEnrollments, workingByStage, type EnrollmentSummary } from "@/lib/staff-performance/cohort";
import { ENROLLMENT_PROGRAMS, type EnrollmentProgram } from "@/lib/enrollment/types";
import type { EnrollmentItem } from "@/lib/staff-performance/types";
import { addDays } from "@/lib/staff-performance/dates";
import { OutcomeChart, WaitingChart } from "./StaffCharts";
import { DrillTable, enrollmentListColumns, type CellLists } from "./StaffItemLists";
import {
  Alert,
  COLORS,
  Change,
  Empty,
  ChoiceSwitch,
  CompareSwitch,
  PersonStageTable,
  GrainSwitch,
  InsightsCard,
  OutcomeBar,
  PROGRAM_LABELS,
  Section,
  StageStockTable,
  daysText,
  StatCard,
  TEXT,
  formatDays,
  formatInt,
  formatPct,
  NOBODY,
  type Column,
  type StaffTabProps,
} from "./staff-ui";

const OUTCOME_SERIES = [
  { key: "enrolled", name: "Reached Enrolled", color: COLORS.green },
  { key: "working", name: "Still in progress", color: COLORS.blue },
  { key: "lost", name: "Terminated", color: COLORS.red },
];

type Row = { key: string; label: string; s: EnrollmentSummary; items: EnrollmentItem[] };

const REACHED = { title: "Reached Enrolled", has: (item: EnrollmentItem) => item.outcome === "enrolled" };

/** Bấm số nào thì hiện những enrollment nào. */
function cellLists(stuckDays: number): CellLists<EnrollmentItem> {
  return {
    added: { title: "Enrollments added", has: () => true },
    enrolled: REACHED,
    rate: REACHED,
    working: { title: "Still in progress", has: (item) => item.outcome === "working" },
    stuck: { title: `Stuck over ${daysText(stuckDays)}`, has: (item) => item.stuck },
    noAction: { title: `No action over ${daysText(stuckDays)}`, has: (item) => item.noAction },
    lost: { title: "Terminated", has: (item) => item.outcome === "lost" },
    days: { title: "Counted in Days to Enrolled", has: (item) => item.secondsToEnrolled !== null && !item.addedAsEnrolled },
  };
}

function rowsOf(items: readonly EnrollmentItem[], key: (item: EnrollmentItem) => string, label: (key: string) => string): Row[] {
  return [...groupBy(items, key)].map(([value, list]) => ({ key: value, label: label(value), s: summarizeEnrollments(list), items: list }));
}

function outcomeParts(s: EnrollmentSummary) {
  return [
    { value: s.enrolled, color: COLORS.green, label: "Reached Enrolled" },
    { value: s.working, color: COLORS.blue, label: "Still in progress" },
    { value: s.lost, color: COLORS.red, label: "Terminated" },
  ];
}

/** Cột chung cho bảng theo người / chương trình / Agent. */
function columns(first: string, stuckDays: number, options: { stuck?: boolean; noAction?: boolean } = {}): Column<Row>[] {
  return [
    { key: "label", label: first, left: true, render: (row) => row.label, sort: (row) => row.label },
    { key: "added", label: "Enrollments\nadded", render: (row) => formatInt(row.s.added), sort: (row) => row.s.added },
    { key: "enrolled", label: "Reached\nEnrolled", render: (row) => formatInt(row.s.enrolled), sort: (row) => row.s.enrolled },
    {
      key: "rate",
      label: "% reached\nEnrolled",
      render: (row) => <b className="font-semibold text-slate-900">{formatPct(share(row.s.enrolled, row.s.added))}</b>,
      sort: (row) => share(row.s.enrolled, row.s.added),
    },
    { key: "working", label: "Still in\nprogress", render: (row) => formatInt(row.s.working), sort: (row) => row.s.working },
    ...(options.stuck === false
      ? []
      : [
          {
            key: "stuck",
            label: `Stuck\nover ${daysText(stuckDays)}`,
            hint: `Still in progress and has sat in its current stage for more than ${daysText(stuckDays)}.`,
            render: (row: Row) => <Alert value={row.s.stuck} />,
            sort: (row: Row) => row.s.stuck,
          },
        ]),
    ...(options.noAction
      ? [
          {
            key: "noAction",
            label: `No action\nover ${daysText(stuckDays)}`,
            hint: `Still in progress and nobody has edited it, moved its stage, reassigned it, commented or attached a file for more than ${daysText(stuckDays)}. Automatic system updates do not count as action.`,
            render: (row: Row) => <Alert value={row.s.noAction} />,
            sort: (row: Row) => row.s.noAction,
          },
        ]
      : []),
    { key: "lost", label: "Terminated", hint: "Now in a stage that ends without enrolling: Terminated, Cancelled, Denied, Can not contact or ID card unavailable.", render: (row) => formatInt(row.s.lost), sort: (row) => row.s.lost },
    {
      key: "days",
      label: "Days to\nEnrolled",
      hint: "Middle value of the time from being added to first reaching Enrolled. Enrollments added straight into an Enrolled stage are not counted.",
      render: (row) => formatDays(row.s.medianDaysToEnrolled),
      sort: (row) => row.s.medianDaysToEnrolled,
    },
    { key: "bar", label: "Where they are now", render: (row) => <OutcomeBar parts={outcomeParts(row.s)} /> },
  ];
}

export function StaffEnrollmentTab({
  snapshot,
  staff,
  selectStaff,
  nameOf,
  previousLabel,
  items,
  previousItems,
  stuckDays,
}: StaffTabProps & { items: EnrollmentItem[]; previousItems: EnrollmentItem[] | null }) {
  const { stages, today, program } = snapshot;
  const shown = useMemo(() => (staff ? items.filter((item) => (item.responsible || NOBODY) === staff) : items), [items, staff]);
  const shownBefore = useMemo(
    () => (previousItems && staff ? previousItems.filter((item) => (item.responsible || NOBODY) === staff) : previousItems),
    [previousItems, staff],
  );
  const all = useMemo(() => summarizeEnrollments(shown), [shown]);

  const insights = useMemo(
    () => enrollmentInsights(shown, shownBefore, stages, (value) => PROGRAM_LABELS[value], { nameOf, previousLabel, stuckDays }),
    [shown, shownBefore, stages, nameOf, previousLabel, stuckDays],
  );
  const [grain, setGrain] = useState<Grain>("week");
  const [moveGrain, setMoveGrain] = useState<Grain>("day");
  const days = useMemo(() => countByPeriod(shown, (item) => item.outcome, grain), [shown, grain]);
  const people = useMemo(() => rowsOf(items, (item) => item.responsible || NOBODY, nameOf), [items, nameOf]);
  const total = useMemo<Row>(() => ({ key: "all", label: "All enrollments", s: summarizeEnrollments(items), items }), [items]);
  const programs = useMemo(
    () =>
      rowsOf(shown, (item) => item.program, (value) => PROGRAM_LABELS[value as EnrollmentProgram]).sort(
        (a, b) => ENROLLMENT_PROGRAMS.indexOf(a.key as EnrollmentProgram) - ENROLLMENT_PROGRAMS.indexOf(b.key as EnrollmentProgram),
      ),
    [shown],
  );
  const agents = useMemo(() => rowsOf(shown, (item) => item.agent || NOBODY, (key) => (key === NOBODY ? "No Agent" : nameOf(key))), [shown, nameOf]);
  const waiting = useMemo(
    () =>
      workingByStage(shown, stages).map((row) => ({
        label: program ? row.stage.label : `${PROGRAM_LABELS[row.stage.program]} · ${row.stage.label}`,
        n: row.n,
        stuck: row.stuck,
      })),
    [shown, stages, program],
  );

  // Hai bảng theo stage xem từng service một (mặc định ACA, All là lựa chọn thêm); bộ lọc chương trình ở trên cùng thắng.
  const [stockProgramChoice, setStockProgram] = useState<EnrollmentProgram | null>("aca");
  const stockProgram = program ?? stockProgramChoice;
  const noneInService = `No ${stockProgram ? `${PROGRAM_LABELS[stockProgram]} ` : ""}enrollments in this period.`;
  const stockStages = useMemo(
    () => stages.map((stage, index) => ({ key: index, label: stage.label, group: stockProgram ? undefined : PROGRAM_LABELS[stage.program] })),
    [stages, stockProgram],
  );
  const stock = useMemo(() => {
    const stageIndex = new Map(stages.map((stage, index) => [stage.id, index]));
    const list = (stockProgram ? shown.filter((item) => item.program === stockProgram) : shown).map((item) => ({
      id: item.id,
      createdDay: item.createdDay,
      current: item.stageId ? (stageIndex.get(item.stageId) ?? null) : null,
    }));
    // Stage tính là đã Enrolled (ACA/Medicare: số ≥ 6, trừ Terminated) — dòng cuối bảng.
    const reached = new Set(stages.flatMap((stage, index) => (stage.reached ? [index] : [])));
    return stageStock(list, snapshot.moves.enrollment, snapshot.moves.days, moveGrain, today, reached);
  }, [shown, stages, snapshot.moves, moveGrain, today, stockProgram]);

  // Bảng theo người: mọi người (không lọc theo người đang chọn), cùng bộ lọc service với bảng trên.
  const [compareDays, setCompareDays] = useState(1);
  const personRows = useMemo(() => {
    const stageIndex = new Map(stages.map((stage, index) => [stage.id, index]));
    const list = (stockProgram ? items.filter((item) => item.program === stockProgram) : items).map((item) => ({
      id: item.id,
      createdDay: item.createdDay,
      current: item.stageId ? (stageIndex.get(item.stageId) ?? null) : null,
      people: [item.responsible || NOBODY, "__all__"],
    }));
    const rows = personStock(list, snapshot.moves.enrollment, snapshot.moves.days, today, addDays(today, -compareDays));
    return { all: rows.find((row) => row.key === "__all__"), rows: rows.filter((row) => row.key !== "__all__") };
  }, [items, stages, snapshot.moves, today, compareDays, stockProgram]);

  const drill = useMemo(
    () => ({ lists: cellLists(stuckDays), listColumns: enrollmentListColumns(nameOf, snapshot), itemKey: (item: EnrollmentItem) => item.id, unit: ["enrollment", "enrollments"] as [string, string] }),
    [stuckDays, nameOf, snapshot],
  );

  if (items.length === 0) return <Empty>No enrollments were added in this period.</Empty>;

  const byProgram = programs.map((row) => `${row.label} ${formatInt(row.s.added)}`).join(" · ");

  return (
    <div className="pc-numbered-sections grid gap-6">
      <InsightsCard title={staff ? `What stands out for ${nameOf(staff)}` : "What stands out"} insights={insights} />

      <section className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-md:gap-2">
        <StatCard
          label="Enrollments added"
          value={formatInt(all.added)}
          color={TEXT.violet}
          detail={
            <>
              <Change now={all.added} before={shownBefore?.length ?? null} label={previousLabel} />
              {previousLabel ? <br /> : null}
              {byProgram}
            </>
          }
        />
        <StatCard
          label="Reached Enrolled"
          value={formatInt(all.enrolled)}
          color={TEXT.green}
          note={`${formatPct(share(all.enrolled, all.added))} of ${formatInt(all.added)}`}
          detail={
            <>
              {formatInt(all.completed)} fully finished (ID card done / Approved).
              <br />
              Usually {formatDays(all.medianDaysToEnrolled)} from added to Enrolled.
            </>
          }
        />
        <StatCard
          label="Still in progress"
          value={formatInt(all.working)}
          color={TEXT.blue}
          note={`${formatPct(share(all.working, all.added))} of ${formatInt(all.added)}`}
          detail={
            <>
              Not at Enrolled yet and not terminated.
              <br />
              <b className={all.stuck > 0 ? "font-semibold text-[#c23333]" : "font-semibold"}>{formatInt(all.stuck)}</b> stuck in one stage over {daysText(stuckDays)}
            </>
          }
        />
        <StatCard
          label="Terminated"
          value={formatInt(all.lost)}
          color={TEXT.red}
          note={`${formatPct(share(all.lost, all.added))} of ${formatInt(all.added)}`}
          detail="Now in Terminated, or another stage that ends without enrolling (Cancelled, Denied, Can not contact, ID card unavailable)."
        />
      </section>

      <Section title="Enrollments added over time" note="Each bar is the enrollments added in that day, week (Monday to Sunday) or month, colored by where they are now. Periods with nothing added are left out." toolbar={<GrainSwitch grain={grain} onChange={setGrain} />}>
        <OutcomeChart grain={grain} ariaLabel="Enrollments added over time" days={days} series={OUTCOME_SERIES} today={today} unit="Enrollments" />
      </Section>

      <Section
        title="Enrollments in each stage over time"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            {program ? null : (
              <ChoiceSwitch
                value={stockProgramChoice ?? "all"}
                onChange={(value) => setStockProgram(value === "all" ? null : (value as EnrollmentProgram))}
                options={[...ENROLLMENT_PROGRAMS.map((value) => ({ value, label: PROGRAM_LABELS[value] })), { value: "all", label: "All" }]}
              />
            )}
            <GrainSwitch grain={moveGrain} onChange={setMoveGrain} />
          </div>
        }
        note="Each column is a picture taken at the end of that day, week (its last day, Sunday) or month: how many of these enrollments were in each stage then. A column adds up to every one added by that day. The number in brackets is the change from the column to its right."
      >
        {stock.length ? <StageStockTable stages={stockStages} columns={stock} grain={moveGrain} today={today} /> : <Empty>{noneInService}</Empty>}
      </Section>

      <Section
        title="Each person's enrollments by stage"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            {program ? null : (
              <ChoiceSwitch
                value={stockProgramChoice ?? "all"}
                onChange={(value) => setStockProgram(value === "all" ? null : (value as EnrollmentProgram))}
                options={[...ENROLLMENT_PROGRAMS.map((value) => ({ value, label: PROGRAM_LABELS[value] })), { value: "all", label: "All" }]}
              />
            )}
            <CompareSwitch days={compareDays} onChange={setCompareDays} />
          </div>
        }
        note={`How many of these enrollments each Responsible Enroll person has in each stage now. The number in brackets is the change compared with the end of ${compareDays === 1 ? "yesterday" : `the day ${compareDays} days ago`}. Every enrollment is counted under the person responsible for it now, even if someone else had it then. Darker = a bigger share of that person's enrollments. Click a name to see only their numbers.`}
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
          <Empty>{noneInService}</Empty>
        )}
      </Section>

      <Section
        title="By Responsible Enroll person"
        note="Enrollments from this period by the person responsible for enrolling them. Click a number to list those enrollments below. Click a name to see only their numbers; click it again to go back to everyone."
      >
        <DrillTable
          {...drill}
          columns={columns("Responsible Enroll", stuckDays, { noAction: true })}
          rows={people}
          total={total}
          initialSort="enrolled"
          selectedKey={staff}
          onRowClick={(row) => selectStaff(row.key === staff ? null : row.key)}
          maxHeight="none"
          fit
        />
      </Section>

      <Section title="By program">
        <DrillTable {...drill} columns={columns("Program", stuckDays)} rows={programs} initialSort="added" maxHeight={320} />
      </Section>

      <Section title="By Agent" note="Which Agent each new enrollment belongs to, and how far those enrollments have gone.">
        <DrillTable {...drill} columns={columns("Agent", stuckDays, { stuck: false })} rows={agents} initialSort="added" maxHeight={420} />
      </Section>

      <Section
        title="Where the ones still in progress are waiting"
        note={`Enrollments from this period that are not at Enrolled yet, by their current stage. Red = in that stage for more than ${daysText(stuckDays)}.`}
      >
        {waiting.length ? <WaitingChart ariaLabel="In-progress enrollments by stage" rows={waiting} unit="Enrollments" stuckLabel={`Over ${daysText(stuckDays)}`} /> : <Empty>Nothing is still in progress.</Empty>}
      </Section>
    </div>
  );
}
