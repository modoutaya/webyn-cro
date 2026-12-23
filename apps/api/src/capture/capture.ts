import { lookup } from "node:dns/promises";
import { chromium, devices, errors, type Browser } from "playwright";
import { checkDestination, type DestinationCheck } from "../security/address-policy";
import { buildPageModel, extractPage, scrollThroughPage, type PageModel } from "./page-model";

/**
 * Page capture: checks that the requested address is public, renders the page as on a phone,
 * classifies failures, and reduces the rendered page to a PageModel (page-model.ts).
 */

export type PageSnapshot = PageModel & {
  requestedUrl: string;
  finalUrl: string;
  status: number | null;
};

/** Steps of a capture, in order. */
export type CaptureStep = "launch" | "load" | "settle" | "scroll" | "extract";

type CaptureErrorCode =
  "TIMEOUT" | "CAPTURE_FAILED" | "BLOCKED_URL" | "UNREACHABLE" | "BOT_PROTECTED";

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
  /** Called after each step with its duration: lets `capture:check` show where the time goes. */
  onStep?: (step: CaptureStep, durationMs: number) => void;
  /** DNS and policy of the address check. Tests inject a policy for local servers. */
  destination?: {
    resolve?: (host: string) => Promise<string[]>;
    check?: (port: number, addresses: readonly string[]) => DestinationCheck;
  };
};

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

/** Signs of a bot-protection challenge page instead of the product page. */
const BOT_HINTS = [
  /just a moment/i,
  /verify you are human/i,
  /vérifiez que vous (êtes|etes) humain/i,
  /access denied/i,
  /captcha/i,
  /attention required/i,
];

/**
 * Refuses a loaded page that is not the product page: a bot-protection challenge, or an HTTP
 * error. `head` is the start of the page's visible text.
 */
export function checkResponse(status: number | null, title: string, head: string): void {
  const looksLikeChallenge = BOT_HINTS.some((hint) => hint.test(`${title}\n${head}`));
  if (looksLikeChallenge || status === 403 || status === 429) {
    throw new CaptureError("BOT_PROTECTED", `Bot protection suspected (HTTP ${status ?? "?"})`);
  }
  if (status !== null && status >= 400) {
    throw new CaptureError("CAPTURE_FAILED", `Page answered with HTTP ${status}`);
  }
}

/** Names any capture failure. `deadlineReached`: the total time budget closed the browser. */
export function toCaptureError(error: unknown, deadlineReached: boolean): CaptureError {
  if (error instanceof CaptureError) return error;
  if (deadlineReached) {
    return new CaptureError("TIMEOUT", "Capture exceeded its total time budget", { cause: error });
  }
  if (error instanceof errors.TimeoutError) {
    return new CaptureError("TIMEOUT", "Page took too long to load", { cause: error });
  }
  const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
  return new CaptureError("CAPTURE_FAILED", `Could not load page: ${message}`, { cause: error });
}

/**
 * Refuses an address that is not public, or not on a web port, before the browser opens it: the
 * URL comes from an untrusted user (SSRF). Only the requested address is checked, not redirects,
 * nor the page's own requests, nor a second DNS answer to the browser (README, known limits).
 */
async function checkRequestedUrl(
  url: string,
  {
    resolve = async (host: string) =>
      (await lookup(host, { all: true })).map((entry) => entry.address),
    check = checkDestination,
  }: NonNullable<CaptureOptions["destination"]> = {},
): Promise<void> {
  const { protocol, hostname, port } = new URL(url);
  if (protocol !== "http:" && protocol !== "https:") {
    throw new CaptureError("BLOCKED_URL", `Protocol ${protocol} is not allowed`);
  }
  const host = hostname.replace(/^\[(.*)\]$/, "$1"); // IPv6 literal without its brackets
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch (error) {
    throw new CaptureError("UNREACHABLE", `Could not resolve ${host}`, { cause: error });
  }
  const verdict = check(Number(port || (protocol === "https:" ? 443 : 80)), addresses);
  if (!verdict.allowed) throw new CaptureError("BLOCKED_URL", `Address refused: ${verdict.reason}`);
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
  let browser: Browser | undefined;
  let deadlineReached = false;
  const deadline = setTimeout(() => {
    deadlineReached = true;
    void browser?.close();
  }, totalTimeoutMs);
  const timed = async <T>(step: CaptureStep, run: () => Promise<T>): Promise<T> => {
    const started = performance.now();
    const result = await run();
    options.onStep?.(step, Math.round(performance.now() - started));
    return result;
  };
  try {
    await checkRequestedUrl(url, options.destination);
    browser = await timed("launch", () =>
      chromium.launch(executablePath ? { executablePath } : {}),
    );
    if (deadlineReached) {
      throw new CaptureError("TIMEOUT", "Capture exceeded its total time budget");
    }
    const context = await browser.newContext({ ...DEVICE, locale: "fr-FR" });
    const page = await context.newPage();
    const response = await timed("load", () =>
      page.goto(url, { waitUntil: "domcontentloaded", timeout: navigationTimeoutMs }),
    );
    const status = response?.status() ?? null;
    const title = await page.title().catch(() => "");
    const head = await page
      .evaluate(() => document.body?.innerText.slice(0, 2_000) ?? "")
      .catch(() => "");
    checkResponse(status, title, head);

    await timed("settle", () =>
      page.waitForLoadState("networkidle", { timeout: settleTimeoutMs }).catch(() => undefined),
    );
    await timed("scroll", () => scrollThroughPage(page));
    // A failed navigation, even a late one (JavaScript redirect), leaves Chromium's own error
    // page: never analyse it.
    if (page.url().startsWith("chrome-error://")) {
      throw new CaptureError("CAPTURE_FAILED", "The page ended on a browser error page");
    }
    return {
      requestedUrl: url,
      finalUrl: page.url(),
      status,
      ...buildPageModel(await timed("extract", () => extractPage(page))),
    };
  } catch (error) {
    throw toCaptureError(error, deadlineReached);
  } finally {
    clearTimeout(deadline);
    await browser?.close();
  }
}
