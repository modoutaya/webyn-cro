import type { AnalysisResult, AnalyzedSuggestion, ErrorCode } from "@webyn-cro/shared";
import { CaptureError, type PageSnapshot } from "../capture/capture";
import { LlmError, type GenerateSuggestions } from "../llm/openai";

/** HTTP status returned for each error code. */
const HTTP_STATUS: Record<ErrorCode, number> = {
  INVALID_URL: 400,
  CAPTURE_FAILED: 502,
  BLOCKED_URL: 422,
  UNREACHABLE: 502,
  BOT_PROTECTED: 502,
  TIMEOUT: 504,
  EMPTY_PAGE: 422,
  LLM_REFUSED: 502,
  LLM_INCOMPLETE: 502,
  LLM_ERROR: 502,
  CONFIG_ERROR: 503,
  BUSY: 429,
  BAD_REQUEST: 400,
  INTERNAL_ERROR: 500,
};

export class AnalysisError extends Error {
  readonly httpStatus: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AnalysisError";
    this.httpStatus = HTTP_STATUS[code];
  }
}

export type AnalyzeDeps = {
  capture: (url: string) => Promise<PageSnapshot>;
  generate: GenerateSuggestions;
  now?: () => number;
};

export type AnalyzeUrl = (url: string) => Promise<AnalysisResult>;

/** Walking skeleton pipeline: capture the page, then one LLM call. */
export function createAnalyzer(deps: AnalyzeDeps): AnalyzeUrl {
  const now = deps.now ?? Date.now;

  return async (url) => {
    const started = now();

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
      generation = await deps.generate(snapshot);
    } catch (error) {
      if (error instanceof LlmError || error instanceof AnalysisError) {
        throw new AnalysisError(error.code, error.message, { cause: error });
      }
      throw error;
    }
    const finished = now();

    // The screen size of a suggestion is the one of its element: an ID names one element on one
    // screen size. An element missing from the page has none, so its suggestion is rejected.
    const viewportOf = new Map(snapshot.blocks.map((block) => [block.elementId, block.viewport]));
    const suggestions: AnalyzedSuggestion[] = [];
    const rejected = [...generation.rejected];
    for (const suggestion of generation.suggestions) {
      const viewport = viewportOf.get(suggestion.element.id);
      if (viewport) suggestions.push({ ...suggestion, viewport });
      else
        rejected.push({
          id: suggestion.id,
          reason: `element ${suggestion.element.id} is not in the page`,
        });
    }

    return {
      page: {
        requestedUrl: snapshot.requestedUrl,
        finalUrl: snapshot.finalUrl,
        title: snapshot.title,
        blockCount: snapshot.blocks.length,
        truncated: snapshot.truncated,
      },
      suggestions,
      rejected,
      meta: {
        model: generation.model,
        durationMs: finished - started,
        captureMs: captured - started,
        llmMs: finished - captured,
        inputTokens: generation.usage?.inputTokens ?? null,
        outputTokens: generation.usage?.outputTokens ?? null,
        toolCalls: generation.toolCalls,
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
  return async (url) => {
    if (running >= maxConcurrent) {
      throw new AnalysisError("BUSY", `${running} analyses already running`);
    }
    running += 1;
    try {
      return await analyze(url);
    } finally {
      running -= 1;
    }
  };
}
