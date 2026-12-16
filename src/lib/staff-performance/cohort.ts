// Số của Staff Performance theo MỘT mẫu chung: enrollment / task được thêm trong
// khoảng ngày đang xem. Mọi thẻ, bảng, biểu đồ và câu nhận xét đều tính từ đúng danh
// sách này, nên các số luôn cộng lại được với nhau ("trong 181 enrollment được thêm,
// 69 đã tới Enrolled, 6 Terminated, 106 còn đang làm").
import { businessDateKey } from "@/lib/tasks/business-date";
import type { TaskPriority, TaskStatus } from "@/lib/tasks/types";
import type { EnrollmentProgram } from "@/lib/enrollment/types";
import type { EnrollmentItem, EnrollmentTuple, StaffStage, TaskItem, TaskTuple } from "./types";

/** Thêm thẳng vào stage Enrolled nếu tới Enrolled trong 10 phút đầu. */
const ADDED_AS_ENROLLED_SECONDS = 600;

const OPEN_STATUSES = new Set(["backlog", "todo", "in_progress", "waiting", "billing"]);

export function dayOfEpoch(epoch: number): string {
  return businessDateKey(new Date(epoch * 1000));
}

export function inDays(day: string, from: string, to: string): boolean {
  return day >= from && day <= to;
}

export function parseEnrollments(
  tuples: readonly EnrollmentTuple[],
  stages: readonly StaffStage[],
  /** Quá số giây này ở một stage thì là kẹt. */
  stuckSeconds: number,
  nowEpoch: number,
): EnrollmentItem[] {
  const stageById = new Map(stages.map((stage) => [stage.id, stage]));
  return tuples.map((tuple) => {
    const [id, program, createdEpoch, stageId, responsible, agent, createdBy, reachedEpoch, enteredEpoch, lastWorkEpoch] = tuple;
    const stage = stageId ? stageById.get(stageId) : undefined;
    const lost = Boolean(stage?.lost);
    const reached = reachedEpoch !== null || Boolean(stage?.reached || stage?.completed);
    const outcome = lost ? "lost" : reached ? "enrolled" : "working";
    // Không có dòng lịch sử (thêm thẳng vào stage Enrolled) thì coi như tới lúc thêm.
    const secondsToEnrolled = reached ? Math.max(0, (reachedEpoch ?? createdEpoch) - createdEpoch) : null;
    const secondsInStage = Math.max(0, nowEpoch - enteredEpoch);
    const secondsSinceAction = Math.max(0, nowEpoch - lastWorkEpoch);
    return {
      id,
      program: program as EnrollmentProgram,
      createdEpoch,
      createdDay: dayOfEpoch(createdEpoch),
      stageId,
      responsible: responsible ?? "",
      agent: agent ?? "",
      createdBy: createdBy ?? "",
      outcome,
      completed: !lost && Boolean(stage?.completed),
      secondsToEnrolled,
      addedAsEnrolled: secondsToEnrolled !== null && secondsToEnrolled < ADDED_AS_ENROLLED_SECONDS,
      stuck: outcome === "working" && secondsInStage > stuckSeconds,
      noAction: outcome === "working" && secondsSinceAction > stuckSeconds,
      secondsInStage,
      secondsSinceAction,
    };
  });
}

export function parseTasks(tuples: readonly TaskTuple[], stuckSeconds: number, nowEpoch: number, today: string): TaskItem[] {
  return tuples.map((tuple) => {
    const [id, number, title, categoryId, priority, status, createdEpoch, closedEpoch, reporter, owners, wentOverdue, dueDate, , , reopened, sinceEpoch, slaOverdueNow, lastActionEpoch] = tuple;
    const outcome = status === "done" ? "done" : status === "cancel" ? "cancel" : "open";
    const closedDay = closedEpoch === null ? null : dayOfEpoch(closedEpoch);
    const secondsInStage = Math.max(0, nowEpoch - sinceEpoch);
    return {
      id,
      number,
      title: title ?? "",
      categoryId,
      priority: priority as TaskPriority | null,
      status: status as TaskStatus,
      createdEpoch,
      createdDay: dayOfEpoch(createdEpoch),
      closedEpoch,
      reporter: reporter ?? "",
      owners,
      outcome,
      doneLate: outcome === "done" && (wentOverdue || (dueDate !== null && closedDay !== null && closedDay > dueDate)),
      overdue: outcome === "open" && OPEN_STATUSES.has(status) && (slaOverdueNow || (dueDate !== null && dueDate < today)),
      stuck: outcome === "open" && status !== "backlog" && secondsInStage > stuckSeconds,
      noAction: outcome === "open" && status !== "backlog" && nowEpoch - (lastActionEpoch ?? sinceEpoch) > stuckSeconds,
      reopened,
      secondsInStage,
      secondsSinceAction: lastActionEpoch === null ? null : Math.max(0, nowEpoch - lastActionEpoch),
    };
  });
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function share(part: number, whole: number): number | null {
  return whole > 0 ? part / whole : null;
}

// ---------- Enrollment ----------

export type EnrollmentSummary = {
  added: number;
  enrolled: number;
  /** Đã tới Enrolled và xong hẳn. */
  completed: number;
  lost: number;
  working: number;
  stuck: number;
  /** Đang làm mà quá số ngày đang chọn không ai động vào. */
  noAction: number;
  /** Ngày (trung vị) từ lúc thêm tới Enrolled, không tính enrollment thêm thẳng vào Enrolled. */
  medianDaysToEnrolled: number | null;
  addedAsEnrolled: number;
};

export function summarizeEnrollments(items: readonly EnrollmentItem[]): EnrollmentSummary {
  const toEnrolled: number[] = [];
  const summary: EnrollmentSummary = { added: items.length, enrolled: 0, completed: 0, lost: 0, working: 0, stuck: 0, noAction: 0, medianDaysToEnrolled: null, addedAsEnrolled: 0 };
  for (const item of items) {
    if (item.outcome === "enrolled") summary.enrolled += 1;
    else if (item.outcome === "lost") summary.lost += 1;
    else summary.working += 1;
    if (item.completed) summary.completed += 1;
    if (item.stuck) summary.stuck += 1;
    if (item.noAction) summary.noAction += 1;
    if (item.addedAsEnrolled) summary.addedAsEnrolled += 1;
    else if (item.secondsToEnrolled !== null) toEnrolled.push(item.secondsToEnrolled / 86_400);
  }
  summary.medianDaysToEnrolled = median(toEnrolled);
  return summary;
}

export function groupBy<T>(items: readonly T[], key: (item: T) => string | string[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const keys = key(item);
    for (const value of Array.isArray(keys) ? keys : [keys]) {
      const list = groups.get(value);
      if (list) list.push(item);
      else groups.set(value, [item]);
    }
  }
  return groups;
}

/** Enrollment đang làm ở mỗi stage (theo thứ tự quy trình), kèm số kẹt. */
export function workingByStage(items: readonly EnrollmentItem[], stages: readonly StaffStage[]) {
  const counts = new Map<string, { n: number; stuck: number }>();
  for (const item of items) {
    if (item.outcome !== "working" || !item.stageId) continue;
    const cell = counts.get(item.stageId) ?? { n: 0, stuck: 0 };
    cell.n += 1;
    if (item.stuck) cell.stuck += 1;
    counts.set(item.stageId, cell);
  }
  return stages.filter((stage) => counts.has(stage.id)).map((stage) => ({ stage, ...counts.get(stage.id)! }));
}

// ---------- Task ----------

export type TaskSummary = {
  added: number;
  done: number;
  doneLate: number;
  open: number;
  overdue: number;
  stuck: number;
  /** Đang mở mà quá số ngày đang chọn không ai động vào. */
  noAction: number;
  cancelled: number;
  backlog: number;
  reopened: number;
  /** Ngày (trung vị) từ lúc tạo tới Done. */
  medianDaysToDone: number | null;
};

export function summarizeTasks(items: readonly TaskItem[]): TaskSummary {
  const toDone: number[] = [];
  const summary: TaskSummary = { added: items.length, done: 0, doneLate: 0, open: 0, overdue: 0, stuck: 0, noAction: 0, cancelled: 0, backlog: 0, reopened: 0, medianDaysToDone: null };
  for (const item of items) {
    if (item.outcome === "done") {
      summary.done += 1;
      if (item.doneLate) summary.doneLate += 1;
      if (item.closedEpoch !== null) toDone.push(Math.max(0, item.closedEpoch - item.createdEpoch) / 86_400);
    } else if (item.outcome === "cancel") summary.cancelled += 1;
    else {
      summary.open += 1;
      if (item.overdue) summary.overdue += 1;
      if (item.stuck) summary.stuck += 1;
      if (item.noAction) summary.noAction += 1;
      if (item.status === "backlog") summary.backlog += 1;
    }
    if (item.reopened > 0) summary.reopened += 1;
  }
  summary.medianDaysToDone = median(toDone);
  return summary;
}

// ---------- Biểu đồ theo ngày / tuần / tháng ----------

export type Grain = "day" | "week" | "month";

/** Ngày đầu kỳ: chính ngày đó, thứ Hai của tuần, hoặc ngày 1 của tháng. */
export function periodStart(day: string, grain: Grain): string {
  if (grain === "day") return day;
  if (grain === "month") return `${day.slice(0, 7)}-01`;
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/**
 * Đếm theo kỳ được thêm (ngày / tuần / tháng), chia theo nhóm. Chỉ giữ kỳ có ít nhất
 * một cái (Bảo 2026-12-12: kỳ nào bằng 0 thì bỏ), theo thứ tự thời gian.
 */
export function countByPeriod<T extends { createdDay: string }>(
  items: readonly T[],
  groupOf: (item: T) => string,
  grain: Grain = "day",
): Array<{ day: string; counts: Map<string, number> }> {
  const periods = new Map<string, Map<string, number>>();
  for (const item of items) {
    const key = periodStart(item.createdDay, grain);
    const counts = periods.get(key) ?? new Map<string, number>();
    const group = groupOf(item);
    counts.set(group, (counts.get(group) ?? 0) + 1);
    periods.set(key, counts);
  }
  return [...periods.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, counts]) => ({ day, counts }));
}

/** Ngày cuối kỳ: chính ngày đó, Chủ nhật của tuần, hoặc ngày cuối tháng. */
export function periodEnd(start: string, grain: Grain): string {
  if (grain === "day") return start;
  const date = new Date(`${start}T00:00:00Z`);
  if (grain === "week") date.setUTCDate(date.getUTCDate() + 6);
  else date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

/** Một cột của bảng stage theo ngày: tình trạng lúc cuối ngày / tuần / tháng. */
export type StockColumn = {
  /** Ngày đầu kỳ (khoá). */
  start: string;
  /** Ngày chụp: cuối kỳ, hoặc hôm nay nếu kỳ chưa hết. */
  asOf: string;
  /** Chỉ số stage → số đang nằm ở stage đó lúc chụp. */
  counts: Map<number, number>;
  /** Chỉ số stage → thay đổi so với lần chụp trước (chỉ khác 0). */
  change: Map<number, number>;
  total: number;
  totalChange: number;
  /**
   * Số món LẦN ĐẦU vào một stage tính là đã Enrolled trong kỳ (vd 3 → 8 cũng tính,
   * vì đã qua 6). Thêm thẳng vào stage Enrolled thì tính vào ngày thêm. Chỉ có khi
   * truyền `reachedStages`.
   */
  reached?: number;
};

/**
 * Bảng "đang ở stage nào" theo thời gian. Mỗi cột chụp lúc cuối kỳ: mỗi enrollment / task
 * đã được thêm tính đúng một lần ở stage nó đang nằm lúc đó, nên cả cột cộng lại là 100%.
 * `change` = cột này trừ cột trước. Kỳ không có gì đổi bị bỏ. Cột mới nhất đứng đầu.
 *
 * packed: id → [chỉ số ngày, chỉ số stage, …] theo thứ tự thời gian (data.ts đã sắp).
 * current: stage hiện tại, dùng khi không có lịch sử.
 */
type StockItem = { id: string; createdDay: string; current: number | null };

/** Stage lúc cuối mỗi ngày có đổi, theo thứ tự ngày; bắt đầu từ ngày thêm. */
export function stageSteps(item: StockItem, packed: Readonly<Record<string, number[]>>, days: readonly string[]): Array<[string, number]> {
  const pairs = packed[item.id] ?? [];
  const endOfDay = new Map<string, number>();
  for (let index = 0; index + 1 < pairs.length; index += 2) endOfDay.set(days[pairs[index]], pairs[index + 1]);
  const steps = [...endOfDay.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (steps.length === 0) {
    if (item.current !== null) steps.push([item.createdDay, item.current]);
  } else if (steps[0][0] > item.createdDay) {
    // Thiếu dòng lịch sử lúc thêm: coi như nằm ở stage đầu tiên ghi được từ ngày thêm.
    steps.unshift([item.createdDay, steps[0][1]]);
  }
  return steps;
}

/** Stage lúc cuối ngày `day`; null nếu lúc đó chưa được thêm. */
export function stageOnDay(steps: ReadonlyArray<[string, number]>, day: string): number | null {
  let stage: number | null = null;
  for (const [stepDay, value] of steps) {
    if (stepDay > day) break;
    stage = value;
  }
  return stage;
}

export type PersonStock = { key: string; now: Map<number, number>; before: Map<number, number>; total: number; totalBefore: number };

/**
 * Bảng theo người: mỗi người đang có bao nhiêu ở từng stage lúc cuối `today`,
 * và lúc cuối `compareDay` (để tính +/-). Một món có nhiều người thì tính cho mỗi người.
 */
export function personStock(
  items: ReadonlyArray<StockItem & { people: readonly string[] }>,
  packed: Readonly<Record<string, number[]>>,
  days: readonly string[],
  today: string,
  compareDay: string,
): PersonStock[] {
  const rows = new Map<string, PersonStock>();
  const add = (map: Map<number, number>, stage: number) => map.set(stage, (map.get(stage) ?? 0) + 1);
  for (const item of items) {
    const steps = stageSteps(item, packed, days);
    const now = stageOnDay(steps, today);
    const before = stageOnDay(steps, compareDay);
    for (const person of item.people) {
      const row = rows.get(person) ?? { key: person, now: new Map(), before: new Map(), total: 0, totalBefore: 0 };
      if (now !== null) {
        add(row.now, now);
        row.total += 1;
      }
      if (before !== null) {
        add(row.before, before);
        row.totalBefore += 1;
      }
      rows.set(person, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

export function stageStock(
  items: readonly StockItem[],
  packed: Readonly<Record<string, number[]>>,
  days: readonly string[],
  grain: Grain,
  today: string,
  reachedStages?: ReadonlySet<number>,
): StockColumn[] {
  const deltas = new Map<string, Map<number, number>>();
  const reachedByPeriod = new Map<string, number>();
  const bump = (day: string, stage: number, value: number) => {
    const map = deltas.get(day) ?? new Map<number, number>();
    map.set(stage, (map.get(stage) ?? 0) + value);
    deltas.set(day, map);
  };
  for (const item of items) {
    const steps = stageSteps(item, packed, days);
    let previous: number | null = null;
    const firstReached = reachedStages ? steps.find(([, stage]) => reachedStages.has(stage)) : undefined;
    if (firstReached) {
      const key = periodStart(firstReached[0], grain);
      reachedByPeriod.set(key, (reachedByPeriod.get(key) ?? 0) + 1);
    }
    for (const [day, stage] of steps) {
      if (stage === previous) continue;
      if (previous !== null) bump(day, previous, -1);
      bump(day, stage, 1);
      previous = stage;
    }
  }

  const periods = new Map<string, Map<number, number>>();
  for (const [day, map] of deltas) {
    const key = periodStart(day, grain);
    const sum = periods.get(key) ?? new Map<number, number>();
    for (const [stage, value] of map) sum.set(stage, (sum.get(stage) ?? 0) + value);
    periods.set(key, sum);
  }
  // Kỳ chỉ có món tới Enrolled mà các stage bù trừ về 0 vẫn phải có cột.
  for (const key of reachedByPeriod.keys()) if (!periods.has(key)) periods.set(key, new Map());

  const columns: StockColumn[] = [];
  const stock = new Map<number, number>();
  let total = 0;
  for (const [start, sum] of [...periods.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const change = new Map<number, number>();
    for (const [stage, value] of sum) {
      if (value === 0) continue;
      change.set(stage, value);
      stock.set(stage, (stock.get(stage) ?? 0) + value);
    }
    const reached = reachedStages ? (reachedByPeriod.get(start) ?? 0) : undefined;
    if (change.size === 0 && !reached) continue;
    const totalChange = [...change.values()].reduce((acc, value) => acc + value, 0);
    total += totalChange;
    const end = periodEnd(start, grain);
    columns.push({ start, asOf: end > today ? today : end, counts: new Map([...stock].filter(([, value]) => value !== 0)), change, total, totalChange, reached });
  }
  return columns.reverse();
}

// ---------- Câu nhận xét ----------

export type Insight = { tone: "good" | "bad" | "neutral"; text: string };

function pct(value: number | null): string {
  return value === null ? "–" : `${Math.round(value * 100)}%`;
}

function days(value: number | null): string {
  if (value === null) return "–";
  if (value < 1) return `${Math.max(1, Math.round(value * 24))} hours`;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} days`;
}

/** "lên 12% so với…" — null khi kỳ trước không có gì. */
function changeText(now: number, before: number | null, periodLabel: string): string | null {
  if (before === null) return null;
  if (before === 0) return now > 0 ? `none in ${periodLabel}` : null;
  const change = (now - before) / before;
  if (Math.abs(change) < 0.05) return `about the same as ${periodLabel} (${before})`;
  return `${change > 0 ? "up" : "down"} ${Math.round(Math.abs(change) * 100)}% from ${periodLabel} (${before})`;
}

type Named = { nameOf: (email: string) => string; previousLabel: string | null; stuckDays: number };

export function enrollmentInsights(
  items: readonly EnrollmentItem[],
  previous: readonly EnrollmentItem[] | null,
  stages: readonly StaffStage[],
  programLabel: (program: EnrollmentProgram) => string,
  { nameOf, previousLabel, stuckDays }: Named,
): Insight[] {
  const all = summarizeEnrollments(items);
  if (all.added === 0) return [];
  const insights: Insight[] = [];
  const change = previous && previousLabel ? changeText(all.added, previous.length, previousLabel) : null;
  insights.push({ tone: "neutral", text: `${all.added} enrollments were added${change ? `, ${change}` : ""}.` });
  insights.push({
    tone: "neutral",
    text: `${pct(share(all.enrolled, all.added))} of them have reached Enrolled${all.medianDaysToEnrolled !== null ? `, usually ${days(all.medianDaysToEnrolled)} after being added` : ""}; ${all.working} are still in progress and ${all.lost} were terminated.`,
  });

  const programs = [...groupBy(items, (item) => item.program)]
    .map(([program, list]) => ({ program: program as EnrollmentProgram, ...summarizeEnrollments(list) }))
    .filter((row) => row.added >= 5);
  if (programs.length > 1) {
    const best = programs.reduce((a, b) => ((share(b.enrolled, b.added) ?? 0) > (share(a.enrolled, a.added) ?? 0) ? b : a));
    const worst = programs.reduce((a, b) => ((share(b.enrolled, b.added) ?? 0) < (share(a.enrolled, a.added) ?? 0) ? b : a));
    if (best.program !== worst.program) {
      insights.push({
        tone: "neutral",
        text: `${programLabel(best.program)} reaches Enrolled most often (${pct(share(best.enrolled, best.added))} of ${best.added}); ${programLabel(worst.program)} the least (${pct(share(worst.enrolled, worst.added))} of ${worst.added}).`,
      });
    }
  }

  if (all.stuck > 0) {
    const top = workingByStage(items, stages).sort((a, b) => b.stuck - a.stuck)[0];
    insights.push({
      tone: "bad",
      text: `${all.stuck} of the ${all.working} in progress have sat in one stage over ${stuckDays} ${stuckDays === 1 ? "day" : "days"}${top && top.stuck > 0 ? `, most of them in ${programLabel(top.stage.program)} · ${top.stage.label} (${top.stuck})` : ""}.`,
    });
  }

  const people = [...groupBy(items, (item) => item.responsible)].filter(([email]) => email).map(([email, list]) => ({ email, ...summarizeEnrollments(list) }));
  const leader = people.sort((a, b) => b.enrolled - a.enrolled)[0];
  if (leader && leader.enrolled > 0) {
    insights.push({ tone: "good", text: `${nameOf(leader.email)} has the most that reached Enrolled: ${leader.enrolled} of ${leader.added} (${pct(share(leader.enrolled, leader.added))}).` });
  }
  const noOwner = items.filter((item) => !item.responsible && item.outcome === "working").length;
  if (noOwner > 0) insights.push({ tone: "bad", text: `${noOwner} still in progress have no Responsible Enroll person.` });

  const agents = [...groupBy(items, (item) => item.agent)].filter(([email]) => email).sort((a, b) => b[1].length - a[1].length);
  if (agents.length > 0) insights.push({ tone: "neutral", text: `Most new enrollments came from Agent ${nameOf(agents[0][0])} (${agents[0][1].length}).` });
  return insights;
}

export function taskInsights(
  items: readonly TaskItem[],
  previous: readonly TaskItem[] | null,
  categoryName: (id: string | null) => string,
  { nameOf, previousLabel, stuckDays }: Named,
): Insight[] {
  const all = summarizeTasks(items);
  if (all.added === 0) return [];
  const insights: Insight[] = [];
  const change = previous && previousLabel ? changeText(all.added, previous.length, previousLabel) : null;
  insights.push({ tone: "neutral", text: `${all.added} tasks were created${change ? `, ${change}` : ""}.` });
  insights.push({
    tone: "neutral",
    text: `${pct(share(all.done, all.added))} are Done${all.medianDaysToDone !== null ? `, usually ${days(all.medianDaysToDone)} after being created` : ""}; ${all.open} are still open.`,
  });
  if (all.done > 0) {
    const onTime = share(all.done - all.doneLate, all.done) ?? 0;
    insights.push({ tone: onTime >= 0.8 ? "good" : "bad", text: `${pct(onTime)} of Done tasks were finished on time; ${all.doneLate} went past SLA or Due Date.` });
  }

  const categories = [...groupBy(items, (item) => item.categoryId ?? "")].map(([id, list]) => ({ id: id || null, ...summarizeTasks(list) }));
  const busiest = [...categories].sort((a, b) => b.added - a.added)[0];
  if (busiest && categories.length > 1) insights.push({ tone: "neutral", text: `${categoryName(busiest.id)} had the most new tasks (${busiest.added}, ${pct(share(busiest.added, all.added))} of all).` });
  const slowest = categories.filter((row) => row.added >= 5).sort((a, b) => (share(a.done, a.added) ?? 0) - (share(b.done, b.added) ?? 0))[0];
  if (slowest && slowest.open > 0 && slowest.id !== busiest?.id) {
    insights.push({ tone: "bad", text: `${categoryName(slowest.id)} finishes the least: ${pct(share(slowest.done, slowest.added))} Done, ${slowest.open} still open.` });
  }

  if (all.overdue > 0) {
    const holders = [...groupBy(items.filter((item) => item.overdue), (item) => item.owners)].sort((a, b) => b[1].length - a[1].length);
    insights.push({
      tone: "bad",
      text: `${all.overdue} open tasks are overdue${holders[0] ? `; ${nameOf(holders[0][0])} holds the most (${holders[0][1].length})` : ""}.`,
    });
  }
  if (all.stuck > 0) insights.push({ tone: "bad", text: `${all.stuck} open tasks have sat in one stage over ${stuckDays} ${stuckDays === 1 ? "day" : "days"}.` });
  if (all.reopened > 0) insights.push({ tone: "bad", text: `${all.reopened} tasks were reopened after being Done.` });
  return insights;
}
