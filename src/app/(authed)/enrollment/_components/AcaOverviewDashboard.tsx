"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { ACA_OVERVIEW_THRESHOLD_DAYS, type AcaOverviewPerson, type AcaOverviewSnapshot, type AcaOverviewThresholdDays } from "@/lib/enrollment/aca-overview-types";
import { applyResponsibleAssignment, reconcileAssignedRow } from "@/lib/enrollment/aca-overview-assign";
import { enrollmentTintsPastDue, isEnrollmentPastDue } from "@/lib/enrollment/due-schedule";
import { enrollmentStateBadgeStyle } from "@/lib/enrollment/option-badge";
import { formatEmailAsName } from "@/lib/tasks/people";
import type { EnrollmentProgram } from "@/lib/enrollment/types";
import { AvatarStack, Initials } from "../../tasks/_components/board-ui";
import { AcaAssignPicker } from "./AcaAssignPicker";
import { AcaOverviewScorecards } from "./AcaOverviewScorecards";
import { AcaOverviewSkeleton } from "./AcaOverviewSkeleton";
import { AcaStageDetailsTable } from "./AcaStageDetailsTable";
import { CarrierProductChart, CohortChart, GroupStageChart, OutcomeBarChart, PipelineChart, ShareDonut, WorkloadChart } from "./AcaOverviewCharts";
import { CARD_CLASS } from "../../_dashboard-shared/PcOverviewScoreCards";
import { usePendingKeys } from "@/lib/collaboration/use-pending-keys";

type Props = { program: EnrollmentProgram; from: string; to: string; years: readonly string[]; agents: readonly string[]; onOpenRecord: (id: string) => void };

const overviewSnapshotCache = new Map<string, AcaOverviewSnapshot>();

function overviewCacheKey(program: EnrollmentProgram, from: string, to: string, years: readonly string[], agents: readonly string[]): string {
  return `${program}|${from}|${to}|${[...years].sort().join(",")}|${[...agents].sort().join(",")}`;
}

function rememberOverviewSnapshot(key: string, snapshot: AcaOverviewSnapshot): void {
  overviewSnapshotCache.delete(key);
  overviewSnapshotCache.set(key, snapshot);
  while (overviewSnapshotCache.size > 8) {
    const oldest = overviewSnapshotCache.keys().next().value;
    if (!oldest) break;
    overviewSnapshotCache.delete(oldest);
  }
}

const OVERVIEW_PROGRAM_LABEL: Record<EnrollmentProgram, string> = {
  aca: "ACA",
  medicare: "Medicare",
  medicaid: "Medicaid",
  other_service: "Other Service",
};

export function AcaOverviewDashboard({ program, from, to, years, agents, onOpenRecord }: Props) {
  const programLabel = OVERVIEW_PROGRAM_LABEL[program];
  const cacheKey = overviewCacheKey(program, from, to, years, agents);
  const yearsParam = years.join("\u0001");
  const agentsParam = agents.join("\u0001");
  const [snapshot, setSnapshot] = useState<AcaOverviewSnapshot | null>(() => overviewSnapshotCache.get(cacheKey) ?? null);
  const [matrixMode, setMatrixMode] = useState<"occupancy" | "speed">("occupancy");
  const [threshold, setThreshold] = useState<AcaOverviewThresholdDays | null>(null);
  const [editingQueue, setEditingQueue] = useState(false);
  // Ô tick hàng đợi đổi ngay qua lớp phủ; khoá theo từng người, không khoá cả
  // danh sách (plan instant feedback T2.8).
  const [queueOverrides, setQueueOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const { pending: queuePendingKeys, start: startQueueKey, finish: finishQueueKey } = usePendingKeys();
  const [queueError, setQueueError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !overviewSnapshotCache.has(cacheKey)); const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  // Đo vùng cuộn chứa Overview để thẻ biểu đồ lớn cao vừa đúng một màn hình
  // (user: "chart phải nằm trong màn hình"). CSS dùng biến --overview-viewport.
  const rootRef = useRef<HTMLDivElement>(null);
  // Khung trang chỉ có khi đã có snapshot (lúc đầu là skeleton), nên đo lại khi đổi.
  const hasSnapshot = snapshot !== null;
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let scroller: HTMLElement | null = root.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const target = scroller ?? document.documentElement;
    const apply = () => root.style.setProperty("--overview-viewport", `${target.clientHeight}px`);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasSnapshot]);
  /** true khi snapshot mới đã được áp. */
  const load = useCallback(async (): Promise<boolean> => {
    const current = ++sequence.current; setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      params.set("program", program);
      if (threshold !== null) params.set("thresholdDays", String(threshold));
      if (from) params.set("from", from); if (to) params.set("to", to);
      for (const year of yearsParam ? yearsParam.split("\u0001") : []) params.append("year", year);
      for (const agent of agentsParam ? agentsParam.split("\u0001") : []) params.append("agent", agent);
      const response = await fetch(`/api/enrollment/aca-overview?${params}`, { cache: "no-store" });
      const payload = await response.json().catch(() => null) as AcaOverviewSnapshot | { error?: string } | null;
      if (!response.ok) throw new Error(payload && "error" in payload ? payload.error : `Could not load ${programLabel} overview.`);
      if (current === sequence.current) {
        const nextSnapshot = payload as AcaOverviewSnapshot;
        rememberOverviewSnapshot(cacheKey, nextSnapshot);
        setSnapshot(nextSnapshot);
        return true;
      }
      return false;
    } catch (cause) { if (current === sequence.current) setError(cause instanceof Error ? cause.message : `Could not load ${programLabel} overview.`); return false; }
    finally { if (current === sequence.current) setLoading(false); }
  }, [agentsParam, cacheKey, from, program, programLabel, threshold, to, yearsParam]);
  // Fetching the snapshot is the external synchronization this effect owns.
  // The loader also updates loading/error state while handling the request.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); return () => { sequence.current += 1; }; }, [load]);
  // Every hook must run before the guards below. These early returns fire while
  // the first snapshot is loading, so a hook placed after them is skipped on
  // that render and called on the next one — which is exactly the "rendered
  // more hooks than during the previous render" crash.
  const handleToggleQueue = useCallback(async (email: string, enabled: boolean) => {
    if (!startQueueKey(email)) return;
    setQueueError(null);
    const setOverride = (value: boolean | null) => setQueueOverrides((current) => {
      const next = new Map(current);
      if (value === null) next.delete(email); else next.set(email, value);
      return next;
    });
    setOverride(enabled);
    try {
      const response = await fetch("/api/enrollment/aca-overview/queue-members", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, enabled, program }) });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? "Could not update the assignment queue.");
      // Thẻ hàng đợi (Open, Over limit, lần gán cuối) do server tính: tải lại
      // chạy nền, bỏ lớp phủ khi snapshot mới đã về. Tải lại hỏng thì giữ lớp
      // phủ — nó đúng với server hơn snapshot cũ.
      void load().then((applied) => { if (applied) setOverride(null); });
    } catch (cause) {
      setOverride(null);
      setQueueError(cause instanceof Error ? cause.message : "Could not update the assignment queue.");
    } finally { finishQueueKey(email); }
  }, [finishQueueKey, load, program, startQueueKey]);
  if (loading && !snapshot) {
    return <AcaOverviewSkeleton label={`Loading ${programLabel} overview`} />;
  }
  if (error && !snapshot) return <Message error={error} onRetry={() => void load()} />;
  if (!snapshot) return <Message>No {programLabel} overview data.</Message>;
  const period = snapshot.period.from && snapshot.period.to ? `${snapshot.period.from} – ${snapshot.period.to}` : "All dates";
  const yearText = snapshot.years?.length ? `Year ${snapshot.years.join(", ")}` : "All years";
  const agentText = !snapshot.agents?.length ? "All agents" : snapshot.agents.length === 1 ? formatEmailAsName(snapshot.agents[0]) : `${snapshot.agents.length} agents`;
  const enrolledLabel = snapshot.scorecards.enrolledStageLabel;
  const breakdowns = snapshot.breakdowns;
  // Tắt khỏi hàng đợi thì ẩn thẻ ngay; bật thì chờ server trả thẻ thật.
  const visibleQueue = snapshot.queue.filter((card) => queueOverrides.get(card.email) !== false);
  // Bảng People / Owner × stage: ẩn tài khoản không có việc (danh sách gồm mọi
  // người có quyền làm, phần lớn toàn số 0). Người thật xếp theo số deal đang mở.
  const activePeople = snapshot.people.filter((row) => row.kind === "person" && (row.holding > 0 || row.doneInPeriod > 0));
  const peopleRows = [
    ...activePeople.sort((a, b) => b.holding - a.holding || (a.name ?? "").localeCompare(b.name ?? "")),
    ...snapshot.people.filter((row) => row.kind !== "person"),
  ];
  // Chương trình không dùng trường này (Medicare không có Payment/Platform, Medicaid/Other
  // Service không có Carrier) thì ẩn hẳn thẻ thay vì vẽ một vòng "Not set".
  const showPayment = enrolledLabel != null && hasChosenValue(breakdowns.payment);
  const showPlatform = hasChosenValue(breakdowns.platform);
  const hiddenPeople = snapshot.people.filter((row) => row.kind === "person").length - activePeople.length;
  const matrixRows = snapshot.matrix.rows.filter((row) => matrixMode === "speed" ? Boolean(row.email && snapshot.personStageTiming.cells[row.email]) : row.cells.some((cell) => cell.tasks > 0));
  const people = snapshot.people.filter((person) => person.email).map((person) => ({ email: person.email!, name: person.name, canWork: true, queueEnabled: true }));
  const handleAssigned = (recordId: string, email: string | null, updatedAt?: string) => setSnapshot((current) => {
    if (!current) return current;
    const wasUnassigned = current.unassigned.some((row) => row.recordId === recordId);
    const movedFromUnassigned = Boolean(email) && wasUnassigned;
    const movedToUnassigned = !email && !wasUnassigned;
    return {
      ...current,
      actions: reconcileAssignedRow(applyResponsibleAssignment(current.actions, recordId, email), recordId, updatedAt),
      unassigned: email ? current.unassigned.filter((row) => row.recordId !== recordId) : reconcileAssignedRow(current.unassigned, recordId, updatedAt),
      scorecards: movedFromUnassigned || movedToUnassigned
        ? { ...current.scorecards, unassigned: Math.max(0, current.scorecards.unassigned + (movedToUnassigned ? 1 : -1)) }
        : current.scorecards,
      people: current.people.map((row) => {
        if (row.kind === "person" && row.email === email) return { ...row, holding: row.holding + 1 };
        if (row.kind === "unassigned" && movedFromUnassigned) return { ...row, holding: Math.max(0, row.holding - 1) };
        if (row.kind === "unassigned" && movedToUnassigned) return { ...row, holding: row.holding + 1 };
        if (row.kind === "team" && movedFromUnassigned) return { ...row, holding: row.holding + 1 };
        if (row.kind === "team" && movedToUnassigned) return { ...row, holding: Math.max(0, row.holding - 1) };
        return row;
      }),
    };
  });
  return <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[#f7f9fc]">
    <div ref={rootRef} className="mx-auto w-full max-w-[1480px] space-y-5 px-4 pb-8 pt-1 sm:px-6">
      <div className={`${CARD_CLASS} flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5`}>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#667085]">
            <span>Attention threshold</span>
            <ThresholdSelect value={threshold ?? snapshot.thresholdDays} onChange={setThreshold} />
          </div>
          <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#cfd8e5] bg-white px-3 text-xs font-bold text-[#344054] transition hover:border-[#0c66e4] hover:text-[#0c66e4]"><RefreshCw className="h-3.5 w-3.5" />Refresh</button>
          <p className="text-xs text-[#667085]">Created-date cohort · <span className="font-semibold text-[#344054]">{period}</span> · <span className="font-semibold text-[#344054]">{yearText}</span> · <span className="font-semibold text-[#344054]">{agentText}</span></p>
        </div>
        <p className="text-xs text-[#98a2b3]">Snapshot {new Date(snapshot.generatedAt).toLocaleString()}</p>
      </div>
      <AcaOverviewScorecards scorecards={snapshot.scorecards} cohort={snapshot.cohort} thresholdDays={snapshot.thresholdDays} />
      <div className="grid gap-3 xl:grid-cols-2">
        <ChartCard fit title="Pipeline by stage" caption={`Every enrollment in each stage. Orange = open without an owner; red = waiting ≥ ${snapshot.thresholdDays} days; grey = final stages.`}>
          <PipelineChart rows={snapshot.pipeline} thresholdDays={snapshot.thresholdDays} fill />
        </ChartCard>
        <ChartCard fit title="New enrollments & outcome" caption={`By created ${snapshot.cohort.granularity}, split by where each enrollment is now. The line is the share that reached ${enrolledLabel ?? "Enrolled"} (weeks with 5+ enrollments).`}>
          <CohortChart cohort={snapshot.cohort} enrolledLabel={enrolledLabel} fill />
        </ChartCard>
      </div>
      {breakdowns.carriers.length > 0 ? <CarrierCard breakdowns={breakdowns} pipeline={snapshot.pipeline} /> : null}
      <div className="grid gap-3 xl:grid-cols-2">
        <ChartCard fit title="By agent" caption={`Enrollments per agent; the end of each bar shows total · % reached ${enrolledLabel ?? "Enrolled"}.`}>
          <OutcomeBarChart rows={breakdowns.agents} enrolledLabel={enrolledLabel} ariaLabel="Enrollments by agent and outcome" fill />
        </ChartCard>
        <ChartCard fit title="Workload by owner" caption={`Open enrollments each owner holds (top 15). Red = waiting ≥ ${snapshot.thresholdDays} days in stage. Unassigned work is in the pipeline above.`}>
          <WorkloadChart rows={snapshot.people} thresholdDays={snapshot.thresholdDays} fill />
        </ChartCard>
      </div>
      {showPayment || showPlatform ? (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {showPayment ? (
            <ChartCard title="Payment status" caption={`Enrollments that reached ${enrolledLabel ?? "Enrolled"}.`}>
              <ShareDonut rows={breakdowns.payment} ariaLabel="Payment status of enrolled cases" centerLabel="enrolled" />
            </ChartCard>
          ) : null}
          {showPlatform ? (
            <ChartCard title="Platform" caption="All enrollments in the period.">
              <ShareDonut rows={breakdowns.platform} ariaLabel="Enrollments by platform" centerLabel="enrollments" />
            </ChartCard>
          ) : null}
        </div>
      ) : null}
    <section className={`${CARD_CLASS} overflow-hidden`}><Header title="Stage details" caption={`Every deal in each stage — same counts as the pipeline chart. Customers = sum of Household number. Final stages show counts only.`}/><AcaStageDetailsTable rows={snapshot.stageTable} thresholdDays={snapshot.thresholdDays} /></section>
    <ActionSection title="Needs action" program={program} rows={snapshot.actions} onOpenRecord={onOpenRecord} people={people} onAssigned={handleAssigned}/>
    <section className={`${CARD_CLASS} overflow-hidden`}><Header title="People" caption={`Open deals each enrollment owner holds now. People with no open or completed deals are hidden (${hiddenPeople}).`}/><div className="max-h-[420px] overflow-auto"><table className="w-full min-w-[820px] table-fixed text-sm"><thead className="sticky top-0 z-10 whitespace-nowrap bg-[#fafbfc] text-left text-[11px] font-bold uppercase tracking-wide text-[#6b778c]"><tr className="divide-x divide-[#e6eaf0]"><th className="w-[28%] px-4 py-3">Owner</th><th title="Open deals currently assigned" className="w-[16%] px-4 py-3 text-right">Open deals</th><th title={`Open deals in their current stage for ${snapshot.thresholdDays} days or more`} className="w-[16%] px-4 py-3 text-right">Waiting ≥ {snapshot.thresholdDays}d</th><th title={`Open deals with no work activity for ${snapshot.thresholdDays} days or more`} className="w-[16%] px-4 py-3 text-right">No activity ≥ {snapshot.thresholdDays}d</th><th title="Median time open deals have been in their current stage" className="w-[14%] px-4 py-3 text-right">Median wait</th><th title="Deals completed in the period" className="w-[10%] px-4 py-3 text-right">Completed</th></tr></thead><tbody>{peopleRows.map((row) => <tr key={row.email ?? row.kind} className={`divide-x divide-[#e6eaf0] border-t border-[#ebecf0] ${row.kind === "person" ? "" : "bg-[#fafbfc] font-semibold"}`}><td className="whitespace-nowrap px-4 py-3 font-semibold text-[#42526e]">{row.name ?? (row.email ? formatEmailAsName(row.email) : "Unassigned")}</td><td className="whitespace-nowrap px-4 py-3 text-right font-bold">{row.holding}</td><td className="whitespace-nowrap px-4 py-3 text-right">{row.stuck}</td><td className="whitespace-nowrap px-4 py-3 text-right">{row.silent}</td><td className="whitespace-nowrap px-4 py-3 text-right">{formatDays(row.medianWaitDays)}</td><td className="whitespace-nowrap px-4 py-3 text-right">{row.doneInPeriod}</td></tr>)}</tbody></table></div></section>
    <section className={`${CARD_CLASS} overflow-hidden`}><div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ebecf0] px-4 py-3"><div><h2 className="text-[15px] font-bold text-slate-900">Owner × stage</h2><p className="mt-0.5 text-xs text-[#6b778c]">{matrixMode === "occupancy" ? `Open deals by owner and stage; "late" = waiting ${snapshot.thresholdDays} days or more. Owners with no open deals are hidden.` : "Median time each owner takes per stage. Fewer than 10 completed deals shows —."}</p></div><div className="inline-flex rounded border border-[#cfd8e5] p-0.5 text-xs font-bold"><button type="button" onClick={() => setMatrixMode("occupancy")} className={`rounded px-2 py-1 ${matrixMode === "occupancy" ? "bg-[#e9f2ff] text-[#0c66e4]" : "text-[#6b778c]"}`}>Current workload</button><button type="button" onClick={() => setMatrixMode("speed")} className={`rounded px-2 py-1 ${matrixMode === "speed" ? "bg-[#e9f2ff] text-[#0c66e4]" : "text-[#6b778c]"}`}>Completion speed</button></div></div><div className="max-h-[420px] overflow-auto"><table className="w-full table-fixed text-sm" style={{ minWidth: 180 + snapshot.matrix.stageLabels.length * 140 }}><thead className="sticky top-0 z-10 whitespace-nowrap bg-[#fafbfc] text-left text-[11px] font-bold tracking-wide text-[#6b778c]"><tr className="divide-x divide-[#e6eaf0]"><th className="sticky left-0 z-10 w-[180px] whitespace-nowrap bg-[#fafbfc] px-4 py-3">Owner</th>{snapshot.matrix.stageLabels.map((label, index) => <th key={snapshot.matrix.stageIds[index] ?? `stage-${index}`} className="w-[140px] truncate whitespace-nowrap px-3 py-3 text-right" title={label}>{label}</th>)}</tr></thead><tbody>{matrixRows.map((row) => <tr key={row.email ?? row.name ?? "unassigned"} className="divide-x divide-[#e6eaf0] border-t border-[#ebecf0]"><td className="sticky left-0 z-10 w-[180px] whitespace-nowrap bg-white px-4 py-3 font-semibold text-[#42526e]">{row.name ?? "Unassigned"}</td>{row.cells.map((cell, index) => <td key={snapshot.matrix.stageIds[index] ?? `stage-${index}`} className="whitespace-nowrap px-4 py-3 text-right">{matrixMode === "occupancy" ? (cell.tasks === 0 ? <span className="text-[#c1c7d0]">0</span> : <><span className="font-bold">{cell.tasks}</span>{cell.stuck ? <span className="ml-1 text-xs font-semibold text-[#c9372c]" title={`${cell.stuck} waiting ${snapshot.thresholdDays} days or more`}>· {cell.stuck} late</span> : null}</>) : row.email ? <span className="font-bold text-[#42526e]">{snapshot.personStageTiming.cells[row.email]?.[snapshot.matrix.stageIds[index]]?.medianDays == null ? "—" : `${snapshot.personStageTiming.cells[row.email][snapshot.matrix.stageIds[index]].medianDays}d`}</span> : "—"}</td>)}</tr>)}</tbody></table></div></section>
    <section className={`${CARD_CLASS} overflow-hidden`}><div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ebecf0] px-4 py-3"><div><h2 className="text-[15px] font-bold text-slate-900">Assignment queue</h2><p className="mt-0.5 text-xs text-[#6b778c]">Never assigned first, then oldest assignment. Open = currently assigned; over limit = waiting too long. · {period}</p></div><button type="button" onClick={() => { setEditingQueue((value) => !value); setQueueError(null); }} className="rounded border border-[#cfd8e5] bg-white px-3 py-1.5 text-xs font-bold text-[#344054]">{editingQueue ? "Done" : "Edit queue"}</button></div>{editingQueue ? <div className="border-b border-[#ebecf0] bg-[#fbfdff] px-4 py-3">{queueError ? <p className="mb-2 rounded border border-[#ffbdad] bg-[#ffebe6] px-3 py-2 text-xs font-semibold text-[#bf2600]">{queueError}</p> : null}<div className="max-h-[420px] grid gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{snapshot.people.filter((person) => person.email).map((person) => { const email = person.email!; const enabled = queueOverrides.get(email) ?? snapshot.queue.some((card) => card.email === email); return <label key={email} className={`flex items-center justify-between gap-3 rounded border px-3 py-2 text-sm font-semibold ${enabled ? "border-[#b3d4ff] bg-white text-[#172b4d]" : "border-[#dfe3ea] bg-[#f4f5f7] text-[#667085]"}`}><span className="min-w-0 truncate">{person.name ?? email}</span><input type="checkbox" checked={enabled} disabled={queuePendingKeys.has(email)} onChange={(event) => void handleToggleQueue(email, event.target.checked)} className="h-4 w-4 shrink-0 rounded border-[#c1c7d0] disabled:opacity-50" /></label>; })}</div></div> : null}<div className="flex gap-3 overflow-x-auto p-4 pb-5">{visibleQueue.map((person) => <div key={person.email} className="min-w-[180px] rounded-lg border border-[#dfe1e6] bg-[#fafbfc] p-3"><p className="font-bold text-[#172b4d]">{person.name ?? person.email}</p><p className="mt-2 text-xs text-[#6b778c]">Open <b>{person.holding}</b> · Over limit <b>{person.stuck}</b></p><p className="mt-1 text-[11px] text-[#8993a4]">{person.lastAssignedAt ? `Last assigned ${new Date(person.lastAssignedAt).toLocaleDateString()}` : "Never assigned"}</p></div>)}{visibleQueue.length === 0 ? <p className="text-sm text-[#8993a4]">Nobody is enabled in the queue.</p> : null}</div></section>
    <ActionSection title="Unassigned" program={program} rows={snapshot.unassigned} onOpenRecord={onOpenRecord} people={people} onAssigned={handleAssigned} assignable/>
    </div>
  </div>;
}
function hasChosenValue(rows: AcaOverviewSnapshot["breakdowns"]["platform"]) {
  return rows.some((row) => row.key !== "__none" && row.count > 0);
}
function Header({ title, caption, action }: { title: string; caption: string; action?: ReactNode }) { return <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 px-[18px] py-3"><div className="min-w-0 flex-1"><h2 className="text-[15px] font-bold text-slate-900">{title}</h2><p className="mt-0.5 text-xs text-slate-500">{caption}</p></div>{action}</div>; }
/** Theo hãng gốc: chia theo sản phẩm (mặc định) hoặc theo stage hiện tại. */
function CarrierCard({ breakdowns, pipeline }: { breakdowns: AcaOverviewSnapshot["breakdowns"]; pipeline: AcaOverviewSnapshot["pipeline"] }) {
  const [mode, setMode] = useState<"product" | "stage">("product");
  const none = breakdowns.withoutCarrier.toLocaleString("en-US");
  const caption =
    mode === "product"
      ? `Carriers grouped by company, split by product (e.g. Ambetter EPO / HMO). ${none} enrollments have no carrier yet.`
      : `Where each carrier's enrollments are now. ${none} enrollments have no carrier yet.`;
  return (
    <section className={`${CARD_CLASS} flex min-w-0 flex-col overflow-hidden`} style={FIT_SCREEN_STYLE}>
      <Header
        title="By carrier"
        caption={caption}
        action={
          <div role="tablist" aria-label="Split carriers by" className="inline-flex shrink-0 rounded-lg border border-[#cfd8e5] bg-[#f7f8fa] p-0.5 text-xs font-bold">
          {(["product", "stage"] as const).map((value) => (
            <button key={value} type="button" role="tab" aria-selected={mode === value} onClick={() => setMode(value)} className={`rounded-md px-3 py-1 ${mode === value ? "bg-white text-[#0c66e4] shadow-sm" : "text-[#667085] hover:text-[#344054]"}`}>
              {value === "product" ? "By product" : "By stage"}
            </button>
          ))}
        </div>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col px-2 pb-2 pt-3">
        {mode === "product" ? <CarrierProductChart rows={breakdowns.carriers} fill /> : <GroupStageChart rows={breakdowns.carriers} stages={pipeline} ariaLabel="Enrollments by carrier and stage" fill />}
      </div>
    </section>
  );
}
/** Thẻ biểu đồ lớn cao đúng vùng nhìn thấy (trừ khoảng đệm), không thấp hơn 380px. */
const FIT_SCREEN_STYLE = { height: "max(380px, calc(var(--overview-viewport, 100dvh) - 24px))" };
function ChartCard({ title, caption, children, className = "", fit = false }: { title: string; caption: string; children: ReactNode; className?: string; fit?: boolean }) {
  return <section className={`${CARD_CLASS} flex min-w-0 flex-col overflow-hidden ${className}`} style={fit ? FIT_SCREEN_STYLE : undefined}><Header title={title} caption={caption} /><div className="flex min-h-0 flex-1 flex-col px-2 pb-2 pt-3">{children}</div></section>;
}
function ThresholdSelect({ value, onChange }: { value: AcaOverviewThresholdDays; onChange: (value: AcaOverviewThresholdDays) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Attention threshold"
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex h-9 min-w-[7.5rem] items-center justify-between gap-3 rounded-lg border bg-white px-3 text-xs font-bold text-[#344054] shadow-sm outline-none transition ${open ? "border-[#0c66e4] ring-2 ring-[#dbeafe]" : "border-[#cfd8e5] hover:border-[#0c66e4]"}`}
      >
        <span>{value} days</span>
        <ChevronDown className={`h-4 w-4 text-[#667085] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div role="listbox" aria-label="Attention threshold options" className="absolute left-0 top-full z-40 mt-2 w-full min-w-[7.5rem] rounded-xl border border-[#dbe2eb] bg-white p-1.5 shadow-[0_12px_28px_rgba(22,35,58,0.16)]">
          {ACA_OVERVIEW_THRESHOLD_DAYS.map((option) => {
            const selected = option === value;
            return (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold transition ${selected ? "bg-[#e9f2ff] text-[#0c66e4]" : "text-[#344054] hover:bg-[#f4f7fb]"}`}
              >
                <span>{option} days</span>
                {selected ? <Check className="h-4 w-4" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
function ActionSection({ title, program, rows, onOpenRecord, people, onAssigned, assignable = false }: { title: string; program: EnrollmentProgram; rows: AcaOverviewSnapshot["actions"]; onOpenRecord: (id: string) => void; people: readonly AcaOverviewPerson[]; onAssigned: (recordId: string, email: string | null, updatedAt?: string) => void; assignable?: boolean }) {
  const pageSize = 20;
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  // Quá hạn Due Date thì dòng hồng đỏ nhạt, như bảng List. Các dòng ở đây đều là
  // record đang chạy (chưa đóng) nên chỉ cần xét hạn.
  const now = new Date();
  return <section className={`${CARD_CLASS} overflow-hidden`}><Header title={title} caption="Sorted by the longest stage wait or time since the last update."/><div className="max-h-[420px] overflow-auto">{rows.length === 0 ? <p className="px-4 py-6 text-sm text-[#8993a4]">Nothing currently matches.</p> : <table className="w-full min-w-[1080px] table-fixed text-sm"><thead className="sticky top-0 z-10 whitespace-nowrap bg-[#fafbfc] text-left text-[11px] font-bold uppercase tracking-wide text-[#6b778c]"><tr className="divide-x divide-[#e6eaf0]"><th className="sticky left-0 z-20 w-[23%] border-r border-[#ebecf0] bg-[#fafbfc] px-3 py-2.5">Client name</th><th className="w-[13%] px-3 py-2.5">Agent</th><th className="w-[18%] px-3 py-2.5">Enrollment owner</th><th className="w-[13%] px-3 py-2.5">Caller</th><th className="w-[10%] px-3 py-2.5">Created</th><th className="w-[11%] px-3 py-2.5">Last update</th><th className="w-[12%] px-3 py-2.5">Stage</th></tr></thead><tbody>{visible.map((row) => { const pastDue = enrollmentTintsPastDue(program) && isEnrollmentPastDue({ due_date: row.dueDate, closed_at: null }, now); return <tr key={row.recordId} className={`group min-h-11 divide-x divide-[#e6eaf0] border-t border-[#ebecf0] align-middle transition ${pastDue ? "bg-[#fdecef] hover:bg-[#fbdde3]" : "bg-white hover:bg-[#f7f8f9]"}`}><td className={`sticky left-0 z-10 w-[23%] border-r border-[#dfe1e6] px-3 py-2.5 ${pastDue ? "bg-[#fdecef] group-hover:bg-[#fbdde3]" : "bg-white group-hover:bg-[#f7f8f9]"}`}><button type="button" onClick={() => onOpenRecord(row.recordId)} className="block min-w-0 max-w-full truncate rounded px-1.5 py-1 text-left text-sm font-medium text-[#172b4d] transition hover:bg-[#f4f5f7] hover:text-[#0c66e4]" title={row.clientName ?? row.taskId ?? row.recordId}>{row.clientName ?? row.taskId ?? row.recordId}</button></td><td className="whitespace-nowrap px-3 py-2.5"><AcaPersonCell email={row.agentEmail} people={people} /></td><td className="px-3 py-2.5">{assignable ? <AcaAssignPicker recordId={row.recordId} expectedUpdatedAt={row.updatedAt} people={people} currentEmail={row.responsibleEmail} onAssigned={(email, updatedAt) => onAssigned(row.recordId, email, updatedAt)}/> : <AcaPersonCell email={row.responsibleEmail} people={people} />}</td><td className="px-3 py-2.5"><AcaPersonCell email={row.callerEmail} people={people} /></td><td className="whitespace-nowrap px-3 py-2.5 text-xs font-semibold text-[#42526e]" title={row.createdAt}>{formatActionDate(row.createdAt)}</td><td className="whitespace-nowrap px-3 py-2.5 text-xs font-semibold text-[#42526e]" title={row.lastActivityAt ?? undefined}>{formatActionDate(row.lastActivityAt)}</td><td className="px-3 py-2.5"><AcaStageCell label={row.stageLabel} color={row.stageColor} /></td></tr>; })}</tbody></table>}</div>{pageCount > 1 ? <div className="flex items-center justify-between border-t border-[#ebecf0] px-3 py-2 text-xs font-semibold text-[#6b778c]"><span>Page {currentPage + 1} of {pageCount}</span><div className="flex gap-2"><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="rounded border border-[#cfd8e5] px-2 py-1 disabled:opacity-40">Previous</button><button type="button" disabled={currentPage === pageCount - 1} onClick={() => setPage(currentPage + 1)} className="rounded border border-[#cfd8e5] px-2 py-1 disabled:opacity-40">Next</button></div></div> : null}</section>;
}
function Message({ children, error, onRetry }: { children?: ReactNode; error?: string; onRetry?: () => void }) { return <div className={`rounded-lg border px-4 py-5 text-sm font-semibold ${error ? "border-[#ffbdad] bg-[#ffebe6] text-[#bf2600]" : "border-[#e6eaf0] bg-white text-[#6b778c]"}`}>{error ?? children}{onRetry ? <button type="button" onClick={onRetry} className="ml-3 rounded border border-current px-2 py-1 text-xs">Retry</button> : null}</div>; }
function AcaPersonCell({ email, people }: { email: string | null; people: readonly AcaOverviewPerson[] }) { const label = displayPerson(email, people); return email ? <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[#42526e]" title={label}><Initials email={email} label={label} /><span className="min-w-0 truncate">{label}</span></span> : <span className="flex min-w-0 items-center gap-1.5 text-xs text-[#97a0af]"><AvatarStack emails={[]} /><span className="truncate">Unassigned</span></span>; }
function AcaStageCell({ label, color }: { label: string | null; color: string | null }) { const displayLabel = label ?? "Unassigned"; const style = enrollmentStateBadgeStyle(color ? { color } : null); return <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded px-2 py-1 text-[11px] font-bold uppercase leading-none tracking-wide" style={{ backgroundColor: style.bg, color: style.fg }} title={displayLabel}><span className="min-w-0 truncate">{displayLabel}</span></span>; }
function displayPerson(email: string | null, people: readonly AcaOverviewPerson[]) { if (!email) return "Unassigned"; return people.find((person) => person.email === email)?.name?.trim() || formatEmailAsName(email); }
function formatActionDate(value: string | null | undefined) { if (!value) return "No activity"; const date = new Date(value); return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); }
function formatDays(value: number | null) { return value == null ? "—" : `${Number.isInteger(value) ? value : value.toFixed(1)}d`; }
