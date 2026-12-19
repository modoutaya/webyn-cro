import { Category, ElementId, Level, SectionId } from "@webyn-cro/shared";
import { z } from "zod";

/**
 * Schema sent to the model (OpenAI strict structured output). It mirrors SuggestionDraft but
 * carries no maximum string lengths: in strict mode a maxLength makes the model stop mid-word
 * instead of writing a shorter text. Lengths are requested in the prompt and checked in code
 * against SuggestionDraft after generation.
 */
const text = z.string().min(1);

const LlmAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("rewrite_text"), before: text, after: text }),
  z.object({ type: z.literal("edit_button"), before: text, after: text }),
  z.object({ type: z.literal("reorder_sections"), move: SectionId, placeAfter: SectionId }),
]);

export const LlmSuggestion = z.object({
  id: text,
  element: z.object({ id: ElementId, sectionId: SectionId, label: text }),
  category: Category,
  problem: text,
  action: LlmAction,
  rationale: text,
  howToMeasure: text,
  evidence: z.array(z.object({ elementId: ElementId, quote: text })).min(1),
  impact: Level,
});

export const LlmAnalysisOutput = z.object({
  suggestions: z.array(LlmSuggestion).max(10),
});
export type LlmAnalysisOutput = z.infer<typeof LlmAnalysisOutput>;
