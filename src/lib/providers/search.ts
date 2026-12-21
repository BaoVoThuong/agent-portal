import { isProviderAddressUsable } from "./address";
import {
  PROVIDER_TEXT_FIELDS,
  needsReview,
  type ProviderRow,
  type ProviderTextField,
} from "./types";
import { parsePlanCell } from "./plans";
import { parseSpecialtyCell } from "./specialties";

/**
 * Lọc và sắp xếp chạy trong bộ nhớ, không phải trong database.
 *
 * Production đang có 889 dòng và cả bảng được nạp một lần khi mở màn hình; đẩy
 * việc này xuống PostgREST chỉ thêm một vòng mạng cho mỗi lần gõ phím. Đổi ý
 * khi bảng thật sự lớn, không phải trước đó.
 */
export function filterProviders(rows: ProviderRow[], query: string): ProviderRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((row) => {
    for (const field of PROVIDER_TEXT_FIELDS) {
      const value = row[field];
      if (value && value.toLowerCase().includes(needle)) return true;
    }
    // Cột tuỳ chỉnh cũng phải tìm được: người dùng thêm cột riêng chính là để
    // ghi thứ họ sẽ tra cứu.
    for (const value of Object.values(row.custom_values ?? {})) {
      if (value != null && String(value).toLowerCase().includes(needle)) return true;
    }
    return false;
  });
}

/**
 * Bộ lọc của bảng provider.
 *
 * Provider có một số cột multiselect nhưng nguồn dữ liệu ban đầu vẫn là text
 * từ Sheet. Danh sách filter rút ra từ dữ liệu hiện có (`providerFilterOptions`)
 * để không tạo option rác từ cấu hình cũ.
 *
 * Mảng rỗng nghĩa là KHÔNG ràng buộc, không phải "không khớp gì cả".
 */
export type ProviderFilters = {
  state: string[];
  city: string[];
  specialty: string[];
  accepting: string[];
  acaPlans: string[];
  medicarePlans: string[];
  /** "" = mọi dòng. Lọc ra đúng những dòng còn phải sửa tay. */
  review: "" | "needs" | "ok";
  /**
   * "" = mọi dòng. Lọc theo việc địa chỉ có tra cứu được trong Provider Finder
   * hay không — xem `isProviderAddressUsable`. Đây là câu hỏi KHÁC `review`:
   * một dòng có thể địa chỉ hoàn hảo mà vẫn cần người soát vì lý do khác.
   */
  address: "" | "valid" | "invalid";
  /**
   * Lọc theo cột checkbox admin tự thêm ở Table Configuration (vd.
   * "Presidio/First Health"), khoá là `column.key`. Không có khoá = không lọc
   * cột đó; nên "xoá bộ lọc" chỉ cần `{}`.
   */
  checkboxes: Record<string, "checked" | "unchecked">;
};

export const EMPTY_PROVIDER_FILTERS: ProviderFilters = {
  state: [],
  city: [],
  specialty: [],
  accepting: [],
  acaPlans: [],
  medicarePlans: [],
  review: "",
  address: "",
  checkboxes: {},
};

/**
 * Bộ lọc lúc MỚI MỞ bảng — khác `EMPTY_PROVIDER_FILTERS`.
 *
 * Mặc định chỉ hiện provider có địa chỉ dùng được, vì đó là thứ tra cứu được
 * trong Finder; 23 dòng thiếu địa chỉ chỉ gây nhiễu cho công việc hằng ngày.
 * Vẫn xem được chúng bằng cách chọn "Invalid Address" hoặc "All".
 *
 * KHÔNG gộp vào `EMPTY_PROVIDER_FILTERS`: hằng đó nghĩa là "không ràng buộc gì"
 * và `applyProviderFilters` dựa vào nó để trả thẳng mảng gốc. Đặt sẵn một bộ lọc
 * vào đó là phá đường tắt ấy và làm "xoá hết bộ lọc" không còn xoá hết.
 */
export const DEFAULT_PROVIDER_FILTERS: ProviderFilters = {
  ...EMPTY_PROVIDER_FILTERS,
  address: "valid",
};

const FILTER_FIELDS = {
  state: "state",
  city: "city",
  accepting: "accepting_new_patients",
} as const;

function normalize(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function hasActiveProviderFilters(filters: ProviderFilters): boolean {
  return (
    filters.state.length > 0 ||
    filters.city.length > 0 ||
    filters.specialty.length > 0 ||
    filters.accepting.length > 0 ||
    filters.acaPlans.length > 0 ||
    filters.medicarePlans.length > 0 ||
    filters.review !== "" ||
    filters.address !== "" ||
    Object.keys(filters.checkboxes).length > 0
  );
}

/**
 * Ô checkbox được tick chưa. Giá trị lưu trong `custom_values` có thể là
 * `true` (tick trong portal) hoặc chữ từ Sheet/import ("Yes", "1", "y").
 * Bảng hiển thị dùng đúng hàm này, nên lọc khớp với dấu tick người ta thấy.
 */
export function isProviderCheckboxChecked(value: unknown): boolean {
  return value === true || ["yes", "true", "1", "y"].includes(String(value ?? "").trim().toLowerCase());
}

function matchesPlanFilter(rawValue: string | null, selected: string[]): boolean {
  if (selected.length === 0) return true;
  const plans = parsePlanCell(rawValue);
  return selected.some((candidate) =>
    plans.some((plan) => normalize(plan) === normalize(candidate))
  );
}

function matchesSpecialtyFilter(rawValue: string | null, selected: string[]): boolean {
  if (selected.length === 0) return true;
  const specialties = parseSpecialtyCell(rawValue).map(normalize);
  return selected.some((candidate) => specialties.includes(normalize(candidate)));
}

export function applyProviderFilters(
  rows: ProviderRow[],
  filters: ProviderFilters
): ProviderRow[] {
  if (!hasActiveProviderFilters(filters)) return rows;
  return rows.filter((row) => {
    for (const [filterKey, field] of Object.entries(FILTER_FIELDS) as [
      keyof typeof FILTER_FIELDS,
      (typeof FILTER_FIELDS)[keyof typeof FILTER_FIELDS],
    ][]) {
      const selected = filters[filterKey];
      if (selected.length === 0) continue;
      const value = normalize(row[field]);
      // So khớp không phân biệt hoa thường: dữ liệu Sheet lẫn cả "TX" lẫn "tx",
      // "Houston" lẫn "houston ".
      if (!selected.some((candidate) => normalize(candidate) === value)) return false;
    }
    if (!matchesSpecialtyFilter(row.practices_as, filters.specialty)) return false;
    // ACA/Medicare là ô multiselect được lưu dưới dạng chuỗi phân tách bằng
    // dấu phẩy. Chọn một plan phải khớp từng nhãn trong ô, không phải khớp cả
    // chuỗi "Plan A, Plan B".
    if (!matchesPlanFilter(row.obamacare, filters.acaPlans)) return false;
    if (!matchesPlanFilter(row.medicare, filters.medicarePlans)) return false;
    if (filters.review === "needs" && !needsReview(row)) return false;
    if (filters.review === "ok" && needsReview(row)) return false;
    if (filters.address !== "") {
      const usable = isProviderAddressUsable(row);
      if (filters.address === "valid" && !usable) return false;
      if (filters.address === "invalid" && usable) return false;
    }
    for (const [key, want] of Object.entries(filters.checkboxes)) {
      const checked = isProviderCheckboxChecked(row.custom_values?.[key]);
      if (want === "checked" && !checked) return false;
      if (want === "unchecked" && checked) return false;
    }
    return true;
  });
}

/**
 * Giá trị có thật trong dữ liệu, mỗi giá trị một lần, đã sắp xếp.
 *
 * Giữ nguyên cách viết của lần xuất hiện ĐẦU TIÊN để nhãn đọc được ("Houston"
 * chứ không phải "houston"), nhưng gộp theo bản đã chuẩn hoá để "TX" và "tx"
 * không thành hai mục riêng. Ô trống không lọc được nên bị loại khỏi danh sách.
 */
export function providerFilterOptions(rows: ProviderRow[]): {
  state: string[];
  city: string[];
  specialty: string[];
  accepting: string[];
  acaPlans: string[];
  medicarePlans: string[];
} {
  const collect = (field: (typeof FILTER_FIELDS)[keyof typeof FILTER_FIELDS]) => {
    const byNormalized = new Map<string, string>();
    for (const row of rows) {
      const raw = (row[field] ?? "").trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (!byNormalized.has(key)) byNormalized.set(key, raw);
    }
    return [...byNormalized.values()].sort((a, b) => a.localeCompare(b));
  };
  const collectPlans = (field: "obamacare" | "medicare") => {
    const byNormalized = new Map<string, string>();
    for (const row of rows) {
      for (const plan of parsePlanCell(row[field])) {
        const key = plan.toLowerCase();
        if (!byNormalized.has(key)) byNormalized.set(key, plan);
      }
    }
    return [...byNormalized.values()].sort((a, b) => a.localeCompare(b));
  };
  const collectSpecialties = () => {
    const byNormalized = new Map<string, string>();
    for (const row of rows) {
      for (const specialty of parseSpecialtyCell(row.practices_as)) {
        const key = specialty.toLowerCase();
        if (!byNormalized.has(key)) byNormalized.set(key, specialty);
      }
    }
    return [...byNormalized.values()].sort((a, b) => a.localeCompare(b));
  };
  return {
    state: collect(FILTER_FIELDS.state),
    city: collect(FILTER_FIELDS.city),
    specialty: collectSpecialties(),
    accepting: collect(FILTER_FIELDS.accepting),
    acaPlans: collectPlans("obamacare"),
    medicarePlans: collectPlans("medicare"),
  };
}

type ProviderFilterOptions = ReturnType<typeof providerFilterOptions>;

/** Gộp giá trị đang chọn vào danh sách (không phân biệt hoa thường), giữ thứ tự chữ cái. */
function withSelected(options: string[], selected: readonly string[]): string[] {
  const known = new Set(options.map((option) => option.toLowerCase()));
  const missing = selected.filter((value) => !known.has(value.trim().toLowerCase()));
  return missing.length === 0
    ? options
    : [...options, ...missing].sort((a, b) => a.localeCompare(b));
}

/**
 * Lựa chọn cho thanh lọc, tính kiểu faceted: mỗi ô lấy giá trị từ những dòng khớp
 * MỌI bộ lọc KHÁC (trừ chính nó). Chọn State = TX thì City chỉ còn thành phố của
 * TX, và lựa chọn nào hiện ra cũng cho ít nhất một dòng.
 *
 * Trước đây lấy từ toàn bộ bảng trong khi bảng mặc định chỉ hiện địa chỉ Valid,
 * nên City của dòng địa chỉ hỏng — một ô ghi cả chục thành phố — vẫn hiện ra mà
 * chọn vào thì bảng trống. Giá trị đang chọn luôn còn trong danh sách để bỏ chọn
 * được, kể cả khi nó không còn khớp dòng nào.
 */
export function providerFacetOptions(
  rows: ProviderRow[],
  filters: ProviderFilters
): ProviderFilterOptions {
  const facet = <K extends keyof ProviderFilterOptions & keyof ProviderFilters>(key: K) =>
    providerFilterOptions(
      applyProviderFilters(rows, { ...filters, [key]: EMPTY_PROVIDER_FILTERS[key] })
    )[key];
  return {
    state: withSelected(facet("state"), filters.state),
    city: withSelected(facet("city"), filters.city),
    specialty: withSelected(facet("specialty"), filters.specialty),
    accepting: withSelected(facet("accepting"), filters.accepting),
    acaPlans: withSelected(facet("acaPlans"), filters.acaPlans),
    medicarePlans: withSelected(facet("medicarePlans"), filters.medicarePlans),
  };
}

/**
 * Đổi State thì bỏ những City đang chọn mà không thuộc bang nào được chọn — để
 * "TX + Chicago" không thành một bảng trống mà không ai hiểu vì sao.
 */
export function keepCitiesInSelectedStates(
  rows: ProviderRow[],
  filters: ProviderFilters
): ProviderFilters {
  if (filters.state.length === 0 || filters.city.length === 0) return filters;
  const states = new Set(filters.state.map(normalize));
  const cities = new Set(
    rows.filter((row) => states.has(normalize(row.state))).map((row) => normalize(row.city))
  );
  const city = filters.city.filter((value) => cities.has(normalize(value)));
  return city.length === filters.city.length ? filters : { ...filters, city };
}

/**
 * City của từng State (khoá State viết thường), mỗi city một lần, đã sắp xếp —
 * để ô City của Finder chỉ gợi ý thành phố thuộc State đã chọn (2026-11-02).
 */
export function citiesByState(rows: ProviderRow[]): Record<string, string[]> {
  const byState = new Map<string, Map<string, string>>();
  for (const row of rows) {
    const state = normalize(row.state);
    const city = (row.city ?? "").trim();
    if (!state || !city) continue;
    const cities = byState.get(state) ?? new Map<string, string>();
    if (!cities.has(city.toLowerCase())) cities.set(city.toLowerCase(), city);
    byState.set(state, cities);
  }
  return Object.fromEntries(
    [...byState].map(([state, cities]) => [state, [...cities.values()].sort((a, b) => a.localeCompare(b))])
  );
}

export type ProviderSortDir = "asc" | "desc";

export function sortProviders(
  rows: ProviderRow[],
  key: string,
  dir: ProviderSortDir
): ProviderRow[] {
  const factor = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = readSortValue(a, key);
    const right = readSortValue(b, key);
    // Ô trống luôn xuống cuối ở CẢ hai chiều: đảo chiều sắp xếp để lôi một đống
    // ô trống lên đầu là thứ không ai muốn. Dữ liệu provider rỗng gần một nửa.
    if (!left && !right) return 0;
    if (!left) return 1;
    if (!right) return -1;
    return left.localeCompare(right) * factor;
  });
}

function readSortValue(row: ProviderRow, key: string): string {
  if ((PROVIDER_TEXT_FIELDS as readonly string[]).includes(key)) {
    return (row[key as ProviderTextField] ?? "").toLowerCase();
  }
  const custom = row.custom_values?.[key];
  return custom == null ? "" : String(custom).toLowerCase();
}
