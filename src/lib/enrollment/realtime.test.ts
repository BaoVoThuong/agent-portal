import { afterEach, describe, expect, it, vi } from "vitest";
import {
  broadcastEnrollmentChanged,
  readEnrollmentMutationSourceId,
  sendEnrollmentBroadcastMessages,
} from "./realtime";

describe("enrollment realtime", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("accepts only bounded safe mutation source ids", () => {
    expect(
      readEnrollmentMutationSourceId(
        new Request("http://localhost", {
          headers: { "x-enrollment-client-source": "enrollment:abc" },
        }),
      ),
    ).toBe("enrollment:abc");
    expect(
      readEnrollmentMutationSourceId(
        new Request("http://localhost", {
          headers: { "x-enrollment-client-source": "bad value" },
        }),
      ),
    ).toBeUndefined();
  });

  it("retries a failed broadcast and stops after success", async () => {
    vi.stubEnv("SUPABASE_URL", "https://supabase.example");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("failed", { status: 503 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));

    const delivered = await sendEnrollmentBroadcastMessages(
      [{ topic: "enrollment-aca-stream", event: "changed", payload: {} }],
      { fetcher, retryDelayMs: 0, attemptTimeoutMs: 100 },
    );

    expect(delivered).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  describe("broadcastEnrollmentChanged payload", () => {
    const A = "11111111-1111-4111-8111-111111111111";

    async function sentPayloads(call: () => Promise<boolean>) {
      vi.stubEnv("SUPABASE_URL", "https://supabase.example");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("ok"));
      vi.stubGlobal("fetch", fetcher);
      try {
        await call();
      } finally {
        vi.unstubAllGlobals();
      }
      const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body)) as {
        messages: { topic: string; payload: Record<string, string> }[];
      };
      return body.messages.map((message) => message.payload);
    }

    it("names the changed record so other tabs reload only that row", async () => {
      const payloads = await sentPayloads(() => broadcastEnrollmentChanged("aca", "tab:1", [A]));
      expect(payloads).toEqual([
        { sourceId: "tab:1", recordIds: A },
        { sourceId: "tab:1", recordIds: A },
      ]);
    });

    it("sends no record ids for bulk changes", async () => {
      const payloads = await sentPayloads(() => broadcastEnrollmentChanged("aca"));
      expect(payloads.every((payload) => !("recordIds" in payload))).toBe(true);
    });
  });
});

