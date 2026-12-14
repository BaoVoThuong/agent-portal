// Kiểu dữ liệu của Staff Performance Dashboard (/dashboard/staff).
//
// Một mẫu chung (Bảo 2026-12-12): chọn khoảng ngày nào thì chỉ tính enrollment / task
// ĐƯỢC THÊM trong khoảng đó, và mọi số trên trang là "trong N cái này thì…".
// Hai hàm SQL staff_perf_records / staff_perf_tasks trả từng enrollment / task dạng
// mảng gọn (tuple); thứ tự phần tử khớp rollout
// supabase/rollouts/2026-12-12-staff-performance-cohort.sql.
import type { EnrollmentProgram } from "@/lib/enrollment/types";
import type { TaskPriority, TaskStatus } from "@/lib/tasks/types";

/** Hai tab của trang; mặc định Task. */
export type StaffView = "task" | "enrollment";

export const STAFF_DATE_PRESETS = ["today", "yesterday", "last7", "last30", "thisMonth", "lastMonth", "all", "custom"] as const;
export type StaffDatePreset = (typeof STAFF_DATE_PRESETS)[number];

export type StaffDateRange = {
  preset: StaffDatePreset;
  /** Ngày Texas YYYY-MM-DD, gồm cả hai đầu. */
  from: string;
  to: string;
};

/** Một stage Enrollment đã phân loại theo luật của Enrollment Overview. */
export type StaffStage = {
  id: string;
  program: EnrollmentProgram;
  label: string;
  /** Thứ tự quy trình; null = stage không đánh số trong chương trình đánh số. */
  order: number | null;
  position: number;
  reached: boolean;
  completed: boolean;
  lost: boolean;
  open: boolean;
  archived: boolean;
};

// staff_perf_records: [id, program, created epoch, stage_id, responsible, agent, created_by,
//   first reached-Enrolled epoch, stage entered epoch, last work epoch, moves forward,
//   moves back, furthest stage order, closed epoch]
export type EnrollmentTuple = [
  string,
  string,
  number,
  string | null,
  string | null,
  string | null,
  string | null,
  number | null,
  number,
  number,
  number,
  number,
  number | null,
  number | null,
];

// staff_perf_tasks: [id, number, title, category_id, priority, status, created epoch,
//   closed epoch, reporter, owners, went overdue (SLA), due_date, work seconds, path,
//   times reopened, current stage since epoch, SLA overdue now]
// Phần tử cuối (lần action gần nhất, epoch) do data.ts ghép từ tasks.last_activity_at;
// null = không có.
export type TaskTuple = [
  string,
  number | null,
  string | null,
  string | null,
  string | null,
  string,
  number,
  number | null,
  string | null,
  string[],
  boolean,
  string | null,
  number,
  string,
  number,
  number,
  boolean,
  number | null,
];

/**
 * Mỗi lần vào một stage của enrollment / task trong khoảng đang xem, nén gọn:
 * id → [chỉ số ngày, chỉ số stage, chỉ số ngày, chỉ số stage, …]. Ngày là chỉ số trong
 * `days`; stage của enrollment là chỉ số trong `StaffSnapshot.stages`, của task là chỉ
 * số trong TASK_STATUSES.
 */
export type StageMoves = {
  days: string[];
  enrollment: Record<string, number[]>;
  task: Record<string, number[]>;
};

export type StaffCategory = { id: string; name: string; color: string | null };

export type StaffSnapshot = {
  range: StaffDateRange;
  /** Khoảng liền trước, cùng số ngày, để so sánh; null khi xem All time. */
  previous: { from: string; to: string } | null;
  program: EnrollmentProgram | null;
  today: string;
  /** Giờ máy chủ lúc lấy số (epoch giây). */
  nowEpoch: number;
  /** Enrollment / task được thêm trong khoảng đang xem hoặc khoảng liền trước. */
  enrollments: EnrollmentTuple[];
  tasks: TaskTuple[];
  moves: StageMoves;
  /** Số ngày mặc định để tính "kẹt" (mức đang đặt ở Enrollment Overview). */
  thresholdDays: number;
  stages: StaffStage[];
  categories: StaffCategory[];
  /**
   * Enrollment trong khoảng đang xem → [số thứ tự, tên khách]. Chỉ có hồ sơ mà người
   * đang mở trang được xem ở module Enrollment (enrollment/scope.ts).
   */
  clients: Record<string, [number | null, string]>;
  /** email (chữ thường) → tên tài khoản. */
  names: Record<string, string>;
};

/** Kết quả hiện tại của một enrollment. */
export type EnrollmentOutcome = "enrolled" | "working" | "lost";

export type EnrollmentItem = {
  id: string;
  program: EnrollmentProgram;
  createdEpoch: number;
  /** Ngày Texas được thêm. */
  createdDay: string;
  stageId: string | null;
  /** Người Responsible Enroll; "" = chưa có. */
  responsible: string;
  agent: string;
  createdBy: string;
  outcome: EnrollmentOutcome;
  /** Đã tới Enrolled và đã xong hẳn (ID card done / Approved). */
  completed: boolean;
  /** Giây từ lúc thêm tới lần đầu tới Enrolled; null = chưa tới. */
  secondsToEnrolled: number | null;
  /** Được thêm thẳng vào stage Enrolled (không tính vào thời gian tới Enrolled). */
  addedAsEnrolled: boolean;
  /** Đang làm và nằm ở stage hiện tại quá số ngày đang chọn. */
  stuck: boolean;
  /** Đang làm và quá số ngày đang chọn không ai động vào (sửa, đổi stage, đổi người, comment, đính kèm). */
  noAction: boolean;
  secondsInStage: number;
  /** Từ lần action gần nhất tới lúc lấy số. */
  secondsSinceAction: number;
};

export type TaskOutcome = "done" | "open" | "cancel";

export type TaskItem = {
  id: string;
  number: number | null;
  title: string;
  categoryId: string | null;
  priority: TaskPriority | null;
  status: TaskStatus;
  createdEpoch: number;
  createdDay: string;
  closedEpoch: number | null;
  reporter: string;
  /** Người làm: lúc Done (task đã xong) hoặc đang được giao. */
  owners: string[];
  outcome: TaskOutcome;
  /** Done mà từng quá SLA hoặc xong sau Due Date. */
  doneLate: boolean;
  /** Đang mở và đang quá SLA hoặc quá Due Date. */
  overdue: boolean;
  /** Đang mở (không tính Backlog) và nằm ở trạng thái hiện tại quá số ngày đang chọn. */
  stuck: boolean;
  /** Đang mở (không tính Backlog) và quá số ngày đang chọn không ai động vào. */
  noAction: boolean;
  reopened: number;
  secondsInStage: number;
  /** Từ lần action gần nhất tới lúc lấy số; null = không có. */
  secondsSinceAction: number | null;
};
