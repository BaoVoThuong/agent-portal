import { describe, expect, it } from "vitest";
import { aggregateAcaOverview } from "./aca-overview-aggregate";
import { buildBreakdowns } from "./aca-overview-breakdowns";
import { buildEnrollmentCohort, findEnrolledStage, isCompletedStage, isDeadEndStage, reachedEnrolledStageIds } from "./aca-overview-enrolled";
import { orderStages } from "./aca-overview-stages";
import type { AcaOverviewRecord } from "./aca-overview-types";
import type { EnrollmentOption } from "./types";

const stage = (id: string, label: string, position: number, extra: Partial<EnrollmentOption> = {}): EnrollmentOption => ({
  id, set_id: "stages", set_key: "stage", label, color: null, position,
  is_terminal: false, triggers_qc: false, treat_as_terminal: false, archived_at: null, ...extra,
});
// Giống bộ stage ACA thật (2026-12-01).
const stages = [
  stage("s5", "5-Ready to Enroll", 50),
  stage("s6", "6-Enrolled", 60),
  stage("s7", "7-1st payment done", 70),
  stage("s10", "10-ID card done", 100, { is_terminal: true }),
  stage("s11", "11-ID card unavailable", 110, { is_terminal: true }),
  stage("s12", "12-Terminated", 120, { is_terminal: true }),
  stage("cc", "Can not contact", 160),
  stage("nsq", "Need send quote", 180),
];
const record = (id: string, stage_id: string, extra: Partial<AcaOverviewRecord> = {}): AcaOverviewRecord => ({
  id, display_number: id, client_name: id, stage_id, agent_email: null, caller_email: null,
  responsible_enroll_email: "a@example.com", due_date: null, qc_checked_at: null, created_at: "2026-11-02T10:00:00Z",
  closed_at: null, archived_at: null, stage_entered_at: null, stage_entered_source: "live",
  last_work_activity_at: null, responsible_assigned_at: null, ...extra,
});

describe("stage Enrolled", () => {
  it("lấy stage đầu tiên có nhãn bắt đầu bằng Enrolled, bỏ Ready to Enroll", () => {
    expect(findEnrolledStage(stages)?.id).toBe("s6");
    expect(findEnrolledStage([stage("x", "Enrolled", 30), stage("y", "Ready to Enroll", 50)])?.id).toBe("x");
    expect(findEnrolledStage([stage("m", "6-Enrolled-1stpayment done", 60)])?.id).toBe("m");
    expect(findEnrolledStage([stage("z", "1-Need quote", 10)])).toBeNull();
  });

  it("chương trình không có stage Enrolled (Medicaid) lấy stage Final hoàn tất đầu tiên: Approved", () => {
    const medicaid = [
      stage("todo", "To Do", 5),
      stage("proc", "In processing", 30),
      stage("ok", "Approved", 70, { is_terminal: true }),
      stage("no", "Denied", 80, { is_terminal: true }),
      stage("cx", "Cancelled", 90, { is_terminal: true }),
    ];
    expect(findEnrolledStage(medicaid)?.label).toBe("Approved");
    expect([...reachedEnrolledStageIds(medicaid)]).toEqual(["ok"]);
  });

  it("tính stage có số ≥ 6 trừ Terminated (đóng deal); stage không số không tính dù đứng sau", () => {
    expect([...reachedEnrolledStageIds(stages)].sort()).toEqual(["s10", "s11", "s6", "s7"]);
  });

  it("chương trình không đánh số: Enrolled + stage cuối không phải mất", () => {
    const other = [
      stage("q", "Need quote", 10),
      stage("e", "Enrolled", 30),
      stage("c", "Cancelled", 40, { is_terminal: true }),
      stage("r", "Ready to Enroll", 50),
      stage("d", "ID card Done", 60, { is_terminal: true }),
    ];
    expect([...reachedEnrolledStageIds(other)].sort()).toEqual(["d", "e"]);
  });

  it("thẻ số: stage hiện tại ≥ 6, cộng hồ sơ (kể cả Terminated) mà lịch sử cho thấy từng qua", () => {
    const records = [record("a", "s5"), record("b", "s6"), record("c", "s10"), record("d", "s12"), record("e", "nsq"), record("f", "cc")];
    const base = { records, stages, people: [], stageDwellMedianSeconds: new Map(), thresholdDays: 3 as const, now: new Date("2026-12-01T00:00:00Z") };
    expect(aggregateAcaOverview(base).scorecards.reachedEnrolled).toBe(2);
    const withHistory = aggregateAcaOverview({ ...base, reachedRecordIds: new Set(["a", "b", "c", "d"]) });
    expect(withHistory.scorecards.reachedEnrolled).toBe(4);
    expect(withHistory.scorecards.enrolledStageLabel).toBe("6-Enrolled");
  });

  it("số khách = tổng Household number; deal để trống tính 0 và được đếm riêng", () => {
    const records = [
      record("a", "s6", { household_size: 3 }),
      record("b", "s5", { household_size: 2 }),
      record("c", "s7", { household_size: null }),
      record("d", "s5", { household_size: null }),
    ];
    const base = { records, stages, people: [], stageDwellMedianSeconds: new Map(), thresholdDays: 3 as const, now: new Date("2026-12-01T00:00:00Z") };
    expect(aggregateAcaOverview(base).scorecards.households).toEqual({ total: 5, totalMissing: 2, reached: 3, reachedMissing: 1 });
    // Chương trình không có cột Household number thì không hiện.
    expect(aggregateAcaOverview({ ...base, records: [record("x", "s6")] }).scorecards.households).toBeNull();
  });
});

describe("buildEnrollmentCohort", () => {
  it("chia theo tuần (bắt đầu thứ Hai), tuần trống vẫn có cột 0", () => {
    const cohort = buildEnrollmentCohort({
      stages,
      reachedRecordIds: new Set(["b"]),
      records: [
        record("a", "s5", { created_at: "2026-11-02T10:00:00Z" }), // thứ Hai
        record("b", "s6", { created_at: "2026-11-08T10:00:00Z" }), // Chủ nhật cùng tuần
        record("c", "s12", { created_at: "2026-11-17T10:00:00Z" }),
      ],
    });
    expect(cohort.granularity).toBe("week");
    expect(cohort.points.map((p) => [p.key, p.created, p.reached, p.lost, p.inProgress])).toEqual([
      ["2026-11-02", 2, 1, 0, 1],
      ["2026-11-09", 0, 0, 0, 0],
      ["2026-11-16", 1, 0, 1, 0],
    ]);
  });

  it("dài hơn 26 tuần thì theo tháng", () => {
    const cohort = buildEnrollmentCohort({
      stages,
      reachedRecordIds: new Set(),
      records: [record("a", "s5", { created_at: "2026-01-05T00:00:00Z" }), record("b", "s5", { created_at: "2026-11-05T00:00:00Z" })],
    });
    expect(cohort.granularity).toBe("month");
    expect(cohort.points).toHaveLength(11);
    expect(cohort.points[0].label).toBe("Jan 2026");
  });
});

describe("buildBreakdowns", () => {
  const options = new Map<string, EnrollmentOption>([
    ["amb", stage("amb", "Ambetter HMO", 1, { set_key: "carrier", color: "blue" })],
    ["osc", stage("osc", "Oscar EPO", 2, { set_key: "carrier" })],
    ["auto", stage("auto", "Auto pay", 1, { set_key: "payment_status" })],
  ]);
  it("theo hãng (một hồ sơ nhiều hãng tính cho mỗi hãng), agent, payment chỉ hồ sơ đã Enrolled", () => {
    const result = buildBreakdowns({
      stages,
      optionsById: options,
      peopleNames: new Map([["agent@x.com", "Agent One"]]),
      reachedRecordIds: new Set(["a", "b"]),
      records: [
        record("a", "s6", { carrier_ids: ["amb", "osc"], agent_email: "agent@x.com", payment_status_id: "auto" }),
        record("b", "s7", { carrier_ids: ["amb"], agent_email: "agent@x.com" }),
        record("c", "s12", { carrier_ids: ["amb"], payment_status_id: "auto" }),
        record("d", "s5", { agent_email: "nina.tran@x.com" }),
      ],
    });
    expect(result.carriers.map((r) => [r.label, r.total, r.reached, r.lost])).toEqual([
      ["Ambetter", 3, 2, 1],
      ["Oscar", 1, 1, 0],
    ]);
    expect(result.withoutCarrier).toBe(1);
    // Mỗi hãng chỉ một sản phẩm thì không chia.
    expect(result.carriers[0].byProduct).toEqual({});
    expect(result.agents.map((r) => [r.label, r.total, r.reached])).toEqual([
      ["Agent One", 2, 2],
      ["Nina Tran", 1, 0],
      ["No agent", 1, 0],
    ]);
    expect(result.payment).toEqual([
      { key: "auto", label: "Auto pay", color: null, count: 1 },
      { key: "__none", label: "Not set", color: null, count: 1 },
    ]);
  });
});

describe("carrierFamily", () => {
  it("hồ sơ hai sản phẩm cùng hãng chỉ tính một lần, chia theo sản phẩm", () => {
    const opts = new Map<string, EnrollmentOption>([
      ["ae", stage("ae", "Ambetter EPO", 1, { set_key: "carrier" })],
      ["ah", stage("ah", "Ambetter HMO", 2, { set_key: "carrier" })],
    ]);
    const result = buildBreakdowns({
      stages, optionsById: opts, peopleNames: new Map(), reachedRecordIds: new Set(),
      records: [record("a", "s5", { carrier_ids: ["ae", "ah"] }), record("b", "s5", { carrier_ids: ["ah"] })],
    });
    expect(result.carriers.map((r) => [r.label, r.total, r.byProduct])).toEqual([["Ambetter", 2, { EPO: 1, HMO: 1 }]]);
  });

  it("gộp nhãn carrier thật về hãng gốc + sản phẩm", async () => {
    const { carrierFamily } = await import("./carrier-family");
    const cases = [
      "Ambetter EPO", "Ambetter HMO", "Oscar HMO", "BCBS", "BCBS Advantage", "BCBS Myblue",
      "CHC 019", "CHC Premier", "UHC Sanitas", "UHC", "Healthspring/Cigna", "Community First", "Harbor Health", "Kaiser",
    ].map((label) => [label, carrierFamily(label)]);
    expect(Object.fromEntries(cases)).toEqual({
      "Ambetter EPO": { family: "Ambetter", product: "EPO" },
      "Ambetter HMO": { family: "Ambetter", product: "HMO" },
      "Oscar HMO": { family: "Oscar", product: "HMO" },
      BCBS: { family: "BCBS", product: "Unspecified" },
      "BCBS Advantage": { family: "BCBS", product: "Blue Advantage" },
      "BCBS Myblue": { family: "BCBS", product: "MyBlue Health" },
      "CHC 019": { family: "Community Health Choice", product: "Plan 019" },
      "CHC Premier": { family: "Community Health Choice", product: "Premier" },
      "UHC Sanitas": { family: "UnitedHealthcare", product: "Sanitas" },
      UHC: { family: "UnitedHealthcare", product: "Unspecified" },
      "Healthspring/Cigna": { family: "Cigna Healthspring", product: "Unspecified" },
      "Community First": { family: "Community First", product: null },
      "Harbor Health": { family: "Harbor Health", product: null },
      Kaiser: { family: "Kaiser", product: null },
    });
  });
});

describe("orderStages", () => {
  it("follows the admin order (position), not the label, for unnumbered stages", () => {
    // Bộ stage Other Service thật (2026-12-01): theo chữ cái sẽ ra Cancelled đứng đầu.
    const other = [
      stage("c", "Cancelled", 40, { is_terminal: true }),
      stage("e", "Enrolled", 30),
      stage("id", "ID card Done", 60, { is_terminal: true }),
      stage("nq", "Need quote", 10),
      stage("r", "Ready to Enroll", 50),
    ];
    expect(orderStages(other).map((s) => s.label)).toEqual(["Need quote", "Enrolled", "Cancelled", "Ready to Enroll", "ID card Done"]);
  });
});

describe("completed / dead-end final stages", () => {
  it("works from the Final flag for every program", () => {
    const final = { is_terminal: true };
    const cases: [string, boolean, string, "done" | "dead" | "open"][] = [
      ["aca", true, "10-ID card done", "done"],
      ["aca", true, "11-ID card unavailable", "dead"],
      ["aca", true, "12-Terminated", "dead"],
      ["aca", false, "Can not contact", "open"],
      ["medicare", false, "10-ID card unavailable", "dead"],
      ["medicaid", true, "Approved", "done"],
      ["medicaid", true, "Denied", "dead"],
      ["medicaid", true, "Expired", "dead"],
      ["other_service", true, "ID card Done", "done"],
      ["other_service", true, "Cancelled", "dead"],
      ["other_service", false, "Enrolled", "open"],
    ];
    for (const [program, terminal, label, expected] of cases) {
      const s = stage(label, label, 0, terminal ? final : {});
      const got = isCompletedStage(s) ? "done" : isDeadEndStage(s) ? "dead" : "open";
      expect(`${program} ${label} ${got}`).toBe(`${program} ${label} ${expected}`);
    }
  });
});
