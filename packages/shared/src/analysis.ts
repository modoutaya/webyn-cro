import { z } from "zod";
import { SuggestionDraft, Viewport } from "./suggestion";

/**
 * Body of POST /analyses. Only http(s) URLs without credentials are accepted; the URL is
 * trimmed and normalized (e.g. stray newlines removed) before use.
 */
export const AnalyzeRequest = z.object({
  url: z
    .string()
    .trim()
    .pipe(z.url({ protocol: /^https?$/ }))
    .refine((value) => {
      // Zod 4 still runs this check after a failed URL check: leave that case to the URL error.
      if (!URL.canParse(value)) return true;
      const url = new URL(value);
      return url.username === "" && url.password === "";
    }, "URL must not contain credentials")
    .transform((value) => new URL(value).href),
});
export type AnalyzeRequest = z.infer<typeof AnalyzeRequest>;

/** A suggestion as returned to the client, with the screen size of the element it targets. */
export const AnalyzedSuggestion = SuggestionDraft.extend({ viewport: Viewport });
export type AnalyzedSuggestion = z.infer<typeof AnalyzedSuggestion>;

/** Successful response of POST /analyses. */
export const AnalysisResult = z.object({
  page: z.object({
    requestedUrl: z.string(),
    finalUrl: z.string(),
    title: z.string(),
    blockCount: z.number().int().nonnegative(),
    truncated: z.boolean(),
    /**
     * Sections that hold content, in page order within each screen size. Names are page text:
     * render them as text.
     */
    sections: z.array(z.object({ id: z.string(), name: z.string(), viewport: Viewport })),
  }),
  suggestions: z.array(AnalyzedSuggestion),
  /** Suggestions dropped by code checks after generation, with the reason. */
  rejected: z.array(z.object({ id: z.string(), reason: z.string() })),
  meta: z.object({
    model: z.string(),
    durationMs: z.number().nonnegative(),
    captureMs: z.number().nonnegative(),
    llmMs: z.number().nonnegative(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    /** Tools the analyst agent called to read the page. */
    toolCalls: z.number().int().nonnegative(),
    /** False when the verifier could not run: the suggestions are unverified. */
    verified: z.boolean(),
  }),
});
export type AnalysisResult = z.infer<typeof AnalysisResult>;

/**
 * Progress of an analysis, streamed to the browser (server-sent events, phase 6):
 * capture → analysis → reading (one per tool the agent calls) → verification.
 * `detail` names what the agent reads (a section name or a search): page text, untrusted.
 */
export const AnalysisStep = z.enum(["capture", "analysis", "reading", "verification"]);
export type AnalysisStep = z.infer<typeof AnalysisStep>;
export const AnalysisProgress = z.object({ step: AnalysisStep, detail: z.string().optional() });
export type AnalysisProgress = z.infer<typeof AnalysisProgress>;

export const ErrorCode = z.enum([
  "INVALID_URL",
  "CAPTURE_FAILED",
  "BLOCKED_URL",
  "UNREACHABLE",
  "BOT_PROTECTED",
  "TIMEOUT",
  "EMPTY_PAGE",
  "LLM_REFUSED",
  "LLM_INCOMPLETE",
  "LLM_ERROR",
  "CONFIG_ERROR",
  "BUSY",
  "BAD_REQUEST",
  "INTERNAL_ERROR",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

/**
 * Error response of the API. `message` is a generic English description that never contains
 * internal details (those are logged server-side); the UI maps `code` to user copy.
 */
export const ApiError = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;
