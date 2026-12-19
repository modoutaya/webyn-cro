import { describe, expect, it } from "vitest";
import { Suggestion, SuggestionDraft } from "./suggestion";

// Sample data mimics a French product page, hence the French text.
const validDraft = {
  id: "sug-1",
  element: { id: "e12", sectionId: "s2", label: "Bouton d'achat principal" },
  category: "clarity",
  problem: "Le bouton principal dit « Envoyer », ce qui ne dit pas qu'on ajoute au panier.",
  action: { type: "edit_button", before: "Envoyer", after: "Ajouter au panier" },
  rationale: "Un libellé d'action explicite réduit l'hésitation au moment de l'achat.",
  howToMeasure: "Taux de clic sur le bouton d'achat, avant et après le changement.",
  evidence: [{ elementId: "e12", quote: "Envoyer" }],
  impact: "high",
} as const;

describe("SuggestionDraft", () => {
  it("accepts a valid suggestion", () => {
    expect(SuggestionDraft.parse(validDraft)).toEqual(validDraft);
  });

  it("rejects an action outside the merchant's scope", () => {
    const result = SuggestionDraft.safeParse({
      ...validDraft,
      action: { type: "add_reviews_widget" },
    });
    expect(result.success).toBe(false);
  });

  it("rejects a suggestion without evidence", () => {
    const result = SuggestionDraft.safeParse({ ...validDraft, evidence: [] });
    expect(result.success).toBe(false);
  });

  it("rejects a malformed element ID", () => {
    const result = SuggestionDraft.safeParse({
      ...validDraft,
      evidence: [{ elementId: "#buy-button", quote: "Envoyer" }],
    });
    expect(result.success).toBe(false);
  });

  it("accepts a section reordering", () => {
    const result = SuggestionDraft.safeParse({
      ...validDraft,
      action: { type: "reorder_sections", move: "s5", placeAfter: "s1" },
    });
    expect(result.success).toBe(true);
  });
});

describe("Suggestion", () => {
  it("requires the code-computed fields", () => {
    expect(Suggestion.safeParse(validDraft).success).toBe(false);
    const complete = {
      ...validDraft,
      confidence: "medium",
      effort: "low",
      priorityScore: 7.5,
      rank: 1,
    };
    expect(Suggestion.safeParse(complete).success).toBe(true);
  });
});
