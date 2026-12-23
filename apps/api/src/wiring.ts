import OpenAI from "openai";
import { createAnalyzer, limitConcurrency, type AnalyzeUrl } from "./analysis/analyze";
import { capturePage } from "./capture/capture";
import type { Config } from "./config";
import { createAgent, openAiAgentCall } from "./llm/agent";
import type { GenerateSuggestions } from "./llm/openai";
import { createVerifier, openAiVerifierCall, type Verify } from "./llm/verifier";

/** Builds the production analyzer from the configuration. */
export function createDefaultAnalyzer(config: Config): AnalyzeUrl {
  const analyze = createAnalyzer({
    capture: (url) => capturePage(url),
    generate: createConfiguredGenerator(config),
    verify: createConfiguredVerifier(config),
  });
  return limitConcurrency(analyze, config.MAX_CONCURRENT_ANALYSES);
}

export function createConfiguredGenerator(config: Config): GenerateSuggestions {
  const client = createOpenAiClient(config.OPENAI_API_KEY, config);
  return createAgent({
    model: config.LLM_MODEL_ANALYST,
    call: openAiAgentCall(client, { maxOutputTokens: config.LLM_MAX_OUTPUT_TOKENS }),
  });
}

export function createConfiguredVerifier(config: Config): Verify {
  const client = createOpenAiClient(config.OPENAI_API_KEY, config);
  return createVerifier({
    model: config.LLM_MODEL_VERIFIER,
    call: openAiVerifierCall(client, { maxOutputTokens: config.LLM_MAX_OUTPUT_TOKENS }),
  });
}

/** OpenAI client with explicit bounds: the SDK defaults (10 min timeout, 2 retries) are too lax. */
export function createOpenAiClient(
  apiKey: string,
  config: Pick<Config, "LLM_TIMEOUT_MS" | "LLM_MAX_RETRIES">,
): OpenAI {
  return new OpenAI({ apiKey, timeout: config.LLM_TIMEOUT_MS, maxRetries: config.LLM_MAX_RETRIES });
}
