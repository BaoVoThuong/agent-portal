// Khoảng ngày của Staff Performance. Mọi "ngày" là ngày Texas (businessDateKey).
import { STAFF_DATE_PRESETS, type StaffDatePreset, type StaffDateRange } from "./types";

/** Ngày đầu tiên có thể có số (trước khi có task_assignment_cycles thì không có gì). */
export const STAFF_ALL_TIME_FROM = "2026-01-01";

export const STAFF_DATE_PRESET_LABELS: Record<StaffDatePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  last7: "Last 7 days",
  last30: "Last 30 days",
  thisMonth: "This month",
  lastMonth: "Last month",
  all: "All time",
  custom: "Custom range",
};

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isDayKey(value: unknown): value is string {
  return typeof value === "string" && DAY_KEY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function addDays(day: string, delta: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/** Số ngày từ from tới to, gồm cả hai đầu. */
export function dayCount(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

export function presetRange(preset: Exclude<StaffDatePreset, "custom">, today: string): StaffDateRange {
  const month = today.slice(0, 7);
  switch (preset) {
    case "today":
      return { preset, from: today, to: today };
    case "yesterday": {
      const day = addDays(today, -1);
      return { preset, from: day, to: day };
    }
    case "last7":
      return { preset, from: addDays(today, -6), to: today };
    case "last30":
      return { preset, from: addDays(today, -29), to: today };
    case "thisMonth":
      return { preset, from: `${month}-01`, to: today };
    case "lastMonth": {
      const lastDay = addDays(`${month}-01`, -1);
      return { preset, from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case "all":
      return { preset, from: STAFF_ALL_TIME_FROM, to: today };
  }
}

/** Đọc ?range=&from=&to= ; sai hoặc thiếu thì về All time (Bảo 2026-12-12). Ngày tương lai bị kéo về hôm nay. */
export function parseStaffDateRange(params: { range?: string; from?: string; to?: string }, today: string): StaffDateRange {
  const preset = (STAFF_DATE_PRESETS as readonly string[]).includes(params.range ?? "") ? (params.range as StaffDatePreset) : null;
  if (preset === "custom" || (!preset && (params.from || params.to))) {
    if (isDayKey(params.from) || isDayKey(params.to)) {
      let from = isDayKey(params.from) ? params.from : (params.to as string);
      let to = isDayKey(params.to) ? params.to : from;
      if (from > to) [from, to] = [to, from];
      if (to > today) to = today;
      if (from > to) from = to;
      return { preset: "custom", from, to };
    }
  }
  return presetRange(preset && preset !== "custom" ? preset : "all", today);
}

const shortFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const longFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const weekdayFormatter = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });

export function formatDay(day: string, withYear = false): string {
  const date = new Date(`${day}T00:00:00Z`);
  return (withYear ? longFormatter : shortFormatter).format(date);
}

export function formatWeekday(day: string): string {
  return weekdayFormatter.format(new Date(`${day}T00:00:00Z`));
}

/** Khoảng liền trước cùng số ngày, để so sánh; All time thì không có. */
export function previousRange(range: StaffDateRange): { from: string; to: string } | null {
  if (range.preset === "all") return null;
  const days = dayCount(range.from, range.to);
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) };
}

export function formatRange(range: StaffDateRange): string {
  if (range.preset === "all") return STAFF_DATE_PRESET_LABELS.all;
  if (range.from === range.to) return formatDay(range.from, true);
  return `${formatDay(range.from)} – ${formatDay(range.to, true)}`;
}
