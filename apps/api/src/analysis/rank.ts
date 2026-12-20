import type { AnalyzedSuggestion, Level } from "@webyn-cro/shared";
import type { PageModel } from "../capture/page-model";

/** At most this many suggestions are shown to the merchant. */
export const MAX_SUGGESTIONS = 10;

const IMPACT_ORDER: Record<Level, number> = { high: 0, medium: 1, low: 2 };

/**
 * Order computed in code, the same for the same suggestions: impact first, then mobile before
 * desktop (most shoppers browse on a phone), then the target's position on the page, from the
 * top. Cut to MAX_SUGGESTIONS.
 */
export function rankSuggestions(
  page: Pick<PageModel, "blocks" | "sections">,
  suggestions: readonly AnalyzedSuggestion[],
): AnalyzedSuggestion[] {
  const top = new Map<string, number>([
    ...page.blocks.map((block) => [block.elementId, block.box.y] as const),
    ...page.sections.map((section) => [section.sectionId, section.box.y] as const),
  ]);
  const positionOf = ({ element, action }: AnalyzedSuggestion) =>
    top.get(action.type === "reorder_sections" ? action.move : element.id) ??
    Number.MAX_SAFE_INTEGER;

  return [...suggestions]
    .sort(
      (a, b) =>
        IMPACT_ORDER[a.impact] - IMPACT_ORDER[b.impact] ||
        Number(a.viewport === "desktop") - Number(b.viewport === "desktop") ||
        positionOf(a) - positionOf(b),
    )
    .slice(0, MAX_SUGGESTIONS);
}
