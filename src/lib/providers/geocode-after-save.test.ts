import { describe, expect, it, vi } from "vitest";

const { afterMock, nowMock } = vi.hoisted(() => ({
  afterMock: vi.fn(),
  nowMock: vi.fn<(supabase: unknown, ids: readonly string[]) => Promise<number>>(async () => 0),
}));
vi.mock("next/server", () => ({ after: afterMock }));
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => ({}) }));
vi.mock("../../../scripts/lib/geocode.mjs", () => ({ geocodeProvidersNow: nowMock }));

import {
  GEOCODE_AFTER_SAVE_LIMIT,
  geocodeProvidersAfterSave,
  patchTouchesAddress,
} from "@/lib/providers/geocode-after-save";

describe("patchTouchesAddress", () => {
  it("chỉ đúng khi lượt ghi có ô địa chỉ", () => {
    expect(patchTouchesAddress({ street: "1 A St" })).toBe(true);
    expect(patchTouchesAddress({ zip_code: null })).toBe(true);
    expect(patchTouchesAddress({ phone: "1" })).toBe(false);
  });
});

describe("geocodeProvidersAfterSave", () => {
  it("không có dòng nào thì không hẹn việc", () => {
    afterMock.mockClear();
    geocodeProvidersAfterSave([]);
    expect(afterMock).not.toHaveBeenCalled();
  });

  it("bỏ trùng, cắt ở giới hạn, chạy sau response", async () => {
    afterMock.mockClear();
    nowMock.mockClear();
    const ids = Array.from({ length: GEOCODE_AFTER_SAVE_LIMIT + 10 }, (_, i) => `id-${i}`);
    geocodeProvidersAfterSave([...ids, "id-0"]);
    expect(afterMock).toHaveBeenCalledTimes(1);
    await afterMock.mock.calls[0][0]();
    expect(nowMock.mock.calls[0][1]).toHaveLength(GEOCODE_AFTER_SAVE_LIMIT);
  });

  it("lỗi chỉ ghi log, không ném ra", async () => {
    afterMock.mockClear();
    nowMock.mockRejectedValueOnce(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    geocodeProvidersAfterSave(["x"]);
    await expect(afterMock.mock.calls[0][0]()).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
