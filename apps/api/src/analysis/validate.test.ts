import type { SuggestionDraft } from "@webyn-cro/shared";
import { describe, expect, it } from "vitest";
import type { PageBlock, PageSection } from "../capture/page-model";
import { validateSuggestions } from "./validate";

// The page and the suggestions come from the real analysis of Le Slip Français (21/12/2026),
// simplified; hence the French text.
const box = { x: 0, y: 0, width: 390, height: 30 };
const section = (sectionId: string, viewport: "mobile" | "desktop"): PageSection => ({
  sectionId,
  viewport,
  name: sectionId,
  box,
});
const block = (elementId: string, sectionId: string, text: string, viewport = "mobile" as const) =>
  ({ elementId, sectionId, viewport, role: "text", text, box }) satisfies PageBlock;

const BANNER =
  "GÂTEZ VOS PROCHES 🎅🏻 -5% supp. DÈS 2 | -10% supp. DÈS 3 | -15% supp. DÈS 4 | -20% supp. DÈS 5";
const page = {
  sections: [
    section("s1", "mobile"),
    section("s3", "mobile"),
    section("s4", "mobile"),
    section("s6", "mobile"),
    section("s9", "desktop"),
  ],
  blocks: [
    block("e1", "s1", BANNER),
    block("e11", "s3", "Lot de 3 boxers en coton"),
    block("e13", "s3", "63,00 €"),
    block("e14", "s3", "75,00 €"),
    { ...block("e200", "s9", "Lot de 3 boxers en coton"), viewport: "desktop" as const },
  ],
};

const rewrite = (overrides: Partial<SuggestionDraft> = {}): SuggestionDraft => ({
  id: "sug-1",
  element: { id: "e11", sectionId: "s3", label: "Titre du produit" },
  category: "value_proposition",
  problem: "Le titre ne dit pas ce qui distingue le lot.",
  action: {
    type: "rewrite_text",
    before: "Lot de 3 boxers en coton",
    after: "Lot de 3 boxers en coton – Fabriqués en France",
  },
  rationale: "L'origine est un argument d'achat.",
  howToMeasure: "Taux d'ajout au panier.",
  evidence: [{ elementId: "e11", quote: "Lot de 3 boxers" }],
  impact: "high",
  ...overrides,
});

const reasons = (candidates: SuggestionDraft[]) =>
  validateSuggestions(page, candidates).rejected.map((item) => item.reason);

describe("validateSuggestions", () => {
  it("keeps a valid suggestion and gives it its element's screen size", () => {
    const desktop = rewrite({
      id: "sug-2",
      element: { id: "e200", sectionId: "s9", label: "Titre" },
      evidence: [{ elementId: "e200", quote: "boxers en coton" }],
    });
    const { suggestions, rejected } = validateSuggestions(page, [rewrite(), desktop]);
    expect(suggestions.map((s) => [s.id, s.viewport])).toEqual([
      ["sug-1", "mobile"],
      ["sug-2", "desktop"],
    ]);
    expect(rejected).toEqual([]);
  });

  it("rejects an unknown element, or a section that is not the element's", () => {
    expect(reasons([rewrite({ element: { id: "e99", sectionId: "s3", label: "?" } })])).toEqual([
      "element e99 is not in the page",
    ]);
    expect(reasons([rewrite({ element: { id: "e11", sectionId: "s4", label: "Titre" } })])).toEqual(
      ["element e11 is in s3, not s4"],
    );
  });

  it("rejects a quote that is not in the cited element as is", () => {
    expect(
      reasons([rewrite({ evidence: [{ elementId: "e11", quote: "Lot de trois boxers" }] })]),
    ).toEqual(['quote not found in e11: "Lot de trois boxers"']);
    expect(reasons([rewrite({ evidence: [{ elementId: "e98", quote: "Lot" }] })])).toEqual([
      "quoted element e98 is not in the page",
    ]);
  });

  it("rejects a current text that is not the element's exact text", () => {
    const action = { type: "rewrite_text" as const, before: "Lot de 3 boxers", after: "Lot" };
    expect(reasons([rewrite({ action })])).toEqual(['"before" is not the text of e11']);
  });

  it("rejects a number found neither in the element nor in a quote", () => {
    // Le Slip Français: "21 € par boxer" is nowhere on the page.
    const price = rewrite({
      element: { id: "e13", sectionId: "s3", label: "Prix du lot" },
      action: { type: "rewrite_text", before: "63,00 €", after: "63,00 € le lot · 21 € par boxer" },
      evidence: [
        { elementId: "e13", quote: "63,00 €" },
        { elementId: "e11", quote: "Lot de 3 boxers en coton" },
        { elementId: "e14", quote: "75,00 €" },
      ],
    });
    expect(reasons([price])).toEqual([
      "proposed text has a number found neither in the element nor in a quote: 21",
    ]);
  });

  it("accepts numbers taken from the current text, in another format", () => {
    // Le Slip Français: the banner rewritten with its own figures ("-5%" → "−5 %").
    const banner = rewrite({
      element: { id: "e1", sectionId: "s1", label: "Bandeau des remises" },
      action: {
        type: "rewrite_text",
        before: BANNER,
        after: "Remises : −5 % dès 2 articles | −10 % dès 3 | −15 % dès 4 | −20 % dès 5",
      },
      evidence: [{ elementId: "e1", quote: "-5% supp. DÈS 2" }],
    });
    expect(reasons([banner])).toEqual([]);
  });

  it("checks that a reorder names two sections of the same screen size", () => {
    const reorder = (move: string, placeAfter: string) =>
      rewrite({
        id: `move-${move}-${placeAfter}`,
        element: { id: "e11", sectionId: "s3", label: "Avis" },
        action: { type: "reorder_sections", move, placeAfter },
      });
    expect(reasons([reorder("s6", "s4")])).toEqual([]);
    expect(reasons([reorder("s7", "s4")])).toEqual([
      "reorder names a section that is not in the page",
    ]);
    expect(reasons([reorder("s6", "s9")])).toEqual(["reorder mixes two screen sizes"]);
    expect(reasons([reorder("s4", "s4")])).toEqual(["reorder places a section after itself"]);
  });

  it("keeps one suggestion per target: the first, as the model lists the best first", () => {
    const second = rewrite({ id: "sug-2" });
    const { suggestions, rejected } = validateSuggestions(page, [rewrite(), second]);
    expect(suggestions.map((s) => s.id)).toEqual(["sug-1"]);
    expect(rejected).toEqual([{ id: "sug-2", reason: "same target as sug-1" }]);
  });
});
