import type { AnalyzedSuggestion, SuggestionDraft } from "@webyn-cro/shared";
import type { PageBlock, PageModel, PageSection } from "../capture/page-model";
import type { RejectedSuggestion } from "../llm/openai";

/**
 * Validation gate: code checks on each suggestion of the model, against the page it was given.
 * A suggestion that fails a check is rejected with the reason; the others are kept, in order.
 *
 * 1. The element exists. Its screen size becomes the suggestion's (an ID names one element on
 *    one screen size).
 * 2. The section given is the element's section.
 * 3. Each quote is found as is in the text of the element it cites.
 * 4. For a text or button change, "before" is the element's exact text.
 * 5. For a reorder, both sections exist, on the same screen size, and differ.
 * 6. Every number in the proposed text comes from the current text or from a quote: seen on Le
 *    Slip Français, "63,00 € le lot · 21 € par boxer" where "21 €" is nowhere on the page.
 * 7. One suggestion per target (the element, or the moved section): the first one is kept, as
 *    the model lists the most impactful first.
 */
export function validateSuggestions(
  page: Pick<PageModel, "blocks" | "sections">,
  candidates: readonly SuggestionDraft[],
): { suggestions: AnalyzedSuggestion[]; rejected: RejectedSuggestion[] } {
  const blocks = new Map(page.blocks.map((block) => [block.elementId, block]));
  const sections = new Map(page.sections.map((section) => [section.sectionId, section]));
  const suggestions: AnalyzedSuggestion[] = [];
  const rejected: RejectedSuggestion[] = [];
  const keptFor = new Map<string, string>(); // target → ID of the suggestion kept for it

  for (const candidate of candidates) {
    const { id, element, action } = candidate;
    const block = blocks.get(element.id);
    if (!block) {
      rejected.push({ id, reason: `element ${element.id} is not in the page` });
      continue;
    }
    const target = action.type === "reorder_sections" ? action.move : element.id;
    const duplicateOf = keptFor.get(target);
    const reason =
      reasonToReject(candidate, block, blocks, sections) ??
      (duplicateOf ? `same target as ${duplicateOf}` : null);
    if (reason) {
      rejected.push({ id, reason });
      continue;
    }
    keptFor.set(target, id);
    suggestions.push({ ...candidate, viewport: block.viewport });
  }
  return { suggestions, rejected };
}

/** Checks 2 to 6 on a suggestion whose element exists: the reason to reject it, or null. */
function reasonToReject(
  { element, action, evidence }: SuggestionDraft,
  block: PageBlock,
  blocks: ReadonlyMap<string, PageBlock>,
  sections: ReadonlyMap<string, PageSection>,
): string | null {
  if (block.sectionId !== element.sectionId) {
    return `element ${element.id} is in ${block.sectionId}, not ${element.sectionId}`;
  }
  for (const { elementId, quote } of evidence) {
    const cited = blocks.get(elementId);
    if (!cited) return `quoted element ${elementId} is not in the page`;
    if (!cited.text.includes(quote)) return `quote not found in ${elementId}: "${quote}"`;
  }

  if (action.type === "reorder_sections") {
    const moved = sections.get(action.move);
    const anchor = sections.get(action.placeAfter);
    if (!moved || !anchor) return "reorder names a section that is not in the page";
    if (moved.viewport !== anchor.viewport) return "reorder mixes two screen sizes";
    if (action.move === action.placeAfter) return "reorder places a section after itself";
    return null;
  }

  if (action.before !== block.text) return `"before" is not the text of ${element.id}`;
  const known = new Set([action.before, ...evidence.map((item) => item.quote)].flatMap(numbersIn));
  const invented = numbersIn(action.after).find((number) => !known.has(number));
  return invented === undefined
    ? null
    : `proposed text has a number found neither in the element nor in a quote: ${invented}`;
}

/** Numbers of a text as values: "63,00 €" and "63 €" both give 63; "-5%" gives 5. */
function numbersIn(text: string): number[] {
  return (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((number) => Number(number.replace(",", ".")));
}
