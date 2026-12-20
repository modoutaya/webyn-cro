import type { Viewport } from "@webyn-cro/shared";
import type { Page } from "playwright";
import { defineNameHelper } from "./page-model";

/**
 * Measured facts: what code can establish exactly about a rendered page, so that the model
 * interprets them instead of guessing them. Read at each screen size, page scrolled to the top.
 *
 * Rules, checked on the 3 target pages (mobile 375x812 and desktop 1280x720):
 * - Price: the amounts come from the page's JSON-LD Product data (100, 46800, 90), all of them
 *   (one can be wrong: on Le Slip Français, a price in cents). The price on screen is the highest visible text
 *   that holds one of these amounts and at most a currency: the currency follows the visitor's
 *   location ("CFA46,800" on Le Slip Français from Senegal), and "Free shipping on orders over
 *   $100" must not count as Allbirds' price. When the page converts the amount itself
 *   (Allbirds from France: data 95 USD, page "€95,95"), the highest price-only text with a
 *   currency sign or code is taken instead.
 * - Buy button: no markup is common to the 3 sites (Allbirds has no Shopify cart form), so it is
 *   the highest visible button with a purchase label. "Select a size" is Allbirds' buy button
 *   until a size is picked; without it, a recommended product's "ADD TO CART" (4,682 px down)
 *   would be taken. Buy bars fixed to the screen count: on Le Slip Français they make the button
 *   visible without scrolling.
 * - Visible without scrolling: the whole element is inside the first screen.
 */

export type PriceFact = {
  amount: number;
  /** Code from the data ("EUR"), or the sign shown when the page converted the price ("€"). */
  currency: string | null;
  /** A visible text shows the amount. */
  shown: boolean;
  aboveFold: boolean;
};

export type BuyButtonFact = {
  label: string;
  disabled: boolean;
  aboveFold: boolean;
  /** WCAG contrast ratio of its text on its background (e.g. 4.5); null when not measurable. */
  contrast: number | null;
};

export type ViewportFacts = {
  viewport: Viewport;
  /**
   * Visible area in CSS pixels (window.innerWidth/innerHeight). On a phone, a page without
   * <meta name="viewport"> is laid out 980 px wide and zoomed out: the area grows with it.
   */
  screen: { width: number; height: number };
  /** Null when the page gives no price in its JSON-LD data. */
  price: PriceFact | null;
  /** Null when no visible button has a purchase label. */
  buyButton: BuyButtonFact | null;
};

export const MAX_LABEL = 80;

/**
 * Runs inside the browser (serialized by Playwright): it can only use the DOM and its argument,
 * no imports and no outer variables.
 */
function readFacts(maxLabel: number): Omit<ViewportFacts, "viewport"> {
  // Same visibility rule as the PageModel, copied: a function run in the browser cannot import
  // (reasons and measurements in page-model.ts).
  const clippedAway = (element: Element): boolean => {
    const rect = element.getBoundingClientRect();
    for (let node = element; node.parentElement && node.parentElement !== document.body;) {
      if (getComputedStyle(node).position === "fixed") return false;
      node = node.parentElement;
      const style = getComputedStyle(node);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const clip = node.getBoundingClientRect();
      const outside =
        rect.right <= clip.left ||
        rect.left >= clip.right ||
        rect.bottom <= clip.top ||
        rect.top >= clip.bottom;
      if (outside) return true;
    }
    return false;
  };
  const isVisible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return (
      element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      rect.width > 1 &&
      rect.height > 1 &&
      rect.right > 0 &&
      rect.left < window.innerWidth &&
      !clippedAway(element)
    );
  };
  const aboveFold = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= window.innerHeight;
  };
  const topOf = (element: Element) => element.getBoundingClientRect().top;

  // --- Price ---
  type Offer = { price?: unknown; lowPrice?: unknown; priceCurrency?: unknown } | null | undefined;
  type LdItem = {
    "@type"?: unknown;
    "@graph"?: LdItem[];
    offers?: Offer | Offer[];
    hasVariant?: { offers?: Offer | Offer[] }[];
  } | null;
  const offers: Offer[] = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown;
    try {
      data = JSON.parse(script.textContent ?? "");
    } catch {
      continue;
    }
    const items = (Array.isArray(data) ? data : [data]) as LdItem[];
    for (const item of items.flatMap((entry) => entry?.["@graph"] ?? [entry])) {
      if (!item || !/Product/.test([item["@type"]].flat().join(" "))) continue;
      // A ProductGroup (one product, several variants) puts its offers on the variants.
      const variantOffers = (item.hasVariant ?? []).map((variant) => variant.offers);
      offers.push(...[item.offers ?? variantOffers].flat(2));
    }
  }
  // Every amount of the data, with its currency and how often it appears. Not just the first: on
  // Le Slip Français, a script fills the theme's Product offer after scrolling with the price in
  // cents and a wrong currency (6300 "EUR" for 63,00 €), ahead of the variants' true prices.
  const amounts = new Map<number, { currency: string | null; count: number }>();
  for (const offer of offers) {
    const amount = Number(offer?.price ?? offer?.lowPrice);
    if (!(amount > 0)) continue;
    const known = amounts.get(amount);
    const currency = typeof offer?.priceCurrency === "string" ? offer.priceCurrency : null;
    amounts.set(amount, { currency: known?.currency ?? currency, count: (known?.count ?? 0) + 1 });
  }

  /**
   * "46,800" → 46800, "1 299,99" → 1299.99, "1,299.99" → 1299.99, "90" → 90, "9.5" → 9.5.
   * A separator followed by 1 or 2 digits is a decimal point; only 3 digits make a thousands
   * group (seen on Allbirds: the shoe size "9.5" read as 95 matched a $95 price).
   */
  const amountOf = (text: string) => {
    const digits = text.replace(/[\s\u00a0\u202f]/g, "");
    const cents = /^(.*)[.,](\d{1,2})$/.exec(digits);
    const units = (cents ? cents[1] : digits)?.replace(/[.,]/g, "");
    return Number(cents ? `${units}.${cents[2]}` : units);
  };

  // The price on screen: the highest visible text that is only a price (one number and at most a
  // currency: "$", "€", "CFA", "EUR") and shows an amount of the data. In second resort, the
  // highest one showing another amount with a currency sign or code: a page may convert the price
  // to the visitor's currency while its data keeps the original (Allbirds from France: data
  // 95 USD, page "€95,95").
  type Candidate = { element: Element; amount: number; currency: string | null };
  const CURRENCY = /^(?:[$€£¥]|[A-Z]{3,4})$/;
  const higher = (element: Element, than: Candidate | null) =>
    !than || topOf(element) < topOf(than.element);
  let fromData: Candidate | null = null;
  let converted: Candidate | null = null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); amounts.size > 0 && node; node = walker.nextNode()) {
    const text = (node.textContent ?? "").trim();
    const numbers = text.match(/\d[\d\s\u00a0\u202f.,]*\d|\d/g);
    if (numbers?.length !== 1) continue;
    const [number = ""] = numbers;
    const rest = text.replace(number, "").trim();
    const element = node.parentElement;
    if (rest.length > 4 || !element || !isVisible(element)) continue;
    const amount = amountOf(number);
    const data = amounts.get(amount);
    if (data) {
      if (higher(element, fromData)) fromData = { element, amount, currency: data.currency };
    } else if (amount > 0 && CURRENCY.test(rest) && higher(element, converted)) {
      converted = { element, amount, currency: rest };
    }
  }
  const shown = fromData ?? converted;
  // Shown nowhere: the amount the data gives most often.
  const [mostCommon] = [...amounts].sort(([, a], [, b]) => b.count - a.count);
  let price: PriceFact | null = null;
  if (shown) {
    const { element, amount, currency } = shown;
    price = { amount, currency, shown: true, aboveFold: aboveFold(element) };
  } else if (mostCommon) {
    const [amount, { currency }] = mostCommon;
    price = { amount, currency, shown: false, aboveFold: false };
  }

  // --- Buy button ---
  const PURCHASE =
    /add to (cart|bag|basket)|buy now|ajouter|acheter|select a size|(choisi|sélectionne)\w* (une|votre) taille/i;
  const labelOf = (element: Element) =>
    (
      (element as HTMLElement).innerText ||
      (element as HTMLInputElement).value ||
      element.getAttribute("aria-label") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();
  let button: Element | null = null;
  for (const candidate of document.querySelectorAll("button, input[type=submit], [role=button]")) {
    if (!PURCHASE.test(labelOf(candidate)) || !isVisible(candidate)) continue;
    if (!button || topOf(candidate) < topOf(button)) button = candidate;
  }

  return {
    screen: { width: window.innerWidth, height: window.innerHeight },
    price,
    buyButton: button && {
      label: labelOf(button).slice(0, maxLabel),
      disabled: (button as HTMLButtonElement).disabled === true,
      aboveFold: aboveFold(button),
      contrast: contrastOf(button),
    },
  };

  /**
   * WCAG contrast ratio of an element's text on what is behind it: its background, blended with
   * its ancestors' while transparent (white at the end). Null over an image or a gradient, whose
   * color under the text cannot be known.
   */
  function contrastOf(element: Element): number | null {
    // The browser's own parser: computed colors can be rgb(), oklch(), color()…
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    const rgba = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    };
    const over = (top: ReturnType<typeof rgba>, bottom: ReturnType<typeof rgba>) => ({
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    });

    const layers: ReturnType<typeof rgba>[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== "none") return null;
      const layer = rgba(style.backgroundColor);
      if (layer.a > 0) layers.push(layer);
      if (layer.a === 1) break;
    }
    const background = layers.reduceRight((below, layer) => over(layer, below), {
      r: 255,
      g: 255,
      b: 255,
      a: 1,
    });
    const text = over(rgba(getComputedStyle(element).color), background);

    const luminance = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const [R = 0, G = 0, B = 0] = [r, g, b].map((value) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * R + 0.7152 * G + 0.0722 * B;
    };
    const [light, dark] = [luminance(text), luminance(background)].sort((x, y) => y - x);
    return Math.round((((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)) * 100) / 100;
  }
}

/** Reads the facts of a rendered page at its current screen size. Page must be at the top. */
export async function measureFacts(page: Page, viewport: Viewport): Promise<ViewportFacts> {
  await defineNameHelper(page);
  return { viewport, ...(await page.evaluate(readFacts, MAX_LABEL)) };
}
