import { z } from "zod";

/**
 * Configuration read from environment variables, validated at startup.
 * The LLM API key is optional in phase 0: it becomes required once the pipeline uses it.
 */
const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  LLM_PROVIDER: z.enum(["openai"]).default("openai"),
  /** One model per role: judgment quality matters for the analyst and the verifier, not for classification. */
  LLM_MODEL_ANALYST: z.string().optional(),
  LLM_MODEL_VERIFIER: z.string().optional(),
  LLM_MODEL_FAST: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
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

/**
 * Roles of LLM calls (see docs/architecture.md):
 * - analyst: analyst agent, diagnoses the page and drafts suggestions;
 * - verifier: verifier agent, checks each suggestion with a fresh context;
 * - fast: simple classification tasks (e.g. ambiguous product page).
 */
export type LlmRole = "analyst" | "verifier" | "fast";

const MODEL_ENV: Record<LlmRole, "LLM_MODEL_ANALYST" | "LLM_MODEL_VERIFIER" | "LLM_MODEL_FAST"> = {
  analyst: "LLM_MODEL_ANALYST",
  verifier: "LLM_MODEL_VERIFIER",
  fast: "LLM_MODEL_FAST",
};

/** Model to use for a role. Fails with a clear message if the variable is not set. */
export function modelFor(config: Config, role: LlmRole): string {
  const name = MODEL_ENV[role];
  const model = config[name];
  if (!model) {
    throw new Error(`Missing environment variable ${name}: model for role "${role}".`);
  }
  return model;
}
