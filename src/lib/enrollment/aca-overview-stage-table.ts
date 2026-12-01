import { isTerminalStage, orderStages } from "./aca-overview-stages";
import { daysInStage, daysSilent, isEstimatedStageAge, isSilent, isStuck, medianDays } from "./aca-overview-timing";
import type { AcaOverviewInput, AcaOverviewPipelineRow, AcaOverviewRecord, AcaOverviewStageRow } from "./aca-overview-types";
function waits(records: readonly AcaOverviewRecord[], input: AcaOverviewInput) {
  const days = records.map((r) => daysInStage(r, input.now));
  return { medianWaitDays: medianDays(days), longestWaitDays: days.reduce<number | null>((m, d) => d === null ? m : Math.max(m ?? 0, d), null), stuckCount: days.filter((d) => isStuck(d, input.thresholdDays)).length, silentCount: records.filter((r) => isSilent(daysSilent(r, input.now), input.thresholdDays)).length, estimatedCount: records.filter(isEstimatedStageAge).length };
}
/**
 * Phễu theo stage cho biểu đồ: đếm MỌI hồ sơ đang ở stage, cùng cách đếm với
 * bảng Stage details. Ẩn stage cuối trống.
 */
export function buildStagePipeline(input: AcaOverviewInput): AcaOverviewPipelineRow[] {
  const active = input.records.filter((r) => !r.archived_at);
  const rows: AcaOverviewPipelineRow[] = [];
  const known = new Set(input.stages.map((s) => s.id));
  const noStage = active.filter((r) => !r.stage_id || !known.has(r.stage_id));
  const count = (records: readonly AcaOverviewRecord[], terminal: boolean) => ({
    total: records.length,
    noOwner: terminal ? 0 : records.filter((r) => !r.responsible_enroll_email).length,
    overLimit: terminal ? 0 : records.filter((r) => r.responsible_enroll_email && isStuck(daysInStage(r, input.now), input.thresholdDays)).length,
  });
  if (noStage.length) rows.push({ stageId: null, label: "No stage", color: null, isTerminal: false, ...count(noStage, false) });
  for (const stage of orderStages(input.stages)) {
    const terminal = isTerminalStage(stage);
    const current = active.filter((r) => r.stage_id === stage.id);
    if (terminal && current.length === 0) continue;
    rows.push({ stageId: stage.id, label: stage.label, color: stage.color, isTerminal: terminal, ...count(current, terminal) });
  }
  return rows;
}
/**
 * Bảng Stage details: mỗi stage đếm MỌI deal đang ở đó (khớp biểu đồ Pipeline),
 * deal chưa có người phụ trách nằm ở cột No owner. Trước 2026-12-01 bảng tách
 * deal chưa giao sang một dòng giả "0-Unassigned" nên số từng stage lệch biểu đồ.
 * Ẩn stage cuối trống.
 */
export function buildStageTable(input: AcaOverviewInput): AcaOverviewStageRow[] {
  const active = input.records.filter((r) => !r.archived_at);
  const known = new Set(input.stages.map((s) => s.id));
  const terminalIds = new Set(input.stages.filter(isTerminalStage).map((s) => s.id));
  const openTotal = active.filter((r) => !r.stage_id || !terminalIds.has(r.stage_id)).length;
  const hasHousehold = active.some((r) => r.household_size !== undefined);
  const row = (stageId: string | null, stageLabel: string, stageColor: string | null, terminal: boolean, current: AcaOverviewRecord[]): AcaOverviewStageRow => ({
    stageId, stageLabel, stageColor, isTerminal: terminal,
    inStage: current.length,
    sharePercent: terminal || !openTotal ? null : current.length / openTotal * 100,
    customers: hasHousehold ? current.reduce((sum, r) => sum + (r.household_size ?? 0), 0) : null,
    customersMissing: hasHousehold ? current.filter((r) => r.household_size == null).length : null,
    noOwnerCount: terminal ? null : current.filter((r) => !r.responsible_enroll_email).length,
    ...(terminal ? { medianWaitDays: null, longestWaitDays: null, stuckCount: null, silentCount: null, estimatedCount: null } : waits(current, input)),
  });
  const rows: AcaOverviewStageRow[] = [];
  const noStage = active.filter((r) => !r.stage_id || !known.has(r.stage_id));
  if (noStage.length) rows.push(row(null, "No stage", null, false, noStage));
  for (const stage of orderStages(input.stages)) {
    const terminal = isTerminalStage(stage);
    const current = active.filter((r) => r.stage_id === stage.id);
    if (terminal && current.length === 0) continue;
    rows.push(row(stage.id, stage.label, stage.color, terminal, current));
  }
  return rows;
}
