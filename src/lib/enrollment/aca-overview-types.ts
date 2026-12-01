import type { EnrollmentOption } from "./types";
import type { AcaPersonStageTiming, AttributedCycleRow } from "./aca-person-stage-timing";

export const ACA_OVERVIEW_THRESHOLD_DAYS = [1, 3, 7, 10] as const;
export type AcaOverviewThresholdDays = (typeof ACA_OVERVIEW_THRESHOLD_DAYS)[number];
export const ACA_OVERVIEW_DEFAULT_THRESHOLD_DAYS: AcaOverviewThresholdDays = 3;

export type AcaOverviewRecord = {
  id: string;
  /**
   * Household number (số người trong hộ). undefined = chương trình không có cột
   * này; null = có cột nhưng hồ sơ để trống / sai.
   */
  household_size?: number | null;
  display_number: string | null;
  client_name: string | null;
  stage_id: string | null;
  agent_email: string | null;
  caller_email: string | null;
  responsible_enroll_email: string | null;
  due_date: string | null;
  qc_checked_at: string | null;
  created_at: string;
  closed_at: string | null;
  archived_at: string | null;
  stage_entered_at: string | null;
  stage_entered_source: "live" | "history_backfill" | "record_created" | null;
  last_work_activity_at: string | null;
  responsible_assigned_at: string | null;
  updated_at?: string | null;
  carrier_id?: string | null;
  carrier_ids?: string[] | null;
  platform_id?: string | null;
  payment_status_id?: string | null;
};

export type AcaOverviewPerson = {
  email: string;
  name: string | null;
  canWork: boolean;
  queueEnabled: boolean;
};

export type AcaOverviewInput = {
  records: readonly AcaOverviewRecord[];
  stages: readonly EnrollmentOption[];
  people: readonly AcaOverviewPerson[];
  stageDwellMedianSeconds: ReadonlyMap<string, number | null>;
  thresholdDays: AcaOverviewThresholdDays;
  now: Date;
  period?: { from: string; to: string };
  attributedCycles?: readonly AttributedCycleRow[];
  /**
   * Hồ sơ đã đến Enrolled: đang ở stage từ Enrolled trở đi, hoặc lịch sử stage
   * cho thấy từng qua (lịch sử chỉ có từ 2026-08-31). Không truyền = chỉ xét
   * stage hiện tại.
   */
  reachedRecordIds?: ReadonlySet<string>;
  /** Nhãn option (hãng, platform, payment) theo id, kể cả option đã archive. */
  optionsById?: ReadonlyMap<string, EnrollmentOption>;
};

export type AcaOverviewScorecards = {
  /** done = hồ sơ đang ở stage hoàn tất (`isCompletedStage`), mọi chương trình. */
  totalTasks: number; done: number; open: number; terminated: number;
  /** Nhãn các stage hoàn tất, vd. ["10-ID card done"] hay ["Approved"]. */
  completedStageLabels: string[];
  /** Mỗi stage kết thúc không hoàn tất (`isDeadEndStage`) một ô, theo thứ tự stage, kể cả ô 0. */
  deadEndStages: { stageId: string; label: string; count: number }[];
  unassigned: number; noActivity: number; stuckInStage: number; qcPending: number; overdue: number;
  cantContact: number; cannotGetIdCard: number; medianOpenAgeDays: number | null;
  medianTimeToDoneDays: number | null;
  slowestStage: { stageId: string; stageLabel: string; medianDays: number } | null;
  medianTimeInCurrentStageDays: number | null; activePeople: number;
  avgTasksPerPerson: number | null;
  /** Số hồ sơ đã đến stage Enrolled; null khi chương trình không có stage Enrolled. */
  reachedEnrolled: number | null;
  enrolledStageLabel: string | null;
  /**
   * Số khách = tổng Household number (một hồ sơ là một deal, một hộ nhiều người).
   * null khi chương trình không có cột Household number. `*Missing` = số deal để trống.
   */
  households: { total: number; totalMissing: number; reached: number | null; reachedMissing: number | null } | null;
};

export type AcaOverviewCohortPoint = {
  key: string; label: string;
  created: number; reached: number; lost: number; inProgress: number;
};
/** Một nhóm (hãng / agent) và kết quả hiện tại của các hồ sơ trong nhóm. */
export type AcaOverviewOutcomeRow = {
  key: string; label: string; color: string | null;
  total: number; reached: number; lost: number; inProgress: number;
  /** Số hồ sơ theo stage hiện tại (key = stage id, "__none" = chưa có stage). */
  byStage: Record<string, number>;
  /**
   * Chỉ hàng hãng: số hồ sơ theo sản phẩm (HMO/EPO, Blue Advantage…). Rỗng khi
   * hãng chỉ có một dòng sản phẩm.
   */
  byProduct?: Record<string, number>;
};
/** Một stage trên biểu đồ phễu: đếm mọi hồ sơ đang ở stage đó, có người phụ trách hay chưa. */
export type AcaOverviewPipelineRow = {
  stageId: string | null; label: string; color: string | null; isTerminal: boolean;
  total: number;
  /** Đang mở và chưa có người phụ trách. */
  noOwner: number;
  /** Đang mở, có người phụ trách, chờ trong stage ≥ ngưỡng. */
  overLimit: number;
};
export type AcaOverviewShareRow = { key: string; label: string; color: string | null; count: number };
export type AcaOverviewBreakdowns = {
  /**
   * Theo hãng gốc (gộp "Ambetter EPO" + "Ambetter HMO" → Ambetter, xem
   * carrier-family.ts). Một hồ sơ nhiều hãng thì tính cho mỗi hãng; nhiều sản
   * phẩm cùng hãng chỉ tính một lần, vào sản phẩm đầu tiên.
   */
  carriers: AcaOverviewOutcomeRow[];
  withoutCarrier: number;
  agents: AcaOverviewOutcomeRow[];
  /** Chỉ hồ sơ đã đến Enrolled. */
  payment: AcaOverviewShareRow[];
  platform: AcaOverviewShareRow[];
};
export type AcaOverviewCohort = { granularity: "week" | "month"; points: AcaOverviewCohortPoint[] };

export type AcaOverviewStageRow = {
  stageId: string | null; stageLabel: string; stageColor: string | null;
  isTerminal: boolean;
  /** Mọi deal đang ở stage, có người phụ trách hay chưa. */
  inStage: number;
  /** Phần trăm trên tổng deal đang mở; null ở stage cuối. */
  sharePercent: number | null;
  /** Tổng Household number của các deal (để trống tính 0); null khi chương trình không có cột này. */
  customers: number | null;
  /** Số deal để trống Household number; null khi không có cột này. */
  customersMissing: number | null;
  /** Deal đang mở chưa có người phụ trách; null ở stage cuối. */
  noOwnerCount: number | null;
  medianWaitDays: number | null; longestWaitDays: number | null;
  stuckCount: number | null; silentCount: number | null;
  /**
   * How many of `inStage` have a stage clock reconstructed by the 2026-08-09
   * backfill rather than measured. A count, not a boolean: with a boolean, one
   * old record marked the whole row as estimated, so nearly every row was
   * marked and the signal stopped meaning anything. Null on terminal rows,
   * which report no waiting figures at all.
   */
  estimatedCount: number | null;
};

export type AcaOverviewActionRow = {
  recordId: string; taskId: string | null; clientName: string | null;
  agentEmail: string | null; responsibleEmail: string | null; callerEmail: string | null;
  stageLabel: string | null; stageColor: string | null;
  daysInStage: number | null; daysSilent: number | null;
  createdAt: string; lastActivityAt: string | null;
  /** Hạn của record, để bảng tô đỏ dòng quá hạn như bảng List. */
  dueDate: string | null;
  sortDays: number; stageAgeEstimated: boolean; updatedAt?: string | null;
};

export type AcaOverviewPeopleRow = {
  email: string | null; name: string | null; holding: number; stuck: number;
  silent: number; medianWaitDays: number | null; longestWaitDays: number | null;
  doneInPeriod: number;
  /**
   * `team` is the whole-team baseline every per-person number must be read
   * against — without it a bad percentage cannot be told apart from a bad
   * stage. `unassigned` is not a person and never joins the ranking.
   */
  kind: "person" | "team" | "unassigned";
};

export type AcaOverviewMatrixCell = {
  tasks: number; stuck: number; silent: number; medianStuckDays: number | null;
};
export type AcaOverviewMatrix = {
  stageIds: string[]; stageLabels: string[];
  rows: { email: string | null; name: string | null; cells: AcaOverviewMatrixCell[] }[];
  totals: AcaOverviewMatrixCell[];
};
export type AcaOverviewQueueCard = {
  email: string; name: string | null; lastAssignedAt: string | null; holding: number; stuck: number;
};
export type AcaOverviewSnapshot = {
  generatedAt: string; period: { from: string; to: string };
  thresholdDays: AcaOverviewThresholdDays; scorecards: AcaOverviewScorecards;
  stageTable: AcaOverviewStageRow[]; actions: AcaOverviewActionRow[];
  people: AcaOverviewPeopleRow[]; matrix: AcaOverviewMatrix;
  queue: AcaOverviewQueueCard[]; unassigned: AcaOverviewActionRow[];
  personStageTiming: AcaPersonStageTiming;
  cohort: AcaOverviewCohort;
  breakdowns: AcaOverviewBreakdowns;
  pipeline: AcaOverviewPipelineRow[];
  /** Năm đang lọc (nhãn cột Year); rỗng = mọi năm. */
  years: string[];
  /** Email agent đang lọc (đã chuẩn hoá); rỗng hoặc thiếu = mọi agent. */
  agents?: string[];
};
