import { describe, expect, it } from "vitest";
import { addDays, dayCount, daysBetween, parseStaffDateRange, previousRange, presetRange, STAFF_ALL_TIME_FROM } from "./dates";

describe("staff performance dates", () => {
  const today = "2026-12-12";

  it("defaults to all time", () => {
    expect(parseStaffDateRange({}, today)).toEqual({ preset: "all", from: STAFF_ALL_TIME_FROM, to: today });
    expect(parseStaffDateRange({ range: "nonsense" }, today)).toEqual({ preset: "all", from: STAFF_ALL_TIME_FROM, to: today });
  });

  it("resolves presets in Texas days", () => {
    expect(presetRange("yesterday", today)).toEqual({ preset: "yesterday", from: "2026-12-11", to: "2026-12-11" });
    expect(presetRange("last7", today)).toEqual({ preset: "last7", from: "2026-12-06", to: today });
    expect(presetRange("thisMonth", today)).toEqual({ preset: "thisMonth", from: "2026-12-01", to: today });
    expect(presetRange("lastMonth", "2026-01-15")).toEqual({ preset: "lastMonth", from: "2025-12-01", to: "2025-12-31" });
    expect(presetRange("all", today)).toEqual({ preset: "all", from: STAFF_ALL_TIME_FROM, to: today });
  });

  it("reads a custom range, swaps reversed ends and stops at today", () => {
    expect(parseStaffDateRange({ range: "custom", from: "2026-12-10", to: "2026-12-01" }, today)).toEqual({ preset: "custom", from: "2026-12-01", to: "2026-12-10" });
    expect(parseStaffDateRange({ from: "2026-12-05", to: "2027-01-01" }, today)).toEqual({ preset: "custom", from: "2026-12-05", to: today });
    expect(parseStaffDateRange({ range: "custom", from: "2026-12-05" }, today)).toEqual({ preset: "custom", from: "2026-12-05", to: "2026-12-05" });
    expect(parseStaffDateRange({ range: "custom", from: "bad" }, today).preset).toBe("all");
  });

  it("walks days across month ends", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(dayCount("2026-11-29", "2026-12-02")).toBe(4);
    expect(daysBetween("2026-11-30", "2026-12-02")).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
  });

  it("gives the same-length period just before, none for all time", () => {
    expect(previousRange({ preset: "thisMonth", from: "2026-12-01", to: "2026-12-12" })).toEqual({ from: "2026-11-19", to: "2026-11-30" });
    expect(previousRange({ preset: "today", from: today, to: today })).toEqual({ from: "2026-12-11", to: "2026-12-11" });
    expect(previousRange({ preset: "all", from: STAFF_ALL_TIME_FROM, to: today })).toBeNull();
  });
});
