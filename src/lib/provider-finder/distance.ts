import type { ProviderAddressRow } from "./types";

/**
 * Điểm trên bản đồ theo đúng tên cột trong `provider_directory`.
 *
 * Cố ý KHÔNG dùng lại `Coordinates` (`{lat, lng}`) của maps service: hai kiểu
 * này đi hai đường khác nhau, trộn tên trường là lúc nào đó có người gán
 * `lat: longitude` mà TypeScript vẫn im.
 */
export type GeoPoint = {
  latitude: number;
  longitude: number;
};

const EARTH_RADIUS_MILES = 3958.8;

/**
 * Khoảng cách đường chim bay, tính bằng dặm.
 *
 * Đủ chính xác cho việc LỌC SƠ BỘ trong một vùng đô thị — khoảng cách hiển thị
 * cho người dùng vẫn là quãng đường lái xe thật do Maps trả về.
 */
export function haversineMiles(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return EARTH_RADIUS_MILES * 2 * Math.asin(Math.sqrt(h));
}

/** Toạ độ của một dòng provider, hoặc null nếu dòng đó chưa được geocode. */
export function providerPoint(row: ProviderAddressRow): GeoPoint | null {
  const { latitude, longitude } = row;
  if (typeof latitude !== "number" || typeof longitude !== "number") return null;
  return { latitude, longitude };
}

/**
 * Vị trí ước lượng của KHÁCH, suy từ các phòng khám cùng ZIP đã có toạ độ.
 *
 * Đây là đường ưu tiên vì không tốn lượt Maps nào. Khi không suy được (khách
 * bỏ trống ZIP, hoặc ZIP chưa có phòng khám nào có toạ độ), `runProviderSearch`
 * mới nhờ Maps định vị địa chỉ khách — Maps vốn đã nhận địa chỉ đó ở bước tính
 * đường. Tâm ZIP sai vài km không đổi được việc nhà nào nằm trong 20 nhà gần
 * nhất, khi khoảng cách giữa chúng tính bằng hàng chục km.
 *
 * Chỉ cần MỘT mốc trong ZIP là đủ — khác với `zipAverages` của script backfill,
 * nơi một mốc duy nhất bị từ chối. Ở đó một mốc là gán sai vị trí cho một phòng
 * khám cụ thể; ở đây chỉ cần một điểm nằm trong ZIP của khách.
 */
export function customerOriginFromZip(
  rows: readonly ProviderAddressRow[],
  zipcode: string
): GeoPoint | null {
  const zip = zip5(zipcode);
  if (!zip) return null;
  return zipCentroids(rows).get(zip) ?? null;
}

/**
 * 5 số đầu của một ô ZIP: "78229-1234" và ô nhiều dòng vẫn ra "78229". Không
 * bắt đầu bằng 5 chữ số thì trả "" (ví dụ "78xxx" bị che).
 */
export function zip5(value: unknown): string {
  const match = /^\s*(\d{5})(?!\d)/.exec(String(value ?? ""));
  return match ? match[1] : "";
}

/**
 * Tâm của từng ZIP, tính từ các phòng khám ĐÃ có toạ độ trong ZIP đó.
 *
 * Dùng cho hai việc, đều chỉ để LỌC SƠ BỘ 20 ứng viên (quãng đường hiển thị vẫn
 * do Maps tính): ước lượng vị trí khách theo ZIP, và ước lượng vị trí phòng
 * khám chưa có toạ độ. Không có bước thứ hai thì phòng khám thiếu toạ độ chỉ
 * giành được vài suất dự phòng, chấm bằng trùng ZIP — khách ở ZIP bên cạnh là
 * phòng khám đó không bao giờ hiện ra (lỗi 23/12: một bác sĩ thiếu toạ độ cách
 * khách chỉ ~6 dặm nhưng khác ZIP, không bao giờ lọt vào kết quả).
 */
export function zipCentroids(
  rows: readonly ProviderAddressRow[]
): Map<string, GeoPoint> {
  const sums = new Map<string, { latitude: number; longitude: number; count: number }>();
  for (const row of rows) {
    const zip = zip5(row.zip_code);
    if (!zip) continue;
    const point = providerPoint(row);
    if (!point) continue;
    const sum = sums.get(zip) ?? { latitude: 0, longitude: 0, count: 0 };
    sum.latitude += point.latitude;
    sum.longitude += point.longitude;
    sum.count += 1;
    sums.set(zip, sum);
  }

  const centroids = new Map<string, GeoPoint>();
  for (const [zip, sum] of sums) {
    centroids.set(zip, {
      latitude: sum.latitude / sum.count,
      longitude: sum.longitude / sum.count,
    });
  }
  return centroids;
}
