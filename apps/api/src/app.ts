import { AnalyzeRequest, type ApiError } from "@webyn-cro/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { AnalysisError, type AnalyzeUrl } from "./analysis/analyze";
import type { Config } from "./config";

export type AppDeps = {
  analyze: AnalyzeUrl;
};

type ErrorCode = ApiError["error"]["code"];

/**
 * Messages sent to the client. They are deliberately generic: provider and browser error
 * messages can contain secrets (part of an API key) or internal details (which internal hosts
 * answer). The full error is logged server-side.
 */
export const PUBLIC_MESSAGES: Record<ErrorCode, string> = {
  INVALID_URL: "Body must be { url } with an http(s) URL without credentials",
  CAPTURE_FAILED: "The page could not be loaded",
  BLOCKED_URL: "This address is not allowed",
  UNREACHABLE: "The site could not be reached",
  BOT_PROTECTED: "The site blocked automated access",
  TIMEOUT: "The page took too long to load",
  EMPTY_PAGE: "No visible text was found on the page",
  LLM_REFUSED: "The model refused to analyze this page",
  LLM_INCOMPLETE: "The model response was incomplete",
  LLM_ERROR: "The analysis failed",
  CONFIG_ERROR: "The service is not configured",
  BUSY: "Too many analyses are running, retry shortly",
  BAD_REQUEST: "Malformed request",
  INTERNAL_ERROR: "Internal server error",
};

const errorBody = (code: ErrorCode): ApiError => ({
  error: { code, message: PUBLIC_MESSAGES[code] },
});

/** Logs only the origin and path: query strings can carry tokens. */
const safeUrl = (value: string) => {
  const url = new URL(value);
  return `${url.origin}${url.pathname}`;
};

export function buildApp(config: Pick<Config, "LOG_LEVEL">, deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: { level: config.LOG_LEVEL } });

  // Unexpected errors are logged in full but never sent to the client.
  app.setErrorHandler((error, request, reply) => {
    const statusCode =
      typeof error === "object" && error !== null && "statusCode" in error
        ? Number(error.statusCode)
        : 500;
    if (statusCode >= 400 && statusCode < 500) {
      request.log.info({ err: error }, "bad request");
      return reply.code(statusCode).send(errorBody("BAD_REQUEST"));
    }
    request.log.error({ err: error }, "unexpected error");
    return reply.code(500).send(errorBody("INTERNAL_ERROR"));
  });

  app.get("/health", async () => ({ status: "ok" }));

  // Synchronous for the walking skeleton; becomes an async job with SSE progress in phase 6.
  app.post("/analyses", async (request, reply) => {
    const parsed = AnalyzeRequest.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(errorBody("INVALID_URL"));
    }
    try {
      const result = await deps.analyze(parsed.data.url);
      request.log.info(
        {
          url: safeUrl(parsed.data.url),
          suggestions: result.suggestions.length,
          rejected: result.rejected,
          meta: result.meta,
        },
        "analysis completed",
      );
      return result;
    } catch (error) {
      if (error instanceof AnalysisError) {
        request.log.warn(
          { url: safeUrl(parsed.data.url), code: error.code, err: error },
          "analysis failed",
        );
        return reply.code(error.httpStatus).send(errorBody(error.code));
      }
      throw error;
    }
  });

  return app;
}
