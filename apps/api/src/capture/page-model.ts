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
  /** Fully visible on the first screen, page at the top. */
  firstScreen?: true;
  /** A button that cannot be clicked yet, e.g. "Select a size". */
  disabled?: true;
};

export type PageSection = {
  sectionId: string;
  /** Merchant-facing name, e.g. "Avis clients"; text from the page (untrusted). */
  name: string;
  box: Box;
};

/** The page as read on a phone: blocks e1…, in sections s1…, in page order. */
export type PageModel = {
  title: string;
  /** The phone screen the page was read on, in CSS pixels. */
  screen: { width: number; height: number };
  sections: PageSection[];
  blocks: PageBlock[];
  /** True when the page had more blocks than MAX_BLOCKS. */
  truncated: boolean;
};

export const MAX_BLOCKS = 400;
const MAX_BLOCK_TEXT = 300;
export const MAX_TITLE = 200;
const MAX_SECTION_NAME = 80;

type Limits = { maxBlocks: number; maxText: number; maxTitle: number; maxName: number };
type RawBlock = { section: number; role: ElementRole; text: string; box: Box; disabled?: true };
/** The page as read in the browser, before IDs are given. */
export type RawPage = {
  title: string;
  screen: { width: number; height: number };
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

  /**
   * True when an ancestor that clips what overflows it (overflow not "visible") leaves nothing of
   * the element. Measured on the 3 target pages, it removes only texts nobody can see: a closed
   * search panel of height 0 (Cabaïa), the end of a description folded to 130 px (Le Slip
   * Français), carousel slides out of their frame. Stops at <body>: its overflow applies to the
   * window, not to itself (without this, 75 footer texts of Le Slip Français were dropped), and
   * at a fixed element, which its ancestors no longer clip.
   */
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
        rect.left < window.innerWidth &&
        !clippedAway(element);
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
  const OPTION = "label,[role=radio],[role=option]";
  const CONTROL = "a[href],button,[role=button],input[type=submit],input[type=button]";
  /** Never text a shopper reads: code, styles, templates, drawings. */
  const NOT_TEXT = "script,style,noscript,template,svg";
  const isInlineLevel = (element: Element) =>
    getComputedStyle(element).display.startsWith("inline");

  /**
   * The block a text belongs to: the nearest ancestor that takes its own place on the page.
   * - A button or a selector option is one block, whatever its inner layout.
   * - Inline-level boxes (inline, inline-block, inline-flex…) are pieces of a line, except a link
   *   styled as a box (a color pill).
   * - A block inside an inline-level box is also a piece of that line: animated titles wrap each
   *   word in such a box ("Top" "ventes" "de" "la" "semaine" on Le Slip Français).
   */
  const blockOf = (element: Element): Element => {
    const control = element.closest(`${BUTTON},${OPTION}`);
    if (control) return control;
    for (let current: Element | null = element; current; current = current.parentElement) {
      if (current === document.body) return current;
      const display = getComputedStyle(current).display;
      if (display === "contents") continue;
      if (isInlineLevel(current)) {
        if (display !== "inline" && current.matches("a[href]")) return current;
        continue;
      }
      const parent = current.parentElement;
      if (!parent || !isInlineLevel(parent)) return current;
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

  /** Raw text of an element, without code or styles (unlike textContent). */
  const textWithoutCode = (element: Element): string => {
    let text = "";
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.parentElement?.closest(NOT_TEXT)) text += node.textContent ?? "";
    }
    return text;
  };

  /**
   * Label of a control without visible text: an icon, a color swatch, an <input> button. The
   * first readable candidate wins; an address is not a label (seen: an image encoded as
   * "data:image/svg+xml;base64,…"), nor are styles (seen on Cabaïa: a question button still
   * loading held only a <style> and an empty placeholder).
   */
  const labelOf = (control: Element): string =>
    [
      control instanceof HTMLInputElement ? control.value : "",
      control.getAttribute("aria-label"),
      control.getAttribute("title"),
      control.querySelector("img[alt]")?.getAttribute("alt"),
      textWithoutCode(control), // screen-reader-only text
    ]
      .map((candidate) => normalize(candidate ?? ""))
      .find((candidate) => candidate && !/^(data:|[a-z]+:\/\/|\/)/i.test(candidate)) ?? "";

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
        node instanceof Element && node.matches(NOT_TEXT)
          ? NodeFilter.FILTER_REJECT // the whole subtree
          : NodeFilter.FILTER_ACCEPT,
    },
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (node instanceof Text || node instanceof HTMLBRElement) {
      if (!parent || !isVisible(parent)) continue;
      const block = blockOf(parent);
      if (node instanceof Text && normalize(node.data)) append(block, node.data);
      // A line break or a space-only text between two words ("TOP<br>VENTES", animated titles
      // with one box per word) separates the words of a block that already has text.
      else if (textOf.has(block)) append(block, " ");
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

  const roleOf = (element: Element, text: string): ElementRole => {
    if (element.closest(BUTTON)) return "button";
    if (element.closest("h1,h2,h3,h4,h5,h6,[role=heading]")) return "heading";
    if (element.closest(`${OPTION},select`)) return "option";
    if (element.closest("a[href]")) return "link";
    // A block whose whole text is one link, e.g. <li><a href="/cgv">CGV</a></li>.
    const link = element.querySelector("a[href]");
    if (link && normalize(link.textContent ?? "") === text) return "link";
    return "text";
  };
  const blocks = kept.map(({ element, text, section }) => {
    const button = element.closest(BUTTON) as HTMLButtonElement | null;
    return {
      section,
      role: roleOf(element, text),
      text: text.slice(0, maxText),
      box: toBox(element),
      ...(button?.disabled === true ? { disabled: true as const } : {}),
    };
  });

  // Normalized and bounded: a page must not inject lines or an oversized title into the prompt.
  return {
    title: normalize(document.title).slice(0, maxTitle),
    screen: { width: window.innerWidth, height: window.innerHeight },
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

const SCROLL_MAX_STEPS = 40;

/**
 * Scrolls down half a screen at a time, then back to the top. Many themes fade content in when it
 * enters the screen (opacity 0 until then) or load it lazily: tested on Allbirds, 4 of 10
 * sections were invisible to a capture that does not scroll. Step and pause measured on Le Slip
 * Français (23 animated elements): one screen every 150 ms revealed none of them, half a screen
 * every 300 ms all of them on one load and 16 of 18 on another. Bounded for endless pages
 * (40 steps: 20 screens).
 */
export async function scrollThroughPage(page: Page, pauseMs = 300): Promise<void> {
  await defineNameHelper(page);
  await page.evaluate(
    async ({ maxSteps, pause }) => {
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      for (let step = 0; step < maxSteps; step += 1) {
        const bottom = window.scrollY + window.innerHeight;
        if (bottom >= document.documentElement.scrollHeight - 2) break;
        window.scrollBy(0, window.innerHeight / 2);
        await wait(pause);
      }
      window.scrollTo(0, 0);
      await wait(pause * 4); // let fade-in transitions finish
    },
    { maxSteps: SCROLL_MAX_STEPS, pause: pauseMs },
  );
}

/** Reads a rendered page. Exported for tests (page.setContent). */
export async function extractPage(page: Page): Promise<RawPage> {
  await defineNameHelper(page);
  return page.evaluate(readRenderedPage, {
    maxBlocks: MAX_BLOCKS,
    maxText: MAX_BLOCK_TEXT,
    maxTitle: MAX_TITLE,
    maxName: MAX_SECTION_NAME,
  });
}

/**
 * Gives the IDs: blocks e1…, and sections s1… for the sections that hold at least one block, in
 * page order.
 */
export function buildPageModel(raw: RawPage): PageModel {
  const sections: PageSection[] = [];
  const blocks: PageBlock[] = [];
  const sectionIds = new Map<number, string>(); // section index → ID
  for (const block of raw.blocks) {
    let sectionId = sectionIds.get(block.section);
    if (!sectionId) {
      sectionId = `s${sections.length + 1}`;
      sectionIds.set(block.section, sectionId);
      const { name, box } = raw.sections[block.section] as RawPage["sections"][number];
      sections.push({ sectionId, name, box });
    }
    const { role, text, box, disabled } = block;
    // Boxes are measured page at the top: an element fixed to the screen (a buy bar) has its
    // position on the first screen, wherever it is in the page's order.
    const firstScreen = box.y >= 0 && box.y + box.height <= raw.screen.height;
    blocks.push({
      elementId: `e${blocks.length + 1}`,
      sectionId,
      role,
      text,
      box,
      ...(firstScreen ? { firstScreen: true as const } : {}),
      ...(disabled ? { disabled } : {}),
    });
  }
  const { title, screen, truncated } = raw;
  return { title, screen, sections, blocks, truncated };
}
