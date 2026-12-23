import { after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { geocodeProvidersNow } from "../../../scripts/lib/geocode.mjs";

/**
 * Số dòng tối đa điền toạ độ ngay sau một lượt lưu. Mỗi dòng là một lượt gọi
 * Census (~1 giây, chậm nhất 20 giây) chạy SAU khi đã trả response; Import
 * hàng trăm dòng thì phần vượt để job hằng ngày `/api/cron/provider-geocode`.
 */
export const GEOCODE_AFTER_SAVE_LIMIT = 25;

const ADDRESS_KEYS = ["street", "city", "state", "zip_code"] as const;

/** Lượt ghi này có đụng tới ô địa chỉ không (tức toạ độ cũ đã bị xoá). */
export function patchTouchesAddress(patch: Record<string, unknown>): boolean {
  return ADDRESS_KEYS.some((key) => key in patch);
}

/**
 * Điền toạ độ cho các dòng vừa thêm/sửa địa chỉ, sau khi response đã gửi đi —
 * người dùng không phải chờ. Trước 2026-12-23 toạ độ chỉ có khi có người chạy
 * tay `scripts/geocode-providers.mjs`, nên bác sĩ thêm sau lần chạy cuối bị
 * Finder bỏ sót. Lỗi chỉ ghi log: lượt lưu đã xong, job hằng ngày sẽ thử lại.
 */
export function geocodeProvidersAfterSave(ids: readonly string[]): void {
  const unique = [...new Set(ids.filter(Boolean))].slice(0, GEOCODE_AFTER_SAVE_LIMIT);
  if (unique.length === 0) return;
  after(async () => {
    try {
      await geocodeProvidersNow(getSupabaseAdmin(), unique);
    } catch (error) {
      console.error("provider.geocode.after_save_failed", {
        count: unique.length,
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
  });
}
