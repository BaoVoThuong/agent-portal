#!/usr/bin/env node

/**
 * Backfill toạ độ cho `provider_directory` (gồm cả dòng Backlog), chạy TAY.
 *
 * Từ 2026-12-23 không còn phải nhớ chạy nữa: thêm/sửa một bác sĩ thì route tự
 * điền toạ độ ngay sau khi lưu, và job hằng ngày `/api/cron/provider-geocode`
 * điền nốt phần còn sót (Import Excel, Census chậm...). Trước đó toạ độ chỉ có
 * khi có người chạy script này, và các dòng thêm sau lần chạy cuối bị Finder bỏ
 * sót.
 *
 *   node scripts/geocode-providers.mjs            # thử khan, KHÔNG ghi gì
 *   node scripts/geocode-providers.mjs --write    # ghi thật
 *   node scripts/geocode-providers.mjs --limit 20 # chỉ làm 20 dòng đầu
 *
 * Logic nằm ở `runCoordinateBackfill` (scripts/lib/geocode.mjs), dùng chung với
 * job hằng ngày `/api/cron/provider-geocode` — script này giờ chủ yếu để thử
 * khan hoặc chạy bù ngay khi vừa import lớn.
 *
 * Hai vòng:
 *   1. Gọi Census cho từng địa chỉ có số nhà  -> geocode_source = 'census'
 *   2. Dòng còn trống thì lấp bằng tâm ZIP suy từ chính các nhà cùng ZIP vừa
 *      khớp được                              -> geocode_source = 'zip_avg'
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";
import { runCoordinateBackfill } from "./lib/geocode.mjs";

const require = createRequire(import.meta.url);
const { loadEnv } = require("../datasync/lib/env");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.resolve(__dirname, "../.env.local"));

// Dịch vụ công miễn phí. 435 địa chỉ x 1s ~ 8 phút, chạy một lần thì chấp nhận
// được; bắn liên tục vào máy chủ chính phủ thì không.
const DELAY_MS = 1000;

const WRITE = process.argv.includes("--write");
const LIMIT = (() => {
  const index = process.argv.indexOf("--limit");
  if (index === -1) return Infinity;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) && value > 0 ? value : Infinity;
})();

function supabaseAdmin() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY trong .env.local");
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

async function main() {
  if (!WRITE) console.log("CHẾ ĐỘ THỬ KHAN — không ghi gì. Thêm --write để ghi thật.\n");
  const stats = await runCoordinateBackfill({
    supabase: supabaseAdmin(),
    write: WRITE,
    limit: LIMIT,
    delayMs: DELAY_MS,
    log: (line) => console.log(line),
  });

  const share = (((stats.total - stats.withoutCoords) / stats.total) * 100).toFixed(1);
  console.log(`Dòng đang hoạt động (gồm Backlog): ${stats.total}`);
  console.log(`  street không có số nhà, bỏ qua : ${stats.skippedNoStreet}`);
  console.log(`  địa chỉ không đổi, bỏ qua      : ${stats.unchanged}`);
  console.log(`  đã gọi Census                  : ${stats.attempted} — khớp ${stats.matched}, trượt ${stats.missed}`);
  console.log("\n=== Tổng kết ===");
  console.log(`  khớp tới số nhà      : ${stats.census}`);
  console.log(`  lấp bằng tâm ZIP     : ${stats.zipAvg}  (lần này: ${stats.zipFilled})`);
  console.log(`  KHÔNG có toạ độ      : ${stats.withoutCoords}`);
  console.log(`  độ phủ               : ${share}%`);
  if (LIMIT !== Infinity) {
    console.log("\n(đang giới hạn --limit nên độ phủ chưa phản ánh cả bảng)");
  } else if (Number(share) < 70) {
    console.log("\n⚠ Dưới 70%: lọc theo khoảng cách sẽ bỏ sót quá nhiều.");
    console.log("  Dừng lại và xem vì sao Census trượt trước khi dùng số này.");
  }
  if (!WRITE) console.log("\n(thử khan — chưa ghi gì vào database)");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
