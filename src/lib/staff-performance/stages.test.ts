import { describe, expect, it } from "vitest";
import type { EnrollmentOption } from "@/lib/enrollment/types";
import { classifyProgramStages, stageParams } from "./stages";

function stage(id: string, label: string, position: number, isTerminal = false): EnrollmentOption {
  return { id, set_id: "s", set_key: "stage", label, color: null, position, is_terminal: isTerminal, triggers_qc: false, archived_at: null };
}

describe("classifyProgramStages", () => {
  it("uses stage numbers in a numbered program and skips unnumbered stages for forward/back", () => {
    const stages = classifyProgramStages("aca", [
      stage("a", "1-Need quote", 10),
      stage("b", "5-Ready to Enroll", 50),
      stage("c", "6-Enrolled", 60),
      stage("d", "10-ID card done", 100, true),
      stage("e", "11-ID card unavailable", 110, true),
      stage("f", "12-Terminated", 120, true),
      stage("g", "Can not contact", 130),
    ]);
    const byId = Object.fromEntries(stages.map((item) => [item.id, item]));
    expect(byId.a.order).toBe(1);
    expect(byId.g.order).toBeNull();
    expect(stages.filter((item) => item.reached).map((item) => item.id)).toEqual(["c", "d", "e"]);
    expect(stages.filter((item) => item.completed).map((item) => item.id)).toEqual(["d"]);
    expect(stages.filter((item) => item.lost).map((item) => item.id)).toEqual(["e", "f", "g"]);
    expect(stages.filter((item) => item.open).map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("uses the drag order when no stage is numbered", () => {
    const stages = classifyProgramStages("medicaid", [stage("x", "Approved", 30, true), stage("y", "URGENT", 10), stage("z", "Hold", 20)]);
    expect(stages.map((item) => [item.id, item.order])).toEqual([["y", 1], ["z", 2], ["x", 3]]);
    expect(stages.find((item) => item.id === "x")?.reached).toBe(true);
  });

  it("builds SQL parameters", () => {
    const params = stageParams(classifyProgramStages("aca", [stage("a", "1-Need quote", 10), stage("g", "Can not contact", 130)]));
    expect(params.order).toEqual({ a: 1 });
    expect(params.lost).toEqual(["g"]);
    expect(params.open).toEqual(["a"]);
  });
});
