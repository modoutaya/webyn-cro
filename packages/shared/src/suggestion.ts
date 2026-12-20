import { z } from "zod";

/**
 * Contract of a CRO suggestion, shared by the LLM (structured output),
 * the API (validation gate) and the front end (display).
 * See docs/architecture.md, section "Schéma d'une suggestion".
 */

/**
 * Maximum lengths, checked in code after generation. They are deliberately NOT part of the
 * schema sent to the model: in OpenAI strict mode a maxLength cuts generation mid-word.
 */
export const TEXT_LIMITS = {
  quote: 300,
  label: 120,
  problem: 400,
  rationale: 500,
  howToMeasure: 400,
} as const;

/** Screen sizes a page is read at, mobile first (most shoppers browse on a phone). */
export const VIEWPORTS = ["mobile", "desktop"] as const;
export const Viewport = z.enum(VIEWPORTS);
export type Viewport = z.infer<typeof Viewport>;

/** PageModel element ID: e1, e2, … */
export const ElementId = z.string().regex(/^e\d+$/);
/** PageModel section ID: s1, s2, … */
export const SectionId = z.string().regex(/^s\d+$/);

export const Level = z.enum(["low", "medium", "high"]);
export type Level = z.infer<typeof Level>;

/** A piece of evidence: a page element and an exact quote of its visible text. */
export const Evidence = z.object({
  elementId: ElementId,
  quote: z.string().min(1).max(TEXT_LIMITS.quote),
});
export type Evidence = z.infer<typeof Evidence>;

/** Analysis grid inspired by the LIFT model. */
export const Category = z.enum([
  "value_proposition",
  "relevance",
  "clarity",
  "anxiety",
  "distraction",
  "urgency",
]);
export type Category = z.infer<typeof Category>;

/**
 * The only actions available to the merchant: rewrite a text, edit a button,
 * reorder sections. A suggestion outside this scope cannot be expressed.
 */
export const Action = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("rewrite_text"),
    before: z.string().min(1),
    after: z.string().min(1),
  }),
  z.object({
    type: z.literal("edit_button"),
    before: z.string().min(1),
    after: z.string().min(1),
  }),
  z.object({
    type: z.literal("reorder_sections"),
    move: SectionId,
    placeAfter: SectionId,
  }),
]);
export type Action = z.infer<typeof Action>;
export type ActionType = Action["type"];

/** What the agent produces. Priority fields are computed later by code. */
export const SuggestionDraft = z.object({
  id: z.string().min(1),
  element: z.object({
    id: ElementId,
    sectionId: SectionId,
    label: z.string().min(1).max(TEXT_LIMITS.label),
  }),
  category: Category,
  problem: z.string().min(1).max(TEXT_LIMITS.problem),
  action: Action,
  rationale: z.string().min(1).max(TEXT_LIMITS.rationale),
  howToMeasure: z.string().min(1).max(TEXT_LIMITS.howToMeasure),
  evidence: z.array(Evidence).min(1),
  impact: Level,
});
export type SuggestionDraft = z.infer<typeof SuggestionDraft>;

/** Final suggestion, after verification and prioritization. */
export const Suggestion = SuggestionDraft.extend({
  /** Set by the verifier agent. */
  confidence: Level,
  /** Computed by code, never by the LLM. */
  effort: z.enum(["low", "medium"]),
  priorityScore: z.number(),
  rank: z.number().int().positive(),
});
export type Suggestion = z.infer<typeof Suggestion>;
