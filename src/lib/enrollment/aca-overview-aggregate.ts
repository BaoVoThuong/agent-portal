import { buildActionRows, buildUnassignedRows } from "./aca-overview-actions";
import { buildMatrix, buildPeopleRows } from "./aca-overview-people";
import { buildQueue } from "./aca-overview-queue";
import { buildBreakdowns } from "./aca-overview-breakdowns";
import { buildScorecards } from "./aca-overview-scorecards";
import { buildEnrollmentCohort, isAtOrPastEnrolled, reachedEnrolledStageIds } from "./aca-overview-enrolled";
import { buildStagePipeline, buildStageTable } from "./aca-overview-stage-table";
import type { AcaOverviewInput, AcaOverviewSnapshot } from "./aca-overview-types";
import { summarizePersonStageTiming } from "./aca-person-stage-timing";
export function aggregateAcaOverview(input: AcaOverviewInput, years: readonly string[] = []): AcaOverviewSnapshot {
  const reachedStages = reachedEnrolledStageIds(input.stages);
  const reachedRecordIds = input.reachedRecordIds ?? new Set(input.records.filter((r) => isAtOrPastEnrolled(r, reachedStages)).map((r) => r.id));
  const stageIds = input.stages.filter((stage) => !stage.is_terminal).map((stage) => stage.id);
  const emails = input.people.filter((person) => person.canWork).map((person) => person.email);
  return { generatedAt: input.now.toISOString(), period: input.period ?? { from: "", to: "" }, thresholdDays: input.thresholdDays, scorecards: buildScorecards(input), stageTable: buildStageTable(input), actions: buildActionRows(input), people: buildPeopleRows(input), matrix: buildMatrix(input), queue: buildQueue(input), unassigned: buildUnassignedRows(input), personStageTiming: summarizePersonStageTiming(input.attributedCycles ?? [], stageIds, emails), cohort: buildEnrollmentCohort({ records: input.records, stages: input.stages, reachedRecordIds }), breakdowns: buildBreakdowns({ records: input.records, stages: input.stages, optionsById: input.optionsById ?? new Map(input.stages.map((s) => [s.id, s])), peopleNames: new Map(input.people.map((p) => [p.email, p.name])), reachedRecordIds }), pipeline: buildStagePipeline(input), years: [...years] };
}
