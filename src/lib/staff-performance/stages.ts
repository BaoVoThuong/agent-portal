// Phân loại stage Enrollment cho Staff Performance, dùng đúng luật của
// Enrollment Overview (lib/enrollment/aca-overview-enrolled.ts) để hai dashboard
// đếm "đã enroll / hoàn tất / mất" như nhau. SQL nhận kết quả này làm tham số.
import {
  isCompletedStage,
  isDeadEndStage,
  isLostStage,
  reachedEnrolledStageIds,
  stageNumber,
} from "@/lib/enrollment/aca-overview-enrolled";
import { sortEnrollmentOptions } from "@/lib/enrollment/options";
import type { EnrollmentOption, EnrollmentProgram } from "@/lib/enrollment/types";
import type { StaffStage } from "./types";

/**
 * Stage của một chương trình, theo thứ tự quy trình.
 * - order: chương trình có stage đánh số (ACA, Medicare) thì lấy số ("6-Enrolled" → 6),
 *   stage không số ("Can not contact") không có thứ tự nên không tính tới/lùi;
 *   chương trình không đánh số (Medicaid, Other Service) lấy thứ tự kéo-thả.
 * - lost: stage mất (Terminated, Cancelled, Denied…) hoặc ngõ cụt (ID card unavailable).
 * - open: còn đang làm — không Final, không mất.
 */
export function classifyProgramStages(program: EnrollmentProgram, options: readonly EnrollmentOption[]): StaffStage[] {
  const stages = sortEnrollmentOptions(options.filter((option) => option.set_key === "stage"));
  const numbered = stages.some((stage) => stageNumber(stage) !== null);
  const reached = reachedEnrolledStageIds(stages);
  return stages.map((stage, index) => {
    const lost = isLostStage(stage) || isDeadEndStage(stage);
    return {
      id: stage.id,
      program,
      label: stage.label,
      order: numbered ? stageNumber(stage) : index + 1,
      position: stage.position,
      reached: reached.has(stage.id),
      completed: isCompletedStage(stage),
      lost,
      open: !stage.is_terminal && !lost,
      archived: Boolean(stage.archived_at),
    };
  });
}

/** Tham số cho các hàm SQL staff_perf_*. */
export function stageParams(stages: readonly StaffStage[]) {
  const order: Record<string, number> = {};
  for (const stage of stages) if (stage.order !== null) order[stage.id] = stage.order;
  return {
    reached: stages.filter((stage) => stage.reached).map((stage) => stage.id),
    completed: stages.filter((stage) => stage.completed).map((stage) => stage.id),
    lost: stages.filter((stage) => stage.lost).map((stage) => stage.id),
    open: stages.filter((stage) => stage.open).map((stage) => stage.id),
    order,
  };
}
