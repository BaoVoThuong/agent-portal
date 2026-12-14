"use client";

import { useMemo, type ReactNode } from "react";
import { overallByPerson, share, summarizeEnrollments, summarizeTasks, type OverallRow } from "@/lib/staff-performance/cohort";
import type { EnrollmentItem, TaskItem } from "@/lib/staff-performance/types";
import { CARD_CLASS } from "../../_dashboard-shared/PcOverviewScoreCards";
import { Change, DataTable, Empty, NOBODY, Section, TEXT, daysText, formatDays, formatInt, formatPct, type Column, type StaffTabProps } from "./staff-ui";

// Một màu cho Task, một màu cho Enrollment, giống nhau ở mọi thẻ và cả bảng.
const TASK_COLOR = TEXT.blue;
const ENROLLMENT_COLOR = TEXT.violet;

/** Thẻ hai số: Task / Enrollment. */
function PairCard({ label, task, enrollment, taskLabel, enrollmentLabel, detail }: { label: string; task: string; enrollment: string; taskLabel: string; enrollmentLabel: string; detail?: ReactNode }) {
  const number = "text-[34px] font-bold leading-[1.1] tabular-nums max-md:text-2xl";
  return (
    <article className={`${CARD_CLASS} flex flex-col px-[18px] py-4 max-md:p-3`}>
      <div className="text-[13px] font-semibold text-slate-600">{label}</div>
      <div className="mt-1.5 grid grid-cols-[auto_auto_1fr] items-baseline gap-x-3">
        <span className={number} style={{ color: TASK_COLOR }}>
          {task}
        </span>
        <span className="text-2xl font-light text-slate-300" aria-hidden>
          /
        </span>
        <span className={number} style={{ color: ENROLLMENT_COLOR }}>
          {enrollment}
        </span>
        <span className="text-xs font-semibold" style={{ color: TASK_COLOR }}>
          {taskLabel}
        </span>
        <span />
        <span className="text-xs font-semibold" style={{ color: ENROLLMENT_COLOR }}>
          {enrollmentLabel}
        </span>
      </div>
      {detail ? <div className="mt-2 text-xs leading-5 text-slate-500">{detail}</div> : null}
    </article>
  );
}

/** Ô bảng "15 / 26". */
function Pair({ task, enrollment }: { task: number; enrollment: number }) {
  return (
    <span className="inline-grid grid-cols-[3.25rem_auto_3.25rem] gap-x-1.5 font-semibold">
      <span className="text-right" style={{ color: task ? TASK_COLOR : "#94a3b8" }}>
        {formatInt(task)}
      </span>
      <span className="font-normal text-slate-300">/</span>
      <span className="text-left" style={{ color: enrollment ? ENROLLMENT_COLOR : "#94a3b8" }}>
        {formatInt(enrollment)}
      </span>
    </span>
  );
}

function pairColumn(key: string, label: string, hint: string, task: (row: OverallRow) => number, enrollment: (row: OverallRow) => number): Column<OverallRow> {
  return { key, label, hint, render: (row) => <Pair task={task(row)} enrollment={enrollment(row)} />, sort: (row) => task(row) + enrollment(row) };
}

export function StaffOverallTab({
  staff,
  selectStaff,
  nameOf,
  previousLabel,
  stuckDays,
  tasks,
  previousTasks,
  enrollments,
  previousEnrollments,
}: StaffTabProps & { tasks: TaskItem[]; previousTasks: TaskItem[] | null; enrollments: EnrollmentItem[]; previousEnrollments: EnrollmentItem[] | null }) {
  const ofStaffTask = (task: TaskItem) => !staff || (task.owners.length ? task.owners.includes(staff) : staff === NOBODY);
  const ofStaffEnrollment = (item: EnrollmentItem) => !staff || (item.responsible || NOBODY) === staff;
  const task = summarizeTasks(tasks.filter(ofStaffTask));
  const enrollment = summarizeEnrollments(enrollments.filter(ofStaffEnrollment));
  const tasksBefore = previousTasks ? previousTasks.filter(ofStaffTask).length : null;
  const enrollmentsBefore = previousEnrollments ? previousEnrollments.filter(ofStaffEnrollment).length : null;

  const rows = useMemo(() => overallByPerson(tasks, enrollments, NOBODY), [tasks, enrollments]);
  const total = useMemo<OverallRow>(() => ({ key: "__all__", task: summarizeTasks(tasks), enrollment: summarizeEnrollments(enrollments) }), [tasks, enrollments]);

  if (tasks.length === 0 && enrollments.length === 0) return <Empty>No tasks or enrollments were added in this period.</Empty>;

  const columns: Column<OverallRow>[] = [
    { key: "person", label: "Person", left: true, render: (row) => (row.key === "__all__" ? "Everyone" : nameOf(row.key)), sort: (row) => nameOf(row.key) },
    pairColumn("added", "New", "Tasks created / enrollments added in this period", (row) => row.task.added, (row) => row.enrollment.added),
    pairColumn("finished", "Done / Reached Enrolled", "Tasks Done / enrollments that reached Enrolled", (row) => row.task.done, (row) => row.enrollment.enrolled),
    pairColumn("open", "Still open / In progress", "Tasks not Done yet / enrollments not at Enrolled yet", (row) => row.task.open, (row) => row.enrollment.working),
    pairColumn("stuck", `Stuck over ${daysText(stuckDays)}`, `In one stage for more than ${daysText(stuckDays)}`, (row) => row.task.stuck, (row) => row.enrollment.stuck),
    pairColumn("ended", "Cancelled / Terminated", "Tasks cancelled / enrollments terminated", (row) => row.task.cancelled, (row) => row.enrollment.lost),
  ];

  return (
    <div className="pc-numbered-sections grid gap-6">
      <section className="grid grid-cols-3 gap-4 max-xl:grid-cols-2 max-md:grid-cols-1 max-md:gap-2">
        <PairCard
          label="New"
          task={formatInt(task.added)}
          enrollment={formatInt(enrollment.added)}
          taskLabel="Tasks created"
          enrollmentLabel="Enrollments added"
          detail={
            previousLabel ? (
              <>
                Tasks: <Change now={task.added} before={tasksBefore} label={previousLabel} />
                <br />
                Enrollments: <Change now={enrollment.added} before={enrollmentsBefore} label={previousLabel} />
              </>
            ) : null
          }
        />
        <PairCard
          label="Finished"
          task={formatInt(task.done)}
          enrollment={formatInt(enrollment.enrolled)}
          taskLabel="Tasks Done"
          enrollmentLabel="Reached Enrolled"
          detail={`${formatPct(share(task.done, task.added))} of tasks · ${formatPct(share(enrollment.enrolled, enrollment.added))} of enrollments`}
        />
        <PairCard
          label="Not finished yet"
          task={formatInt(task.open)}
          enrollment={formatInt(enrollment.working)}
          taskLabel="Tasks still open"
          enrollmentLabel="Enrollments in progress"
          detail={
            <>
              <b className={task.overdue > 0 ? "font-semibold text-[#c23333]" : "font-semibold"}>{formatInt(task.overdue)}</b> tasks overdue (SLA or Due Date).
            </>
          }
        />
        <PairCard
          label={`Stuck in one stage over ${daysText(stuckDays)}`}
          task={formatInt(task.stuck)}
          enrollment={formatInt(enrollment.stuck)}
          taskLabel="Tasks"
          enrollmentLabel="Enrollments"
          detail={`${formatPct(share(task.stuck, task.open))} of open tasks · ${formatPct(share(enrollment.stuck, enrollment.working))} of enrollments in progress`}
        />
        <PairCard
          label="Ended without finishing"
          task={formatInt(task.cancelled)}
          enrollment={formatInt(enrollment.lost)}
          taskLabel="Tasks cancelled"
          enrollmentLabel="Enrollments terminated"
          detail={`${formatPct(share(task.cancelled, task.added))} of tasks · ${formatPct(share(enrollment.lost, enrollment.added))} of enrollments`}
        />
        <PairCard
          label="Usual time to finish"
          task={formatDays(task.medianDaysToDone)}
          enrollment={formatDays(enrollment.medianDaysToEnrolled)}
          taskLabel="Created to Done"
          enrollmentLabel="Added to Enrolled"
          detail="Half finish faster than this, half slower (d = days, h = hours)."
        />
      </section>

      <Section
        title="By person"
        note="Each cell is Task / Enrollment: tasks they worked (assigned when it was Done, or holding it now) / enrollments they are Responsible Enroll for. A task shared by two people counts for each; Everyone counts it once. Click a name to see only their numbers in the cards above; click it again to go back to everyone."
      >
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.key}
          total={total}
          initialSort="added"
          selectedKey={staff}
          onRowClick={(row) => selectStaff(row.key === staff ? null : row.key)}
          maxHeight="none"
        />
      </Section>
    </div>
  );
}
