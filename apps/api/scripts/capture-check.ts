/**
 * Checks that a product page can be captured in a headless browser (phase 0).
 *
 * Usage (in Docker):
 *   docker compose run --rm api pnpm capture:check <url> [<url> ...]
 *
 * For each URL: HTTP status, final URL, title, visible text length,
 * presence of a JSON-LD Product, presence of an add-to-cart button,
 * and bot-protection hints.
 *
 * Local diagnostic tool only: the SSRF guard (phase 2) is not in place yet,
 * so never expose this script behind the API.
 */
import { chromium, devices, type Browser, type Page } from "playwright";

type CheckResult = {
  url: string;
  ok: boolean;
  status?: number | undefined;
  finalUrl?: string;
  title?: string;
  visibleTextLength?: number;
  hasProductJsonLd?: boolean;
  addToCartButton?: string | null;
  botProtectionHints?: string[];
  durationMs: number;
  error?: string;
};

// A bare "Ajouter" is common (e.g. Le Slip Français, Cabaïa): accept it at the start of the label.
// French and English keywords are intentional: target pages are in both languages.
const ADD_TO_CART =
  /^\s*ajouter\b|ajouter au panier|add to (cart|bag|basket)|acheter|buy now|commander/i;
const BOT_HINTS = [
  /just a moment/i,
  /verify you are human/i,
  /vérifiez que vous (êtes|etes) humain/i,
  /access denied/i,
  /captcha/i,
];

async function analyse(page: Page) {
  return page.evaluate(
    ({ addToCartSource }) => {
      const addToCart = new RegExp(addToCartSource, "i");
      const hasProductJsonLd = [
        ...document.querySelectorAll('script[type="application/ld+json"]'),
      ].some((node) => /"@type"\s*:\s*\[?\s*"Product"/.test(node.textContent ?? ""));
      const button = [...document.querySelectorAll("button, input[type=submit], a")].find(
        (element) => {
          const label = (element.textContent || (element as HTMLInputElement).value || "").trim();
          const box = element.getBoundingClientRect();
          return addToCart.test(label) && box.width > 0 && box.height > 0;
        },
      );
      // First line only: some themes put tracking JSON inside the button.
      const label = button
        ? ((button.textContent || (button as HTMLInputElement).value || "").trim().split("\n")[0] ??
          "")
        : null;
      return {
        visibleText: document.body?.innerText ?? "",
        hasProductJsonLd,
        addToCartButton: label ? label.slice(0, 60) : null,
      };
    },
    { addToCartSource: ADD_TO_CART.source },
  );
}

async function check(url: string): Promise<CheckResult> {
  const started = Date.now();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    // Let the page's JavaScript finish rendering, without blocking on a network that never goes idle.
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);

    const { visibleText, hasProductJsonLd, addToCartButton } = await analyse(page);
    const title = await page.title();
    const botProtectionHints = BOT_HINTS.filter((pattern) =>
      pattern.test(`${title}\n${visibleText.slice(0, 2_000)}`),
    ).map((pattern) => pattern.source);
    const status = response?.status();

    return {
      url,
      ok: status !== undefined && status < 400 && botProtectionHints.length === 0,
      status,
      finalUrl: page.url(),
      title,
      visibleTextLength: visibleText.length,
      hasProductJsonLd,
      addToCartButton,
      botProtectionHints,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    return {
      url,
      ok: false,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await browser?.close();
  }
}

const urls = process.argv.slice(2);
if (urls.length === 0) {
  console.error("Usage: pnpm capture:check <url> [<url> ...]");
  process.exit(1);
}

const results: CheckResult[] = [];
for (const url of urls) {
  const result = await check(url);
  results.push(result);
  console.log(JSON.stringify(result, null, 2));
}

const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} page(s) captured without blocking.`);
process.exit(failed === 0 ? 0 : 2);
