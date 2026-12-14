import { describe, expect, it } from "vitest";
import {
  ENROLLMENT_ROWS_MAX,
  enrollmentBroadcastWork,
  enrollmentListTag,
  enrollmentRowVersion,
  formatEnrollmentRecordIds,
  mergeEnrollmentLiveWork,
  mergeEnrollmentRows,
  parseEnrollmentRecordIds,
} from "./list-sync";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

function uuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

describe("row and list versions", () => {
  it("is stable and changes with any field", () => {
    const row = { id: A, client_name: "Ann", comment_count: 2 };
    expect(enrollmentRowVersion(row)).toBe(enrollmentRowVersion({ ...row }));
    expect(enrollmentRowVersion(row)).not.toBe(
      enrollmentRowVersion({ ...row, comment_count: 3 }),
    );
  });

  it("does not depend on row order", () => {
    const tag = enrollmentListTag([[A, "x"], [B, "y"]]);
    expect(tag).toBe(enrollmentListTag([[B, "y"], [A, "x"]]));
    expect(tag).toMatch(/^"el1-[0-9a-z]+-[0-9a-z]+"$/);
  });

  it("changes when a row is added, removed or changed", () => {
    const base = enrollmentListTag([[A, "x"], [B, "y"]]);
    expect(enrollmentListTag([[A, "x"]])).not.toBe(base);
    expect(enrollmentListTag([[A, "x"], [B, "y"], [C, "z"]])).not.toBe(base);
    expect(enrollmentListTag([[A, "x"], [B, "y2"]])).not.toBe(base);
  });

  it("gives the browser the same tag the server computed from the JSON it sent", () => {
    const records = [
      { id: A, client_name: "Ánh \"Q\"", custom_values: { x: [1, 2] }, description: null },
      { id: B, client_name: "Bo", custom_values: {}, description: "line\nbreak" },
    ];
    const serverTag = enrollmentListTag(
      records.map((row) => [row.id, enrollmentRowVersion(row)] as const),
    );
    const received = (JSON.parse(JSON.stringify({ records })) as { records: typeof records })
      .records;
    const browserTag = enrollmentListTag(
      received.map((row) => [row.id, enrollmentRowVersion(row)] as const),
    );
    expect(browserTag).toBe(serverTag);
  });
});

describe("record id lists", () => {
  it("parses, lowercases and de-duplicates uuids", () => {
    expect(parseEnrollmentRecordIds(`${A},${A.toUpperCase()}, ${B}`)).toEqual([A, B]);
  });

  it("rejects empty, malformed or oversized lists", () => {
    expect(parseEnrollmentRecordIds("")).toBeNull();
    expect(parseEnrollmentRecordIds(undefined)).toBeNull();
    expect(parseEnrollmentRecordIds(`${A},not-a-uuid`)).toBeNull();
    expect(parseEnrollmentRecordIds(`${A},`)).toBeNull();
    const many = Array.from({ length: ENROLLMENT_ROWS_MAX + 1 }, (_, i) => uuid(i)).join(",");
    expect(parseEnrollmentRecordIds(many)).toBeNull();
  });

  it("formats only non-empty lists within the cap", () => {
    expect(formatEnrollmentRecordIds([A, B, A])).toBe(`${A},${B}`);
    expect(formatEnrollmentRecordIds([])).toBeNull();
    expect(
      formatEnrollmentRecordIds(Array.from({ length: ENROLLMENT_ROWS_MAX + 1 }, (_, i) => uuid(i))),
    ).toBeNull();
  });
});

describe("broadcast work", () => {
  it("ignores the tab's own echo", () => {
    expect(enrollmentBroadcastWork({ sourceId: "mine", recordIds: A }, "mine")).toBeNull();
  });

  it("reloads only the named records", () => {
    expect(enrollmentBroadcastWork({ sourceId: "other", recordIds: `${A},${B}` }, "mine")).toEqual({
      full: false,
      options: false,
      ids: [A, B],
    });
    // upload-recovery: không có sourceId nhưng có mã hồ sơ.
    expect(enrollmentBroadcastWork({ recordIds: A }, "mine")).toEqual({
      full: false,
      options: false,
      ids: [A],
    });
  });

  it("keeps the old full reload when the payload names no record", () => {
    expect(enrollmentBroadcastWork({ sourceId: "other" }, "mine")).toEqual({
      full: true,
      options: false,
      ids: [],
    });
    expect(enrollmentBroadcastWork({}, "mine")).toEqual({ full: true, options: true, ids: [] });
    expect(enrollmentBroadcastWork({ sourceId: "other", recordIds: "bad" }, "mine")).toEqual({
      full: true,
      options: false,
      ids: [],
    });
  });

  it("merges ids, and turns into a full reload past the cap or with any full work", () => {
    const rows = (ids: string[]) => ({ full: false, options: false, ids });
    expect(mergeEnrollmentLiveWork(rows([A]), rows([A, B]))).toEqual(rows([A, B]));
    expect(mergeEnrollmentLiveWork(null, rows([C]))).toEqual(rows([C]));
    expect(
      mergeEnrollmentLiveWork(rows([A]), { full: true, options: true, ids: [] }),
    ).toEqual({ full: true, options: true, ids: [] });
    const half = Array.from({ length: ENROLLMENT_ROWS_MAX }, (_, i) => uuid(i));
    expect(mergeEnrollmentLiveWork(rows(half), rows([uuid(9999)]))).toEqual({
      full: true,
      options: false,
      ids: [],
    });
  });
});

describe("mergeEnrollmentRows", () => {
  const row = (id: string, name: string) => ({ id, name });

  it("replaces requested rows in place and keeps the others", () => {
    const current = [row(A, "a"), row(B, "b"), row(C, "c")];
    const next = mergeEnrollmentRows(current, [B], [row(B, "b2")]);
    expect(next).toEqual([row(A, "a"), row(B, "b2"), row(C, "c")]);
    expect(next[0]).toBe(current[0]);
  });

  it("drops a requested row the server no longer returns", () => {
    // Archive hoặc ra khỏi quyền xem: server trả như không tồn tại.
    expect(mergeEnrollmentRows([row(A, "a"), row(B, "b")], [B], [])).toEqual([row(A, "a")]);
  });

  it("adds a newly visible row at the top", () => {
    expect(mergeEnrollmentRows([row(A, "a")], [C], [row(C, "c")])).toEqual([
      row(C, "c"),
      row(A, "a"),
    ]);
  });

  it("ignores rows that were not requested", () => {
    expect(mergeEnrollmentRows([row(A, "a")], [A], [row(A, "a2"), row(B, "b")])).toEqual([
      row(A, "a2"),
    ]);
  });
});
