import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, errors, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CaptureError, capturePage, checkResponse, toCaptureError } from "./capture";

/**
 * Browser-based tests. They run wherever Chromium is available (the api Docker image) and are
 * skipped otherwise. CHROMIUM_EXECUTABLE_PATH lets a machine without Playwright's own Chromium
 * point to another Chromium-based browser.
 */
let browser: Browser | undefined;
try {
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
} catch {
  browser = undefined;
}

// Only used to know whether Chromium is available; the captures launch their own browser.
afterAll(() => browser?.close());

describe.skipIf(!browser)("capturePage", () => {
  // Two local servers: "public" (allowed by the test policy) and "internal" (must never be hit).
  let publicServer: http.Server;
  let internalServer: http.Server;
  let publicPort = 0;
  let internalPort = 0;
  let internalHits = 0;

  const listen = async (server: http.Server) => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return (server.address() as AddressInfo).port;
  };

  beforeAll(async () => {
    internalServer = http.createServer((_request, response) => {
      internalHits += 1;
      response.end("<p>INTERNAL SECRET</p>");
    });
    internalPort = await listen(internalServer);
    publicServer = http.createServer((request, response) => {
      response.writeHead(request.url === "/bot" ? 403 : 200, {
        "content-type": "text/html; charset=utf-8",
      });
      if (request.url === "/hang") {
        // An infinite loop after load: navigation succeeds, extraction would hang.
        response.end("<p>x</p><script>setTimeout(() => { while (true) {} }, 300)</script>");
      } else if (request.url === "/error-page") {
        // Port 1 is refused by Chromium itself: Chromium shows its error page.
        response.end(
          `<h1>Produit</h1><script>setTimeout(() => (location.href = "http://127.0.0.1:1/"), 200)</script>`,
        );
      } else if (request.url === "/fade-in") {
        // Content far below the first screen, invisible until it enters the screen (theme
        // animations): only a capture that scrolls can read it.
        response.end(
          `<h1>Produit</h1><div style="height: 3000px"></div>
          <p id="late" style="opacity: 0; transition: opacity 0.1s">Avis clients</p>
          <script>
            new IntersectionObserver((entries) => {
              if (entries[0].isIntersecting) entries[0].target.style.opacity = "1";
            }).observe(document.getElementById("late"));
          </script>`,
        );
      } else if (request.url === "/bot") {
        response.end("<title>Just a moment...</title><p>Verify you are human</p>");
      } else {
        response.end(
          `<meta name="viewport" content="width=device-width"><title>Public</title><h1>Produit public</h1>`,
        );
      }
    });
    publicPort = await listen(publicServer);
  });

  afterAll(async () => {
    publicServer.close();
    internalServer.close();
    await Promise.all([once(publicServer, "close"), once(internalServer, "close")]);
  });

  /** Test policy: only the public server's port is allowed. */
  const destination = {
    check: (port: number) =>
      port === publicPort
        ? ({ allowed: true } as const)
        : ({ allowed: false, reason: "test: blocked" } as const),
  };
  const capture = (path: string, options: Parameters<typeof capturePage>[1] = {}) =>
    capturePage(`http://127.0.0.1:${publicPort}${path}`, {
      settleTimeoutMs: 1_000,
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
      destination,
      ...options,
    });

  it("captures the page as on a phone", async () => {
    const snapshot = await capture("/page");
    expect(snapshot.blocks.map((block) => block.text)).toEqual(["Produit public"]);
    // Read on the screen of the production profile (iPhone 13).
    expect(snapshot.screen).toEqual({ width: 390, height: 664 });
  }, 20_000);

  it("reports the duration of each step, in order", async () => {
    const steps: [string, number][] = [];
    await capture("/page", { onStep: (step, durationMs) => steps.push([step, durationMs]) });
    expect(steps.map(([step]) => step)).toEqual(["launch", "load", "settle", "scroll", "extract"]);
    expect(steps.every(([, durationMs]) => Number.isInteger(durationMs) && durationMs >= 0)).toBe(
      true,
    );
  }, 20_000);

  it("refuses a requested address outside the policy with BLOCKED_URL", async () => {
    internalHits = 0;
    await expect(
      capturePage(`http://127.0.0.1:${internalPort}/admin`, {
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
        destination,
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(internalHits).toBe(0);
  }, 20_000);

  it("blocks loopback with the production policy (no test override)", async () => {
    internalHits = 0;
    await expect(
      capturePage(`http://127.0.0.1:${internalPort}/admin`, {
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(internalHits).toBe(0);
  }, 20_000);

  it("checks the resolved addresses, not the host name", async () => {
    await expect(
      capturePage("http://shop.example/products/a", {
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
        destination: { resolve: async () => ["93.184.215.14", "10.0.0.5"] },
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_URL" });
  }, 20_000);

  it("checks the default port of http and https URLs, as real product URLs have none", async () => {
    const ports: number[] = [];
    const recordingDestination = {
      resolve: async () => ["93.184.215.14"],
      check: (port: number) => {
        ports.push(port);
        return { allowed: false, reason: "test: stop here" } as const;
      },
    };
    for (const url of ["http://shop.example/p", "https://shop.example/p"]) {
      await expect(capturePage(url, { destination: recordingDestination })).rejects.toMatchObject({
        code: "BLOCKED_URL",
      });
    }
    expect(ports).toEqual([80, 443]);
  });

  it("refuses a protocol other than http and https", async () => {
    await expect(
      capturePage("data:text/html,<p>x</p>", {
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_URL" });
  }, 20_000);

  it("reports an unresolvable host as UNREACHABLE", async () => {
    await expect(
      capturePage("http://shop.invalid/products/a", {
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
        destination: {
          resolve: async () => {
            throw new Error("getaddrinfo ENOTFOUND shop.invalid");
          },
        },
      }),
    ).rejects.toMatchObject({ code: "UNREACHABLE" });
  }, 20_000);

  it("detects a bot-protection challenge as BOT_PROTECTED", async () => {
    await expect(capture("/bot")).rejects.toMatchObject({ code: "BOT_PROTECTED" });
  }, 20_000);

  it("never analyses Chromium's own error page", async () => {
    await expect(capture("/error-page")).rejects.toMatchObject({ code: "CAPTURE_FAILED" });
  }, 20_000);

  it("aborts with TIMEOUT when a page blocks its main thread", async () => {
    const started = Date.now();
    await expect(
      capture("/hang", { totalTimeoutMs: 3_000, navigationTimeoutMs: 2_000 }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(Date.now() - started).toBeLessThan(8_000);
  }, 15_000);

  it("scrolls the page so that content faded in on scroll is captured", async () => {
    const snapshot = await capture("/fade-in");
    expect(snapshot.blocks.map((block) => block.text)).toEqual(["Produit", "Avis clients"]);
  }, 20_000);
});

describe("checkResponse", () => {
  const codeOf = (status: number | null, title: string, head = "") => {
    try {
      checkResponse(status, title, head);
      return "accepted";
    } catch (error) {
      return error instanceof CaptureError ? error.code : "other error";
    }
  };

  it("accepts a product page", () => {
    expect(codeOf(200, "Boxer coton bio", "Ajouter au panier")).toBe("accepted");
    expect(codeOf(null, "Boxer coton bio")).toBe("accepted");
  });

  it("detects a challenge page from its title or text, even with HTTP 200", () => {
    expect(codeOf(200, "Attention Required! | Cloudflare")).toBe("BOT_PROTECTED");
    expect(codeOf(200, "", "Vérifiez que vous êtes humain")).toBe("BOT_PROTECTED");
  });

  it("treats 403 and 429 as bot protection", () => {
    expect(codeOf(403, "Boxer")).toBe("BOT_PROTECTED");
    expect(codeOf(429, "Boxer")).toBe("BOT_PROTECTED");
  });

  it("refuses other HTTP errors with CAPTURE_FAILED", () => {
    expect(codeOf(404, "Page introuvable")).toBe("CAPTURE_FAILED");
    expect(codeOf(500, "Erreur")).toBe("CAPTURE_FAILED");
  });
});

describe("toCaptureError", () => {
  it("keeps an error the capture already named", () => {
    const named = new CaptureError("BLOCKED_URL", "Address refused");
    expect(toCaptureError(named, true)).toBe(named);
  });

  it("reports any failure after the total deadline as TIMEOUT", () => {
    const error = toCaptureError(
      new Error("Target page, context or browser has been closed"),
      true,
    );
    expect(error.code).toBe("TIMEOUT");
    expect(error.message).toBe("Capture exceeded its total time budget");
  });

  it("reports a Playwright timeout as TIMEOUT", () => {
    const error = toCaptureError(new errors.TimeoutError("page.goto: Timeout 30000ms"), false);
    expect(error.code).toBe("TIMEOUT");
    expect(error.message).toBe("Page took too long to load");
  });

  it("reports anything else as CAPTURE_FAILED, with the first line of its message", () => {
    const cause = new Error("net::ERR_NAME_NOT_RESOLVED\nCall log: ...");
    const error = toCaptureError(cause, false);
    expect(error.code).toBe("CAPTURE_FAILED");
    expect(error.message).toBe("Could not load page: net::ERR_NAME_NOT_RESOLVED");
    expect(error.cause).toBe(cause);
  });
});
