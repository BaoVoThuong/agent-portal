import { describe, expect, it } from "vitest";
import {
  enrollmentInvalidationStorageValue,
  readEnrollmentInvalidationRecordId,
} from "./client-events";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("enrollment invalidation between tabs of one browser", () => {
  it("carries the record id so the other tab loads only that record", () => {
    const value = enrollmentInvalidationStorageValue(1, "7c9e6679-7425-40de-944b-e07fc1f90ae7", ID);
    expect(readEnrollmentInvalidationRecordId(value)).toBe(ID);
  });

  it("reads no id from a bulk change, the older format, or a bad value", () => {
    expect(readEnrollmentInvalidationRecordId(enrollmentInvalidationStorageValue(1, "n"))).toBeUndefined();
    expect(readEnrollmentInvalidationRecordId("1:nonce:not-a-uuid")).toBeUndefined();
    expect(readEnrollmentInvalidationRecordId("")).toBeUndefined();
  });
});
