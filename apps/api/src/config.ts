import { z } from "zod";

/**
 * Configuration read from environment variables, validated at startup: the server does not start
 * without the API key and both models.
 */
const Env = z.object({
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  /**
   * One model per role, so that each can be tuned separately:
   * - analyst: the agent that reads the page and drafts suggestions;
   * - verifier: reviews each suggestion with a fresh context.
   */
  LLM_MODEL_ANALYST: z.string(),
  LLM_MODEL_VERIFIER: z.string(),
  OPENAI_API_KEY: z.string(),
  /** Upper bound on generated tokens per LLM call (caps cost and latency). */
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(16_000),
  /** Per-request timeout of the LLM client (the SDK default is 10 minutes). */
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  /** Retries of the LLM client on transient errors (the SDK default is 2). */
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(1),
  /** Analyses running at once; each one launches a Chromium. */
  MAX_CONCURRENT_ANALYSES: z.coerce.number().int().positive().default(2),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // An empty variable in .env (VAR=) counts as undefined.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ""));
  return Env.parse(cleaned);
}
