import { afterEach, describe, expect, it, vi } from "vitest";
import { requestAnalysis } from "./api";

const okResult = {
  page: {
    requestedUrl: "u",
    finalUrl: "u",
    title: "t",
    blockCount: 1,
    truncated: false,
    sectionNames: {},
  },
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

/** A server-sent event stream delivered in the given chunks. */
const mockStream = (...chunks: string[]) => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  const headers = { "content-type": "text/event-stream; charset=utf-8" };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status: 200, headers })));
};
const frame = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

afterEach(() => vi.unstubAllGlobals());

describe("requestAnalysis with server-sent events", () => {
  it("reports progress as it comes, then returns the result, even across chunk boundaries", async () => {
    const stream =
      frame("progress", { step: "capture" }) +
      frame("progress", { step: "reading", detail: "Avis clients" }) +
      frame("result", okResult);
    // Cut in the middle of the second event and of the result.
    mockStream(stream.slice(0, 50), stream.slice(50, 120), stream.slice(120));
    const progress = vi.fn();
    const outcome = await requestAnalysis("https://shop.example/p", { onProgress: progress });
    expect(progress.mock.calls.map(([event]) => event)).toEqual([
      { step: "capture" },
      { step: "reading", detail: "Avis clients" },
    ]);
    expect(outcome).toEqual({ ok: true, result: okResult });
    expect(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).toMatchObject({
      accept: "text/event-stream",
    });
  });

  it("returns the error event", async () => {
    mockStream(frame("error", { error: { code: "BOT_PROTECTED", message: "blocked" } }));
    expect(await requestAnalysis("https://shop.example/p")).toEqual({
      ok: false,
      code: "BOT_PROTECTED",
      message: "blocked",
    });
  });

  it("ignores a malformed progress event, and reports a stream cut before the result", async () => {
    const progress = vi.fn();
    mockStream(frame("progress", { step: "hacking" }), "event: progress\ndata: {oops\n\n");
    expect(await requestAnalysis("https://shop.example/p", { onProgress: progress })).toMatchObject(
      { ok: false, code: "NETWORK" },
    );
    expect(progress).not.toHaveBeenCalled();
  });
});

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
