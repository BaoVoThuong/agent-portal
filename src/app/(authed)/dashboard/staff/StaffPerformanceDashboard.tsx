"use client";

import { useCallback, useMemo, useState } from "react";
import { personLabel } from "@/lib/tasks/people";
import { inDays, parseEnrollments, parseTasks } from "@/lib/staff-performance/cohort";
import { formatDay } from "@/lib/staff-performance/dates";
import type { StaffSnapshot, StaffView } from "@/lib/staff-performance/types";
import { DashboardNavigationContent } from "../../_dashboard-shared/DashboardNavigationState";
import { DashboardViewSkeleton } from "../../_dashboard-shared/DashboardViewSkeleton";
import { StaffDateFilter, StaffPersonFilter, StaffProgramFilter, StaffStuckFilter, StaffViewSwitch } from "./StaffFilters";
import { StaffEnrollmentTab } from "./StaffEnrollmentTab";
import { StaffTaskTab } from "./StaffTaskTab";
import { NOBODY, type StaffTabProps } from "./staff-ui";

function parseView(value: string | undefined): StaffView {
  return value === "enrollment" ? "enrollment" : "task";
}

/** Giữ staff/view trên URL để gửi link, không tải lại trang. */
function replaceUrlParam(key: string, value: string | null) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", url.toString());
}

function spanLabel(from: string, to: string): string {
  if (from === to) return formatDay(from, true);
  return `${formatDay(from, from.slice(0, 4) !== to.slice(0, 4))} – ${formatDay(to, true)}`;
}

export function StaffPerformanceDashboard({
  snapshot,
  initialStaff,
  initialView,
  initialStuck,
}: {
  snapshot: StaffSnapshot;
  initialStaff: string | null;
  initialView?: string;
  initialStuck?: string;
}) {
  const [view, setView] = useState<StaffView>(parseView(initialView));
  const [staff, setStaff] = useState<string | null>(initialStaff);
  const { range, previous, program, today, nowEpoch } = snapshot;
  // Kẹt = quá N ngày ở một stage; mặc định theo mức đang đặt ở Enrollment Overview.
  const [stuckDays, setStuckDaysState] = useState(() => {
    const value = Number(initialStuck);
    return Number.isInteger(value) && value > 0 && value <= 365 ? value : snapshot.thresholdDays;
  });
  const setStuckDays = useCallback(
    (days: number) => {
      setStuckDaysState(days);
      replaceUrlParam("stuck", days === snapshot.thresholdDays ? null : String(days));
    },
    [snapshot.thresholdDays],
  );

  const names = useMemo(() => new Map(Object.entries(snapshot.names)), [snapshot.names]);
  const nameOf = useCallback(
    (key: string) => (key === NOBODY || !key ? (view === "task" ? "Not assigned" : "No Responsible Enroll person") : personLabel(key, names)),
    [names, view],
  );

  // Một lần parse cho cả kỳ đang xem lẫn kỳ trước; chương trình lọc ngay ở đây.
  const enrollments = useMemo(() => {
    const items = parseEnrollments(snapshot.enrollments, snapshot.stages, stuckDays * 86_400, nowEpoch);
    return program ? items.filter((item) => item.program === program) : items;
  }, [snapshot.enrollments, snapshot.stages, stuckDays, nowEpoch, program]);
  const tasks = useMemo(() => parseTasks(snapshot.tasks, stuckDays * 86_400, nowEpoch, today), [snapshot.tasks, stuckDays, nowEpoch, today]);

  const split = useCallback(
    <T extends { createdDay: string }>(items: T[]) => ({
      current: items.filter((item) => inDays(item.createdDay, range.from, range.to)),
      previous: previous ? items.filter((item) => inDays(item.createdDay, previous.from, previous.to)) : null,
    }),
    [range, previous],
  );
  const enrollmentSets = useMemo(() => split(enrollments), [split, enrollments]);
  const taskSets = useMemo(() => split(tasks), [split, tasks]);

  const people = useMemo(() => {
    const keys = new Set<string>();
    if (view === "task") for (const task of taskSets.current) for (const owner of task.owners.length ? task.owners : [NOBODY]) keys.add(owner);
    else for (const item of enrollmentSets.current) keys.add(item.responsible || NOBODY);
    if (staff) keys.add(staff);
    return [...keys].map((email) => ({ email, name: nameOf(email) })).sort((a, b) => (a.email === NOBODY ? 1 : b.email === NOBODY ? -1 : a.name.localeCompare(b.name)));
  }, [view, taskSets, enrollmentSets, staff, nameOf]);

  const selectStaff = useCallback((key: string | null) => {
    setStaff(key);
    replaceUrlParam("staff", key);
  }, []);
  const changeView = useCallback((next: StaffView) => {
    setView(next);
    // Người phụ trách task và enrollment khác nhau: đổi tab thì bỏ chọn người.
    setStaff(null);
    replaceUrlParam("staff", null);
    replaceUrlParam("view", next === "task" ? null : next);
  }, []);

  const tabProps: StaffTabProps = { snapshot, staff, selectStaff, nameOf, previousLabel: previous ? spanLabel(previous.from, previous.to) : null, stuckDays };
  const current = view === "task" ? taskSets.current : enrollmentSets.current;
  const firstDay = current.reduce<string | null>((min, item) => (!min || item.createdDay < min ? item.createdDay : min), null);
  const shown = range.preset === "all" ? (firstDay ? spanLabel(firstDay, range.to) : "All time") : spanLabel(range.from, range.to);

  return (
    <>
      <div className="dashboard-sticky-filters">
        <div className="dashboard-filter-group flex flex-wrap items-center justify-end gap-3 max-md:justify-start max-md:[&>*]:w-full">
          <div style={{ flex: "none" }}>
            <StaffViewSwitch view={view} onChange={changeView} />
          </div>
          <StaffDateFilter range={range} today={today} />
          {view === "enrollment" ? <StaffProgramFilter program={program} /> : null}
          <StaffPersonFilter people={people} selected={staff} onChange={selectStaff} />
          <StaffStuckFilter days={stuckDays} defaultDays={snapshot.thresholdDays} onChange={setStuckDays} />
        </div>
      </div>

      <DashboardNavigationContent fallback={<DashboardViewSkeleton />}>
        <div className="grid gap-5">
          <p className="text-sm text-slate-500">
            <b className="font-semibold text-slate-700">{staff ? nameOf(staff) : "Whole company"}</b> ·{" "}
            {view === "task" ? "tasks created" : "enrollments added"} {range.preset === "all" ? "since the first one" : "in"} <b className="font-semibold text-slate-700">{shown}</b> (Texas time). Every number below
            is about these {view === "task" ? "tasks" : "enrollments"} only, and shows where they are now.
          </p>
          {view === "task" ? (
            <StaffTaskTab {...tabProps} items={taskSets.current} previousItems={taskSets.previous} />
          ) : (
            <StaffEnrollmentTab {...tabProps} items={enrollmentSets.current} previousItems={enrollmentSets.previous} />
          )}
        </div>
      </DashboardNavigationContent>
    </>
  );
}
