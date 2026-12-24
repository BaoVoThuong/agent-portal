// Maps service cho Provider Finder: chọn provider (Apps Script proxy ưu tiên,
// fallback Google REST), geocode + directions. Tách nguyên văn từ route handler.
import type {
  AppsScriptMapsConfig,
  AppsScriptMapsResponse,
  Coordinates,
  GoogleDirectionsResponse,
  GoogleGeocodeResponse,
  MapsService,
  RouteResult,
} from "./types";

function getGoogleMapsApiKey() {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!key) {
    throw new Error("GOOGLE_MAPS_API_KEY is not configured");
  }

  return key;
}

function getAppsScriptMapsConfig() {
  const url = process.env.APPS_SCRIPT_MAPS_WEBAPP_URL?.trim();
  if (!url) return null;

  const secret = process.env.APPS_SCRIPT_MAPS_SECRET?.trim();
  if (!secret) {
    throw new Error("APPS_SCRIPT_MAPS_SECRET is not configured");
  }

  return { url, secret } satisfies AppsScriptMapsConfig;
}

export function getMapsService(logs: string[]): MapsService {
  const appsScriptConfig = getAppsScriptMapsConfig();

  if (appsScriptConfig) {
    logs.push("maps provider: apps script");
    return createAppsScriptMapsService(appsScriptConfig);
  }

  logs.push("maps provider: google rest");
  return createGoogleMapsService(getGoogleMapsApiKey());
}

function shouldThrowGoogleStatus(status: string | undefined) {
  return status === "REQUEST_DENIED" || status === "OVER_QUERY_LIMIT";
}

function isGoogleConfigError(err: unknown) {
  if (!(err instanceof Error)) return false;
  return (
    err.message.includes("REQUEST_DENIED") ||
    err.message.includes("OVER_QUERY_LIMIT") ||
    err.message.includes("GOOGLE_MAPS_API_KEY")
  );
}

export function isMapsProviderConfigError(err: unknown) {
  if (!(err instanceof Error)) return false;
  // Chỉ lỗi cấu hình thật (thiếu env, sai secret, sai deployment) mới làm cả
  // lượt tìm dừng. Lỗi của một lượt gọi (trả HTML lạ, 5xx, thiếu kết quả) chỉ
  // làm hỏng nhóm đó: các nhóm khác vẫn ra kết quả, nhóm hỏng hiện "≈".
  return (
    isGoogleConfigError(err) ||
    err.message.includes("APPS_SCRIPT_MAPS") ||
    (err.message.includes("Apps Script maps") &&
      /unauthorized|not configured|redirect/i.test(err.message))
  );
}

function isCoordinates(value: Coordinates | null | undefined): value is Coordinates {
  return Boolean(
    value &&
      Number.isFinite(value.lat) &&
      Number.isFinite(value.lng)
  );
}

function parseAppsScriptHtmlResponse(responseText: string) {
  const initMatch = responseText.match(
    /goog\.script\.init\("((?:\\.|[^"\\])*)"/
  );
  if (!initMatch) return null;

  // Giải mã chuỗi JS một lượt, từ trái qua phải. Giải từng loại escape một
  // (hex, rồi unicode, rồi gạch chéo) thì dấu & mà jsonOut_ đã escape bị đọc
  // nhầm, JSON hỏng và cả lượt tìm ra 502 (lỗi 23/12: một phòng khám có
  // "Suite A & B" trong Street).
  const decodedConfig = initMatch[1].replace(
    /\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|[\s\S])/g,
    (_, escape: string) => {
      if (escape.length > 1) return String.fromCharCode(parseInt(escape.slice(1), 16));
      return ({ n: "\n", r: "\r", t: "\t" } as Record<string, string>)[escape] ?? escape;
    }
  );

  try {
    const config = JSON.parse(decodedConfig) as { userHtml?: unknown };
    if (typeof config.userHtml !== "string") return null;
    return JSON.parse(config.userHtml) as AppsScriptMapsResponse;
  } catch {
    return null;
  }
}

function parseAppsScriptResponse(responseText: string) {
  try {
    return JSON.parse(responseText) as AppsScriptMapsResponse;
  } catch {
    return parseAppsScriptHtmlResponse(responseText);
  }
}

async function postAppsScriptMaps(
  config: AppsScriptMapsConfig,
  action: string,
  payload: Record<string, unknown>,
  logs: string[]
) {
  const body = JSON.stringify({
    secret: config.secret,
    action,
    ...payload,
  });
  const headers = { "Content-Type": "application/json" };
  let response = await fetch(config.url, {
    method: "POST",
    redirect: "manual",
    headers,
    body,
  });
  let redirectCount = 0;

  // Follow only Google's HTTPS redirects, by hand, because the method to use
  // depends on where the redirect lands:
  // - script.googleusercontent.com/macros/echo (or a 303): a proxy that
  //   answers with ContentService JSON (the pre-2026-09-18 version still
  //   deployed behind production's URL) has already run doPost; the echo URL
  //   holds its result and answers GET only. Re-sending the POST there was
  //   the "405" Provider Finder showed on production.
  // - any other Google hop (e.g. /macros/u/0/s/<id>/exec) has not run doPost
  //   yet; Node's automatic handling would turn the POST into a GET and get
  //   doGet() back, so the original POST is sent again.
  while ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    if (!location || redirectCount >= 3) {
      throw new Error("Apps Script maps redirect was invalid");
    }

    const redirectUrl = new URL(location, response.url || config.url);
    if (
      redirectUrl.protocol !== "https:" ||
      !["script.google.com", "script.googleusercontent.com"].includes(
        redirectUrl.hostname
      )
    ) {
      throw new Error("Apps Script maps redirect was not a Google HTTPS URL");
    }

    redirectCount += 1;
    const resultIsReady =
      response.status === 303 ||
      (redirectUrl.hostname === "script.googleusercontent.com" &&
        redirectUrl.pathname.startsWith("/macros/echo"));
    response = await fetch(
      redirectUrl,
      resultIsReady
        ? { method: "GET", redirect: "manual" }
        : { method: "POST", redirect: "manual", headers, body },
    );
  }
  if (redirectCount > 0) {
    logs.push(`apps script redirects: ${redirectCount}`);
  }
  const responseText = await response.text();

  if (!response.ok) {
    const responseHint = responseText.replace(/\s+/g, " ").trim().slice(0, 240);
    throw new Error(
      `Apps Script maps request failed: ${response.status}${
        responseHint ? ` (${responseHint})` : ""
      }`
    );
  }

  const data = parseAppsScriptResponse(responseText);
  if (!data) {
    throw new Error("Apps Script maps returned a non-JSON response");
  }
  if (Array.isArray(data.logs)) {
    logs.push(...data.logs.map((entry) => `apps script: ${entry}`));
  }

  if (data.ok === false) {
    throw new Error(`Apps Script maps ${data.error ?? "request failed"}`);
  }

  if ((action === "directions" || action === "geocode") && !Array.isArray(data.results)) {
    throw new Error(`Apps Script maps ${action} returned an invalid response`);
  }

  return data;
}

function createAppsScriptMapsService(
  config: AppsScriptMapsConfig
): MapsService {
  return {
    async routeCandidates(origin, candidates, logs) {
      const routesById = new Map<string, RouteResult | null>(
        candidates.map((candidate) => [candidate.id, null])
      );

      if (candidates.length === 0) {
        return { originCoordinates: null, routesById };
      }

      // Apps Script's built-in Maps service is sequential inside one
      // invocation. Calling the web app several times in parallel is slower
      // in practice: every invocation geocodes the same origin and Apps
      // Script may queue concurrent executions. Keep the whole candidate set
      // in one request so the origin is geocoded once and the proxy cache can
      // do its work without multiplying cold-start overhead.
      const batchStartedAt = Date.now();
      const response = await postAppsScriptMaps(
        config,
        "directions",
        { origin, destinations: candidates },
        logs,
      );
      logs.push(
        `apps script directions request: ${Date.now() - batchStartedAt}ms`,
      );
      let successCount = 0;

      for (const result of response.results ?? []) {
        if (!result.id || !routesById.has(result.id)) continue;

        if (
          Number.isFinite(result.distanceMeters) &&
          isCoordinates(result.endLocation)
        ) {
          successCount += 1;
          routesById.set(result.id, {
            distanceMeters: result.distanceMeters ?? 0,
            endLocation: result.endLocation,
            polyline: result.polyline ?? null,
          });
        } else {
          routesById.set(result.id, null);
          if (result.error || result.status) {
            logs.push(
              `apps script directions ${result.id}: ${
                result.error ?? result.status
              }`,
            );
          }
        }
      }

      logs.push(`directions success count: ${successCount}`);

      return {
        originCoordinates: isCoordinates(response.origin)
          ? response.origin
          : null,
        routesById,
      };
    },
    async geocodeCandidates(candidates, logs) {
      const coordinatesById = new Map<string, Coordinates | null>(
        candidates.map((candidate) => [candidate.id, null])
      );

      if (candidates.length === 0) {
        return coordinatesById;
      }

      const response = await postAppsScriptMaps(
        config,
        "geocode",
        { addresses: candidates },
        logs,
      );
      let successCount = 0;

      for (const result of response.results ?? []) {
        if (!result.id || !coordinatesById.has(result.id)) continue;

        if (isCoordinates(result.location)) {
          successCount += 1;
          coordinatesById.set(result.id, result.location);
        } else if (result.error || result.status) {
          logs.push(
            `apps script geocode ${result.id}: ${
              result.error ?? result.status
            }`,
          );
        }
      }

      logs.push(`provider geocode success count: ${successCount}`);
      return coordinatesById;
    },
  };
}

function createGoogleMapsService(key: string): MapsService {
  const maxConcurrentRequests = 5;

  return {
    async routeCandidates(origin, candidates, logs) {
      const routesById = new Map<string, RouteResult | null>(
        candidates.map((candidate) => [candidate.id, null])
      );
      let successCount = 0;

      for (let start = 0; start < candidates.length; start += maxConcurrentRequests) {
        const batch = candidates.slice(start, start + maxConcurrentRequests);
        await Promise.all(
          batch.map(async (candidate) => {
            try {
              const route = await fetchDirections(origin, candidate.address, key, logs);
              if (route) {
                successCount += 1;
                routesById.set(candidate.id, route);
              }
            } catch (err) {
              if (isGoogleConfigError(err)) throw err;
              logs.push(
                `directions error ${candidate.address}: ${
                  err instanceof Error ? err.message : "unknown"
                }`
              );
            }
          })
        );
      }

      logs.push(`directions success count: ${successCount}`);

      const originCoordinates = await geocodeAddress(origin, key, logs);
      logs.push(
        `customer geocode status: ${originCoordinates ? "ok" : "empty"}`
      );

      return {
        originCoordinates,
        routesById,
      };
    },
    async geocodeCandidates(candidates, logs) {
      const coordinatesById = new Map<string, Coordinates | null>(
        candidates.map((candidate) => [candidate.id, null])
      );
      let successCount = 0;

      for (let start = 0; start < candidates.length; start += maxConcurrentRequests) {
        const batch = candidates.slice(start, start + maxConcurrentRequests);
        await Promise.all(
          batch.map(async (candidate) => {
            try {
              const coordinates = await geocodeAddress(candidate.address, key, logs);
              if (coordinates) {
                successCount += 1;
                coordinatesById.set(candidate.id, coordinates);
              }
            } catch (err) {
              if (isGoogleConfigError(err)) throw err;
              logs.push(
                `provider geocode error ${candidate.address}: ${
                  err instanceof Error ? err.message : "unknown"
                }`
              );
            }
          })
        );
      }

      logs.push(`provider geocode success count: ${successCount}`);
      return coordinatesById;
    },
  };
}

async function geocodeAddress(address: string, key: string, logs: string[]) {
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", address);
  url.searchParams.set("components", "country:US");
  url.searchParams.set("key", key);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Google Geocoding API request failed: ${response.status}`);
  }

  const data = (await response.json()) as GoogleGeocodeResponse;
  if (data.status !== "OK") {
    logs.push(`geocode ${address}: ${data.status ?? "UNKNOWN"}`);
    if (shouldThrowGoogleStatus(data.status)) {
      throw new Error(
        `Google Geocoding API ${data.status}: ${
          data.error_message ?? "request failed"
        }`
      );
    }
    return null;
  }

  const location = data.results?.[0]?.geometry?.location;
  if (
    location &&
    Number.isFinite(location.lat) &&
    Number.isFinite(location.lng)
  ) {
    return location;
  }

  logs.push(`geocode ${address}: no usable location`);
  return null;
}

async function fetchDirections(
  origin: string,
  destination: string,
  key: string,
  logs: string[]
) {
  const url = new URL("https://maps.googleapis.com/maps/api/directions/json");
  url.searchParams.set("origin", origin);
  url.searchParams.set("destination", destination);
  url.searchParams.set("mode", "driving");
  url.searchParams.set("key", key);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Google Directions API request failed: ${response.status}`);
  }

  const data = (await response.json()) as GoogleDirectionsResponse;
  if (data.status !== "OK") {
    logs.push(`directions ${destination}: ${data.status ?? "UNKNOWN"}`);
    if (shouldThrowGoogleStatus(data.status)) {
      throw new Error(
        `Google Directions API ${data.status}: ${
          data.error_message ?? "request failed"
        }`
      );
    }
    return null;
  }

  const route = data.routes?.[0];
  const leg = route?.legs?.[0];
  const distanceMeters = leg?.distance?.value;

  if (!Number.isFinite(distanceMeters)) {
    logs.push(`directions ${destination}: no usable distance`);
    return null;
  }

  return {
    distanceMeters: distanceMeters ?? 0,
    endLocation: leg?.end_location ?? null,
    polyline: route?.overview_polyline?.points ?? null,
  };
}
