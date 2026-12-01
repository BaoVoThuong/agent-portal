import { compareEnrollmentOptions } from "./options";
import type { EnrollmentOption } from "./types";

export function isTerminalStage(stage: EnrollmentOption): boolean {
  // The overview and workflow share one terminal definition. The legacy
  // treat_as_terminal column remains only for database compatibility and is
  // intentionally ignored.
  return Boolean(stage.is_terminal);
}
/**
 * Thứ tự stage = thứ tự admin kéo-thả trong /config (`position`), giống List.
 * Xếp theo nhãn chỉ đúng khi nhãn có số; Medicaid / Other Service không đánh số.
 */
export function orderStages(stages: readonly EnrollmentOption[]): EnrollmentOption[] {
  return [...stages].sort(compareEnrollmentOptions);
}
export function runningStages(stages: readonly EnrollmentOption[]): EnrollmentOption[] {
  return orderStages(stages).filter((stage) => !isTerminalStage(stage));
}
