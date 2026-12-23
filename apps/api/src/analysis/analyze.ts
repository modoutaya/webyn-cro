import type { AnalysisProgress, AnalysisResult, ErrorCode } from "@webyn-cro/shared";
import { CaptureError, type PageSnapshot } from "../capture/capture";
import { LlmError, type GenerateSuggestions } from "../llm/openai";
import type { Verify } from "../llm/verifier";
import { rankSuggestions } from "./rank";
import { validateSuggestions } from "./validate";

type AnalyzeDeps = {
  capture: (url: string) => Promise<PageSnapshot>;
  generate: GenerateSuggestions;
  verify: Verify;
  now?: () => number;
};

export type AnalyzeUrl = (
  url: string,
  onProgress?: (progress: AnalysisProgress) => void,
) => Promise<AnalysisResult>;

export class AnalysisError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AnalysisError";
  }
}

/** Pipeline: capture, agent analysis, code checks (validate.ts), verifier, order (rank.ts). */
export function createAnalyzer(deps: AnalyzeDeps): AnalyzeUrl {
  const now = deps.now ?? Date.now;

  return async (url, onProgress) => {
    const started = now();
    onProgress?.({ step: "capture" });

    let snapshot: PageSnapshot;
    try {
      snapshot = await deps.capture(url);
    } catch (error) {
      if (error instanceof CaptureError) {
        throw new AnalysisError(error.code, error.message, { cause: error });
      }
      throw error;
    }
    const captured = now();

    if (snapshot.blocks.length === 0) {
      throw new AnalysisError("EMPTY_PAGE", "No visible text found on the page");
    }

    let generation;
    try {
      onProgress?.({ step: "analysis" });
      generation = await deps.generate(snapshot, onProgress);
    } catch (error) {
      if (error instanceof LlmError) {
        throw new AnalysisError(error.code, error.message, { cause: error });
      }
      throw error;
    }
    // Code checks first (cheap, exact), then the verifier on what is left, then the order.
    const gate = validateSuggestions(snapshot, generation.suggestions);
    onProgress?.({ step: "verification" });
    const review = await deps.verify(snapshot, gate.suggestions);
    const suggestions = rankSuggestions(snapshot, review.suggestions);
    const rejected = [...generation.rejected, ...gate.rejected, ...review.rejected];
    const finished = now();
    const tokens = (key: "inputTokens" | "outputTokens") =>
      generation.usage ? generation.usage[key] + (review.usage?.[key] ?? 0) : null;

    return {
      page: {
        requestedUrl: snapshot.requestedUrl,
        finalUrl: snapshot.finalUrl,
        title: snapshot.title,
        blockCount: snapshot.blocks.length,
        truncated: snapshot.truncated,
        sections: snapshot.sections.map(({ sectionId, name }) => ({ id: sectionId, name })),
      },
      suggestions,
      rejected,
      meta: {
        model: generation.model,
        durationMs: finished - started,
        captureMs: captured - started,
        llmMs: finished - captured,
        inputTokens: tokens("inputTokens"),
        outputTokens: tokens("outputTokens"),
        toolCalls: generation.toolCalls,
        verified: review.verified,
      },
    };
  };
}

/**
 * Caps the number of analyses running at once (each one launches a full Chromium).
 * Extra requests are rejected immediately with BUSY rather than queued.
 */
export function limitConcurrency(analyze: AnalyzeUrl, maxConcurrent: number): AnalyzeUrl {
  let running = 0;
  return async (url, onProgress) => {
    if (running >= maxConcurrent) {
      throw new AnalysisError("BUSY", `${running} analyses already running`);
    }
    running += 1;
    try {
      return await analyze(url, onProgress);
    } finally {
      running -= 1;
    }
  };
}
