import { createHash } from "node:crypto";

/**
 * Logic thuần của lượt backfill toạ độ provider.
 *
 * Tách khỏi `scripts/geocode-providers.mjs` để chạy được dưới vitest: đây là
 * phần quyết định TOẠ ĐỘ NÀO được ghi vào database, tức phần duy nhất có thể
 * làm Finder chỉ sai đường mà không ai nhận ra.
 *
 * Dùng US Census Geocoder — miễn phí, không cần khoá API. Chỉ gửi đi địa chỉ
 * PHÒNG KHÁM (thông tin công khai trong danh bạ y tế). Địa chỉ KHÁCH không bao
 * giờ đi qua đây.
 */

/** Chuỗi địa chỉ một dòng gửi cho Census. */
export function oneLineAddress(row) {
  return [row.street, row.city, row.state, row.zip_code]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

/**
 * Băm địa chỉ đã chuẩn hoá. Địa chỉ đổi -> băm đổi -> lần chạy sau geocode lại.
 * Không có nó thì sửa địa chỉ xong toạ độ vẫn trỏ chỗ cũ mà không ai biết.
 */
export function buildGeocodeKey(row) {
  const normalized = oneLineAddress(row).toLowerCase().replace(/\s+/g, " ");
  return createHash("sha1").update(normalized).digest("hex");
}

/**
 * Census chỉ khớp địa chỉ có số nhà — đã đo, và đã thử cả cách bỏ số phòng
 * (`Ste 210`) lẫn cách tra ZIP/thành phố đơn lẻ, đều không cứu được gì.
 * Dòng kiểu "Baptist's Locations" gửi lên chỉ tốn một lượt gọi để nhận 0 match.
 */
export function isGeocodableStreet(street) {
  return /\d/.test(String(street ?? ""));
}

/**
 * Tâm ZIP suy từ chính những nhà đã geocode CHÍNH XÁC trong cùng ZIP.
 *
 * Cố ý bỏ qua bản ghi `zip_avg`: trung bình của số trung bình là khuếch đại
 * sai số. Cố ý đòi >= 2 mốc: một mốc duy nhất không phải "tâm", nó chỉ là chính
 * địa chỉ đó — gán nó cho nhà khác là nói dối về vị trí.
 */
export function zipAverages(rows) {
  const buckets = new Map();
  for (const row of rows) {
    if (row.geocode_source !== "census") continue;
    if (row.latitude == null || row.longitude == null) continue;
    const zip = String(row.zip_code ?? "").trim();
    if (!/^\d{5}$/.test(zip)) continue;
    const bucket = buckets.get(zip) ?? [];
    bucket.push(row);
    buckets.set(zip, bucket);
  }

  const out = new Map();
  for (const [zip, bucket] of buckets) {
    if (bucket.length < 2) continue;
    out.set(zip, {
      latitude: bucket.reduce((sum, row) => sum + row.latitude, 0) / bucket.length,
      longitude: bucket.reduce((sum, row) => sum + row.longitude, 0) / bucket.length,
    });
  }
  return out;
}

const ENDPOINT =
  "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";

/**
 * Trả `{latitude, longitude}` hoặc null.
 *
 * KHÔNG ném lỗi: một địa chỉ hỏng hay một nhịp mạng chập không được phép làm
 * chết cả lượt chạy 8 phút.
 */
export async function geocodeOne(address, { timeoutMs = 20000, fetchImpl = fetch } = {}) {
  const url = `${ENDPOINT}?address=${encodeURIComponent(
    address
  )}&benchmark=Public_AR_Current&format=json`;
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const json = await response.json();
    const match = json?.result?.addressMatches?.[0];
    if (!match?.coordinates) return null;
    const { x, y } = match.coordinates;
    if (typeof x !== "number" || typeof y !== "number") return null;
    // Census trả x = kinh độ, y = vĩ độ. Đảo hai cái này là mọi khoảng cách sai
    // mà vẫn ra một con số trông hợp lý.
    return { latitude: y, longitude: x };
  } catch {
    return null;
  }
}

const TABLE = "provider_directory";
const BACKFILL_SELECT =
  "id,street,city,state,zip_code,latitude,longitude,geocode_source,geocode_key,updated_at";
const PAGE = 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** 1e-9 độ ~ 0,1 mm: nhỏ hơn mọi sai khác có nghĩa, lớn hơn sai số làm tròn. */
const sameCoordinate = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-9;

async function loadBackfillRows(supabase) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    // Cả dòng Backlog (pending): duyệt xong là nó vào danh sách ngay, phải có
    // toạ độ sẵn.
    const { data, error } = await supabase
      .from(TABLE)
      .select(BACKFILL_SELECT)
      .is("archived_at", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/**
 * Ghi toạ độ cho MỘT dòng, chỉ khi dòng đó chưa bị ai sửa kể từ lúc đọc.
 * Ghi toạ độ không đổi `updated_at`, nên lần sửa tay kế tiếp của người dùng
 * (khoá lạc quan theo `updated_at`) không bị bước này làm hỏng.
 */
async function writeGeocode(supabase, row, patch) {
  const { error } = await supabase
    .from(TABLE)
    .update(patch)
    .eq("id", row.id)
    .eq("updated_at", row.updated_at);
  if (error) throw new Error(`${row.id}: ${error.message}`);
}

/**
 * Một lượt điền toạ độ — DÙNG CHUNG cho script chạy tay
 * (`scripts/geocode-providers.mjs`) và job hằng ngày
 * (`/api/cron/provider-geocode`), để hai đường không bao giờ ghi khác nhau.
 *
 *   1. Gọi Census cho dòng có số nhà mà địa chỉ đổi từ lần trước (băm khác)
 *      -> geocode_source = 'census'. Trượt thì chỉ ghi khoá băm, lần sau khỏi
 *      gọi lại địa chỉ Census đã nói là không khớp.
 *   2. Dòng còn trống (hoặc đang là ước lượng cũ) lấp bằng tâm ZIP
 *      -> geocode_source = 'zip_avg'.
 *
 * `limit` và `deadlineMs` giới hạn vòng 1 (mỗi lượt Census ~1 giây, chậm nhất
 * 20 giây). Dòng chưa tới lượt để lần chạy sau — vòng 2 vẫn chạy cho mọi dòng.
 */
export async function runCoordinateBackfill({
  supabase,
  write = false,
  limit = Infinity,
  delayMs = 1000,
  deadlineMs = Infinity,
  log = () => {},
  geocode = geocodeOne,
  now = () => Date.now(),
}) {
  const startedAt = now();
  const rows = await loadBackfillRows(supabase);
  const workable = rows.filter((row) => isGeocodableStreet(row.street));
  const pending = workable.filter((row) => row.geocode_key !== buildGeocodeKey(row));
  const target = pending.slice(0, limit);

  const stats = {
    total: rows.length,
    skippedNoStreet: rows.length - workable.length,
    unchanged: workable.length - pending.length,
    pending: pending.length,
    attempted: 0,
    matched: 0,
    missed: 0,
    zipFilled: 0,
    census: 0,
    zipAvg: 0,
    withoutCoords: 0,
    stoppedByDeadline: false,
  };

  for (const [index, row] of target.entries()) {
    if (now() - startedAt > deadlineMs) {
      stats.stoppedByDeadline = true;
      break;
    }
    const hit = await geocode(oneLineAddress(row));
    stats.attempted += 1;
    const key = buildGeocodeKey(row);
    if (hit) {
      stats.matched += 1;
      row.latitude = hit.latitude;
      row.longitude = hit.longitude;
      row.geocode_source = "census";
      if (write) {
        await writeGeocode(supabase, row, {
          ...hit,
          geocode_source: "census",
          geocoded_at: new Date().toISOString(),
          geocode_key: key,
        });
      }
    } else {
      stats.missed += 1;
      if (write) await writeGeocode(supabase, row, { geocode_key: key });
    }
    const done = index + 1;
    if (done % 25 === 0 || done === target.length) {
      log(`  ${done}/${target.length} — khớp ${stats.matched}, trượt ${stats.missed}`);
    }
    if (done < target.length && delayMs > 0) await sleep(delayMs);
  }

  // Vòng 2: tâm ZIP từ TOÀN BỘ bảng — dòng đã geocode từ lượt trước vẫn là mốc.
  // Dòng đang là ước lượng thì tính LẠI: mỗi lượt thường có thêm vài mốc mới.
  const centroids = zipAverages(rows);
  for (const row of workable) {
    const isEstimate = row.geocode_source === "zip_avg";
    if (!isEstimate && row.latitude != null && row.longitude != null) continue;
    const centroid = centroids.get(String(row.zip_code ?? "").trim());
    if (!centroid) continue;
    // Job chạy mỗi ngày: ước lượng không đổi thì khỏi ghi lại cả chục dòng.
    // So có sai số: database trả toạ độ làm tròn ~15 chữ số nên bằng-tuyệt-đối
    // luôn lệch ở chữ số cuối (đo thật 23/12: 66/75 dòng "đổi" mà không đổi).
    if (
      isEstimate &&
      sameCoordinate(row.latitude, centroid.latitude) &&
      sameCoordinate(row.longitude, centroid.longitude) &&
      row.geocode_key === buildGeocodeKey(row)
    ) {
      continue;
    }
    stats.zipFilled += 1;
    row.latitude = centroid.latitude;
    row.longitude = centroid.longitude;
    row.geocode_source = "zip_avg";
    if (write) {
      await writeGeocode(supabase, row, {
        ...centroid,
        geocode_source: "zip_avg",
        geocoded_at: new Date().toISOString(),
        geocode_key: buildGeocodeKey(row),
      });
    }
  }

  const withCoords = rows.filter((row) => row.latitude != null && row.longitude != null);
  stats.census = withCoords.filter((row) => row.geocode_source === "census").length;
  stats.zipAvg = withCoords.filter((row) => row.geocode_source === "zip_avg").length;
  stats.withoutCoords = rows.length - withCoords.length;
  return stats;
}

/**
 * Điền toạ độ NGAY cho vài dòng vừa thêm/sửa (gọi trong `after()` của route).
 * Census trượt thì lấy tâm ZIP từ các nhà Census cùng ZIP (>= 2 mốc, đúng luật
 * `zipAverages`); không có thì chỉ ghi khoá băm và để job hằng ngày lo tiếp.
 * Trả số dòng đã có toạ độ. Không ném lỗi Census (geocodeOne đã nuốt).
 */
export async function geocodeProvidersNow(supabase, ids, { geocode = geocodeOne } = {}) {
  let located = 0;
  for (const id of ids) {
    const { data: row, error } = await supabase
      .from(TABLE)
      .select(BACKFILL_SELECT)
      .eq("id", id)
      .is("archived_at", null)
      .maybeSingle();
    if (error) throw new Error(`${id}: ${error.message}`);
    if (!row || !isGeocodableStreet(row.street)) continue;
    const key = buildGeocodeKey(row);
    if (row.geocode_key === key && row.latitude != null) continue;

    const hit = await geocode(oneLineAddress(row));
    if (hit) {
      await writeGeocode(supabase, row, {
        ...hit,
        geocode_source: "census",
        geocoded_at: new Date().toISOString(),
        geocode_key: key,
      });
      located += 1;
      continue;
    }

    const zip = String(row.zip_code ?? "").trim();
    let centroid = null;
    if (/^\d{5}$/.test(zip)) {
      const { data: anchors, error: anchorError } = await supabase
        .from(TABLE)
        .select("zip_code,latitude,longitude,geocode_source")
        .eq("zip_code", zip)
        .eq("geocode_source", "census")
        .is("archived_at", null);
      if (anchorError) throw new Error(`${id}: ${anchorError.message}`);
      centroid = zipAverages(anchors ?? []).get(zip) ?? null;
    }
    await writeGeocode(
      supabase,
      row,
      centroid
        ? {
            ...centroid,
            geocode_source: "zip_avg",
            geocoded_at: new Date().toISOString(),
            geocode_key: key,
          }
        : { geocode_key: key }
    );
    if (centroid) located += 1;
  }
  return located;
}
