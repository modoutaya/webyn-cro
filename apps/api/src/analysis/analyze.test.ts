import { describe, expect, it, vi } from "vitest";
import { CaptureError, type PageSnapshot } from "../capture/capture";
import { LlmError } from "../llm/openai";
import { AnalysisError, createAnalyzer, limitConcurrency } from "./analyze";

const snapshot: PageSnapshot = {
  requestedUrl: "https://shop.example/p",
  finalUrl: "https://shop.example/p?variant=1",
  status: 200,
  title: "Bag",
  truncated: false,
  facts: [],
  sections: [
    {
      sectionId: "s1",
      viewport: "mobile",
      name: "Bag",
      box: { x: 0, y: 0, width: 390, height: 600 },
    },
  ],
  blocks: [
    {
      elementId: "e1",
      sectionId: "s1",
      viewport: "mobile",
      role: "heading",
      text: "Bag",
      box: { x: 16, y: 20, width: 300, height: 40 },
    },
    {
      elementId: "e2",
      sectionId: "s2",
      viewport: "desktop",
      role: "text",
      text: "4.4 / 5",
      box: { x: 16, y: 900, width: 300, height: 40 },
    },
  ],
};

/** Clock returning 1000, 1400, 1900: capture takes 400 ms, the LLM call 500 ms. */
const fakeClock = () => {
  const times = [1000, 1400, 1900];
  return () => times.shift() ?? 1900;
};

/** A minimal valid suggestion targeting the given element. */
/** A suggestion that passes the gate (validate.ts) for an element of the snapshot. */
const suggestionOn = (id: string, elementId: string, sectionId = "s1", text = "Bag") => ({
  id,
  element: { id: elementId, sectionId, label: "Élément" },
  category: "clarity" as const,
  problem: "Problème.",
  action: { type: "rewrite_text" as const, before: text, after: "Sac" },
  rationale: "Raison.",
  howToMeasure: "Mesure.",
  evidence: [{ elementId, quote: text }],
  impact: "low" as const,
});

describe("createAnalyzer", () => {
  it("gives each suggestion the screen size of its element and rejects unknown elements", async () => {
    const analyze = createAnalyzer({
      capture: vi.fn().mockResolvedValue(snapshot),
      generate: vi.fn().mockResolvedValue({
        suggestions: [
          suggestionOn("sug-1", "e1"),
          suggestionOn("sug-2", "e2", "s2", "4.4 / 5"),
          suggestionOn("sug-3", "e99"),
        ],
        rejected: [],
        model: "model-x",
        usage: null,
        toolCalls: 0,
      }),
      now: fakeClock(),
    });
    const result = await analyze("https://shop.example/p");
    expect(result.suggestions.map((s) => [s.id, s.viewport])).toEqual([
      ["sug-1", "mobile"],
      ["sug-2", "desktop"],
    ]);
    expect(result.rejected).toEqual([{ id: "sug-3", reason: "element e99 is not in the page" }]);
  });

  it("captures the page, generates suggestions and reports timings and usage", async () => {
    const generate = vi.fn().mockResolvedValue({
      suggestions: [],
      rejected: [{ id: "sug-9", reason: "howToMeasure: too long" }],
      model: "model-x",
      usage: { inputTokens: 10, outputTokens: 5 },
      toolCalls: 3,
    });
    const analyze = createAnalyzer({
      capture: vi.fn().mockResolvedValue(snapshot),
      generate,
      now: fakeClock(),
    });

    const result = await analyze("https://shop.example/p");

    expect(generate).toHaveBeenCalledWith(snapshot);
    expect(result).toEqual({
      page: {
        requestedUrl: "https://shop.example/p",
        finalUrl: "https://shop.example/p?variant=1",
        title: "Bag",
        blockCount: 2,
        truncated: false,
      },
      suggestions: [],
      rejected: [{ id: "sug-9", reason: "howToMeasure: too long" }],
      meta: {
        model: "model-x",
        durationMs: 900,
        captureMs: 400,
        llmMs: 500,
        inputTokens: 10,
        outputTokens: 5,
        toolCalls: 3,
      },
    });
  });

  it("maps a capture timeout to TIMEOUT (HTTP 504)", async () => {
    const analyze = createAnalyzer({
      capture: vi.fn().mockRejectedValue(new CaptureError("TIMEOUT", "too slow")),
      generate: vi.fn(),
    });
    await expect(analyze("https://shop.example/p")).rejects.toMatchObject({
      code: "TIMEOUT",
      httpStatus: 504,
    });
  });

  it("refuses a page without visible text before calling the LLM", async () => {
    const generate = vi.fn();
    const analyze = createAnalyzer({
      capture: vi.fn().mockResolvedValue({ ...snapshot, blocks: [] }),
      generate,
    });
    await expect(analyze("https://shop.example/p")).rejects.toMatchObject({ code: "EMPTY_PAGE" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("maps an LLM refusal to LLM_REFUSED", async () => {
    const analyze = createAnalyzer({
      capture: vi.fn().mockResolvedValue(snapshot),
      generate: vi.fn().mockRejectedValue(new LlmError("LLM_REFUSED", "no")),
    });
    await expect(analyze("https://shop.example/p")).rejects.toMatchObject({
      code: "LLM_REFUSED",
      httpStatus: 502,
    });
  });

  it("propagates a configuration error unchanged", async () => {
    const analyze = createAnalyzer({
      capture: vi.fn().mockResolvedValue(snapshot),
      generate: vi.fn().mockRejectedValue(new AnalysisError("CONFIG_ERROR", "missing key")),
    });
    await expect(analyze("https://shop.example/p")).rejects.toMatchObject({
      code: "CONFIG_ERROR",
      httpStatus: 503,
    });
  });

  it("lets unexpected errors through", async () => {
    const analyze = createAnalyzer({
      capture: vi.fn().mockRejectedValue(new TypeError("bug")),
      generate: vi.fn(),
    });
    await expect(analyze("https://shop.example/p")).rejects.toThrow(TypeError);
  });
});

describe("limitConcurrency", () => {
  it("rejects requests beyond the limit with BUSY and frees the slot afterwards", async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    const analyze = vi.fn(async () => {
      await slow;
      return {} as never;
    });
    const limited = limitConcurrency(analyze, 1);

    const first = limited("https://shop.example/a");
    await expect(limited("https://shop.example/b")).rejects.toMatchObject({
      code: "BUSY",
      httpStatus: 429,
    });
    release();
    await first;
    await expect(limited("https://shop.example/c")).resolves.toBeDefined();
    expect(analyze).toHaveBeenCalledTimes(2);
  });

  it("frees the slot when an analysis fails", async () => {
    const limited = limitConcurrency(vi.fn().mockRejectedValue(new Error("boom")), 1);
    await expect(limited("https://shop.example/a")).rejects.toThrow("boom");
    await expect(limited("https://shop.example/b")).rejects.toThrow("boom");
  });
});
