import { afterEach, describe, expect, it, vi } from "vitest";
import { requestAnalysis } from "./api";

const okResult = {
  page: { requestedUrl: "u", finalUrl: "u", title: "t", blockCount: 1, truncated: false },
  suggestions: [],
  rejected: [],
  meta: {
    model: "m",
    durationMs: 1,
    captureMs: 1,
    llmMs: 0,
    inputTokens: null,
    outputTokens: null,
    toolCalls: 0,
    verified: true,
  },
};

const mockFetch = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("requestAnalysis", () => {
  it("returns a validated result", async () => {
    mockFetch(200, okResult);
    expect(await requestAnalysis("https://shop.example/p")).toEqual({ ok: true, result: okResult });
  });

  it("returns the API error code", async () => {
    mockFetch(504, { error: { code: "TIMEOUT", message: "too slow" } });
    expect(await requestAnalysis("https://shop.example/p")).toEqual({
      ok: false,
      code: "TIMEOUT",
      message: "too slow",
    });
  });

  it("flags a success body that does not match the contract", async () => {
    mockFetch(200, { suggestions: "nope" });
    const outcome = await requestAnalysis("https://shop.example/p");
    expect(outcome).toMatchObject({ ok: false, code: "UNEXPECTED_RESPONSE" });
  });

  it("flags an error body that does not match the contract", async () => {
    mockFetch(502, "<html>Bad gateway</html>");
    expect(await requestAnalysis("https://shop.example/p")).toEqual({
      ok: false,
      code: "UNEXPECTED_RESPONSE",
      message: "HTTP 502",
    });
  });

  it("reports a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    expect(await requestAnalysis("https://shop.example/p")).toMatchObject({
      ok: false,
      code: "NETWORK",
    });
  });
});
