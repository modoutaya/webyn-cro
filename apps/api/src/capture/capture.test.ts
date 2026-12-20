import dgram from "node:dgram";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capturePage } from "./capture";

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
  it("aborts with TIMEOUT when a page blocks its main thread", async () => {
    // The script starts an infinite loop after load: navigation succeeds, extraction would hang.
    const html = "<p>x</p><script>setTimeout(() => { while (true) {} }, 300)</script>";
    const started = Date.now();
    await expect(
      capturePage(`data:text/html,${encodeURIComponent(html)}`, {
        totalTimeoutMs: 3_000,
        navigationTimeoutMs: 2_000,
        settleTimeoutMs: 1_000,
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
      }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(Date.now() - started).toBeLessThan(8_000);
  }, 15_000);
});

describe.skipIf(!browser)("capturePage egress policy", () => {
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
      const internal = `http://127.0.0.1:${internalPort}`;
      if (request.url === "/redirect") {
        response.writeHead(302, { location: `${internal}/admin` }).end();
      } else if (request.url === "/late-redirect") {
        // Navigates again after load, to a destination the policy blocks.
        response.writeHead(200, { "content-type": "text/html" });
        response.end(
          `<h1>Produit</h1><script>setTimeout(() => (location.href = "${internal}/admin"), 200)</script>`,
        );
      } else if (request.url === "/error-page") {
        // Port 1 is refused by Chromium itself, before the proxy: Chromium shows its error page.
        response.writeHead(200, { "content-type": "text/html" });
        response.end(
          `<h1>Produit</h1><script>setTimeout(() => (location.href = "http://127.0.0.1:1/"), 200)</script>`,
        );
      } else if (request.url === "/with-script") {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(`<h1>Produit</h1><script src="/app.js"></script>`);
      } else if (request.url === "/app.js") {
        request.socket.destroy(); // a failed subresource on the page's own host and port
      } else if (request.url?.startsWith("/webrtc")) {
        const udpPort = new URL(request.url, "http://x").searchParams.get("port");
        response.writeHead(200, { "content-type": "text/html" });
        response.end(
          `<h1>Produit</h1><script>
            const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${udpPort}" }] });
            pc.createDataChannel("d");
            pc.createOffer().then((offer) => pc.setLocalDescription(offer));
          </script>`,
        );
      } else if (request.url === "/fade-in") {
        // Content far below the first screen, invisible until it enters the screen (theme
        // animations): only a capture that scrolls can read it.
        response.writeHead(200, { "content-type": "text/html" });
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
        response.writeHead(403, { "content-type": "text/html" });
        response.end("<title>Just a moment...</title><p>Verify you are human</p>");
      } else {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end(
          `<meta name="viewport" content="width=device-width"><title>Public</title><h1>Produit public</h1>` +
            `<img src="${internal}/pixel"><iframe src="${internal}/frame"></iframe>` +
            `<script>fetch("${internal}/api").catch(() => {})</script>`,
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

  const capture = (path: string, settleTimeoutMs = 1_000) =>
    capturePage(`http://127.0.0.1:${publicPort}${path}`, {
      settleTimeoutMs,
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
      egress: {
        check: (port: number) =>
          port === publicPort
            ? ({ allowed: true } as const)
            : ({ allowed: false, reason: "test: blocked" } as const),
      },
    });

  it("captures the public page while blocking every internal subresource", async () => {
    internalHits = 0;
    const snapshot = await capture("/page");
    // Once per screen size.
    expect(snapshot.blocks.map((block) => [block.viewport, block.text])).toEqual([
      ["mobile", "Produit public"],
      ["desktop", "Produit public"],
    ]);
    // Facts measured on each screen of the production profiles (iPhone 13, Desktop Chrome).
    expect(snapshot.facts.map(({ viewport, screen }) => [viewport, screen])).toEqual([
      ["mobile", { width: 390, height: 664 }],
      ["desktop", { width: 1280, height: 720 }],
    ]);
    expect(internalHits).toBe(0);
  }, 20_000);

  it("refuses a redirect to an internal address with BLOCKED_URL", async () => {
    internalHits = 0;
    await expect(capture("/redirect")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(internalHits).toBe(0);
  }, 20_000);

  it("refuses a requested URL outside the policy with BLOCKED_URL", async () => {
    internalHits = 0;
    await expect(
      capturePage(`http://127.0.0.1:${internalPort}/admin`, {
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
        egress: {
          check: (port: number) =>
            port === publicPort
              ? ({ allowed: true } as const)
              : ({ allowed: false, reason: "test: blocked" } as const),
        },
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

  it("reports an unresolvable host as UNREACHABLE", async () => {
    await expect(
      capturePage("http://shop.invalid/products/a", {
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
        egress: {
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

  it("refuses a later JavaScript redirect to an internal address with BLOCKED_URL", async () => {
    internalHits = 0;
    await expect(capture("/late-redirect")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(internalHits).toBe(0);
  }, 20_000);

  it("never analyses Chromium's own error page", async () => {
    await expect(capture("/error-page")).rejects.toMatchObject({ code: "CAPTURE_FAILED" });
  }, 20_000);

  it("keeps a loaded page when one same-host subresource connection fails", async () => {
    // The server cuts the connection of /app.js: the proxy records a failure on the page's own
    // host and port, but the page itself loaded fine.
    const snapshot = await capture("/with-script");
    expect(snapshot.blocks.map((block) => block.text)).toEqual(["Produit", "Produit"]);
  }, 20_000);

  it("sends no WebRTC UDP packet outside the proxy", async () => {
    const udp = dgram.createSocket("udp4");
    let packets = 0;
    udp.on("message", () => (packets += 1));
    udp.bind(0, "127.0.0.1");
    await once(udp, "listening");
    await capture(`/webrtc?port=${udp.address().port}`, 2_000);
    udp.close();
    expect(packets).toBe(0);
  }, 20_000);

  it("scrolls the page so that content faded in on scroll is captured", async () => {
    const snapshot = await capture("/fade-in");
    expect(snapshot.blocks.map((block) => block.text)).toEqual([
      "Produit",
      "Avis clients",
      "Produit",
      "Avis clients",
    ]);
  }, 20_000);
});
