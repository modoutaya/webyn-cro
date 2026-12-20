import { SuggestionDraft, type AnalysisProgress } from "@webyn-cro/shared";
import type { PageSnapshot } from "../capture/capture";
import { LlmAnalysisOutput } from "./schema";

export type LlmErrorCode = "LLM_REFUSED" | "LLM_INCOMPLETE" | "LLM_ERROR";

export class LlmError extends Error {
  constructor(
    readonly code: LlmErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "LlmError";
  }
}

export type Usage = { inputTokens: number; outputTokens: number };

export type RejectedSuggestion = { id: string; reason: string };

export type GenerationResult = {
  suggestions: SuggestionDraft[];
  /** Suggestions that matched the model schema but failed code checks (e.g. text too long). */
  rejected: RejectedSuggestion[];
  model: string;
  usage: Usage | null;
  /** Tools called by the agent before answering. */
  toolCalls: number;
};

export type GenerateSuggestions = (
  snapshot: PageSnapshot,
  onProgress?: (progress: AnalysisProgress) => void,
) => Promise<GenerationResult>;

/** The subset of a Responses API result that this module and the agent read. */
export type ParsedResponse = {
  id?: string | undefined;
  status?: string | null | undefined;
  incomplete_details?: { reason?: string | null | undefined } | null | undefined;
  output: ReadonlyArray<{
    type: string;
    content?: ReadonlyArray<{ type: string; refusal?: string | undefined }> | undefined;
    // Tool request ("function_call" items).
    call_id?: string | null | undefined;
    name?: string | null | undefined;
    arguments?: unknown;
  }>;
  output_parsed: unknown;
  usage?: { input_tokens: number; output_tokens: number } | null | undefined;
};

/** Turns a raw model response into suggestions, or a typed error. */
export function interpretResponse(response: ParsedResponse, model: string): GenerationResult {
  const refusal = response.output
    .flatMap((item) => item.content ?? [])
    .find((part) => part.type === "refusal");
  if (refusal) {
    throw new LlmError("LLM_REFUSED", `Model refused: ${refusal.refusal ?? "no reason given"}`);
  }
  if (response.status === "incomplete") {
    const reason = response.incomplete_details?.reason ?? "unknown";
    throw new LlmError("LLM_INCOMPLETE", `Model response incomplete: ${reason}`);
  }
  const parsed = LlmAnalysisOutput.safeParse(response.output_parsed);
  if (!parsed.success) {
    throw new LlmError("LLM_ERROR", "Model output does not match the expected schema", {
      cause: parsed.error,
    });
  }

  // Code checks per suggestion: one invalid suggestion is dropped, the others are kept.
  const suggestions: SuggestionDraft[] = [];
  const rejected: RejectedSuggestion[] = [];
  for (const candidate of parsed.data.suggestions) {
    const checked = SuggestionDraft.safeParse(candidate);
    if (checked.success) {
      suggestions.push(checked.data);
    } else {
      const reason = checked.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      rejected.push({ id: candidate.id, reason });
    }
  }

  const usage = response.usage
    ? { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens }
    : null;
  return { suggestions, rejected, model, usage, toolCalls: 0 };
}
