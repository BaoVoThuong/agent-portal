import type { AcaOverviewCohort, AcaOverviewRecord } from "./aca-overview-types";
import type { EnrollmentOption } from "./types";

/** Nhãn stage bỏ số thứ tự đầu ("6-Enrolled" → "enrolled"). */
function bareStageLabel(stage: Pick<EnrollmentOption, "label">): string {
  return stage.label.trim().toLowerCase().replace(/\s+/g, " ").replace(/^\d+\s*[-.)]\s*/, "");
}

/** Số thứ tự đầu nhãn stage ("6-Enrolled" → 6); stage không đánh số → null. */
export function stageNumber(stage: Pick<EnrollmentOption, "label">): number | null {
  const match = /^\s*(\d+)\s*[-.)]/.exec(stage.label);
  return match ? Number(match[1]) : null;
}

/**
 * Stage đóng hồ sơ mà không chắc đã enroll: Terminated (có thể chỉ là kết thúc
 * deal, khách không cần enroll — user 2026-12-01), Can not contact, Cancelled,
 * Denied, Expired. Không bao giờ tự tính là đã qua Enrolled; chỉ tính khi lịch
 * sử stage cho thấy hồ sơ từng ở stage đã tính.
 */
export function isLostStage(stage: Pick<EnrollmentOption, "label">): boolean {
  const label = bareStageLabel(stage);
  return /terminated|cancel|denied|expired/.test(label) || /can'?t contact|can ?not contact|cannot contact/.test(label);
}

/**
 * Stage cuối khi hồ sơ hoàn tất thành công: stage Final, không phải stage mất và
 * không phải "ID card unavailable". ACA/Medicare: ID card done; Medicaid: Approved;
 * Other Service: ID card Done. Dựa vào cờ Final của stage nên chương trình mới
 * không cần thêm nhãn.
 */
export function isCompletedStage(stage: Pick<EnrollmentOption, "label" | "is_terminal">): boolean {
  return Boolean(stage.is_terminal) && !isLostStage(stage) && !/unavailable/.test(bareStageLabel(stage));
}

/**
 * Stage kết thúc mà không hoàn tất: mọi stage Final còn lại (Terminated, Cancelled,
 * Denied, Expired, ID card unavailable), cộng "ID card unavailable" của Medicare
 * (chưa đặt Final nhưng cũng là ngõ cụt).
 */
export function isDeadEndStage(stage: Pick<EnrollmentOption, "label" | "is_terminal">): boolean {
  if (isCompletedStage(stage)) return false;
  return Boolean(stage.is_terminal) || /unavailable/.test(bareStageLabel(stage));
}

/**
 * Stage Enrolled (mốc thành công) của chương trình: stage đầu tiên (theo position)
 * có nhãn bắt đầu bằng "enrolled" — ACA "6-Enrolled", Medicare "6-Enrolled-1stpayment
 * done", Other Service "Enrolled". "Ready to Enroll" không khớp. Chương trình không
 * có stage Enrolled thì lấy stage Final hoàn tất đầu tiên — Medicaid "Approved"
 * (user 2026-12-01). Không có cả hai thì null.
 */
export function findEnrolledStage(stages: readonly EnrollmentOption[]): EnrollmentOption | null {
  const live = [...stages].filter((stage) => !stage.archived_at).sort((a, b) => a.position - b.position);
  return live.find((stage) => bareStageLabel(stage).startsWith("enrolled")) ?? live.find(isCompletedStage) ?? null;
}

/**
 * Các stage tính là "đã đến Enrolled" (quyết định của user 2026-12-01: "từ
 * stage 6 trở lên là đã qua enroll", nhưng Terminated là đóng deal nên không):
 * - Stage Enrolled có số (ACA "6-Enrolled", Medicare "6-…"): mọi stage có số
 *   ≥ số đó, kể cả 11-ID card unavailable, trừ stage đóng (12-Terminated).
 *   Stage không đánh số ("Need send quote", "Can not contact") không bao giờ
 *   tính, dù position của nó đứng sau.
 * - Chương trình không đánh số (Other Service): chính stage Enrolled, cộng các
 *   stage cuối không phải "mất" (vd "ID card Done").
 */
export function reachedEnrolledStageIds(stages: readonly EnrollmentOption[]): Set<string> {
  const enrolled = findEnrolledStage(stages);
  if (!enrolled) return new Set();
  const threshold = stageNumber(enrolled);
  if (threshold !== null) {
    return new Set(stages.filter((stage) => (stageNumber(stage) ?? -1) >= threshold && !isLostStage(stage)).map((stage) => stage.id));
  }
  return new Set(
    stages.filter((stage) => stage.id === enrolled.id || (stage.is_terminal && !isLostStage(stage))).map((stage) => stage.id),
  );
}

/** Đang đứng ở stage từ Enrolled trở đi (không cần lịch sử). */
export function isAtOrPastEnrolled(record: Pick<AcaOverviewRecord, "stage_id">, reachedStageIds: ReadonlySet<string>): boolean {
  return Boolean(record.stage_id && reachedStageIds.has(record.stage_id));
}

const MS_PER_DAY = 86_400_000;
const MAX_WEEKS = 26;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Thứ Hai đầu tuần (UTC) của một ngày. */
function weekStart(date: Date): Date {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day;
}

/**
 * Hồ sơ theo tuần tạo (dài hơn 26 tuần thì theo tháng), mỗi cột chia theo kết
 * quả hiện tại: đã đến Enrolled / đóng mà chưa Enrolled / còn đang làm.
 */
export function buildEnrollmentCohort(input: {
  records: readonly AcaOverviewRecord[];
  stages: readonly EnrollmentOption[];
  reachedRecordIds: ReadonlySet<string>;
}): AcaOverviewCohort {
  const byId = new Map(input.stages.map((stage) => [stage.id, stage]));
  const dated = input.records
    .filter((record) => !record.archived_at)
    .map((record) => ({ record, at: new Date(record.created_at) }))
    .filter(({ at }) => Number.isFinite(at.getTime()));
  if (dated.length === 0) return { granularity: "week", points: [] };

  const times = dated.map(({ at }) => at.getTime());
  const first = weekStart(new Date(Math.min(...times)));
  const last = weekStart(new Date(Math.max(...times)));
  const weeks = Math.round((last.getTime() - first.getTime()) / (7 * MS_PER_DAY)) + 1;
  const granularity: AcaOverviewCohort["granularity"] = weeks > MAX_WEEKS ? "month" : "week";

  const buckets: AcaOverviewCohort["points"] = [];
  const index = new Map<string, number>();
  const keyOf = (date: Date) =>
    granularity === "week"
      ? weekStart(date).toISOString().slice(0, 10)
      : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  // Tạo đủ các mốc liên tiếp để tuần/tháng trống vẫn có cột 0.
  if (granularity === "week") {
    for (let i = 0; i < weeks; i += 1) {
      const start = new Date(first.getTime() + i * 7 * MS_PER_DAY);
      const key = start.toISOString().slice(0, 10);
      index.set(key, buckets.length);
      buckets.push({ key, label: `${MONTHS[start.getUTCMonth()]} ${start.getUTCDate()}`, created: 0, reached: 0, lost: 0, inProgress: 0 });
    }
  } else {
    const cursor = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1));
    const end = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), 1));
    while (cursor <= end) {
      const key = keyOf(cursor);
      index.set(key, buckets.length);
      buckets.push({ key, label: `${MONTHS[cursor.getUTCMonth()]} ${cursor.getUTCFullYear()}`, created: 0, reached: 0, lost: 0, inProgress: 0 });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }

  for (const { record, at } of dated) {
    const bucket = buckets[index.get(keyOf(at)) ?? -1];
    if (!bucket) continue;
    bucket.created += 1;
    const stage = record.stage_id ? byId.get(record.stage_id) : undefined;
    if (input.reachedRecordIds.has(record.id)) bucket.reached += 1;
    else if (stage && (isLostStage(stage) || stage.is_terminal)) bucket.lost += 1;
    else bucket.inProgress += 1;
  }
  return { granularity, points: buckets };
}
