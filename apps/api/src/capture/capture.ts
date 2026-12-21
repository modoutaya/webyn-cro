import { chromium, devices, errors, type Browser } from "playwright";
import {
  startEgressProxy,
  type EgressEvent,
  type EgressProxy,
  type EgressProxyOptions,
  unbracket,
} from "../security/egress-proxy";
import { measureFacts, type PageFacts } from "./facts";
import { buildPageModel, extractPage, scrollThroughPage, type PageModel } from "./page-model";

/**
 * Page capture: renders the page as on a phone, behind the egress proxy, classifies failures, and
 * reduces the rendered page to a PageModel (page-model.ts) and measured facts (facts.ts).
 */

export type PageSnapshot = PageModel & {
  requestedUrl: string;
  finalUrl: string;
  status: number | null;
  facts: PageFacts;
};

type CaptureErrorCode =
  "TIMEOUT" | "CAPTURE_FAILED" | "BLOCKED_URL" | "UNREACHABLE" | "BOT_PROTECTED";

export class CaptureError extends Error {
  constructor(
    readonly code: CaptureErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "CaptureError";
  }
}

type CaptureOptions = {
  /**
   * Hard deadline for the whole capture (launch, navigation, rendering, extraction). When it
   * fires, the browser is closed, which aborts any pending step: a hostile page that blocks its
   * main thread cannot hang the request or leak a Chromium process.
   */
  totalTimeoutMs?: number;
  navigationTimeoutMs?: number;
  /** Extra time given to the page's JavaScript to settle; never blocks beyond this. */
  settleTimeoutMs?: number;
  /** Test-only override of the Chromium binary. */
  executablePath?: string | undefined;
  /** Destination policy and DNS of the egress proxy. Tests inject a policy for local servers. */
  egress?: EgressProxyOptions;
};

/**
 * All traffic goes through the egress proxy. Chromium bypasses proxies for loopback addresses
 * by default: `<-loopback>` removes that exception. WebRTC could otherwise send UDP outside the
 * proxy.
 */
const BROWSER_ARGS = [
  "--proxy-bypass-list=<-loopback>",
  // Two spellings of the same WebRTC setting (tested): chrome-headless-shell, Playwright's default,
  // honors only the first one; the full Chromium binary honors only the second one.
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
];

/** Signs of a bot-protection challenge page instead of the product page. */
const BOT_HINTS = [
  /just a moment/i,
  /verify you are human/i,
  /vérifiez que vous (êtes|etes) humain/i,
  /access denied/i,
  /captcha/i,
  /attention required/i,
];

/** "host:port" key of a URL, with the default port made explicit and IPv6 brackets removed. */
export function destinationKey(url: string): string {
  const parsed = new URL(url);
  const host = unbracket(parsed.hostname);
  const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  return `${host}:${port}`;
}

/**
 * Error code for a failed navigation, based on what the egress proxy saw. Only destinations of
 * main-frame navigations that FAILED count (host AND port): a failed subresource, even on the same
 * host, does not fail a page that loaded.
 */
export function classifyEgressFailure(
  events: readonly EgressEvent[],
  failedNavigations: ReadonlySet<string>,
): "BLOCKED_URL" | "UNREACHABLE" | null {
  const relevant = events.filter((event) => failedNavigations.has(`${event.host}:${event.port}`));
  if (relevant.some((event) => event.outcome === "blocked")) return "BLOCKED_URL";
  if (relevant.some((event) => event.outcome === "unresolved" || event.outcome === "failed")) {
    return "UNREACHABLE";
  }
  return null;
}

/**
 * Browser profile: a phone (screen size, user agent, touch), since most shoppers browse on one.
 * Desktop-only problems are out of scope.
 */
export const DEVICE = devices["iPhone 13"];

/** Renders a page and returns its snapshot. */
export async function capturePage(
  url: string,
  options: CaptureOptions = {},
): Promise<PageSnapshot> {
  const {
    totalTimeoutMs = 45_000,
    navigationTimeoutMs = 30_000,
    settleTimeoutMs = 10_000,
    executablePath,
  } = options;
  let proxy: EgressProxy | undefined;
  let browser: Browser | undefined;
  let deadlineReached = false;
  const deadline = setTimeout(() => {
    deadlineReached = true;
    void browser?.close();
  }, totalTimeoutMs);
  // Destinations of main-frame navigations that failed: the requested URL, a redirect hop, or a
  // later JavaScript redirect.
  const failedNavigations = new Set<string>();

  try {
    proxy = await startEgressProxy(options.egress);
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      proxy: { server: proxy.url },
      args: BROWSER_ARGS,
    });
    if (deadlineReached) {
      throw new CaptureError("TIMEOUT", "Capture exceeded its total time budget");
    }
    const { events } = proxy;

    const context = await browser.newContext({ ...DEVICE, locale: "fr-FR" });
    const page = await context.newPage();
    page.on("requestfailed", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        failedNavigations.add(destinationKey(request.url()));
      }
    });

    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: navigationTimeoutMs,
    });
    const egressFailure = classifyEgressFailure(events, failedNavigations);
    if (egressFailure) throw egressCaptureError(egressFailure);

    const status = response?.status() ?? null;
    const title = await page.title().catch(() => "");
    const head = await page
      .evaluate(() => document.body?.innerText.slice(0, 2_000) ?? "")
      .catch(() => "");
    const looksLikeChallenge = BOT_HINTS.some((hint) => hint.test(`${title}\n${head}`));
    if (looksLikeChallenge || status === 403 || status === 429) {
      throw new CaptureError("BOT_PROTECTED", `Bot protection suspected (HTTP ${status ?? "?"})`);
    }
    if (status !== null && status >= 400) {
      throw new CaptureError("CAPTURE_FAILED", `Page answered with HTTP ${status}`);
    }

    await page.waitForLoadState("networkidle", { timeout: settleTimeoutMs }).catch(() => undefined);
    await scrollThroughPage(page);
    // The page may have navigated again while settling (e.g. a JavaScript redirect).
    const lateFailure = classifyEgressFailure(events, failedNavigations);
    if (lateFailure) throw egressCaptureError(lateFailure);
    // Any other navigation failure leaves Chromium's own error page: never analyse it.
    if (page.url().startsWith("chrome-error://")) {
      throw new CaptureError("CAPTURE_FAILED", "The page ended on a browser error page");
    }
    return {
      requestedUrl: url,
      finalUrl: page.url(),
      status,
      ...buildPageModel(await extractPage(page)),
      facts: await measureFacts(page),
    };
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    if (deadlineReached) {
      throw new CaptureError("TIMEOUT", "Capture exceeded its total time budget", { cause: error });
    }
    // A navigation refused by the proxy surfaces as a generic network error in Chromium.
    const egressFailure = proxy ? classifyEgressFailure(proxy.events, failedNavigations) : null;
    if (egressFailure) throw egressCaptureError(egressFailure, error);
    if (error instanceof errors.TimeoutError) {
      throw new CaptureError("TIMEOUT", "Page took too long to load", { cause: error });
    }
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw new CaptureError("CAPTURE_FAILED", `Could not load page: ${message}`, { cause: error });
  } finally {
    clearTimeout(deadline);
    await browser?.close();
    await proxy?.close();
  }
}

function egressCaptureError(code: "BLOCKED_URL" | "UNREACHABLE", cause?: unknown): CaptureError {
  return code === "BLOCKED_URL"
    ? new CaptureError("BLOCKED_URL", "Destination refused by the egress policy", { cause })
    : new CaptureError("UNREACHABLE", "Destination could not be resolved or reached", { cause });
}
