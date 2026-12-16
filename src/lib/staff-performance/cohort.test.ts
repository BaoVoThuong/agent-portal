import { describe, expect, it } from "vitest";
import { countByPeriod, periodEnd, periodStart, stageStock, personStock, enrollmentInsights, parseEnrollments, parseTasks, summarizeEnrollments, summarizeTasks, taskInsights, workingByStage } from "./cohort";
import type { EnrollmentTuple, StaffStage, TaskTuple } from "./types";

const DAY = 86_400;
// 2026-12-10 12:00 Texas (18:00 UTC)
const T0 = Date.UTC(2026, 11, 10, 18) / 1000;
const NOW = T0 + 3 * DAY;

function stage(id: string, extra: Partial<StaffStage> = {}): StaffStage {
  return { id, program: "aca", label: id, order: 1, position: 1, reached: false, completed: false, lost: false, open: true, archived: false, ...extra };
}

const STAGES = [
  stage("quote"),
  stage("enrolled", { reached: true, order: 6 }),
  stage("idcard", { reached: true, completed: true, order: 10, open: false }),
  stage("terminated", { lost: true, open: false }),
];

function record(id: string, stageId: string, extra: { reached?: number | null; entered?: number; responsible?: string | null; agent?: string; created?: number; lastWork?: number } = {}): EnrollmentTuple {
  const created = extra.created ?? T0;
  return [id, "aca", created, stageId, extra.responsible === undefined ? "cs@x.com" : extra.responsible, extra.agent ?? "agent@x.com", "agent@x.com", extra.reached ?? null, extra.entered ?? created, extra.lastWork ?? extra.entered ?? created, 0, 0, null, null];
}

describe("parseEnrollments", () => {
  const items = parseEnrollments(
    [
      record("a", "quote", { entered: T0 }), // 3 days in quote, threshold 1 day → stuck
      record("b", "enrolled", { reached: T0 + 2 * DAY }),
      record("c", "idcard", { reached: T0 + 30 }), // added straight into Enrolled
      record("d", "terminated", { reached: T0 + DAY }), // enrolled, then lost
      record("e", "quote", { responsible: null, entered: NOW - 60 }),
    ],
    STAGES,
    DAY,
    NOW,
  );

  it("gives each enrollment one current outcome", () => {
    expect(items.map((item) => item.outcome)).toEqual(["working", "enrolled", "enrolled", "lost", "working"]);
    expect(items.map((item) => item.stuck)).toEqual([true, false, false, false, false]);
    expect(items[2].completed).toBe(true);
    expect(items[2].addedAsEnrolled).toBe(true);
    expect(items[4].responsible).toBe("");
    expect(items[0].createdDay).toBe("2026-12-10");
  });

  it("adds up: enrolled + in progress + lost = added", () => {
    const summary = summarizeEnrollments(items);
    expect(summary).toMatchObject({ added: 5, enrolled: 2, working: 2, lost: 1, stuck: 1, completed: 1, addedAsEnrolled: 1 });
    expect(summary.enrolled + summary.working + summary.lost).toBe(summary.added);
    // b (2 days) and d (1 day); c was added already Enrolled and is left out.
    expect(summary.medianDaysToEnrolled).toBe(1.5);
  });

  it("separates stuck in a stage from nobody touching it", () => {
    const touched = parseEnrollments(
      [
        record("a", "quote", { entered: T0 }), // not touched for 3 days
        record("b", "quote", { entered: T0, lastWork: NOW - 60 }), // same stage for 3 days, commented a minute ago
        record("c", "enrolled", { reached: T0 }), // not in progress any more
      ],
      STAGES,
      DAY,
      NOW,
    );
    expect(touched.map((item) => [item.stuck, item.noAction])).toEqual([[true, true], [true, false], [false, false]]);
    expect(summarizeEnrollments(touched)).toMatchObject({ stuck: 2, noAction: 1 });
  });

  it("lists in-progress enrollments by stage in process order", () => {
    expect(workingByStage(items, STAGES)).toEqual([{ stage: STAGES[0], n: 2, stuck: 1 }]);
  });

  it("writes insights from the same enrollments", () => {
    const insights = enrollmentInsights(items, items.slice(0, 2), STAGES, (program) => program.toUpperCase(), { nameOf: (email) => email.split("@")[0], previousLabel: "Dec 1 – Dec 9", stuckDays: 1 });
    expect(insights[0].text).toBe("5 enrollments were added, up 150% from Dec 1 – Dec 9 (2).");
    expect(insights.some((insight) => insight.text.includes("1 still in progress have no Responsible Enroll person"))).toBe(true);
  });
});

function task(id: string, status: string, extra: Partial<{ closed: number | null; overdue: boolean; due: string | null; owners: string[]; since: number; slaNow: boolean; reopened: number; created: number; lastAction: number | null }> = {}): TaskTuple {
  const created = extra.created ?? T0;
  return [id, 1, "Task", "cat", "high", status, created, extra.closed ?? null, "boss@x.com", extra.owners ?? ["cs@x.com"], extra.overdue ?? false, extra.due ?? null, 0, "direct", extra.reopened ?? 0, extra.since ?? created, extra.slaNow ?? false, extra.lastAction ?? null];
}

describe("parseTasks", () => {
  const items = parseTasks(
    [
      task("1", "done", { closed: T0 + DAY }),
      task("2", "done", { closed: T0 + 2 * DAY, due: "2026-12-11" }), // closed Dec 12, after Due Date
      task("3", "done", { closed: T0 + DAY, overdue: true, reopened: 1 }),
      task("4", "in_progress", { slaNow: true, since: T0 }),
      task("5", "waiting", { due: "2026-12-12", since: NOW - 60 }), // due yesterday (today is Dec 13)
      task("6", "backlog", { owners: [] }),
      task("7", "cancel"),
    ],
    DAY,
    NOW,
    "2026-12-13",
  );

  it("marks late, overdue and stuck tasks", () => {
    expect(items.map((item) => item.outcome)).toEqual(["done", "done", "done", "open", "open", "open", "cancel"]);
    expect(items.map((item) => item.doneLate)).toEqual([false, true, true, false, false, false, false]);
    expect(items.map((item) => item.overdue)).toEqual([false, false, false, true, true, false, false]);
    expect(items.map((item) => item.stuck)).toEqual([false, false, false, true, false, false, false]);
  });

  it("counts open tasks nobody touched, apart from Backlog and closed ones", () => {
    const touched = parseTasks(
      [
        task("a", "waiting", { since: T0, lastAction: T0 }), // not touched for 3 days
        task("b", "waiting", { since: T0, lastAction: NOW - 60 }), // same stage for 3 days, commented a minute ago
        task("c", "backlog", { lastAction: T0 }),
        task("d", "done", { closed: T0 }),
      ],
      DAY,
      NOW,
      "2026-12-13",
    );
    expect(touched.map((item) => [item.stuck, item.noAction])).toEqual([[true, true], [true, false], [false, false], [false, false]]);
    expect(summarizeTasks(touched)).toMatchObject({ stuck: 2, noAction: 1 });
  });

  it("adds up: done + open + cancelled = created", () => {
    const summary = summarizeTasks(items);
    expect(summary).toMatchObject({ added: 7, done: 3, doneLate: 2, open: 3, overdue: 2, stuck: 1, cancelled: 1, backlog: 1, reopened: 1, medianDaysToDone: 1 });
    expect(summary.done + summary.open + summary.cancelled).toBe(summary.added);
  });

  it("writes insights and counts days that have tasks only", () => {
    const insights = taskInsights(items, null, () => "Claims", { nameOf: (email) => email.split("@")[0], previousLabel: null, stuckDays: 1 });
    expect(insights[0].text).toBe("7 tasks were created.");
    expect(insights.some((insight) => insight.text === "2 open tasks are overdue; cs holds the most (2).")).toBe(true);
    const later = parseTasks([task("8", "todo", { created: T0 + 2 * DAY })], DAY, NOW, "2026-12-13");
    expect(countByPeriod([...items, ...later], (item) => item.outcome).map((entry) => entry.day)).toEqual(["2026-12-10", "2026-12-12"]);
    const weeks = countByPeriod([...items, ...later], (item) => item.outcome, "week");
    expect(weeks.map((entry) => [entry.day, entry.counts.get("open")])).toEqual([["2026-12-07", 4]]);
  });
});

describe("periodStart", () => {
  it("starts weeks on Monday and months on the 1st", () => {
    expect(periodStart("2026-12-13", "week")).toBe("2026-12-07"); // Sunday → Monday before
    expect(periodStart("2026-12-07", "week")).toBe("2026-12-07");
    expect(periodStart("2026-01-01", "week")).toBe("2025-12-29");
    expect(periodStart("2026-12-13", "month")).toBe("2026-12-01");
    expect(periodStart("2026-12-13", "day")).toBe("2026-12-13");
  });
});

describe("stageStock", () => {
  const days = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-14"];
  // a: added Dec 7 in stage 0, moved to 1 on Dec 8, then 2 on Dec 14.
  // b: added Dec 8 in stage 0, moved 0 → 1 → 0 the same day Dec 9 (no net change).
  // c: no history, added Dec 9, now in stage 3.
  const packed = { a: [0, 0, 1, 1, 3, 2], b: [1, 0, 2, 1, 2, 0] };
  const items = [
    { id: "a", createdDay: "2026-12-07", current: 2 },
    { id: "b", createdDay: "2026-12-08", current: 0 },
    { id: "c", createdDay: "2026-12-09", current: 3 },
  ];

  it("counts where every item sits at the end of each day, newest first, with the change", () => {
    const columns = stageStock(items, packed, days, "day", "2026-12-14");
    expect(columns.map((column) => [column.asOf, Object.fromEntries(column.counts), Object.fromEntries(column.change), column.total, column.totalChange])).toEqual([
      ["2026-12-14", { 0: 1, 2: 1, 3: 1 }, { 1: -1, 2: 1 }, 3, 0],
      ["2026-12-09", { 0: 1, 1: 1, 3: 1 }, { 3: 1 }, 3, 1],
      ["2026-12-08", { 0: 1, 1: 1 }, { 1: 1 }, 2, 1], // a left 0, b came into 0: no net change in 0
      ["2026-12-07", { 0: 1 }, { 0: 1 }, 1, 1],
    ]);
    for (const column of columns) expect([...column.counts.values()].reduce((a, b) => a + b, 0)).toBe(column.total);
  });

  it("takes a week's picture on its last day, or today while the week is running", () => {
    const columns = stageStock(items, packed, days, "week", "2026-12-15");
    expect(columns.map((column) => [column.asOf, Object.fromEntries(column.counts), Object.fromEntries(column.change)])).toEqual([
      ["2026-12-15", { 0: 1, 2: 1, 3: 1 }, { 1: -1, 2: 1 }],
      ["2026-12-13", { 0: 1, 1: 1, 3: 1 }, { 0: 1, 1: 1, 3: 1 }],
    ]);
  });

  it("counts items reaching an Enrolled stage for the first time in each period", () => {
    // Stage 2 and 3 count as Enrolled. a jumps 1 → 2 on Dec 14; c is added straight into 3 on Dec 9.
    // d: added Dec 7 in 2, back to 0 Dec 8, into 3 Dec 14 — only its first time (Dec 7) counts.
    const withD = { ...packed, d: [0, 2, 1, 0, 3, 3] };
    const list = [...items, { id: "d", createdDay: "2026-12-07", current: 3 }];
    const reached = new Set([2, 3]);
    const daily = stageStock(list, withD, days, "day", "2026-12-14", reached);
    expect(daily.map((column) => [column.asOf, column.reached])).toEqual([
      ["2026-12-14", 1],
      ["2026-12-09", 1],
      ["2026-12-08", 0],
      ["2026-12-07", 1],
    ]);
    const weekly = stageStock(list, withD, days, "week", "2026-12-15", reached);
    expect(weekly.map((column) => [column.asOf, column.reached])).toEqual([
      ["2026-12-15", 1],
      ["2026-12-13", 2],
    ]);
    expect(stageStock(list, withD, days, "day", "2026-12-14").every((column) => column.reached === undefined)).toBe(true);
  });
});

describe("periodEnd", () => {
  it("ends weeks on Sunday and months on their last day", () => {
    expect(periodEnd("2026-12-07", "week")).toBe("2026-12-13");
    expect(periodEnd("2026-02-01", "month")).toBe("2026-02-28");
  });
});

describe("personStock", () => {
  // ngày: 0=Dec 10, 1=Dec 11, 2=Dec 12; stage 0 → 1
  const days = ["2026-12-10", "2026-12-11", "2026-12-12"];
  const packed = { a: [0, 0, 2, 1], b: [1, 0] };
  const items = [
    { id: "a", createdDay: "2026-12-10", current: 1, people: ["ann"] },
    { id: "b", createdDay: "2026-12-11", current: 0, people: ["ann", "bob"] },
    { id: "c", createdDay: "2026-12-12", current: 1, people: ["bob"] },
  ];
  it("counts each person's items by stage now and on the compare day", () => {
    const rows = personStock(items, packed, days, "2026-12-12", "2026-12-11");
    const ann = rows.find((row) => row.key === "ann")!;
    expect(Object.fromEntries(ann.now)).toEqual({ 0: 1, 1: 1 });
    expect(Object.fromEntries(ann.before)).toEqual({ 0: 2 });
    expect([ann.total, ann.totalBefore]).toEqual([2, 2]);
    const bob = rows.find((row) => row.key === "bob")!;
    expect(Object.fromEntries(bob.now)).toEqual({ 0: 1, 1: 1 });
    expect(Object.fromEntries(bob.before)).toEqual({ 0: 1 });
  });
  it("leaves out items not added yet on the compare day", () => {
    const rows = personStock(items, packed, days, "2026-12-12", "2026-12-09");
    expect(rows.every((row) => row.totalBefore === 0)).toBe(true);
  });
});
