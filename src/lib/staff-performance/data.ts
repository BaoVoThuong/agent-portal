import "server-only";

import { ACA_OVERVIEW_DEFAULT_THRESHOLD_DAYS, ACA_OVERVIEW_THRESHOLD_DAYS } from "@/lib/enrollment/aca-overview-types";
import { fetchEnrollmentOptionData } from "@/lib/enrollment/options";
import { ENROLLMENT_PROGRAMS, type EnrollmentProgram } from "@/lib/enrollment/types";
import { canAccessEnrollment } from "@/lib/enrollment/access";
import { applyEnrollmentScope, resolveEnrollmentScope } from "@/lib/enrollment/scope";
import { readAllRowsById } from "@/lib/pagination/all-rows";
import { fetchAllByKeyset } from "@/lib/pagination/keyset";
import { getSupabaseAdmin } from "@/lib/supabase";
import { dayOfEpoch } from "./cohort";
import { previousRange } from "./dates";
import { classifyProgramStages, stageParams } from "./stages";
import { TASK_STATUSES, type TaskActor } from "@/lib/tasks/types";
import type { EnrollmentTuple, StaffCategory, StaffDateRange, StaffSnapshot, StageMoves, TaskTuple } from "./types";

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabaseAdmin().rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

async function fetchThresholdDays(): Promise<number> {
  const result = await getSupabaseAdmin().from("enrollment_overview_settings").select("threshold_days").eq("id", true).maybeSingle();
  const value = (result.data as { threshold_days?: number } | null)?.threshold_days;
  return (ACA_OVERVIEW_THRESHOLD_DAYS as readonly number[]).includes(value ?? -1) ? (value as number) : ACA_OVERVIEW_DEFAULT_THRESHOLD_DAYS;
}

async function fetchNames(): Promise<Record<string, string>> {
  // Cả tài khoản đã khoá: số cũ của họ vẫn cần tên.
  const { data, error } = await getSupabaseAdmin().from("portal_account").select("email,name");
  if (error) throw new Error(error.message);
  const names: Record<string, string> = {};
  for (const row of (data ?? []) as { email: string; name: string | null }[]) {
    if (row.email && row.name?.trim()) names[row.email.toLowerCase()] = row.name.trim();
  }
  return names;
}

async function fetchCategories(): Promise<StaffCategory[]> {
  const { data, error } = await getSupabaseAdmin().from("task_categories").select("id,name,color").order("position", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as StaffCategory[];
}

/** Task → lần action gần nhất (sửa, đổi stage, đổi người, comment, đính kèm), epoch giây. */
async function fetchTaskLastActions(): Promise<Map<string, number>> {
  const { rows, truncated } = await fetchAllByKeyset<{ id: string; last_activity_at: string | null }>(
    async (afterId) => {
      let query = getSupabaseAdmin()
        .from("tasks")
        .select("id,last_activity_at", afterId === null ? { count: "exact" } : undefined)
        .is("archived_at", null)
        .order("id", { ascending: true })
        .limit(1000);
      if (afterId !== null) query = query.gt("id", afterId);
      const { data, error, count } = await query;
      return { rows: data, error, count };
    },
    { maxRows: 20_000, isTransient: () => false },
  );
  if (truncated) throw new Error("Too many tasks to read their last action.");
  return new Map(rows.flatMap((row) => (row.last_activity_at ? [[row.id, Math.floor(new Date(row.last_activity_at).getTime() / 1000)] as const] : [])));
}

type RawMoves = { enrollment: [string, number, string][]; task: [string, number, string][] };

/** Số thứ tự và tên khách của những hồ sơ người đang mở trang được xem; ngoài quyền thì không trả về. */
async function fetchVisibleClients(viewer: TaskActor): Promise<Map<string, [number | null, string]>> {
  if (!canAccessEnrollment(viewer)) return new Map();
  const scope = await resolveEnrollmentScope(viewer);
  const { data, error } = await readAllRowsById<{ id: string; display_number: number | null; client_name: string | null }>((afterId, pageSize, withCount) => {
    let query = getSupabaseAdmin()
      .from("enrollment_records")
      .select("id,display_number,client_name", withCount ? { count: "exact" } : undefined)
      .is("archived_at", null);
    if (afterId) query = query.gt("id", afterId);
    return applyEnrollmentScope(query, scope).order("id", { ascending: true }).limit(pageSize);
  });
  if (error) throw new Error(error.message ?? "Could not read enrollment clients.");
  return new Map((data ?? []).map((row) => [row.id, [row.display_number, row.client_name ?? ""]]));
}

/** Tuple như hàm SQL trả về, chưa ghép lần action gần nhất. */
type RawTaskTuple = TaskTuple extends [...infer Head, unknown] ? Head : never;

/** Chỉ giữ lần vào stage của enrollment / task thuộc khoảng đang xem, đổi ngày và stage thành chỉ số. */
function packMoves(raw: RawMoves, enrollmentIds: Set<string>, taskIds: Set<string>, stageIds: string[]): StageMoves {
  const days: string[] = [];
  const dayIndex = new Map<string, number>();
  const indexOfDay = (epoch: number) => {
    const day = dayOfEpoch(epoch);
    let index = dayIndex.get(day);
    if (index === undefined) {
      index = days.length;
      days.push(day);
      dayIndex.set(day, index);
    }
    return index;
  };
  const pack = (rows: [string, number, string][], ids: Set<string>, stageIndex: Map<string, number>) => {
    const out: Record<string, number[]> = {};
    // Theo thứ tự thời gian, để biết stage lúc cuối mỗi ngày.
    for (const [id, epoch, stage] of [...rows].sort((a, b) => a[1] - b[1])) {
      const index = stageIndex.get(stage);
      if (!ids.has(id) || index === undefined) continue;
      (out[id] ??= []).push(indexOfDay(epoch), index);
    }
    return out;
  };
  return {
    enrollment: pack(raw.enrollment, enrollmentIds, new Map(stageIds.map((id, index) => [id, index]))),
    task: pack(raw.task, taskIds, new Map(TASK_STATUSES.map((status, index) => [status as string, index]))),
    days,
  };
}

/**
 * Mọi enrollment (mọi chương trình — trang tự lọc theo chương trình) và mọi task,
 * rồi chỉ giữ cái được thêm trong khoảng đang xem hoặc khoảng liền trước.
 */
export async function fetchStaffSnapshot(params: {
  range: StaffDateRange;
  program: EnrollmentProgram | null;
  today: string;
  viewer: TaskActor;
  now?: Date;
}): Promise<StaffSnapshot> {
  const [optionData, thresholdDays, names, categories] = await Promise.all([
    Promise.all(ENROLLMENT_PROGRAMS.map((program) => fetchEnrollmentOptionData(program))),
    fetchThresholdDays(),
    fetchNames(),
    fetchCategories(),
  ]);
  const stages = ENROLLMENT_PROGRAMS.flatMap((program, index) => classifyProgramStages(program, optionData[index].options));
  const stageArgs = stageParams(stages);

  const [enrollments, rawTasks, moves, lastActions, clients] = await Promise.all([
    rpc<EnrollmentTuple[]>("staff_perf_records", {
      p_program: null,
      p_reached: stageArgs.reached,
      p_lost: stageArgs.lost,
      p_order: stageArgs.order,
    }),
    rpc<RawTaskTuple[]>("staff_perf_tasks", {}),
    rpc<RawMoves>("staff_perf_stage_moves", {}),
    fetchTaskLastActions(),
    fetchVisibleClients(params.viewer),
  ]);
  const tasks = rawTasks.map((tuple): TaskTuple => [...tuple, lastActions.get(tuple[0]) ?? null]);

  const previous = previousRange(params.range);
  const from = previous?.from ?? params.range.from;
  const keep = (epoch: number) => {
    const day = dayOfEpoch(epoch);
    return day >= from && day <= params.range.to;
  };
  const current = (epoch: number) => {
    const day = dayOfEpoch(epoch);
    return day >= params.range.from && day <= params.range.to;
  };
  const enrollmentIds = new Set(enrollments.filter((tuple) => current(tuple[2])).map((tuple) => tuple[0]));
  const taskIds = new Set(tasks.filter((tuple) => current(tuple[6])).map((tuple) => tuple[0]));

  return {
    range: params.range,
    previous,
    program: params.program,
    today: params.today,
    nowEpoch: Math.floor((params.now ?? new Date()).getTime() / 1000),
    enrollments: enrollments.filter((tuple) => keep(tuple[2])),
    tasks: tasks.filter((tuple) => keep(tuple[6])),
    moves: packMoves(moves, enrollmentIds, taskIds, stages.map((stage) => stage.id)),
    thresholdDays,
    stages,
    categories,
    clients: Object.fromEntries([...clients].filter(([id]) => enrollmentIds.has(id))),
    names,
  };
}
