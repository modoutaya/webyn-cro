import { chromium, devices, errors, type Browser, type Page } from "playwright";
import {
  startEgressProxy,
  type EgressEvent,
  type EgressProxy,
  type EgressProxyOptions,
  unbracket,
} from "../security/egress-proxy";

/**
 * Minimal page capture (phase 1 walking skeleton).
 *
 * The page is rendered once in a mobile viewport and reduced to a flat list of visible text
 * blocks, each with a stable element ID (e1, e2, …) and the ID of the top-level section it
 * belongs to (s1, s2, …). Phase 2 replaces this with the full PageModel (bounding boxes,
 * measured facts, desktop viewport, hidden text accounting).
 */

export type PageBlock = {
  elementId: string;
  sectionId: string;
  tag: string;
  text: string;
};

export type PageSnapshot = {
  requestedUrl: string;
  finalUrl: string;
  status: number | null;
  title: string;
  blocks: PageBlock[];
  /** True when the page had more blocks than MAX_BLOCKS. */
  truncated: boolean;
};

export type CaptureErrorCode =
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

export type CaptureOptions = {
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

export const MAX_BLOCKS = 400;
export const MAX_BLOCK_TEXT = 300;
export const MAX_TITLE = 200;

/** Reduces a rendered page to its visible text blocks. Exported for tests (page.setContent). */
export async function extractPage(
  page: Page,
): Promise<Pick<PageSnapshot, "title" | "blocks" | "truncated">> {
  // tsx (esbuild with keepNames) rewrites named functions to call a `__name` helper. The function
  // below is serialized and run in the browser, where that helper does not exist: define a no-op.
  // A string is not transformed, so this line is safe whatever the transpiler.
  await page.evaluate("globalThis.__name ??= (fn) => fn");
  const raw = await page.evaluate(
    ({ maxBlocks, maxText, maxTitle }) => {
      const candidates =
        "h1,h2,h3,h4,h5,h6,p,li,button,a,label,summary,dt,dd,th,td,figcaption,blockquote," +
        "[role=button],input[type=submit],input[type=button]";
      const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
      const skippedTags = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG"]);

      const isVisible = (element: Element): boolean => {
        if (skippedTags.has(element.tagName.toUpperCase())) return false;
        if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
          return false;
        }
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      };

      // Unwrap single-child wrappers (common in Shopify themes) to find the real section container.
      // Stop at a text candidate: unwrapping it would leave no section at all.
      let container: Element = document.body;
      for (let depth = 0; depth < 10; depth += 1) {
        const visibleChildren = [...container.children].filter(isVisible);
        const only = visibleChildren.length === 1 ? visibleChildren[0] : undefined;
        if (!only || only.matches(candidates)) break;
        container = only;
      }

      // Top-level sections: the container's visible children, with <main> expanded into its children.
      const roots: Element[] = [];
      for (const child of container.children) {
        if (!isVisible(child)) continue;
        if (child.tagName === "MAIN") roots.push(...[...child.children].filter(isVisible));
        else roots.push(child);
      }

      const blocks: { sectionId: string; tag: string; text: string }[] = [];
      const captured = new Set<Element>();
      let truncated = false;

      roots.forEach((root, index) => {
        const sectionId = `s${index + 1}`;
        const elements = root.matches(candidates)
          ? [root, ...root.querySelectorAll(candidates)]
          : [...root.querySelectorAll(candidates)];
        for (const element of elements) {
          if (blocks.length >= maxBlocks) {
            truncated = true;
            return;
          }
          // A candidate nested in an already captured one, at any depth (e.g. <a> in <p> in <li>),
          // is already part of that block's text.
          let insideCaptured = false;
          for (let parent = element.parentElement; parent; parent = parent.parentElement) {
            if (captured.has(parent)) {
              insideCaptured = true;
              break;
            }
          }
          if (insideCaptured || !isVisible(element)) continue;
          // An <input> button carries its label in `value`, not in its text.
          const text = normalize(
            element instanceof HTMLInputElement
              ? element.value
              : (element as HTMLElement).innerText,
          );
          if (!text) continue;
          captured.add(element);
          blocks.push({
            sectionId,
            tag: element.tagName.toLowerCase(),
            text: text.slice(0, maxText),
          });
        }
      });

      // Normalized and bounded: a page must not inject lines or an oversized title into the prompt.
      return { title: normalize(document.title).slice(0, maxTitle), blocks, truncated };
    },
    { maxBlocks: MAX_BLOCKS, maxText: MAX_BLOCK_TEXT, maxTitle: MAX_TITLE },
  );

  return {
    title: raw.title,
    truncated: raw.truncated,
    blocks: raw.blocks.map((block, index) => ({ elementId: `e${index + 1}`, ...block })),
  };
}

/** Renders a page in a mobile viewport and returns its snapshot. */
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
    const context = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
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
    const egressFailure = classifyEgressFailure(proxy.events, failedNavigations);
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
    // The page may have navigated again while settling (e.g. a JavaScript redirect).
    const lateFailure = classifyEgressFailure(proxy.events, failedNavigations);
    if (lateFailure) throw egressCaptureError(lateFailure);
    // Any other navigation failure leaves Chromium's own error page: never analyse it.
    if (page.url().startsWith("chrome-error://")) {
      throw new CaptureError("CAPTURE_FAILED", "The page ended on a browser error page");
    }
    const extracted = await extractPage(page);
    return { requestedUrl: url, finalUrl: page.url(), status, ...extracted };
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
