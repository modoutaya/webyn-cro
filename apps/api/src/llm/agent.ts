import type OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import {
  LlmError,
  interpretResponse,
  type GenerateSuggestions,
  type ParsedResponse,
} from "./openai";
import { SYSTEM_PROMPT, renderUserPrompt } from "./prompt";
import { LlmAnalysisOutput } from "./schema";
import { TOOLS, describeToolCall, runTool } from "./tools";

/**
 * The analyst agent (phase 4): a loop written by hand. The model gets the page outline and the
 * facts, asks for tools to read the page, gets their results, and answers with the suggestions
 * once it asks for no more tools. Bounded: at the limit, it must answer with what it read.
 */

export type AgentLimits = {
  /** Model calls, the forced final answer included. */
  maxTurns: number;
  maxToolCalls: number;
  /** After this, the next call is the forced final answer. */
  maxDurationMs: number;
};

export const AGENT_LIMITS: AgentLimits = { maxTurns: 6, maxToolCalls: 20, maxDurationMs: 60_000 };

export type AgentInput =
  | { role: "system" | "user"; content: string }
  | { type: "function_call_output"; call_id: string; output: string };

/**
 * One model call. The conversation is kept by the API (previousResponseId): each call after the
 * first sends only the tool results.
 */
export type AgentModelCall = (request: {
  model: string;
  input: AgentInput[];
  previousResponseId: string | null;
  /** "none" forces the final answer. */
  toolChoice: "auto" | "none";
}) => Promise<ParsedResponse>;

export function createAgent(options: {
  model: string;
  call: AgentModelCall;
  limits?: AgentLimits;
  now?: () => number;
}): GenerateSuggestions {
  const { model, call, limits = AGENT_LIMITS, now = Date.now } = options;

  const callModel: AgentModelCall = async (request) => {
    try {
      return await call(request);
    } catch (error) {
      if (error instanceof LlmError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new LlmError("LLM_ERROR", `Model call failed: ${message}`, { cause: error });
    }
  };

  return async (snapshot, onProgress) => {
    const started = now();
    let input: AgentInput[] = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: renderUserPrompt(snapshot) },
    ];
    let previousResponseId: string | null = null;
    let toolCalls = 0;
    let inputTokens = 0;
    let outputTokens = 0;

    for (let turn = 1; ; turn += 1) {
      const lastTurn =
        turn >= limits.maxTurns ||
        toolCalls >= limits.maxToolCalls ||
        now() - started >= limits.maxDurationMs;
      const response = await callModel({
        model,
        input,
        previousResponseId,
        toolChoice: lastTurn ? "none" : "auto",
      });
      inputTokens += response.usage?.input_tokens ?? 0;
      outputTokens += response.usage?.output_tokens ?? 0;

      const requests = response.output.filter((item) => item.type === "function_call");
      if (lastTurn || requests.length === 0) {
        const result = interpretResponse(response, model);
        return { ...result, usage: { inputTokens, outputTokens }, toolCalls };
      }

      // Every tool request gets an answer (the API requires it); past the budget, a refusal.
      previousResponseId = response.id ?? null;
      input = requests.map((request) => {
        toolCalls += 1;
        const detail = describeToolCall(
          snapshot,
          request.name ?? "",
          String(request.arguments ?? ""),
        );
        onProgress?.({ step: "reading", ...(detail ? { detail } : {}) });
        const output =
          toolCalls > limits.maxToolCalls
            ? "Tool budget used up: answer now with what you have read."
            : runTool(snapshot, request.name ?? "", String(request.arguments ?? ""));
        return { type: "function_call_output", call_id: request.call_id ?? "", output };
      });
    }
  };
}

/** Thin adapter over the OpenAI Responses API: tools, and structured output for the answer. */
export function openAiAgentCall(
  client: OpenAI,
  options: { maxOutputTokens: number },
): AgentModelCall {
  return ({ model, input, previousResponseId, toolChoice }) =>
    client.responses.parse({
      model,
      input,
      previous_response_id: previousResponseId,
      tools: TOOLS,
      tool_choice: toolChoice,
      text: { format: zodTextFormat(LlmAnalysisOutput, "cro_analysis") },
      max_output_tokens: options.maxOutputTokens,
    });
}
