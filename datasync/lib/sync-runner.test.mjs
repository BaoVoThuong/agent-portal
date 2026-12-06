import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { syncConfig } = require("./sync-runner.js");

const config = {
  name: "health-test",
  table: "health_raw_data",
  sheetId: "sheet-1",
  gid: "42",
  columns: [{ source: "agent", target: "agent" }],
};

function fakeNetwork(finalize = () => new Response("1")) {
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push({ method: init.method ?? "GET", url });
    if (url.hostname === "docs.google.com") {
      return new Response("agent\nann@example.com\n", { headers: { "content-type": "text/csv" } });
    }
    if (url.pathname === "/rest/v1/rpc/finalize_sheet_sync") return finalize();
    if (url.pathname.startsWith("/rest/v1/rpc/")) return new Response("");
    return new Response(null, { status: 201 });
  }));
  return calls;
}

describe("syncConfig", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://db.example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("leaves pruning to the database after a successful sync", async () => {
    const calls = fakeNetwork();
    await syncConfig(config);
    expect(calls.some((call) => call.url.pathname.endsWith("/finalize_sheet_sync"))).toBe(true);
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("does not suggest resuming a superseded run", async () => {
    fakeNetwork(() => new Response("SUPERSEDED_RUN: newer run finalized", { status: 400 }));
    await expect(syncConfig(config)).rejects.toThrow("SUPERSEDED_RUN");
    const logs = vi.mocked(console.error).mock.calls.flat().map(String).join(" ");
    expect(logs).toContain("Nothing to resume");
    expect(logs).not.toContain("--resume-run");
  });

  describe("before replacing the table", () => {
    const guarded = { ...config, minRowRatio: 0.9 };
    const sheetRows = (n) => "agent\n" + Array.from({ length: n }, (_, i) => `a${i}@example.com`).join("\n") + "\n";

    function network({ csv, current }) {
      const calls = [];
      vi.stubGlobal("fetch", vi.fn(async (input, init = {}) => {
        const url = new URL(String(input));
        calls.push({ method: init.method ?? "GET", url });
        if (url.hostname === "docs.google.com") {
          return new Response(csv, { headers: { "content-type": "text/csv" } });
        }
        if ((init.method ?? "GET") === "GET" && url.pathname === "/rest/v1/health_raw_data") {
          return new Response("[]", { headers: { "content-range": current === 0 ? "*/0" : `0-0/${current}` } });
        }
        if (url.pathname === "/rest/v1/rpc/finalize_sheet_sync") return new Response("1");
        if (url.pathname.startsWith("/rest/v1/rpc/")) return new Response("");
        return new Response(null, { status: 201 });
      }));
      return calls;
    }
    const staged = (calls) => calls.some((call) => call.url.pathname.endsWith("/begin_sheet_sync"));

    it("refuses a tab with no data rows", async () => {
      const calls = network({ csv: "agent\n", current: 100 });
      await expect(syncConfig(guarded)).rejects.toThrow("no data rows");
      expect(staged(calls)).toBe(false);
    });

    it("refuses a tab missing a configured column", async () => {
      const calls = network({ csv: "renamed\nann@example.com\n", current: 1 });
      await expect(syncConfig(guarded)).rejects.toThrow("missing column(s): agent");
      expect(staged(calls)).toBe(false);
    });

    it("refuses to drop more than the allowed share of rows", async () => {
      const calls = network({ csv: sheetRows(89), current: 100 });
      await expect(syncConfig(guarded)).rejects.toThrow("--allow-shrink");
      expect(staged(calls)).toBe(false);
    });

    it("replaces when the drop is within the allowed share", async () => {
      const calls = network({ csv: sheetRows(90), current: 100 });
      await syncConfig(guarded);
      expect(staged(calls)).toBe(true);
    });

    it("replaces a smaller tab when the run allows shrinking", async () => {
      const calls = network({ csv: sheetRows(10), current: 100 });
      await syncConfig(guarded, { allowShrink: true });
      expect(staged(calls)).toBe(true);
      expect(calls.some((call) => call.url.pathname === "/rest/v1/health_raw_data" && call.method === "GET")).toBe(false);
    });

    it("fills an empty table without a ratio check", async () => {
      const calls = network({ csv: sheetRows(5), current: 0 });
      await syncConfig(guarded);
      expect(staged(calls)).toBe(true);
    });

    it("skips the row count when the config sets no ratio", async () => {
      const calls = network({ csv: sheetRows(1), current: 100 });
      await syncConfig(config);
      expect(staged(calls)).toBe(true);
      expect(calls.some((call) => call.url.pathname === "/rest/v1/health_raw_data" && call.method === "GET")).toBe(false);
    });
  });

  it("still prints resume instructions for other finalize errors", async () => {
    fakeNetwork(() => new Response("statement timeout", { status: 500 }));
    await expect(syncConfig(config)).rejects.toThrow("finalize_sheet_sync");
    const logs = vi.mocked(console.error).mock.calls.flat().map(String).join(" ");
    expect(logs).toContain("--resume-run");
  });
});
