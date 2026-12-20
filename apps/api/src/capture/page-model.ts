import type { Page } from "playwright";

/**
 * PageModel: what the analysis reads instead of the raw DOM.
 *
 * Built from the rendered page, in three steps (all run inside the browser):
 *   1. Blocks: every visible text belongs to the nearest ancestor that the browser displays as a
 *      block (not an inline piece of a line). Driven by the real layout, not by a list of tag
 *      names: tested on the 3 target pages, a tag list missed 9-12% of the visible text,
 *      including every price (prices sit in <span>/<div>).
 *   2. Sections: the page's top-level parts, found by opening <main>, any wrapper that contains
 *      it, and a lone wrapper around everything. On Shopify these are the theme sections the
 *      merchant can reorder.
 *   3. Names: a section is named by its first visible heading, else by its first block (visual
 *      titles are often styled paragraphs, not <h2>), and "En-tête" / "Pied de page" for the
 *      site header and footer.
 * Each block keeps its role and its box on the page, so that elements laid out on the same row
 * (the options of a selector) can be recognized as such.
 */

export type ElementRole = "heading" | "button" | "link" | "option" | "text";

/** Position and size on the page, in CSS pixels, from the top-left corner of the page. */
export type Box = { x: number; y: number; width: number; height: number };

export type PageBlock = {
  elementId: string;
  sectionId: string;
  role: ElementRole;
  text: string;
  box: Box;
};

export type PageSection = {
  sectionId: string;
  /** Merchant-facing name, e.g. "Avis clients"; text from the page (untrusted). */
  name: string;
  box: Box;
};

export type PageModel = {
  title: string;
  sections: PageSection[];
  blocks: PageBlock[];
  /** True when the page had more blocks than MAX_BLOCKS. */
  truncated: boolean;
};

export const MAX_BLOCKS = 400;
export const MAX_BLOCK_TEXT = 300;
export const MAX_TITLE = 200;
export const MAX_SECTION_NAME = 80;

type Limits = { maxBlocks: number; maxText: number; maxTitle: number; maxName: number };
type RawBlock = { section: number; role: ElementRole; text: string; box: Box };
type RawPage = {
  title: string;
  sections: { name: string; box: Box }[];
  blocks: RawBlock[];
  truncated: boolean;
};

/**
 * Runs inside the browser (serialized by Playwright): it can only use the DOM and its argument,
 * no imports and no outer variables.
 */
function readRenderedPage({ maxBlocks, maxText, maxTitle, maxName }: Limits): RawPage {
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

  const visibility = new Map<Element, boolean>();
  const isVisible = (element: Element): boolean => {
    let visible = visibility.get(element);
    if (visible === undefined) {
      const rect = element.getBoundingClientRect();
      visible =
        element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        // More than 1px: screen-reader-only text is 1x1. On screen horizontally: closed drawers
        // are translated out of the viewport.
        rect.width > 1 &&
        rect.height > 1 &&
        rect.right > 0 &&
        rect.left < window.innerWidth;
      visibility.set(element, visible);
    }
    return visible;
  };

  const toBox = (element: Element): Box => {
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.left + window.scrollX),
      y: Math.round(rect.top + window.scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  };

  // 1. The text of each block, in reading order (one walk over the page) ---------------------
  const BUTTON = "button,[role=button],input[type=submit],input[type=button],summary";
  const CONTROL = "a[href],button,[role=button],input[type=submit],input[type=button]";

  /** Nearest ancestor displayed as a block. A button is one block, whatever its inner layout. */
  const blockOf = (element: Element): Element => {
    const button = element.closest(BUTTON);
    if (button) return button;
    for (let current: Element | null = element; current; current = current.parentElement) {
      const display = getComputedStyle(current).display;
      if (current === document.body || (display !== "inline" && display !== "contents")) {
        return current;
      }
    }
    return document.body;
  };

  const hasVisibleText = (element: Element): boolean => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (parent && isVisible(parent) && normalize(node.textContent ?? "")) return true;
    }
    return false;
  };

  /** Label of a control without visible text: an icon, a color swatch, an <input> button. */
  const labelOf = (control: Element): string =>
    normalize(
      (control instanceof HTMLInputElement ? control.value : "") ||
        control.getAttribute("aria-label") ||
        control.getAttribute("title") ||
        control.querySelector("img[alt]")?.getAttribute("alt") ||
        control.textContent || // screen-reader-only text
        "",
    );

  // Raw text keeps the page's own spaces ("code" + "." stays "code."). A space is added when
  // another block came in between two pieces of the same block ("Before<div>Middle</div>After").
  // Known limit: two links written without a space and separated by CSS margins only read as
  // one word ("Shop MenShop Women").
  const textOf = new Map<Element, string>(); // insertion order = reading order
  let previousBlock: Element | null = null;
  const append = (block: Element, text: string) => {
    const current = textOf.get(block);
    const separator = current !== undefined && block !== previousBlock ? " " : "";
    textOf.set(block, (current ?? "") + separator + text);
    previousBlock = block;
  };

  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    {
      acceptNode: (node) =>
        node instanceof Element && node.matches("script,style,noscript,template,svg")
          ? NodeFilter.FILTER_REJECT // the whole subtree
          : NodeFilter.FILTER_ACCEPT,
    },
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (node instanceof Text) {
      if (parent && isVisible(parent) && normalize(node.data)) append(blockOf(parent), node.data);
    } else if (node instanceof HTMLBRElement) {
      // Raw text has no space for a line break ("TOP<br>VENTES").
      const block = parent && isVisible(parent) ? blockOf(parent) : null;
      if (block && textOf.has(block)) append(block, " ");
    } else if (node instanceof Element && node.matches(CONTROL)) {
      if (isVisible(node) && !hasVisibleText(node)) {
        const label = labelOf(node);
        if (label) append(node, label);
      }
    }
  }

  // 2. Sections: the top-level parts of the page ---------------------------------------------
  // Open <main> and anything that wraps it, and a lone wrapper around everything (common in
  // JavaScript apps); every other visible child is a section.
  const roots: Element[] = [];
  const collect = (parent: Element) => {
    const children = [...parent.children].filter(isVisible);
    for (const child of children) {
      const isLoneWrapper =
        children.length === 1 && [...child.children].filter(isVisible).length > 1;
      const holdsMain =
        child.matches("main,[role=main]") || child.querySelector("main,[role=main]");
      if (isLoneWrapper || holdsMain) collect(child);
      else roots.push(child);
    }
  };
  collect(document.body);
  const sectionOf = (element: Element) =>
    roots.findIndex((root) => root.contains(element) || element.contains(root));

  // 3. Assemble --------------------------------------------------------------------------------
  const entries = [...textOf]
    .map(([element, text]) => ({ element, text: normalize(text), section: sectionOf(element) }))
    .filter((entry) => entry.section >= 0);
  const kept = entries.slice(0, maxBlocks);

  /** "En-tête" / "Pied de page" when the section is, or directly wraps, the site header/footer. */
  const landmarkName = (root: Element): string | null => {
    let current: Element | undefined = root;
    for (let depth = 0; depth < 4 && current; depth += 1) {
      if (current.matches("header,[role=banner]")) return "En-tête";
      if (current.matches("footer,[role=contentinfo]")) return "Pied de page";
      const children: Element[] = [...current.children].filter(isVisible);
      current = children.length === 1 ? children[0] : undefined;
    }
    return null;
  };
  // A name reuses a block text, so the name and its block always read the same.
  const sections = roots.map((root, index) => {
    const inSection = kept.filter((entry) => entry.section === index);
    const heading = inSection.find((entry) => entry.element.closest("h1,h2,h3"));
    const name = landmarkName(root) ?? (heading ?? inSection[0])?.text ?? "";
    return { name: name.slice(0, maxName), box: toBox(root) };
  });

  const roleOf = (element: Element): ElementRole => {
    if (element.closest(BUTTON)) return "button";
    if (element.closest("h1,h2,h3,h4,h5,h6,[role=heading]")) return "heading";
    if (element.closest("label,[role=radio],[role=option],select")) return "option";
    if (element.closest("a[href]")) return "link";
    return "text";
  };
  const blocks = kept.map(({ element, text, section }) => ({
    section,
    role: roleOf(element),
    text: text.slice(0, maxText),
    box: toBox(element),
  }));

  // Normalized and bounded: a page must not inject lines or an oversized title into the prompt.
  return {
    title: normalize(document.title).slice(0, maxTitle),
    sections,
    blocks,
    truncated: entries.length > maxBlocks,
  };
}

/**
 * tsx (esbuild with keepNames) rewrites named functions to call a `__name` helper. Functions
 * serialized and run in the browser then fail, as the helper does not exist there: define a no-op.
 * A string is not transformed, so this line is safe whatever the transpiler.
 */
const defineNameHelper = (page: Page) => page.evaluate("globalThis.__name ??= (fn) => fn");

export const SCROLL_MAX_STEPS = 40;

/**
 * Scrolls down one screen at a time, then back to the top. Many themes fade content in when it
 * enters the screen (opacity 0 until then) or load it lazily: tested on Allbirds, 4 of 10
 * sections were invisible to a capture that does not scroll. Bounded for endless pages.
 */
export async function scrollThroughPage(page: Page, pauseMs = 150): Promise<void> {
  await defineNameHelper(page);
  await page.evaluate(
    async ({ maxSteps, pause }) => {
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      for (let step = 0; step < maxSteps; step += 1) {
        const bottom = window.scrollY + window.innerHeight;
        if (bottom >= document.documentElement.scrollHeight - 2) break;
        window.scrollBy(0, window.innerHeight);
        await wait(pause);
      }
      window.scrollTo(0, 0);
      await wait(pause * 4); // let fade-in transitions finish
    },
    { maxSteps: SCROLL_MAX_STEPS, pause: pauseMs },
  );
}

/** Reduces a rendered page to its PageModel. Exported for tests (page.setContent). */
export async function extractPage(page: Page): Promise<PageModel> {
  await defineNameHelper(page);
  const raw = await page.evaluate(readRenderedPage, {
    maxBlocks: MAX_BLOCKS,
    maxText: MAX_BLOCK_TEXT,
    maxTitle: MAX_TITLE,
    maxName: MAX_SECTION_NAME,
  });

  // Keep only sections that hold at least one block, numbered s1… in page order.
  const sections: PageSection[] = [];
  const sectionIds = new Map<number, string>();
  const blocks: PageBlock[] = raw.blocks.map((block, index) => {
    let sectionId = sectionIds.get(block.section);
    if (!sectionId) {
      sectionId = `s${sectionIds.size + 1}`;
      sectionIds.set(block.section, sectionId);
      const { name, box } = raw.sections[block.section] as RawPage["sections"][number];
      sections.push({ sectionId, name, box });
    }
    return {
      elementId: `e${index + 1}`,
      sectionId,
      role: block.role,
      text: block.text,
      box: block.box,
    };
  });

  return { title: raw.title, sections, blocks, truncated: raw.truncated };
}
