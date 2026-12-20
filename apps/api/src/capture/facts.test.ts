import { chromium, type Browser } from "playwright";
import { afterAll, describe, expect, it } from "vitest";
import { measureFacts, type ViewportFacts } from "./facts";

/**
 * Browser-based tests (skipped without Chromium; see capture.test.ts). The fixtures reproduce
 * what the 3 target pages showed on 20/12/2026, simplified.
 */
let browser: Browser | undefined;
try {
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
} catch {
  browser = undefined;
}
afterAll(() => browser?.close());

/** The screen of production mobile captures (Playwright's iPhone 13): 390x664. */
const measure = async (body: string, head = ""): Promise<ViewportFacts> => {
  if (!browser) throw new Error("Browser not available");
  const page = await browser.newPage({ viewport: { width: 390, height: 664 } });
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8">${head}</head>
    <body style="margin:0">${body}</body></html>`);
  const facts = await measureFacts(page, "mobile");
  await page.close();
  return facts;
};

const productLd = (offers: unknown, type = "Product") =>
  `<script type="application/ld+json">${JSON.stringify({ "@type": type, name: "P", ...(offers as object) })}</script>`;
const TALL = `<div style="height:900px"></div>`;

describe.skipIf(!browser)("measureFacts: price", () => {
  it("finds the price of a ProductGroup in the visitor's currency, without its currency code", async () => {
    // Le Slip Français from Senegal: offers on the variants, price shown as "CFA46,800".
    const ld = productLd(
      { hasVariant: [{ offers: { price: "46800", priceCurrency: "XOF" } }] },
      "ProductGroup",
    );
    const facts = await measure(`<h1>Lot de 3 boxers</h1><p><span>CFA46,800</span></p>`, ld);
    expect(facts.price).toEqual({ amount: 46800, currency: "XOF", shown: true, aboveFold: true });
  });

  it("ignores a sentence that merely contains the amount", async () => {
    // Allbirds: "Free ground shipping on orders over $100" above a $100 price lower down.
    const ld = productLd({ offers: { price: 100, priceCurrency: "USD" } });
    const facts = await measure(
      `<p>Free ground shipping on orders over $100</p>${TALL}<span>$100</span>`,
      ld,
    );
    expect(facts.price).toMatchObject({ shown: true, aboveFold: false });
  });

  it("reads French and English number formats", async () => {
    const ld = productLd({ offers: [{ price: "1299.99", priceCurrency: "EUR" }] });
    expect((await measure(`<span>1 299,99 €</span>`, ld)).price?.shown).toBe(true);
    expect((await measure(`<span>EUR 1,299.99</span>`, ld)).price?.shown).toBe(true);
  });

  it("finds the shown price among all the amounts of the data, not the first one", async () => {
    // Le Slip Français after scrolling: the theme's Product offer in cents with a wrong currency,
    // before the variants' true prices.
    const ld =
      productLd({ offers: { price: 6300, priceCurrency: "EUR" } }) +
      productLd(
        {
          hasVariant: [
            { offers: { price: "63.00", priceCurrency: "EUR" } },
            { offers: { price: "63.00", priceCurrency: "EUR" } },
          ],
        },
        "ProductGroup",
      );
    const shown = await measure(`<span>63,00 €</span>`, ld);
    expect(shown.price).toEqual({ amount: 63, currency: "EUR", shown: true, aboveFold: true });
    // Shown nowhere: the amount the data gives most often.
    const hidden = await measure(`<p>Lot de 3 boxers</p>`, ld);
    expect(hidden.price).toMatchObject({ amount: 63, shown: false });
  });

  it("takes a price converted to the visitor's currency when no text shows a data amount", async () => {
    // Allbirds from France: data 95 USD, page "€95,95", the size "9.5" and a cheaper product below.
    const ld = productLd({ offers: { price: 95, priceCurrency: "USD" } });
    const facts = await measure(
      `<p>Free ground shipping on orders over $100</p><span>€95,95</span>
       <button>9.5</button>${TALL}<span>€68,95</span>`,
      ld,
    );
    expect(facts.price).toEqual({ amount: 95.95, currency: "€", shown: true, aboveFold: true });
  });

  it("prefers a data amount to a converted-looking price higher on the page", async () => {
    // A header showing a cart total above the product price.
    const ld = productLd({ offers: { price: 63, priceCurrency: "EUR" } });
    const facts = await measure(`<span>12,00 €</span><span>63,00 €</span>`, ld);
    expect(facts.price).toMatchObject({ amount: 63, currency: "EUR", shown: true });
  });

  it("does not read a shoe size as a price", async () => {
    // Allbirds from France: data price 95, and the size option "9.5" on the page.
    const ld = productLd({ offers: { price: 95, priceCurrency: "USD" } });
    const facts = await measure(`<p>Tree Runner</p><button>9.5</button>`, ld);
    expect(facts.price).toMatchObject({ amount: 95, shown: false });
  });

  it("reports a price given in the data but shown nowhere", async () => {
    const ld = productLd({ offers: { price: 90, priceCurrency: "EUR" } });
    const facts = await measure(`<span style="display:none">90€</span><p>Sac à dos</p>`, ld);
    expect(facts.price).toEqual({ amount: 90, currency: "EUR", shown: false, aboveFold: false });
  });

  it("gives no price without JSON-LD Product data", async () => {
    expect((await measure(`<span>90€</span>`)).price).toBeNull();
  });
});

describe.skipIf(!browser)("measureFacts: buy button", () => {
  it("takes the highest visible purchase button, even disabled", async () => {
    // Allbirds: "Add to Cart" hidden until a size is picked, "Select A Size" disabled below the
    // first screen, a recommended product's "ADD TO CART" further down.
    const facts = await measure(`
      <button style="display:none">Add to Cart - $100</button>
      ${TALL}
      <button disabled>Select A Size</button>
      ${TALL}
      <button>ADD TO CART</button>`);
    expect(facts.buyButton).toMatchObject({
      label: "Select A Size",
      disabled: true,
      aboveFold: false,
    });
  });

  it("counts a buy bar fixed to the bottom of the screen", async () => {
    // Le Slip Français: the main button is below the first screen, a fixed bar shows another one.
    const facts = await measure(`
      ${TALL}
      <form action="/cart/add"><button name="add">Ajouter au panier</button></form>
      <div style="position:fixed;bottom:20px;left:0"><button name="add">Ajouter au panier</button></div>`);
    expect(facts.buyButton).toMatchObject({ label: "Ajouter au panier", aboveFold: true });
  });

  it("counts a fixed buy bar whose parent clips its overflow: a fixed element escapes it", async () => {
    const facts = await measure(`
      <div style="height:40px;overflow:hidden">
        <div style="position:fixed;bottom:0;left:0"><button>Ajouter au panier</button></div>
      </div>`);
    expect(facts.buyButton).toMatchObject({ label: "Ajouter au panier", aboveFold: true });
  });

  it("ignores a button inside a closed panel cut to nothing by its parent", async () => {
    // Cabaïa: a quick-add button of a closed search panel (fixed, height 0, overflow hidden).
    const facts = await measure(`
      <div style="position:fixed;top:0;left:0;width:100%;height:0;overflow:hidden">
        <div style="height:600px"><button>Ajouter —</button></div>
      </div>
      <button>AJOUTER — 90€</button>`);
    expect(facts.buyButton?.label).toBe("AJOUTER — 90€");
  });

  it("ignores buttons that are not about buying", async () => {
    expect(
      (await measure(`<button>Menu</button><button>Voir les avis</button>`)).buyButton,
    ).toBeNull();
  });
});

describe.skipIf(!browser)("measureFacts: contrast of the buy button", () => {
  it("measures text on the button's own background", async () => {
    // Cabaïa: white on blue rgb(0, 0, 200).
    const facts = await measure(
      `<button style="color:#fff;background:rgb(0,0,200)">AJOUTER — 90€</button>`,
    );
    expect(facts.buyButton?.contrast).toBe(11.45);
  });

  it("looks through a transparent button to its parent, and reads oklch colors", async () => {
    // Allbirds: disabled button in oklch; here on a parent's background. In sRGB: text
    // rgb(153, 161, 175) on rgb(229, 231, 235).
    const facts = await measure(`
      <div style="background:oklch(0.928 0.006 264.531)">
        <button style="background:transparent;color:oklch(0.707 0.022 261.325)">Select A Size</button>
      </div>`);
    expect(facts.buyButton?.contrast).toBe(2.1);
  });

  it("blends a semi-transparent background with what is behind it", async () => {
    // Half-transparent white on black gives grey rgb(128, 128, 128): white text on it reads 3.95,
    // below the 4.5 that WCAG asks for normal text. Expected values computed outside the browser.
    const facts = await measure(`
      <div style="background:#000">
        <button style="background:rgba(255,255,255,0.5);color:#fff">Add to cart</button>
      </div>`);
    expect(facts.buyButton?.contrast).toBe(3.95);
  });

  it("gives no contrast over a gradient", async () => {
    const facts = await measure(
      `<button style="color:#fff;background:linear-gradient(#000,#00f)">Ajouter</button>`,
    );
    expect(facts.buyButton).toMatchObject({ label: "Ajouter", contrast: null });
  });
});
