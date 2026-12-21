import type { AnalysisResult, AnalyzedSuggestion } from "@webyn-cro/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Results, SuggestionCard, reorderExcerpt } from "./Suggestions";

const INJECTED = '<img src=x onerror="alert(1)"><script>alert(2)</script>';

const SECTIONS = [
  { id: "s1", name: "Produit", viewport: "mobile" },
  { id: "s2", name: "Composition", viewport: "mobile" },
  { id: "s3", name: "Top ventes", viewport: "mobile" },
  { id: "s4", name: "Avis clients", viewport: "mobile" },
  { id: "s5", name: "Produit", viewport: "desktop" },
  { id: "s6", name: "Avis clients", viewport: "desktop" },
] as const;

const suggestion = (overrides: Partial<AnalyzedSuggestion> = {}): AnalyzedSuggestion => ({
  id: "sug-1",
  element: { id: "e1", sectionId: "s1", label: "Bouton d'achat" },
  category: "clarity",
  problem: "Le bouton dit « Envoyer ».",
  action: { type: "edit_button", before: "Envoyer", after: "Ajouter au panier" },
  rationale: "Un libellé explicite réduit l'hésitation.",
  howToMeasure: "Taux de clic sur le bouton.",
  evidence: [{ elementId: "e1", quote: "Envoyer" }],
  impact: "high",
  viewport: "mobile",
  ...overrides,
});

const result = (suggestions: AnalyzedSuggestion[], verified = true): AnalysisResult => ({
  page: {
    requestedUrl: "https://shop.example/p",
    finalUrl: "https://shop.example/p",
    title: "Sac à dos",
    blockCount: 120,
    truncated: false,
    sections: [...SECTIONS],
  },
  suggestions,
  rejected: [],
  meta: {
    model: "m",
    durationMs: 58_000,
    captureMs: 20_000,
    llmMs: 38_000,
    inputTokens: 1,
    outputTokens: 1,
    toolCalls: 9,
    verified,
  },
});

describe("SuggestionCard", () => {
  it("renders page and model texts as text, never as HTML", () => {
    const html = renderToStaticMarkup(
      <SuggestionCard
        rank={1}
        sections={[{ id: "s1", name: INJECTED, viewport: "mobile" }]}
        suggestion={suggestion({
          element: { id: "e1", sectionId: "s1", label: INJECTED },
          problem: INJECTED,
          action: { type: "rewrite_text", before: INJECTED, after: INJECTED },
          rationale: INJECTED,
          howToMeasure: INJECTED,
        })}
      />,
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("shows the rank, the impact, the screen and the section", () => {
    const html = renderToStaticMarkup(
      <SuggestionCard rank={2} sections={[...SECTIONS]} suggestion={suggestion()} />,
    );
    expect(html).toContain('aria-label="Priorité 2"');
    expect(html).toContain("Impact fort");
    expect(html).toContain("Mobile");
    expect(html).toContain("Produit");
    expect(html).toContain("Avant");
    expect(html).toContain("Ajouter au panier");
    expect(html).toContain("Taux de clic sur le bouton.");
    expect(html).not.toContain("Marquer comme fait");
  });

  it("shows a reorder as the sections before and after the move, and says it", () => {
    const html = renderToStaticMarkup(
      <SuggestionCard
        rank={1}
        sections={[...SECTIONS]}
        suggestion={suggestion({
          action: { type: "reorder_sections", move: "s4", placeAfter: "s2" },
        })}
      />,
    );
    const items = [...html.matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map((match) => match[1]);
    expect(items).toEqual([
      "Composition",
      "Top ventes",
      "Avis clients",
      "Composition",
      "Avis clients",
      "Top ventes",
    ]);
    expect(html).toContain(
      "Déplacer la section « Avis clients » juste après la section « Composition »",
    );
  });
  it("keeps both ends of a long reorder, with a gap in the middle", () => {
    const sections = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      id: `s${n}`,
      name: `Section ${n}`,
      viewport: "mobile" as const,
    }));
    const html = renderToStaticMarkup(
      <SuggestionCard
        rank={1}
        sections={sections}
        suggestion={suggestion({
          action: { type: "reorder_sections", move: "s7", placeAfter: "s1" },
        })}
      />,
    );
    const items = [...html.matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map((match) => match[1]);
    expect(items).toEqual([
      ...["Section 1", "Section 2", "…", "Section 6", "Section 7"],
      ...["Section 1", "Section 7", "…", "Section 5", "Section 6"],
    ]);
  });
});

describe("reorderExcerpt", () => {
  it("moves a section up, after the anchor", () => {
    expect(reorderExcerpt(SECTIONS, "s4", "s2")).toEqual({
      before: ["s2", "s3", "s4"],
      after: ["s2", "s4", "s3"],
    });
  });

  it("moves a section down, after the anchor", () => {
    expect(reorderExcerpt(SECTIONS, "s1", "s3")).toEqual({
      before: ["s1", "s2", "s3"],
      after: ["s2", "s3", "s1"],
    });
  });

  it("keeps to the suggestion's screen size", () => {
    expect(reorderExcerpt(SECTIONS, "s5", "s6")).toEqual({
      before: ["s5", "s6"],
      after: ["s6", "s5"],
    });
    expect(reorderExcerpt(SECTIONS, "s1", "s5")).toBeNull(); // the anchor is a desktop section
  });

  it("returns null for an unknown section or a section placed after itself", () => {
    expect(reorderExcerpt(SECTIONS, "s9", "s1")).toBeNull();
    expect(reorderExcerpt(SECTIONS, "s1", "s9")).toBeNull();
    expect(reorderExcerpt(SECTIONS, "s1", "s1")).toBeNull();
  });
});

describe("Results", () => {
  it("puts the first 3 suggestions under « Commencez par ces 3 », the others under « Ensuite »", () => {
    const html = renderToStaticMarkup(
      <Results result={result([1, 2, 3, 4].map((n) => suggestion({ id: `sug-${n}` })))} />,
    );
    expect(html).toContain("Commencez par ces 3");
    expect(html).toContain("Ensuite");
    expect(html.match(/<article/g)).toHaveLength(4);
    expect(html).toContain('aria-label="Priorité 4"');
    expect(html).toContain("4 à impact fort");
  });

  it("warns when the suggestions could not be verified", () => {
    expect(renderToStaticMarkup(<Results result={result([suggestion()], false)} />)).toContain(
      "pas pu être vérifiées",
    );
    expect(renderToStaticMarkup(<Results result={result([suggestion()])} />)).not.toContain(
      "pas pu être vérifiées",
    );
  });

  it("says so when there is nothing to change", () => {
    expect(renderToStaticMarkup(<Results result={result([])} />)).toContain(
      "rien trouvé de solide",
    );
  });
});
