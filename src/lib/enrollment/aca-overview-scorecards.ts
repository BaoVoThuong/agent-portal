import { isTerminalStage, orderStages } from "./aca-overview-stages";
import { daysInStage, daysSilent, isSilent, isStuck, medianDays } from "./aca-overview-timing";
import { MIN_DURATION_SAMPLE } from "./stage-time";
import { enrollmentIsOverdue } from "./helpers";
import { findEnrolledStage, isAtOrPastEnrolled, isCompletedStage, isDeadEndStage, reachedEnrolledStageIds } from "./aca-overview-enrolled";
import type { AcaOverviewInput, AcaOverviewRecord, AcaOverviewScorecards } from "./aca-overview-types";
import type { EnrollmentOption } from "./types";
const normalizedStageLabel = (stage: EnrollmentOption | undefined) => (stage?.label ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const isUnavailableStage = (stage: EnrollmentOption | undefined) => normalizedStageLabel(stage).endsWith("id card unavailable");
const isTerminatedStage = (stage: EnrollmentOption | undefined) => normalizedStageLabel(stage).endsWith("terminated");
const ageDays = (from: string, to: Date) => { const t = new Date(from).getTime(); return Number.isFinite(t) ? Math.max(0, Math.floor((to.getTime() - t) / 86_400_000)) : null; };
export function buildScorecards(input: AcaOverviewInput): AcaOverviewScorecards {
  const byId = new Map(input.stages.map((s) => [s.id, s]));
  const active = input.records.filter((r) => !r.archived_at);
  const stageOf = (r: AcaOverviewRecord) => r.stage_id ? byId.get(r.stage_id) : undefined;
  const done = active.filter((r) => { const stage = stageOf(r); return Boolean(stage && isCompletedStage(stage)); });
  const ordered = orderStages(input.stages);
  const unavailable = active.filter((r) => isUnavailableStage(stageOf(r)));
  const terminated = active.filter((r) => isTerminatedStage(stageOf(r)));
  // The ACA stage configuration is the source of truth for whether work is
  // still open. Keep all configured Final Stages out of Open, while the three
  // ACA outcome cards below remain split by their exact stage labels.
  const terminalIds = new Set(active.filter((r) => {
    const stage = stageOf(r);
    return Boolean(stage && stage.is_terminal);
  }).map((r) => r.id));
  const open = active.filter((r) => !terminalIds.has(r.id));
  const countable = open.filter((r) => !stageOf(r) || !isTerminalStage(stageOf(r)!));
  const assignedOpen = open.filter((r) => Boolean(r.responsible_enroll_email));
  const holders = new Set(assignedOpen.map((r) => r.responsible_enroll_email));
  const timeToDone = done.map((r) => r.closed_at ? ageDays(r.created_at, new Date(r.closed_at)) : null);
  let slowestStage: AcaOverviewScorecards["slowestStage"] = null;
  for (const [stageId, seconds] of input.stageDwellMedianSeconds) {
    if (seconds === null) continue;
    const days = seconds / 86_400;
    if (!slowestStage || days > slowestStage.medianDays) slowestStage = { stageId, stageLabel: byId.get(stageId)?.label ?? "Archived stage", medianDays: Math.round(days * 10) / 10 };
  }
  const enrolledStage = findEnrolledStage(input.stages);
  const reachedStages = reachedEnrolledStageIds(input.stages);
  const reachedEnrolled = enrolledStage
    ? active.filter((r) => input.reachedRecordIds?.has(r.id) ?? isAtOrPastEnrolled(r, reachedStages)).length
    : null;
  const isReached = (r: AcaOverviewRecord) => input.reachedRecordIds?.has(r.id) ?? isAtOrPastEnrolled(r, reachedStages);
  const sumHouseholds = (rows: AcaOverviewRecord[]) => ({
    people: rows.reduce((sum, r) => sum + (r.household_size ?? 0), 0),
    missing: rows.filter((r) => r.household_size == null).length,
  });
  let households: AcaOverviewScorecards["households"] = null;
  if (active.some((r) => r.household_size !== undefined)) {
    const all = sumHouseholds(active);
    const reachedRows = enrolledStage ? sumHouseholds(active.filter(isReached)) : null;
    households = { total: all.people, totalMissing: all.missing, reached: reachedRows?.people ?? null, reachedMissing: reachedRows?.missing ?? null };
  }
  return {
    households,
    reachedEnrolled, enrolledStageLabel: enrolledStage?.label ?? null,
    totalTasks: active.length, done: done.length, open: open.length, terminated: terminated.length,
    completedStageLabels: ordered.filter(isCompletedStage).map((stage) => stage.label),
    deadEndStages: ordered.filter(isDeadEndStage).map((stage) => ({ stageId: stage.id, label: stage.label, count: active.filter((r) => r.stage_id === stage.id).length })),
    unassigned: open.filter((r) => !r.responsible_enroll_email).length,
    noActivity: countable.filter((r) => isSilent(daysSilent(r, input.now), input.thresholdDays)).length,
    stuckInStage: countable.filter((r) => isStuck(daysInStage(r, input.now), input.thresholdDays)).length,
    qcPending: open.filter((r) => Boolean(stageOf(r)?.triggers_qc && !r.qc_checked_at)).length,
    overdue: open.filter((r) => enrollmentIsOverdue(r, input.now)).length,
    // Nhãn đang dùng là "Can not contact"; "Can't Contact" cũ đã archive.
    cantContact: open.filter((r) => /^(can'?t|can ?not|cannot) contact$/.test(normalizedStageLabel(stageOf(r)))).length,
    cannotGetIdCard: unavailable.length,
    medianOpenAgeDays: medianDays(open.map((r) => ageDays(r.created_at, input.now))),
    medianTimeToDoneDays: timeToDone.filter((v) => v !== null).length >= MIN_DURATION_SAMPLE ? medianDays(timeToDone) : null,
    slowestStage,
    medianTimeInCurrentStageDays: medianDays(countable.map((r) => daysInStage(r, input.now))),
    activePeople: holders.size,
    // Assigned open records only. Dividing total open work by the number of
    // people holding work counted the unassigned queue against people who are
    // not holding it, inflating every person's apparent load.
    avgTasksPerPerson: holders.size ? assignedOpen.length / holders.size : null,
  };
}
