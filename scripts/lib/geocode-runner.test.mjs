import { describe, expect, it, vi } from "vitest";
import { buildGeocodeKey, geocodeProvidersNow, runCoordinateBackfill } from "./geocode.mjs";

/**
 * Supabase giả trong bộ nhớ, đủ cho các chuỗi gọi mà runner dùng:
 * select/is/eq/order/range/maybeSingle và update(...).eq(...).eq(...).
 */
function fakeSupabase(initialRows) {
  const rows = initialRows.map((row) => ({ archived_at: null, ...row }));
  const writes = [];
  function query() {
    const filters = [];
    let patch = null;
    let range = null;
    const matches = (row) => filters.every(([key, value]) => row[key] === value);
    const builder = {
      select: () => builder,
      order: () => builder,
      is: (key, value) => (filters.push([key, value]), builder),
      eq: (key, value) => (filters.push([key, value]), builder),
      range: (from, to) => ((range = [from, to]), builder),
      update: (value) => ((patch = value), builder),
      maybeSingle: async () => {
        const row = rows.find(matches);
        return { data: row ? { ...row } : null, error: null };
      },
      then: (resolve) => {
        if (patch) {
          const hit = rows.filter(matches);
          for (const row of hit) Object.assign(row, patch);
          writes.push({ filters: [...filters], patch, matched: hit.length });
          return resolve({ data: null, error: null });
        }
        const found = rows.filter(matches).map((row) => ({ ...row }));
        return resolve({ data: range ? found.slice(range[0], range[1] + 1) : found, error: null });
      },
    };
    return builder;
  }
  return { client: { from: () => query() }, rows, writes };
}

const base = (id, overrides = {}) => ({
  id,
  street: `${id} Main St`,
  city: "Houston",
  state: "TX",
  zip_code: "77036",
  latitude: null,
  longitude: null,
  geocode_source: null,
  geocode_key: null,
  updated_at: "2026-12-01T00:00:00Z",
  ...overrides,
});

describe("runCoordinateBackfill", () => {
  it("khớp Census thì ghi toạ độ, trượt thì chỉ ghi khoá, rồi lấp tâm ZIP", async () => {
    const db = fakeSupabase([
      base("1"),
      base("2"),
      base("3"),
      base("4", { street: "No Number Rd" }),
    ]);
    const geocode = vi.fn(async (address) =>
      address.startsWith("1 ") ? { latitude: 10, longitude: 20 }
        : address.startsWith("2 ") ? { latitude: 12, longitude: 22 }
        : null
    );

    const stats = await runCoordinateBackfill({ supabase: db.client, write: true, delayMs: 0, geocode });

    expect(geocode).toHaveBeenCalledTimes(3);
    expect(stats).toMatchObject({ matched: 2, missed: 1, zipFilled: 1, skippedNoStreet: 1, withoutCoords: 1 });
    expect(db.rows.find((r) => r.id === "1")).toMatchObject({ latitude: 10, geocode_source: "census" });
    expect(db.rows.find((r) => r.id === "3")).toMatchObject({ latitude: 11, longitude: 21, geocode_source: "zip_avg" });
    expect(db.rows.find((r) => r.id === "3").geocode_key).toBe(buildGeocodeKey(base("3")));
  });

  it("thử khan thì không ghi gì", async () => {
    const db = fakeSupabase([base("1")]);
    await runCoordinateBackfill({
      supabase: db.client,
      delayMs: 0,
      geocode: async () => ({ latitude: 1, longitude: 2 }),
    });
    expect(db.writes).toHaveLength(0);
  });

  it("địa chỉ không đổi từ lần trước thì không gọi lại Census", async () => {
    const row = base("1", { latitude: 1, longitude: 2, geocode_source: "census" });
    row.geocode_key = buildGeocodeKey(row);
    const db = fakeSupabase([row]);
    const geocode = vi.fn();
    const stats = await runCoordinateBackfill({ supabase: db.client, write: true, delayMs: 0, geocode });
    expect(geocode).not.toHaveBeenCalled();
    expect(stats.unchanged).toBe(1);
    expect(db.writes).toHaveLength(0);
  });

  // Job chạy mỗi ngày: không được ghi lại hàng chục dòng ước lượng y hệt.
  it("ước lượng tâm ZIP không đổi thì không ghi lại", async () => {
    const a = base("1", { latitude: 10, longitude: 20, geocode_source: "census" });
    const b = base("2", { latitude: 12, longitude: 22, geocode_source: "census" });
    // Database làm tròn ~15 chữ số: lệch ở chữ số cuối vẫn là "không đổi".
    const c = base("3", { latitude: 11.000000000000002, longitude: 21, geocode_source: "zip_avg" });
    for (const row of [a, b, c]) row.geocode_key = buildGeocodeKey(row);
    const db = fakeSupabase([a, b, c]);
    const stats = await runCoordinateBackfill({ supabase: db.client, write: true, delayMs: 0, geocode: vi.fn() });
    expect(stats.zipFilled).toBe(0);
    expect(db.writes).toHaveLength(0);
  });

  it("dừng gọi Census khi hết giờ, các dòng còn lại để lần sau", async () => {
    const db = fakeSupabase([base("1"), base("2"), base("3")]);
    let clock = 0;
    const geocode = vi.fn(async () => {
      clock += 100;
      return null;
    });
    const stats = await runCoordinateBackfill({
      supabase: db.client,
      write: true,
      delayMs: 0,
      deadlineMs: 150,
      geocode,
      now: () => clock,
    });
    expect(geocode).toHaveBeenCalledTimes(2);
    expect(stats.stoppedByDeadline).toBe(true);
  });

  // Ghi toạ độ không được đè lên một lượt sửa tay xảy ra giữa lúc đọc và ghi.
  it("chỉ ghi khi updated_at chưa đổi", async () => {
    const db = fakeSupabase([base("1")]);
    const geocode = vi.fn(async () => {
      db.rows[0].updated_at = "2026-12-23T00:00:00Z"; // có người vừa sửa
      return { latitude: 1, longitude: 2 };
    });
    await runCoordinateBackfill({ supabase: db.client, write: true, delayMs: 0, geocode });
    expect(db.rows[0].latitude).toBeNull();
    expect(db.writes[0].matched).toBe(0);
  });
});

describe("geocodeProvidersNow", () => {
  it("điền toạ độ Census ngay cho dòng vừa lưu", async () => {
    const db = fakeSupabase([base("1")]);
    const n = await geocodeProvidersNow(db.client, ["1"], {
      geocode: async () => ({ latitude: 5, longitude: 6 }),
    });
    expect(n).toBe(1);
    expect(db.rows[0]).toMatchObject({ latitude: 5, longitude: 6, geocode_source: "census" });
  });

  it("Census trượt thì lấy tâm ZIP từ >= 2 nhà Census cùng ZIP", async () => {
    const db = fakeSupabase([
      base("1"),
      base("a", { latitude: 10, longitude: 20, geocode_source: "census" }),
      base("b", { latitude: 12, longitude: 22, geocode_source: "census" }),
    ]);
    const n = await geocodeProvidersNow(db.client, ["1"], { geocode: async () => null });
    expect(n).toBe(1);
    expect(db.rows[0]).toMatchObject({ latitude: 11, longitude: 21, geocode_source: "zip_avg" });
  });

  it("Census trượt và ZIP không đủ mốc thì chỉ ghi khoá, để job hằng ngày lo", async () => {
    const db = fakeSupabase([base("1")]);
    const n = await geocodeProvidersNow(db.client, ["1"], { geocode: async () => null });
    expect(n).toBe(0);
    expect(db.rows[0].latitude).toBeNull();
    expect(db.rows[0].geocode_key).toBe(buildGeocodeKey(base("1")));
  });

  it("bỏ qua dòng không có số nhà và dòng đã có toạ độ đúng địa chỉ", async () => {
    const done = base("2", { latitude: 1, longitude: 1, geocode_source: "census" });
    done.geocode_key = buildGeocodeKey(done);
    const db = fakeSupabase([base("1", { street: "Somewhere" }), done]);
    const geocode = vi.fn();
    await geocodeProvidersNow(db.client, ["1", "2"], { geocode });
    expect(geocode).not.toHaveBeenCalled();
  });
});
