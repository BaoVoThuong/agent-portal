import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { etagFor, ifNoneMatchHits, jsonWithEtag } from "@/lib/http/json-etag";
import { fetchJsonWithEtag, type EtagSnapshot } from "@/lib/http/etag-fetch";
import { LIST_ETAG_HEADER } from "@/lib/http/list-etag-header";

function get(headers: Record<string, string> = {}) {
  return new Request("https://portal.test/api/list", { headers });
}

describe("jsonWithEtag", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => info.mockRestore());

  it("returns the JSON body with an ETag the first time", async () => {
    const response = jsonWithEtag(get(), { rows: [1, 2] }, "test-list");

    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBe(etagFor(JSON.stringify({ rows: [1, 2] })));
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ rows: [1, 2] });
  });

  it("uses a caller-computed ETag instead of hashing the body", async () => {
    const etag = '"el1-abc-def"';
    const first = jsonWithEtag(get(), { rows: [1] }, "enrollment-list", { etag });
    expect(first.status).toBe(200);
    expect(first.headers.get("ETag")).toBe(etag);

    const again = jsonWithEtag(
      get({ [LIST_ETAG_HEADER]: etag }),
      { rows: [1] },
      "enrollment-list",
      { etag },
    );
    expect(again.status).toBe(304);
  });

  it("returns 304 with no body when If-None-Match carries this exact list", async () => {
    const etag = etagFor(JSON.stringify({ rows: [1, 2] }));
    const response = jsonWithEtag(get({ "If-None-Match": etag }), { rows: [1, 2] }, "test-list");

    expect(response.status).toBe(304);
    expect(response.headers.get("ETag")).toBe(etag);
    expect(await response.text()).toBe("");
  });

  // Vercel's CDN answers If-None-Match itself and does not pass it to the
  // function (measured 23/11/2026), so the tag must also travel in our header.
  it("returns 304 when only X-List-ETag carries the tag", async () => {
    const etag = etagFor(JSON.stringify({ rows: [1, 2] }));
    const response = jsonWithEtag(
      get({ [LIST_ETAG_HEADER]: etag }),
      { rows: [1, 2] },
      "test-list",
    );

    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
  });

  it("matches the weak form in X-List-ETag too", async () => {
    const etag = etagFor(JSON.stringify({ rows: [1] }));
    const response = jsonWithEtag(
      get({ [LIST_ETAG_HEADER]: `W/${etag}` }),
      { rows: [1] },
      "test-list",
    );

    expect(response.status).toBe(304);
  });

  it("sends the full body again once the list changed", async () => {
    const stale = etagFor(JSON.stringify({ rows: [1, 2] }));
    const response = jsonWithEtag(
      get({ "If-None-Match": stale, [LIST_ETAG_HEADER]: stale }),
      { rows: [1, 2, 3] },
      "test-list",
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ rows: [1, 2, 3] });
  });

  it("logs, per header, whether it reached the function and matched, never the tag", () => {
    const etag = etagFor(JSON.stringify({ rows: [1] }));

    jsonWithEtag(get({ [LIST_ETAG_HEADER]: etag }), { rows: [1] }, "enrollment-list");
    jsonWithEtag(get({ "If-None-Match": '"old"' }), { rows: [1] }, "tasks-list");
    jsonWithEtag(get(), { rows: [1] }, "tasks-list");
    // Two headers that disagree: the log must say which one produced the 304.
    jsonWithEtag(
      get({ [LIST_ETAG_HEADER]: '"old"', "If-None-Match": etag }),
      { rows: [1] },
      "tasks-list",
    );

    expect(info.mock.calls.map((call) => call[0])).toEqual([
      "[list-etag] route=enrollment-list x=hit inm=absent",
      "[list-etag] route=tasks-list x=absent inm=miss",
      "[list-etag] route=tasks-list x=absent inm=absent",
      "[list-etag] route=tasks-list x=miss inm=hit",
    ]);
    expect(JSON.stringify(info.mock.calls)).not.toContain(etag);
  });
});

describe("ifNoneMatchHits", () => {
  const etag = '"abc"';

  it("matches the weak form a compressing CDN may hand back", () => {
    expect(ifNoneMatchHits('W/"abc"', etag)).toBe(true);
  });

  it("matches one tag out of a list", () => {
    expect(ifNoneMatchHits('"x", W/"abc"', etag)).toBe(true);
  });

  it("does not match a missing header, another tag, or a wildcard", () => {
    expect(ifNoneMatchHits(null, etag)).toBe(false);
    expect(ifNoneMatchHits('"abd"', etag)).toBe(false);
    expect(ifNoneMatchHits("*", etag)).toBe(false);
  });
});

describe("fetchJsonWithEtag", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(...responses: Response[]) {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
      const next = responses.shift();
      if (!next) throw new Error("unexpected fetch");
      return next;
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function sentIfNoneMatch(fetchMock: ReturnType<typeof stubFetch>, call: number) {
    const init = fetchMock.mock.calls[call]?.[1];
    return new Headers(init?.headers).get("If-None-Match");
  }

  function sentListEtag(fetchMock: ReturnType<typeof stubFetch>, call: number) {
    const init = fetchMock.mock.calls[call]?.[1];
    return new Headers(init?.headers).get(LIST_ETAG_HEADER);
  }

  it("re-reads the saved body on 304, as a fresh 200 would", async () => {
    const fetchMock = stubFetch(
      new Response('{"rows":[1]}', { status: 200, headers: { ETag: 'W/"v1"' } }),
      new Response(null, { status: 304 }),
    );
    const slot: { current: EtagSnapshot | null } = { current: null };

    const first = await fetchJsonWithEtag("/api/list?reason=poll", "list", slot);
    const second = await fetchJsonWithEtag("/api/list?reason=focus", "list", slot);

    expect(sentIfNoneMatch(fetchMock, 0)).toBeNull();
    expect(sentIfNoneMatch(fetchMock, 1)).toBe('W/"v1"');
    expect(sentListEtag(fetchMock, 0)).toBeNull();
    expect(sentListEtag(fetchMock, 1)).toBe('W/"v1"');
    expect(first).toEqual({ ok: true, status: 200, data: { rows: [1] } });
    expect(second).toEqual({ ok: true, status: 200, data: { rows: [1] } });
    // Mỗi lần là object mới, như response.json() trước đây.
    expect(second.data).not.toBe(first.data);
  });

  it("does not send a tag saved for another key", async () => {
    const fetchMock = stubFetch(
      new Response('{"rows":["aca"]}', { status: 200, headers: { ETag: '"aca"' } }),
      new Response('{"rows":["medicare"]}', { status: 200, headers: { ETag: '"mc"' } }),
    );
    const slot: { current: EtagSnapshot | null } = { current: null };

    await fetchJsonWithEtag("/api/list?program=aca", "aca", slot);
    const result = await fetchJsonWithEtag("/api/list?program=medicare", "medicare", slot);

    expect(sentIfNoneMatch(fetchMock, 1)).toBeNull();
    expect(sentListEtag(fetchMock, 1)).toBeNull();
    expect(result.data).toEqual({ rows: ["medicare"] });
    expect(slot.current?.key).toBe("medicare");
  });

  it("keeps the saved body when a request fails, and returns the error body", async () => {
    stubFetch(
      new Response('{"rows":[1]}', { status: 200, headers: { ETag: '"v1"' } }),
      new Response('{"error":"busy"}', { status: 503 }),
    );
    const slot: { current: EtagSnapshot | null } = { current: null };

    await fetchJsonWithEtag("/api/list", "list", slot);
    const failed = await fetchJsonWithEtag("/api/list", "list", slot);

    expect(failed).toEqual({ ok: false, status: 503, data: { error: "busy" } });
    expect(slot.current?.etag).toBe('"v1"');
  });

  it("returns null data for a non-JSON error body", async () => {
    stubFetch(new Response("<html>", { status: 502 }));
    const slot: { current: EtagSnapshot | null } = { current: null };

    expect(await fetchJsonWithEtag("/api/list", "list", slot)).toEqual({
      ok: false,
      status: 502,
      data: null,
    });
  });

  it("throws on a 200 that is not JSON, like response.json() did", async () => {
    stubFetch(new Response("<html>", { status: 200 }));
    const slot: { current: EtagSnapshot | null } = { current: null };

    await expect(fetchJsonWithEtag("/api/list", "list", slot)).rejects.toThrow();
    expect(slot.current).toBeNull();
  });

  it("treats a 304 with nothing saved as a failed read", async () => {
    stubFetch(new Response(null, { status: 304 }));
    const slot: { current: EtagSnapshot | null } = { current: null };

    expect(await fetchJsonWithEtag("/api/list", "list", slot)).toEqual({
      ok: false,
      status: 304,
      data: null,
    });
  });

  it("forgets the saved body when a 200 comes back without an ETag", async () => {
    stubFetch(
      new Response('{"rows":[1]}', { status: 200, headers: { ETag: '"v1"' } }),
      new Response('{"rows":[2]}', { status: 200 }),
    );
    const slot: { current: EtagSnapshot | null } = { current: null };

    await fetchJsonWithEtag("/api/list", "list", slot);
    await fetchJsonWithEtag("/api/list", "list", slot);

    expect(slot.current).toBeNull();
  });
});
