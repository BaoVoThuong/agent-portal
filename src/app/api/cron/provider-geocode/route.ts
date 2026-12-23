import { NextResponse } from "next/server";
import { checkCronAuthorization } from "@/lib/cron-auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { runCoordinateBackfill } from "../../../../../scripts/lib/geocode.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Job hằng ngày: điền toạ độ cho bác sĩ còn thiếu (gồm Backlog), cùng logic với
 * `scripts/geocode-providers.mjs`. Lớp bù cho bước điền-ngay-sau-khi-lưu trong
 * các route thêm/sửa: lo Import Excel (tới 2.000 dòng một lượt) và lượt Census
 * bị chậm/lỗi lúc lưu.
 *
 * Mỗi lượt Census ~1 giây (cố ý giãn để không dội máy chủ chính phủ), chậm nhất
 * 20 giây. Dừng gọi Census ở 150 dòng hoặc 200 giây, chừa thời gian cho vòng
 * tâm ZIP trong giới hạn 300 giây; dòng chưa tới lượt để hôm sau.
 */
export async function GET(request: Request) {
  const authResult = checkCronAuthorization(request);
  if (authResult === "misconfigured") {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  }
  if (authResult === "unauthorized") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const stats = await runCoordinateBackfill({
      supabase: getSupabaseAdmin(),
      write: true,
      limit: 150,
      delayMs: 1000,
      deadlineMs: 200_000,
    });
    console.info("[cron:provider-geocode]", JSON.stringify(stats));
    return NextResponse.json({ ok: true, stats });
  } catch (error) {
    const message = error instanceof Error ? error.message : "provider geocode failed";
    console.error("[cron:provider-geocode] failed", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
