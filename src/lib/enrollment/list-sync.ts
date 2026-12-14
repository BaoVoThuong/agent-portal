/**
 * Đồng bộ list Enrollment theo từng dòng (plan 2026-12-14-enrollment-row-refresh).
 *
 * Dùng chung server + trình duyệt, nên chỉ JS thuần (không node:crypto, không
 * crypto.subtle): hai bên phải ra cùng một dấu từ cùng một dữ liệu.
 *
 * - Dấu dòng = hash của `JSON.stringify(row)`. Trình duyệt nhận JSON, parse rồi
 *   stringify lại thì ra đúng chuỗi server đã hash.
 * - Dấu list = hash các cặp `id:dấu dòng` sắp theo id. Đây là ETag của
 *   GET /api/enrollment: tab tự tính lại được sau khi vá vài dòng, nên poll vẫn
 *   304 khi tab đã khớp server, và 200 ngay khi lệch bất cứ gì.
 */

/** Tối đa số hồ sơ mỗi lượt tải theo dòng / mỗi broadcast; hơn thì tải cả list. */
export const ENROLLMENT_ROWS_MAX = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** cyrb53: hash 53-bit nhanh, không dùng cho bảo mật, chỉ để nhận ra thay đổi. */
function cyrb53(text: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function enrollmentRowVersion(row: object): string {
  return cyrb53(JSON.stringify(row), 0).toString(36);
}

/** ETag (có ngoặc kép) của một list, từ các cặp [id, dấu dòng]. */
export function enrollmentListTag(entries: Iterable<readonly [string, string]>): string {
  const text = [...entries]
    .map(([id, version]) => `${id}:${version}`)
    .sort()
    .join("\n");
  return `"el1-${cyrb53(text, 0).toString(36)}-${cyrb53(text, 1).toString(36)}"`;
}

/**
 * Đọc danh sách mã hồ sơ dạng "id1,id2". Trả null khi rỗng, có mã không phải
 * uuid, hoặc quá ENROLLMENT_ROWS_MAX: người gọi khi đó tải cả list (hoặc 400).
 */
export function parseEnrollmentRecordIds(value: unknown): string[] | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const ids = [...new Set(value.split(",").map((id) => id.trim().toLowerCase()))];
  if (ids.length === 0 || ids.length > ENROLLMENT_ROWS_MAX) return null;
  return ids.every((id) => UUID.test(id)) ? ids : null;
}

export function formatEnrollmentRecordIds(ids: readonly string[]): string | null {
  const unique = [...new Set(ids)];
  if (unique.length === 0 || unique.length > ENROLLMENT_ROWS_MAX) return null;
  return unique.join(",");
}

/**
 * Việc một tab phải làm sau tín hiệu Realtime:
 * - `full`: tải lại cả list; `options`: tải lại option sets;
 * - `ids`: chỉ tải lại các hồ sơ này (khi `full` = false).
 */
export type EnrollmentLiveWork = { full: boolean; options: boolean; ids: string[] };

export function enrollmentBroadcastWork(
  payload: Record<string, unknown> | undefined,
  ownSourceId: string,
): EnrollmentLiveWork | null {
  const sourceId = typeof payload?.sourceId === "string" ? payload.sourceId : undefined;
  if (sourceId === ownSourceId) return null;
  const ids = parseEnrollmentRecordIds(payload?.recordIds);
  if (ids) return { full: false, options: false, ids };
  // Như trước: không có sourceId = thay đổi hàng loạt / cấu hình → cả option sets.
  return { full: true, options: !sourceId, ids: [] };
}

export function mergeEnrollmentLiveWork(
  current: EnrollmentLiveWork | null,
  incoming: EnrollmentLiveWork,
): EnrollmentLiveWork {
  if (!current) return incoming;
  const options = current.options || incoming.options;
  if (current.full || incoming.full) return { full: true, options, ids: [] };
  const ids = [...new Set([...current.ids, ...incoming.ids])];
  if (ids.length > ENROLLMENT_ROWS_MAX) return { full: true, options, ids: [] };
  return { full: false, options, ids };
}

/**
 * Vá list bằng kết quả tải theo dòng. Mã đã xin mà server không trả = hồ sơ đã
 * archive hoặc ra khỏi quyền xem → bỏ khỏi list. Mã mới thấy → thêm lên đầu
 * (bảng tự sort). Dòng không xin giữ nguyên.
 */
export function mergeEnrollmentRows<T extends { id: string }>(
  current: readonly T[],
  requestedIds: readonly string[],
  rows: readonly T[],
): T[] {
  const requested = new Set(requestedIds);
  const fresh = new Map(
    rows.filter((row) => requested.has(row.id)).map((row) => [row.id, row]),
  );
  const next: T[] = [];
  const placed = new Set<string>();
  for (const row of current) {
    if (!requested.has(row.id)) {
      next.push(row);
      continue;
    }
    const replacement = fresh.get(row.id);
    if (replacement && !placed.has(row.id)) {
      next.push(replacement);
      placed.add(row.id);
    }
  }
  const added = [...fresh.values()].filter((row) => !placed.has(row.id));
  return [...added, ...next];
}
