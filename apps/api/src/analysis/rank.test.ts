import type { AnalyzedSuggestion, Level, Viewport } from "@webyn-cro/shared";
import { describe, expect, it } from "vitest";
import type { PageBlock, PageSection } from "../capture/page-model";
import { MAX_SUGGESTIONS, rankSuggestions } from "./rank";

const at = (y: number) => ({ x: 0, y, width: 390, height: 30 });
const block = (elementId: string, y: number, viewport: Viewport = "mobile"): PageBlock => ({
  elementId,
  sectionId: viewport === "mobile" ? "s1" : "s9",
  viewport,
  role: "text",
  text: elementId,
  box: at(y),
});
const section = (sectionId: string, y: number): PageSection => ({
  sectionId,
  viewport: "mobile",
  name: sectionId,
  box: at(y),
});
const page = {
  blocks: [block("e1", 100), block("e2", 900), block("e3", 50, "desktop")],
  sections: [section("s1", 0), section("s5", 400)],
};

const suggestion = (
  id: string,
  impact: Level,
  elementId: string,
  viewport: Viewport = "mobile",
): AnalyzedSuggestion => ({
  id,
  element: { id: elementId, sectionId: "s1", label: "Élément" },
  category: "clarity",
  problem: "Problème.",
  action: { type: "rewrite_text", before: elementId, after: "x" },
  rationale: "Raison.",
  howToMeasure: "Mesure.",
  evidence: [{ elementId, quote: elementId }],
  impact,
  viewport,
});

const ids = (suggestions: AnalyzedSuggestion[]) => suggestions.map((s) => s.id);

describe("rankSuggestions", () => {
  it("orders by impact, then mobile before desktop, then position from the top", () => {
    const ranked = rankSuggestions(page, [
      suggestion("low", "low", "e1"),
      suggestion("medium-lower", "medium", "e2"),
      suggestion("medium-desktop", "medium", "e3", "desktop"),
      suggestion("medium-higher", "medium", "e1"),
      suggestion("high", "high", "e2"),
    ]);
    expect(ids(ranked)).toEqual(["high", "medium-higher", "medium-lower", "medium-desktop", "low"]);
  });

  it("places a reorder by the position of the section it moves", () => {
    const reorder: AnalyzedSuggestion = {
      ...suggestion("move-s5", "medium", "e1"),
      action: { type: "reorder_sections", move: "s5", placeAfter: "s1" },
    };
    // s5 starts at 400: after e1 (100), before e2 (900).
    const ranked = rankSuggestions(page, [
      suggestion("e2", "medium", "e2"),
      reorder,
      suggestion("e1", "medium", "e1"),
    ]);
    expect(ids(ranked)).toEqual(["e1", "move-s5", "e2"]);
  });

  it(`keeps at most ${MAX_SUGGESTIONS}`, () => {
    const many = Array.from({ length: MAX_SUGGESTIONS + 2 }, (_, index) =>
      suggestion(`sug-${index}`, "low", "e1"),
    );
    expect(rankSuggestions(page, many)).toHaveLength(MAX_SUGGESTIONS);
  });
});
