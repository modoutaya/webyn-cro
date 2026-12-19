import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "./app";
import { loadConfig, modelFor } from "./config";

describe("API", () => {
  const app = buildApp({ LOG_LEVEL: "fatal" });
  afterAll(() => app.close());

  it("GET /health returns ok", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });
});

describe("loadConfig", () => {
  it("applies defaults", () => {
    const config = loadConfig({});
    expect(config.PORT).toBe(3000);
    expect(config.LLM_PROVIDER).toBe("openai");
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
      LLM_MODEL_FAST: "fast-model",
    });
    expect(modelFor(config, "analyst")).toBe("strong-model");
    expect(modelFor(config, "verifier")).toBe("verifier-model");
    expect(modelFor(config, "fast")).toBe("fast-model");
  });

  it("fails naming the missing variable", () => {
    expect(() => modelFor(loadConfig({}), "verifier")).toThrow("LLM_MODEL_VERIFIER");
  });
});
