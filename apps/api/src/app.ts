import {
  AnalyzeRequest,
  type AnalysisProgress,
  type AnalysisResult,
  type ApiError,
} from "@webyn-cro/shared";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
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

  /** Runs an analysis and logs it; errors become a public error body, never a throw. */
  const run = async (
    request: FastifyRequest,
    url: string,
    onProgress?: (progress: AnalysisProgress) => void,
  ): Promise<{ result: AnalysisResult } | { status: number; body: ApiError }> => {
    try {
      const result = await deps.analyze(url, onProgress);
      request.log.info(
        {
          url: safeUrl(url),
          suggestions: result.suggestions.length,
          rejected: result.rejected,
          meta: result.meta,
        },
        "analysis completed",
      );
      return { result };
    } catch (error) {
      if (error instanceof AnalysisError) {
        request.log.warn({ url: safeUrl(url), code: error.code, err: error }, "analysis failed");
        return { status: error.httpStatus, body: errorBody(error.code) };
      }
      request.log.error({ url: safeUrl(url), err: error }, "unexpected error");
      return { status: 500, body: errorBody("INTERNAL_ERROR") };
    }
  };

  /**
   * One analysis. With "Accept: text/event-stream", the response is a stream of server-sent
   * events: "progress" events while it runs, then one "result" or "error" event. Otherwise, the
   * JSON result (or error) once it is done.
   */
  app.post("/analyses", async (request, reply) => {
    const parsed = AnalyzeRequest.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(errorBody("INVALID_URL"));
    }
    const { url } = parsed.data;

    if (!request.headers.accept?.includes("text/event-stream")) {
      const outcome = await run(request, url);
      return "result" in outcome ? outcome.result : reply.code(outcome.status).send(outcome.body);
    }

    // Fastify hands the raw response over: events are written as they come. If the browser
    // leaves, the analysis still finishes (and is logged); only the writes go nowhere.
    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    const send = (event: string, data: unknown) =>
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const outcome = await run(request, url, (progress) => send("progress", progress));
    if ("result" in outcome) send("result", outcome.result);
    else send("error", outcome.body);
    reply.raw.end();
  });

  return app;
}
