import type { AnalysisResult } from "@webyn-cro/shared";
import { afterAll, describe, expect, it, vi } from "vitest";
import { AnalysisError } from "./analysis/analyze";
import { buildApp } from "./app";
import { loadConfig, modelFor } from "./config";
import { createConfiguredGenerator, createOpenAiClient } from "./wiring";

const result: AnalysisResult = {
  page: {
    requestedUrl: "https://shop.example/p",
    finalUrl: "https://shop.example/p",
    title: "Bag",
    blockCount: 12,
    truncated: false,
    sections: [{ id: "s1", name: "Bag", viewport: "mobile" }],
  },
  suggestions: [],
  rejected: [],
  meta: {
    model: "model-x",
    durationMs: 900,
    captureMs: 400,
    llmMs: 500,
    inputTokens: 10,
    outputTokens: 5,
    toolCalls: 4,
    verified: true,
  },
};

describe("API", () => {
  const analyze = vi.fn();
  const app = buildApp({ LOG_LEVEL: "fatal" }, { analyze });
  afterAll(() => app.close());

  it("GET /health returns ok", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("POST /analyses returns the analysis result", async () => {
    analyze.mockResolvedValueOnce(result);
    const response = await app.inject({
      method: "POST",
      url: "/analyses",
      payload: { url: "https://shop.example/p" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(result);
    expect(analyze).toHaveBeenLastCalledWith("https://shop.example/p", undefined);
  });

  /** Events of a server-sent event stream: [event, data]. */
  const eventsOf = (payload: string) =>
    payload
      .split("\n\n")
      .filter(Boolean)
      .map((frame) => {
        const [event = "", data = ""] = frame.split("\n").map((line) => line.replace(/^\w+: /, ""));
        return [event, JSON.parse(data) as unknown];
      });
  const stream = (payload: Record<string, unknown>) =>
    app.inject({
      method: "POST",
      url: "/analyses",
      headers: { accept: "text/event-stream" },
      payload,
    });

  it("POST /analyses streams progress events, then the result", async () => {
    analyze.mockImplementationOnce(async (_url, onProgress) => {
      onProgress({ step: "capture" });
      onProgress({ step: "reading", detail: "Avis clients" });
      return result;
    });
    const response = await stream({ url: "https://shop.example/p" });
    expect(response.headers["content-type"]).toBe("text/event-stream; charset=utf-8");
    expect(eventsOf(response.payload)).toEqual([
      ["progress", { step: "capture" }],
      ["progress", { step: "reading", detail: "Avis clients" }],
      ["result", result],
    ]);
  });

  it("POST /analyses streams an error event with the public message only", async () => {
    analyze.mockRejectedValueOnce(new AnalysisError("TIMEOUT", "internal detail: host 10.0.0.3"));
    const response = await stream({ url: "https://shop.example/p" });
    expect(eventsOf(response.payload)).toEqual([
      ["error", { error: { code: "TIMEOUT", message: "The page took too long to load" } }],
    ]);
    analyze.mockRejectedValueOnce(new Error("internal detail: stack trace"));
    const unexpected = await stream({ url: "https://shop.example/p" });
    expect(eventsOf(unexpected.payload)).toEqual([
      ["error", { error: { code: "INTERNAL_ERROR", message: "Internal server error" } }],
    ]);
  });

  it("POST /analyses refuses an invalid URL before streaming", async () => {
    const response = await stream({ url: "file:///etc/passwd" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: { code: "INVALID_URL", message: expect.any(String) },
    });
  });

  it.each([{}, { url: "file:///etc/passwd" }, { url: 42 }])(
    "POST /analyses rejects %j with INVALID_URL",
    async (payload) => {
      analyze.mockClear();
      const response = await app.inject({ method: "POST", url: "/analyses", payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("INVALID_URL");
      expect(analyze).not.toHaveBeenCalled();
    },
  );

  it("POST /analyses maps an analysis error to its HTTP status and code", async () => {
    analyze.mockRejectedValueOnce(new AnalysisError("TIMEOUT", "Page took too long to load"));
    const response = await app.inject({
      method: "POST",
      url: "/analyses",
      payload: { url: "https://shop.example/p" },
    });
    expect(response.statusCode).toBe(504);
    expect(response.json()).toEqual({
      error: { code: "TIMEOUT", message: "The page took too long to load" },
    });
  });

  it("POST /analyses never returns internal error details", async () => {
    analyze.mockRejectedValueOnce(
      new AnalysisError(
        "LLM_ERROR",
        "Model call failed: 401 Incorrect API key provided: sk-proj-abcd",
      ),
    );
    const response = await app.inject({
      method: "POST",
      url: "/analyses",
      payload: { url: "https://shop.example/p" },
    });
    expect(response.statusCode).toBe(502);
    expect(response.body).not.toContain("sk-proj");
    expect(response.json()).toEqual({
      error: { code: "LLM_ERROR", message: "The analysis failed" },
    });
  });

  it("POST /analyses rejects credentials in the URL", async () => {
    analyze.mockClear();
    const response = await app.inject({
      method: "POST",
      url: "/analyses",
      payload: { url: "https://user:secret@shop.example/p" },
    });
    expect(response.statusCode).toBe(400);
    expect(analyze).not.toHaveBeenCalled();
  });

  it("POST /analyses hides unexpected errors behind a 500", async () => {
    analyze.mockRejectedValueOnce(new TypeError("secret internal detail"));
    const response = await app.inject({
      method: "POST",
      url: "/analyses",
      payload: { url: "https://shop.example/p" },
    });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("secret internal detail");
    expect(response.json()).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Internal server error" },
    });
  });

  it("POST /analyses answers malformed JSON with BAD_REQUEST", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/analyses",
      headers: { "content-type": "application/json" },
      payload: "{not json",
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("BAD_REQUEST");
  });
});

describe("createConfiguredGenerator", () => {
  it.each([
    [{ OPENAI_API_KEY: "key" }, "LLM_MODEL_ANALYST"],
    [{ LLM_MODEL_ANALYST: "model-x" }, "OPENAI_API_KEY"],
  ])("turns missing configuration %j into CONFIG_ERROR naming %s", async (env, variable) => {
    const generate = createConfiguredGenerator(loadConfig(env));
    const call = generate({} as never);
    await expect(call).rejects.toBeInstanceOf(AnalysisError);
    await expect(call).rejects.toMatchObject({ code: "CONFIG_ERROR" });
    await expect(call).rejects.toThrow(variable);
  });
});

describe("loadConfig", () => {
  it("applies defaults", () => {
    const config = loadConfig({});
    expect(config.PORT).toBe(3000);
    expect(config.MAX_CONCURRENT_ANALYSES).toBe(2);
    expect(config.OPENAI_API_KEY).toBeUndefined();
  });

  it("treats an empty variable as missing", () => {
    expect(loadConfig({ OPENAI_API_KEY: "" }).OPENAI_API_KEY).toBeUndefined();
  });

  it("rejects an invalid port", () => {
    expect(() => loadConfig({ PORT: "99999" })).toThrow();
  });
});

describe("modelFor", () => {
  it("returns the configured model for each role", () => {
    const config = loadConfig({
      LLM_MODEL_ANALYST: "strong-model",
      LLM_MODEL_VERIFIER: "verifier-model",
    });
    expect(modelFor(config, "analyst")).toBe("strong-model");
    expect(modelFor(config, "verifier")).toBe("verifier-model");
  });

  it("ignores variables it no longer reads, so an older .env still starts", () => {
    const config = loadConfig({ LLM_PROVIDER: "openai", LLM_MODEL_FAST: "x", NODE_ENV: "dev" });
    expect(config).not.toHaveProperty("LLM_PROVIDER");
    expect(config).not.toHaveProperty("LLM_MODEL_FAST");
    expect(config).not.toHaveProperty("NODE_ENV");
  });

  it("fails naming the missing variable", () => {
    expect(() => modelFor(loadConfig({}), "verifier")).toThrow("LLM_MODEL_VERIFIER");
  });
});

describe("createOpenAiClient", () => {
  it("applies explicit timeout and retry bounds instead of the SDK defaults", () => {
    const client = createOpenAiClient("key", loadConfig({}));
    expect(client.timeout).toBe(120_000);
    expect(client.maxRetries).toBe(1);
  });
});
