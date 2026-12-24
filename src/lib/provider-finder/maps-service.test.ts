import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMapsService, isMapsProviderConfigError } from "./maps-service";

const EXEC_URL = "https://script.google.com/macros/s/deployment-id/exec";
const geocodeJson = JSON.stringify({
  ok: true,
  results: [{ id: "a", location: { lat: 29.8, lng: -95.1 } }],
});

/**
 * Trang HtmlService giống Apps Script trả về: JSON (đã escape < > & như
 * jsonOut_) nằm trong userHtml của goog.script.init("..."), viết dạng chuỗi JS
 * có \\xNN và gạch chéo kép.
 */
function appsScriptHtml(payload: unknown) {
  const userHtml = JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
  const literal = JSON.stringify({ userHtml, sandboxMode: "IFRAME_SANDBOX" }).replace(
    /[\\"{}[\]:,]/g,
    (char) => (char === "\\" ? "\\\\" : `\\x${char.charCodeAt(0).toString(16)}`)
  );
  return `<html><script>goog.script.init("${literal}", "", undefined);</script></html>`;
}

function redirect(location: string, status = 302) {
  return new Response(null, { status, headers: { location } });
}

describe("Apps Script maps proxy redirects", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("APPS_SCRIPT_MAPS_WEBAPP_URL", EXEC_URL);
    vi.stubEnv("APPS_SCRIPT_MAPS_SECRET", "test-secret");
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  async function geocode() {
    const logs: string[] = [];
    const result = await getMapsService(logs).geocodeCandidates([{ id: "a", address: "77049" }], logs);
    return result.get("a");
  }

  it("reads a ContentService result from the echo URL with GET", async () => {
    fetchMock
      .mockResolvedValueOnce(redirect("https://script.googleusercontent.com/macros/echo?user_content_key=k"))
      .mockResolvedValueOnce(new Response(geocodeJson, { status: 200 }));

    expect(await geocode()).toEqual({ lat: 29.8, lng: -95.1 });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST" });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "GET" });
    expect(fetchMock.mock.calls[1][1]).not.toHaveProperty("body");
  });

  it("re-sends the POST when Google hops to another exec URL", async () => {
    fetchMock
      .mockResolvedValueOnce(redirect("https://script.google.com/macros/u/0/s/deployment-id/exec"))
      .mockResolvedValueOnce(new Response(geocodeJson, { status: 200 }));

    expect(await geocode()).toEqual({ lat: 29.8, lng: -95.1 });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST" });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toMatchObject({
      action: "geocode",
      secret: "test-secret",
    });
  });

  it("refuses a redirect that leaves Google", async () => {
    fetchMock.mockResolvedValueOnce(redirect("https://example.com/steal"));
    await expect(geocode()).rejects.toThrow("not a Google HTTPS URL");
  });

  it("đọc được trang HtmlService có dấu & trong kết quả (lỗi 502 ngày 23/12)", async () => {
    const payload = {
      ok: true,
      results: [{ id: "a", location: { lat: 29.8, lng: -95.1 } }],
      logs: ["directions cache hit 100 Main St, Suite A & B <x>, Springfield, TX"],
    };
    fetchMock.mockResolvedValueOnce(
      new Response(appsScriptHtml(payload), { status: 200, headers: { "content-type": "text/html" } })
    );

    expect(await geocode()).toEqual({ lat: 29.8, lng: -95.1 });
  });
});

describe("isMapsProviderConfigError", () => {
  it("chỉ lỗi cấu hình thật mới dừng cả lượt tìm", () => {
    expect(isMapsProviderConfigError(new Error("APPS_SCRIPT_MAPS_SECRET is not configured"))).toBe(true);
    expect(isMapsProviderConfigError(new Error("Apps Script maps unauthorized"))).toBe(true);
    expect(isMapsProviderConfigError(new Error("Apps Script maps redirect was invalid"))).toBe(true);
    expect(isMapsProviderConfigError(new Error("Google Maps REQUEST_DENIED"))).toBe(true);
  });

  it("lỗi của một lượt gọi thì không: nhóm đó hiện khoảng cách ước lượng", () => {
    expect(isMapsProviderConfigError(new Error("Apps Script maps returned a non-JSON response"))).toBe(false);
    expect(isMapsProviderConfigError(new Error("Apps Script maps request failed: 500"))).toBe(false);
    expect(isMapsProviderConfigError(new Error("Apps Script maps directions returned an invalid response"))).toBe(false);
  });
});
