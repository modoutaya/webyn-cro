import { SuggestionDraft } from "@webyn-cro/shared";
import type OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { PageSnapshot } from "../capture/capture";
import { SYSTEM_PROMPT, renderUserPrompt } from "./prompt";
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
};

export type GenerateSuggestions = (snapshot: PageSnapshot) => Promise<GenerationResult>;

/** The subset of a Responses API result that this module reads. */
export type ParsedResponse = {
  status?: string | null | undefined;
  incomplete_details?: { reason?: string | null | undefined } | null | undefined;
  output: ReadonlyArray<{
    type: string;
    content?: ReadonlyArray<{ type: string; refusal?: string | undefined }> | undefined;
  }>;
  output_parsed: unknown;
  usage?: { input_tokens: number; output_tokens: number } | null | undefined;
};

export type ModelCall = (request: {
  model: string;
  system: string;
  user: string;
}) => Promise<ParsedResponse>;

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
  return { suggestions, rejected, model, usage };
}

/** Single-call suggestion generator. The model call is injected so it can be tested offline. */
export function createGenerator(options: { model: string; call: ModelCall }): GenerateSuggestions {
  const { model, call } = options;
  return async (snapshot) => {
    let response: ParsedResponse;
    try {
      response = await call({ model, system: SYSTEM_PROMPT, user: renderUserPrompt(snapshot) });
    } catch (error) {
      if (error instanceof LlmError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new LlmError("LLM_ERROR", `Model call failed: ${message}`, { cause: error });
    }
    return interpretResponse(response, model);
  };
}

/** Thin adapter over the OpenAI Responses API with structured output. */
export function openAiModelCall(client: OpenAI, options: { maxOutputTokens: number }): ModelCall {
  return ({ model, system, user }) =>
    client.responses.parse({
      model,
      input: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      text: { format: zodTextFormat(LlmAnalysisOutput, "cro_analysis") },
      max_output_tokens: options.maxOutputTokens,
    });
}
