import {
  clearCachedEnrollmentDetails,
  invalidateEnrollmentDetail,
} from "./detail-cache";
import { parseEnrollmentRecordIds } from "./list-sync";

export const OPEN_ENROLLMENT_EVENT = "open-enrollment-record";
export const ENROLLMENT_DATA_INVALIDATED_EVENT = "agent-portal:enrollments-invalidated";
export const ENROLLMENT_DATA_INVALIDATED_STORAGE_KEY =
  "eps.enrollments.data-invalidated.v1";

export type EnrollmentDataInvalidation = {
  origin: "document" | "storage";
  recordId?: string;
  sourceId?: string;
};

export function createEnrollmentDataInvalidationSourceId(prefix: string): string {
  const nonce =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);
  return [prefix, Date.now().toString(36), nonce].join(":");
}

/**
 * Giá trị ghi vào localStorage để báo các tab khác cùng trình duyệt:
 * `<thời gian>:<nonce>` hoặc `<thời gian>:<nonce>:<mã hồ sơ>`. Có mã thì tab kia
 * chỉ tải lại hồ sơ đó; không có (hoặc bản cũ) thì tải cả list.
 */
export function enrollmentInvalidationStorageValue(
  now: number,
  nonce: string,
  recordId?: string,
): string {
  return recordId ? `${now}:${nonce}:${recordId}` : `${now}:${nonce}`;
}

export function readEnrollmentInvalidationRecordId(value: string): string | undefined {
  const ids = parseEnrollmentRecordIds(value.split(":")[2]);
  return ids?.length === 1 ? ids[0] : undefined;
}

export function publishEnrollmentDataInvalidation(options: {
  recordId?: string;
  sourceId?: string;
} = {}): void {
  if (typeof window === "undefined") return;
  if (options.recordId) invalidateEnrollmentDetail(options.recordId);
  else clearCachedEnrollmentDetails();
  window.dispatchEvent(
    new CustomEvent(ENROLLMENT_DATA_INVALIDATED_EVENT, { detail: options }),
  );
  try {
    const nonce =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2);
    window.localStorage.setItem(
      ENROLLMENT_DATA_INVALIDATED_STORAGE_KEY,
      enrollmentInvalidationStorageValue(Date.now(), nonce, options.recordId),
    );
  } catch {
    // Same-document delivery already happened; realtime and polling remain
    // the fallback when storage is unavailable.
  }
}

export function subscribeEnrollmentDataInvalidation(
  listener: (invalidation: EnrollmentDataInvalidation) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const onDocument = (event: Event) => {
    const detail = (event as CustomEvent<{ recordId?: string; sourceId?: string }>).detail;
    listener({
      origin: "document",
      recordId: detail?.recordId,
      sourceId: detail?.sourceId,
    });
  };
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === ENROLLMENT_DATA_INVALIDATED_STORAGE_KEY &&
      event.newValue !== null
    ) {
      const recordId = readEnrollmentInvalidationRecordId(event.newValue);
      if (recordId) invalidateEnrollmentDetail(recordId);
      else clearCachedEnrollmentDetails();
      listener({ origin: "storage", recordId });
    }
  };
  window.addEventListener(ENROLLMENT_DATA_INVALIDATED_EVENT, onDocument);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(ENROLLMENT_DATA_INVALIDATED_EVENT, onDocument);
    window.removeEventListener("storage", onStorage);
  };
}

export function dispatchOpenEnrollment(recordId: string, commentId?: string) {
  window.dispatchEvent(
    new CustomEvent(OPEN_ENROLLMENT_EVENT, {
      detail: { recordId, commentId },
    })
  );
}

export function writeEnrollmentDeepLink(
  recordId: string | null,
  mode: "push" | "replace" = "replace",
  commentId?: string | null,
) {
  const url = new URL(window.location.href);
  if (recordId) {
    url.searchParams.set("record", recordId);
    if (commentId) url.searchParams.set("comment", commentId);
    else url.searchParams.delete("comment");
  } else {
    url.searchParams.delete("record");
    url.searchParams.delete("comment");
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (mode === "push") window.history.pushState({}, "", next);
  else window.history.replaceState({}, "", next);
}
