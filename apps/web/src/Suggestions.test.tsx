import type { AnalysisResult, AnalyzedSuggestion } from "@webyn-cro/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Results, SuggestionCard } from "./Suggestions";

const INJECTED = '<img src=x onerror="alert(1)"><script>alert(2)</script>';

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
    sectionNames: { s1: "Produit", s2: "Avis clients", s3: "Composition" },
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
        sectionNames={{ s1: INJECTED }}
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

  it("names sections and says what to do for a reorder", () => {
    const html = renderToStaticMarkup(
      <SuggestionCard
        sectionNames={{ s1: "Produit", s2: "Avis clients", s3: "Composition" }}
        suggestion={suggestion({
          action: { type: "reorder_sections", move: "s2", placeAfter: "s3" },
        })}
      />,
    );
    expect(html).toContain(
      "Déplacer la section « Avis clients » juste après la section « Composition »",
    );
    expect(html).toContain("Impact fort");
    expect(html).toContain("Sur mobile");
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
