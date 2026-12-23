// Kiểu cho `geocode.mjs`, để route TypeScript gọi được mà không mất kiểm tra kiểu.
import type { SupabaseClient } from "@supabase/supabase-js";

export type GeocodeAddressRow = {
  street?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
};
export type GeoHit = { latitude: number; longitude: number };
export type GeocodeFn = (address: string) => Promise<GeoHit | null>;

export function oneLineAddress(row: GeocodeAddressRow): string;
export function buildGeocodeKey(row: GeocodeAddressRow): string;
export function isGeocodableStreet(street: unknown): boolean;
export function zipAverages(rows: readonly Record<string, unknown>[]): Map<string, GeoHit>;
export function geocodeOne(
  address: string,
  options?: { timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<GeoHit | null>;

export type CoordinateBackfillStats = {
  total: number;
  skippedNoStreet: number;
  unchanged: number;
  pending: number;
  attempted: number;
  matched: number;
  missed: number;
  zipFilled: number;
  census: number;
  zipAvg: number;
  withoutCoords: number;
  stoppedByDeadline: boolean;
};

export function runCoordinateBackfill(options: {
  supabase: SupabaseClient;
  write?: boolean;
  limit?: number;
  delayMs?: number;
  deadlineMs?: number;
  log?: (line: string) => void;
  geocode?: GeocodeFn;
  now?: () => number;
}): Promise<CoordinateBackfillStats>;

export function geocodeProvidersNow(
  supabase: SupabaseClient,
  ids: readonly string[],
  options?: { geocode?: GeocodeFn }
): Promise<number>;
