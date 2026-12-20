import OpenAI from "openai";
import {
  AnalysisError,
  createAnalyzer,
  limitConcurrency,
  type AnalyzeUrl,
} from "./analysis/analyze";
import { capturePage } from "./capture/capture";
import { modelFor, type Config } from "./config";
import { createAgent, openAiAgentCall } from "./llm/agent";
import type { GenerateSuggestions } from "./llm/openai";
import { createVerifier, openAiVerifierCall, type Verify } from "./llm/verifier";

/**
 * Builds the production analyzer from the configuration.
 * A missing API key or model does not prevent the server from starting (GET /health still works):
 * it turns each analysis into a CONFIG_ERROR instead.
 */
export function createDefaultAnalyzer(config: Config): AnalyzeUrl {
  const analyze = createAnalyzer({
    capture: (url) => capturePage(url),
    generate: createConfiguredGenerator(config),
    verify: createConfiguredVerifier(config),
  });
  return limitConcurrency(analyze, config.MAX_CONCURRENT_ANALYSES);
}

export function createConfiguredGenerator(config: Config): GenerateSuggestions {
  let model: string;
  try {
    model = modelFor(config, "analyst");
  } catch (error) {
    return failWith(error instanceof Error ? error.message : String(error));
  }
  if (!config.OPENAI_API_KEY) {
    return failWith("Missing environment variable OPENAI_API_KEY");
  }
  const client = createOpenAiClient(config.OPENAI_API_KEY, config);
  return createAgent({
    model,
    call: openAiAgentCall(client, { maxOutputTokens: config.LLM_MAX_OUTPUT_TOKENS }),
  });
}

/** Without a verifier model or API key, suggestions are returned unverified (meta.verified). */
export function createConfiguredVerifier(config: Config): Verify {
  let model: string;
  try {
    model = modelFor(config, "verifier");
  } catch {
    return skipVerification;
  }
  if (!config.OPENAI_API_KEY) return skipVerification;
  const client = createOpenAiClient(config.OPENAI_API_KEY, config);
  return createVerifier({
    model,
    call: openAiVerifierCall(client, { maxOutputTokens: config.LLM_MAX_OUTPUT_TOKENS }),
  });
}

const skipVerification: Verify = async (_page, suggestions) => ({
  suggestions,
  rejected: [],
  usage: null,
  verified: false,
});

/** OpenAI client with explicit bounds: the SDK defaults (10 min timeout, 2 retries) are too lax. */
export function createOpenAiClient(
  apiKey: string,
  config: Pick<Config, "LLM_TIMEOUT_MS" | "LLM_MAX_RETRIES">,
): OpenAI {
  return new OpenAI({ apiKey, timeout: config.LLM_TIMEOUT_MS, maxRetries: config.LLM_MAX_RETRIES });
}

function failWith(message: string): GenerateSuggestions {
  return async () => {
    throw new AnalysisError("CONFIG_ERROR", message);
  };
}
