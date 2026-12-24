// Lõi nghiệp vụ Provider Finder: lọc/scoring candidate, gọi maps service,
// dựng kết quả. Tách nguyên văn từ route handler (behavior + payload không đổi).
import { getSupabaseAdmin } from "@/lib/supabase";
import { PROVIDER_TABLE } from "@/lib/providers/types";
import { isProviderAddressUsable } from "@/lib/providers/address";
import { parseSpecialtyCell } from "@/lib/providers/specialties";
import {
  customerOriginFromZip,
  haversineMiles,
  providerPoint,
  zip5,
  zipCentroids,
  type GeoPoint,
} from "./distance";
import { getMapsService, isMapsProviderConfigError } from "./maps-service";
import type {
  Candidate,
  Coordinates,
  InsuranceType,
  MapsService,
  ProviderAddressRow,
  ProviderResult,
  RouteResult,
  SearchRequest,
} from "./types";

const maxResults = 10;
/**
 * Số ứng viên đem đi tính quãng đường lái xe.
 *
 * Apps Script hỏi Maps tuần tự, khoảng 0,45 giây một nhà khi địa chỉ khách chưa
 * có trong cache: 20 nhà mất tới 10 giây (đo 23/12). Giờ khách được định vị
 * thật và hầu hết phòng khám có toạ độ, nên xếp theo đường chim bay đã sát; chỉ
 * cần tính đường cho 12 nhà gần nhất rồi trả về 10.
 */
export const routeCandidateCap = 12;
/** Số nhà mỗi lượt gọi Apps Script; các lượt chạy song song. */
export const routeGroupSize = 2;
/**
 * Hạn chót của cả lượt tìm, tính từ lúc nhận request. Hết hạn thì nhà nào Maps
 * chưa trả lời được ước lượng từ đường chim bay (hiện "≈") thay vì bắt chờ —
 * yêu cầu: mọi lượt tìm dưới 5 giây.
 */
export const searchBudgetMs = 4500;
/** Dù đã tốn nhiều thời gian trước đó, vẫn cho Maps ít nhất chừng này. */
const minRouteBudgetMs = 1200;
/** Định vị khách quá lâu thì bỏ, dùng tâm ZIP hoặc so chuỗi như cũ. */
const customerGeocodeTimeoutMs = 2500;
/** Quãng đường lái xe trong thành phố thường dài hơn đường chim bay chừng này. */
export const roadDistanceFactor = 1.25;
/**
 * Số suất trong `routeCandidateCap` dành riêng cho nhà CHƯA có toạ độ.
 *
 * Không có hạn ngạch này thì nhóm có toạ độ lấp kín 20 suất trước khi chạm tới
 * dòng đầu tiên của nhóm kia — đo thật: Houston 77036 + UHC có 75 nhà khớp hợp
 * đồng, khoảng 70 nhà có toạ độ. Khoảng 29 dòng trong bảng không geocode được
 * (Census trượt và ZIP của chúng chỉ có đúng một nhà, nên không suy ra tâm), và
 * chúng sẽ biến mất khỏi mọi kết quả tìm kiếm — mất đúng vào lúc quan trọng
 * nhất, là khi khách ở cùng ZIP với chúng.
 *
 * Suất không dùng đến được trả lại cho nhóm khoảng cách, nên khi mọi dòng đã có
 * toạ độ thì hằng số này không lấy đi của ai cái gì.
 */
export const noCoordinateQuota = 3;
/** Bán kính "cùng vùng với khách" khi chia suất cho nhà thiếu toạ độ. */
const customerAreaMiles = 25;
/** Điểm Maps định vị cho khách mà xa mọi phòng khám hơn mức này thì bỏ qua. */
export const customerOriginMaxMiles = 100;
const pageSize = 500;
const milesPerMeter = 0.000621371;

function cleanText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalize(value: unknown) {
  return cleanText(value).toLowerCase();
}

function firstLine(value: string | null) {
  return (
    cleanText(value)
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find(Boolean) ?? ""
  );
}

function normalizeInsuranceType(value: unknown): InsuranceType {
  const normalized = normalize(value);
  if (
    normalized === "obamacare" ||
    normalized === "medicare" ||
    normalized === "both"
  ) {
    return normalized;
  }

  return "both";
}

function getAddressParts(input: SearchRequest) {
  return [
    cleanText(input.street),
    cleanText(input.city),
    cleanText(input.state).toUpperCase(),
    cleanText(input.zipcode),
  ].filter(Boolean);
}

function buildInputAddress(input: SearchRequest) {
  return getAddressParts(input).join(", ");
}

function buildProviderAddress(row: ProviderAddressRow) {
  const street = firstLine(row.street);
  const city = firstLine(row.city);
  const state = firstLine(row.state).toUpperCase();
  const zipcode = firstLine(row.zip_code);
  const stateZip = [state, zipcode].filter(Boolean).join(" ");
  return [street, city, stateZip].filter(Boolean).join(", ");
}

function getContractText(row: ProviderAddressRow, insuranceType: InsuranceType) {
  if (insuranceType === "obamacare") return cleanText(row.obamacare);
  if (insuranceType === "medicare") return cleanText(row.medicare);
  if (insuranceType === "both") {
    return [row.obamacare, row.medicare].map(cleanText).filter(Boolean).join(" ");
  }

  return [row.obamacare, row.medicare]
    .map(cleanText)
    .filter(Boolean)
    .join(" ");
}

function getDisplayInsurance(row: ProviderAddressRow, insuranceType: InsuranceType) {
  return {
    obamacare: insuranceType === "medicare" ? "" : cleanText(row.obamacare),
    medicare: insuranceType === "obamacare" ? "" : cleanText(row.medicare),
    otherPlans: "",
  };
}

function scoreProvider(row: ProviderAddressRow, inputAddressLower: string) {
  if (!inputAddressLower) return 0;

  let score = 0;
  const zipcode = normalize(row.zip_code);
  const city = normalize(row.city);
  const state = normalize(row.state);

  if (zipcode && inputAddressLower.includes(zipcode)) score += 50;
  if (city && inputAddressLower.includes(city)) score += 20;
  if (state && inputAddressLower.includes(state)) score += 10;

  return score;
}

async function fetchProviderRows() {
  const supabase = getSupabaseAdmin();
  const rows: ProviderAddressRow[] = [];

  for (let from = 0; ; from += pageSize) {
    // Cùng bảng với Provider List. Hai tab nằm trên CÙNG một màn hình: đọc hai
    // bảng khác nhau là người dùng thấy hai bộ dữ liệu vênh nhau ngay tại chỗ —
    // và bảng cũ còn 437 dòng rỗng cùng số điện thoại chưa chuẩn hoá.
    const { data, error } = await supabase
      .from(PROVIDER_TABLE)
      .select(
        [
          "source_row_number",
          "facility",
          "doctors",
          "npi",
          "practices_as",
          "accepting_new_patients",
          "business_hours",
          "phone",
          "street",
          "city",
          "state",
          "zip_code",
          "obamacare",
          "medicare",
          "latitude",
          "longitude",
        ].join(", ")
      )
      // Phân trang phải bám một cột KHÔNG rỗng và duy nhất. `source_row_number`
      // giờ để trống với dòng gõ tay trong portal, mà giá trị rỗng thì Postgres
      // xếp cuối và không phân định được thứ tự — các trang sẽ trùng/sót dòng.
      // Dòng Backlog chưa ai duyệt: agent không được đọc nó cho khách.
      .eq("pending", false)
      .is("archived_at", null)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(error.message);

    rows.push(...((data ?? []) as unknown as ProviderAddressRow[]));
    if (!data || data.length < pageSize) break;
  }

  return rows;
}

export function buildCandidates(
  rows: ProviderAddressRow[],
  input: SearchRequest,
  insuranceType: InsuranceType,
  hasAddress: boolean,
  logs: string[],
  /**
   * Vị trí ước lượng của khách. `null` = không định vị được, khi đó hàm này rơi
   * về nguyên cách chấm điểm chuỗi cũ.
   */
  origin: GeoPoint | null = null
) {
  const specialty = normalize(input.specialty);
  const contract = normalize(input.contract ?? input.carrier);
  const inputAddressLower = normalize(buildInputAddress(input));

  // Cùng một luật với cột cảnh báo trên bảng Provider List: địa chỉ không có số
  // nhà thì dịch vụ bản đồ không tìm ra chỗ. Trước đây chỉ cần chuỗi địa chỉ
  // không rỗng, nên dòng kiểu "Baptist's Locations, Houston, TX" vẫn chiếm một
  // suất trong 20 rồi trả về ô Distance trống.
  const withUsableAddress = rows.filter((row) => isProviderAddressUsable(row));
  const specialtyMatched = withUsableAddress.filter((row) => {
    if (!specialty) return true;
    return parseSpecialtyCell(row.practices_as).some(
      (value) => normalize(value) === specialty
    );
  });
  logs.push(`specialty matched count: ${specialtyMatched.length}`);

  const contractMatched = specialtyMatched.filter((row) => {
    if (!contract) return true;
    return normalize(getContractText(row, insuranceType)).includes(contract);
  });
  logs.push(`contract matched count: ${contractMatched.length}`);

  const candidates: Candidate[] = contractMatched.map((row) => ({
    row,
    address: buildProviderAddress(row),
    score: scoreProvider(row, inputAddressLower),
  }));

  if (!hasAddress) return candidates.slice(0, routeCandidateCap);

  // Thứ tự dự phòng, dùng khi không có toạ độ để so: điểm chuỗi rồi tới số dòng
  // cho ổn định giữa các lần chạy.
  const byScore = (a: Candidate, b: Candidate) =>
    b.score - a.score ||
    (a.row.source_row_number ?? Number.MAX_SAFE_INTEGER) -
      (b.row.source_row_number ?? Number.MAX_SAFE_INTEGER);

  if (!origin) {
    candidates.sort(byScore);
    logs.push("candidate ranking: string score (customer location unknown)");
    return candidates.slice(0, routeCandidateCap);
  }

  const located: Candidate[] = [];
  const unlocated: Candidate[] = [];
  const milesByRow = new Map<ProviderAddressRow, number>();
  // Phòng khám chưa có toạ độ thì tạm lấy tâm ZIP của nó, để nó được xếp theo
  // khoảng cách như mọi nhà khác. Chỉ nhà nào ZIP cũng không suy ra được mới
  // phải giành suất dự phòng bên dưới.
  const centroids = zipCentroids(rows);
  // Tâm ZIP chỉ đáng tin khi có từ 2 phòng khám trở lên: một mẫu thì "tâm" chính
  // là vị trí một phòng khám khác, có thể lệch vài dặm (23/12: ZIP của khách
  // chỉ có 1 phòng khám có toạ độ; bác sĩ cách khách 2 dặm bị xếp như cách
  // 6 dặm và rơi khỏi danh sách). Nhà như vậy
  // vào nhóm dự phòng, xếp theo khoảng cách thô `roughMiles`.
  const zipSamples = new Map<string, number>();
  for (const row of rows) {
    const zip = zip5(row.zip_code);
    if (zip && providerPoint(row)) zipSamples.set(zip, (zipSamples.get(zip) ?? 0) + 1);
  }
  const roughMiles = new Map<ProviderAddressRow, number>();
  let approximated = 0;
  for (const candidate of candidates) {
    let point = providerPoint(candidate.row);
    if (!point) {
      const zip = zip5(candidate.row.zip_code);
      const centroid = centroids.get(zip) ?? null;
      if (centroid && (zipSamples.get(zip) ?? 0) >= 2) {
        point = centroid;
        approximated += 1;
      } else if (centroid) {
        roughMiles.set(candidate.row, haversineMiles(origin, centroid));
      }
    }
    if (point) {
      const miles = haversineMiles(origin, point);
      milesByRow.set(candidate.row, miles);
      candidate.straightMiles = miles;
      located.push(candidate);
    } else {
      unlocated.push(candidate);
    }
  }

  // Suất dự phòng chỉ dành cho nhà thiếu toạ độ ở CÙNG VÙNG với khách: 3 số
  // đầu ZIP trùng với một phòng khám có toạ độ trong bán kính
  // `customerAreaMiles`. Trước đây chúng được chọn bằng so chuỗi, mà
  // street-only thì ai cũng 0 điểm: 23/12 hai suất rơi vào El Paso và Houston.
  const areaZip3 = new Set<string>();
  for (const row of rows) {
    const at = providerPoint(row);
    const zip = zip5(row.zip_code);
    if (at && zip && haversineMiles(origin, at) <= customerAreaMiles) {
      areaZip3.add(zip.slice(0, 3));
    }
  }
  const sameArea = unlocated.filter((candidate) =>
    areaZip3.has(zip5(candidate.row.zip_code).slice(0, 3))
  );
  if (sameArea.length < unlocated.length) {
    logs.push(
      `unlocated outside customer area dropped: ${unlocated.length - sameArea.length}`
    );
  }
  unlocated.length = 0;
  unlocated.push(...sameArea);

  located.sort(
    (a, b) =>
      // Tối đa 13 nhà cùng một ZIP dùng chung toạ độ tâm ZIP nên hoà tuyệt đối
      // là chuyện thường. Phá hoà bằng điểm chuỗi chứ không bằng số dòng: số
      // dòng cố định thì luôn đúng mấy nhà cuối thua, mọi lần tìm.
      (milesByRow.get(a.row) ?? Infinity) - (milesByRow.get(b.row) ?? Infinity) ||
      byScore(a, b)
  );
  unlocated.sort(
    (a, b) =>
      (roughMiles.get(a.row) ?? Infinity) - (roughMiles.get(b.row) ?? Infinity) ||
      byScore(a, b)
  );

  // Hạn ngạch chỉ giữ chỗ cho số nhà thật sự thiếu toạ độ; phần thừa trả lại
  // cho nhóm khoảng cách.
  const reserved = Math.min(noCoordinateQuota, unlocated.length);
  const picked = located.slice(0, Math.max(0, routeCandidateCap - reserved));
  const rest = unlocated.slice(0, routeCandidateCap - picked.length);
  const selected = [...picked, ...rest];
  // Nhóm thiếu toạ độ không lấp hết phần còn lại (ví dụ chỉ có 1 nhà mà còn 3
  // suất) thì lấy tiếp nhà gần nhất chưa dùng.
  if (selected.length < routeCandidateCap) {
    selected.push(
      ...located.slice(picked.length, picked.length + (routeCandidateCap - selected.length))
    );
  }

  logs.push(
    `candidate ranking: distance (located ${located.length}, zip-approximated ${approximated}, unlocated ${unlocated.length}, reserved ${reserved})`
  );
  return selected;
}

class DeadlineError extends Error {}

/** Chờ promise tối đa `ms`; quá hạn thì ném DeadlineError (promise vẫn chạy nốt). */
function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError(`deadline ${ms}ms`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Kết quả định vị khách.
 * - `not_found`: Maps không ra địa chỉ này.
 * - `far`: Maps ra một điểm xa mọi phòng khám (thường là hiểu nhầm sang bang
 *   khác, hoặc địa chỉ gõ bừa).
 * - `error`: lỗi mạng / quá hạn — không kết luận được gì về địa chỉ.
 */
type CustomerLocation =
  | { point: Coordinates; miss: null }
  | { point: null; miss: "not_found" | "far" | "error" };

/**
 * Định vị địa chỉ khách bằng Maps, chỉ để chọn ứng viên. Lỗi cấu hình Maps thì
 * ném tiếp, vì bước tính đường ngay sau cũng sẽ hỏng y như vậy.
 */
async function geocodeCustomer(
  mapsService: MapsService,
  address: string,
  logs: string[]
): Promise<CustomerLocation> {
  const startedAt = Date.now();
  try {
    const byId = await withDeadline(
      mapsService.geocodeCandidates([{ id: "customer", address }], logs),
      customerGeocodeTimeoutMs
    );
    const location = byId.get("customer");
    return location ? { point: location, miss: null } : { point: null, miss: "not_found" };
  } catch (err) {
    if (isMapsProviderConfigError(err)) throw err;
    logs.push(
      `customer geocode error: ${err instanceof Error ? err.message : "unknown"}`
    );
    return { point: null, miss: "error" };
  } finally {
    logs.push(`customer geocode: ${Date.now() - startedAt}ms`);
  }
}

/**
 * Địa chỉ cụt ("12345 oak meadow") có thể bị Maps hiểu sang bang khác — Apps
 * Script không giới hạn quốc gia như REST. Xa mọi phòng khám thì coi như không
 * biết khách ở đâu, đừng xếp hạng theo một điểm sai.
 */
function nearProviders(
  point: GeoPoint,
  rows: readonly ProviderAddressRow[],
  logs: string[]
) {
  const nearest = rows.reduce((best, row) => {
    const providerAt = providerPoint(row);
    return providerAt ? Math.min(best, haversineMiles(point, providerAt)) : best;
  }, Infinity);
  if (nearest > customerOriginMaxMiles) {
    logs.push(
      `customer geocode ignored: ${Math.round(nearest)} mi from nearest provider`
    );
    return false;
  }
  return true;
}

/**
 * Tính đường cho các ứng viên theo từng nhóm nhỏ chạy song song, dừng chờ ở
 * `budgetMs`. Nhóm nào chưa xong thì các nhà trong đó không có route (null) —
 * phía gọi sẽ ước lượng. Apps Script vẫn chạy nốt và lưu cache, nên lượt tìm
 * sau cho cùng địa chỉ sẽ có số thật.
 */
async function routeWithinBudget(
  mapsService: MapsService,
  address: string,
  mapCandidates: { id: string; address: string }[],
  budgetMs: number,
  logs: string[]
) {
  const routesById = new Map<string, RouteResult | null>();
  const origins: Coordinates[] = [];
  let lateGroups = 0;
  const groups: { id: string; address: string }[][] = [];
  for (let start = 0; start < mapCandidates.length; start += routeGroupSize) {
    groups.push(mapCandidates.slice(start, start + routeGroupSize));
  }

  await Promise.all(
    groups.map(async (group) => {
      try {
        const batch = await withDeadline(
          mapsService.routeCandidates(address, group, logs),
          budgetMs
        );
        if (batch.originCoordinates) origins.push(batch.originCoordinates);
        for (const [id, route] of batch.routesById) routesById.set(id, route);
      } catch (err) {
        if (isMapsProviderConfigError(err)) throw err;
        if (err instanceof DeadlineError) lateGroups += 1;
        else {
          logs.push(
            `route group error: ${err instanceof Error ? err.message : "unknown"}`
          );
        }
      }
    })
  );

  logs.push(
    `route groups: ${groups.length} x ${routeGroupSize}, late ${lateGroups}, budget ${budgetMs}ms`
  );
  return { originCoordinates: origins[0] ?? null, routesById };
}

function toMapCandidates(candidates: Candidate[]) {
  return candidates.map((candidate, index) => ({
    id: String(index),
    address: candidate.address,
  }));
}

function toProviderResult(
  candidate: Candidate,
  insuranceType: InsuranceType,
  route: RouteResult | null,
  coordinates: Coordinates | null
): ProviderResult {
  const insurance = getDisplayInsurance(candidate.row, insuranceType);
  // Maps không trả lời kịp thì ước lượng từ đường chim bay, nhân hệ số đường
  // phố — vẫn xếp được thứ tự, giao diện đánh dấu "≈".
  const estimatedMeters =
    !route && candidate.straightMiles != null
      ? (candidate.straightMiles * roadDistanceFactor) / milesPerMeter
      : null;
  const distanceMeters = route?.distanceMeters ?? estimatedMeters;
  const distanceMiles =
    distanceMeters == null
      ? null
      : Number((distanceMeters * milesPerMeter).toFixed(2));

  return {
    name: cleanText(candidate.row.doctors) || cleanText(candidate.row.facility),
    facility: cleanText(candidate.row.facility),
    specialty: cleanText(candidate.row.practices_as),
    npi: cleanText(candidate.row.npi),
    street: firstLine(candidate.row.street),
    city: firstLine(candidate.row.city),
    state: firstLine(candidate.row.state),
    zipcode: firstLine(candidate.row.zip_code),
    phone: firstLine(candidate.row.phone),
    obamacare: insurance.obamacare,
    medicare: insurance.medicare,
    otherPlans: insurance.otherPlans,
    distanceMeters,
    distanceKm: distanceMeters == null ? null : Number((distanceMeters / 1000).toFixed(2)),
    distanceMiles,
    distanceEstimated: !route && estimatedMeters != null,
    lat: coordinates?.lat ?? route?.endLocation?.lat ?? null,
    lng: coordinates?.lng ?? route?.endLocation?.lng ?? null,
    address: candidate.address,
    polyline: route?.polyline ?? null,
  };
}

// Kết quả chuẩn hoá để route map sang NextResponse với đúng status code.
export type ProviderSearchOutcome = {
  status: number;
  body: Record<string, unknown>;
};

export async function runProviderSearch(
  input: SearchRequest
): Promise<ProviderSearchOutcome> {
  const logs: string[] = [];
  const startedAt = Date.now();

  try {
    const address = buildInputAddress(input);
    const hasAddress = getAddressParts(input).length > 0;
    const contract = cleanText(input.contract ?? input.carrier);
    const insuranceType = normalizeInsuranceType(input.insuranceType);

    logs.push(
      `input parsed: address=${hasAddress ? "yes" : "no"}, contract=${
        contract ? "yes" : "no"
      }, insurance=${insuranceType}`
    );

    if (!hasAddress && !contract) {
      return {
        status: 400,
        body: { error: "Address or contract is required", logs },
      };
    }

    const hasStreet = cleanText(input.street) !== "";
    // Có số nhà + tên đường thì định vị đúng địa chỉ khách: tâm ZIP có thể lệch
    // vài dặm (ZIP của khách chỉ có 1 phòng khám có toạ độ, nên "vị trí khách" bị
    // kéo về phòng khám đó và bác sĩ cách 5,8 dặm rơi khỏi danh sách — lỗi
    // 23/12). Không có street mà có ZIP thì tâm ZIP là đủ, khỏi tốn lượt Maps.
    // Định vị chạy song song với đọc DB.
    let mapsService: MapsService | null = null;
    const wantsGeocode = hasStreet || (hasAddress && !zip5(input.zipcode));
    if (wantsGeocode) mapsService = getMapsService(logs);
    const dbStartedAt = Date.now();
    const [rows, firstLocation] = await Promise.all([
      fetchProviderRows(),
      wantsGeocode && mapsService
        ? geocodeCustomer(mapsService, address, logs)
        : Promise.resolve(null),
    ]);
    const dbTotal = Date.now() - dbStartedAt;
    logs.push(`db query + customer geocode: ${dbTotal}ms; rows loaded: ${rows.length}`);

    const candidateStartedAt = Date.now();
    const zipOrigin = customerOriginFromZip(rows, input.zipcode ?? "");
    let location = firstLocation;
    // Chỉ có ZIP mà ZIP đó chưa có phòng khám nào để suy tâm: nhờ Maps định vị.
    if (!location && !zipOrigin && hasAddress) {
      mapsService ??= getMapsService(logs);
      location = await geocodeCustomer(mapsService, address, logs);
    }
    let customerOrigin: GeoPoint | null = null;
    let originSource = "unknown";
    let locationMiss = location?.miss ?? null;
    if (location?.point) {
      const point = { latitude: location.point.lat, longitude: location.point.lng };
      if (nearProviders(point, rows, logs)) {
        customerOrigin = point;
        originSource = "maps geocode";
      } else {
        locationMiss = "far";
      }
    }
    if (!customerOrigin && zipOrigin) {
      customerOrigin = zipOrigin;
      originSource = "zip centroid";
    }
    logs.push(`customer origin: ${originSource}`);

    // Gõ street mà Maps không ra (hoặc ra chỗ xa tít) và cũng không có ZIP để
    // dựa vào: báo cho người dùng sửa địa chỉ, đừng trả về một danh sách đoán
    // bừa như thể đó là kết quả (trước đây: 12 giây rồi ra bác sĩ Houston).
    // Riêng "xa": Maps có thể định vị đúng nhưng các phòng khám gần đó chưa
    // có toạ độ (El Paso, 23/12). Có phòng khám trùng ZIP hoặc thành phố khách
    // gõ thì vẫn tìm theo so chuỗi; không có ai thì mới báo lỗi địa chỉ.
    const addressLower = normalize(address);
    const farButKnownArea =
      locationMiss === "far" &&
      rows.some((row) => scoreProvider(row, addressLower) >= 20);
    if (
      hasStreet &&
      !customerOrigin &&
      (locationMiss === "not_found" || (locationMiss === "far" && !farButKnownArea))
    ) {
      logs.push(
        `search breakdown: db=${dbTotal}ms candidates=0ms maps=0ms total=${
          Date.now() - startedAt
        }ms`,
      );
      return {
        status: 200,
        body: {
          results: [],
          error:
            "Couldn't find this address. Check the street, city, state or ZIP code and try again.",
          logs,
        },
      };
    }

    const candidates = buildCandidates(
      rows,
      input,
      insuranceType,
      hasAddress,
      logs,
      customerOrigin
    );
    const candidateTotal = Date.now() - candidateStartedAt;
    logs.push(`candidate filter: ${candidateTotal}ms`);
    logs.push(`route candidates selected: ${candidates.length}`);

    if (candidates.length === 0) {
      logs.push(
        `search breakdown: db=${dbTotal}ms candidates=${candidateTotal}ms maps=0ms total=${
          Date.now() - startedAt
        }ms`,
      );
      return {
        status: 200,
        body: {
          results: [],
          error: "No provider found matching the criteria",
          logs,
        },
      };
    }

    const mapCandidates = toMapCandidates(candidates);
    let results: ProviderResult[] = [];
    let origin: { address: string; lat: number | null; lng: number | null } | undefined;
    let mapsTotal = 0;

    if (hasAddress) {
      mapsService ??= getMapsService(logs);
      const mapsStartedAt = Date.now();
      const budgetMs = Math.max(
        minRouteBudgetMs,
        searchBudgetMs - (mapsStartedAt - startedAt)
      );
      const { originCoordinates, routesById } = await routeWithinBudget(
        mapsService,
        address,
        mapCandidates,
        budgetMs,
        logs
      );
      mapsTotal = Date.now() - mapsStartedAt;
      logs.push(`maps route total: ${mapsTotal}ms`);

      results = candidates.map((candidate, index) => {
        const route = routesById.get(String(index)) ?? null;
        // Không có route thì ghim marker ở toạ độ đã lưu của phòng khám (nếu có).
        const stored = route ? null : providerPoint(candidate.row);
        return toProviderResult(
          candidate,
          insuranceType,
          route,
          stored ? { lat: stored.latitude, lng: stored.longitude } : null
        );
      });
      const estimated = results.filter((result) => result.distanceEstimated).length;
      if (estimated > 0) logs.push(`distances estimated: ${estimated}`);

      results.sort(
        (a, b) =>
          (a.distanceMeters ?? Number.POSITIVE_INFINITY) -
          (b.distanceMeters ?? Number.POSITIVE_INFINITY)
      );

      results = results.slice(0, maxResults);
      logs.push(`top 10 returned: ${results.length}`);

      origin = {
        address,
        lat: originCoordinates?.lat ?? customerOrigin?.latitude ?? null,
        lng: originCoordinates?.lng ?? customerOrigin?.longitude ?? null,
      };
    } else {
      // Contract-only searches do not have an origin to map against. Geocoding
      // every provider here only spent Apps Script quota and made a non-map
      // search wait for up to 20 sequential Maps calls.
      logs.push("maps skipped: no customer address");
      results = candidates.map((candidate) =>
        toProviderResult(
          candidate,
          insuranceType,
          null,
          null
        )
      );
      results = results.slice(0, maxResults);
      logs.push(`top 10 returned: ${results.length}`);

      origin = undefined;
    }

    logs.push(
      `search breakdown: db=${dbTotal}ms candidates=${candidateTotal}ms maps=${mapsTotal}ms total=${
        Date.now() - startedAt
      }ms`,
    );

    return {
      status: 200,
      body: {
        origin,
        results,
        logs,
      },
    };
  } catch (err) {
    const status = isMapsProviderConfigError(err) ? 502 : 500;

    return {
      status,
      body: {
        error: err instanceof Error ? err.message : "Provider search failed",
        logs,
      },
    };
  }
}
