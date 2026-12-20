import { SectionId } from "@webyn-cro/shared";
import { zodResponsesFunction } from "openai/helpers/zod";
import { z } from "zod";
import type { PageSnapshot } from "../capture/capture";
import { DATA_CLOSE, DATA_OPEN, neutralize, renderPageContent } from "./prompt";

/**
 * Read-only tools the analyst calls to read the page (phase 4). They only read the snapshot:
 * nothing reaches the network, and their output is page text, returned as untrusted data.
 */

export const ReadSectionArgs = z.object({ sectionId: SectionId });
export const SearchTextArgs = z.object({ query: z.string().min(1) });

/** Search results kept per call, and longest query used (longer ones are cut). */
export const MAX_SEARCH_RESULTS = 20;
export const MAX_QUERY = 100;

export const TOOLS = [
  zodResponsesFunction({
    name: "read_section",
    description:
      "Returns the visible text of one section of the page, one line per visual row: " +
      "`[eN role] text`, with blocks side by side separated by ' | '.",
    parameters: ReadSectionArgs,
  }),
  zodResponsesFunction({
    name: "search_text",
    description:
      "Finds the blocks whose text contains the query (case-insensitive), on both screen " +
      `sizes, at most ${MAX_SEARCH_RESULTS}. Each result gives its element ID, role, text, ` +
      "section and screen size.",
    parameters: SearchTextArgs,
  }),
];

const asData = (content: string) => [DATA_OPEN, content, DATA_CLOSE].join("\n");

/** Longest progress detail sent to the browser. */
export const MAX_DETAIL = 80;

/** What a tool call reads, for the progress shown to the merchant: a section name or a search. */
export function describeToolCall(snapshot: PageSnapshot, name: string, rawArguments: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return undefined;
  }
  const section = ReadSectionArgs.safeParse(parsed);
  const search = SearchTextArgs.safeParse(parsed);
  const detail =
    name === "read_section" && section.success
      ? snapshot.sections.find((s) => s.sectionId === section.data.sectionId)?.name
      : name === "search_text" && search.success
        ? `« ${search.data.query} »`
        : undefined;
  return detail?.slice(0, MAX_DETAIL);
}

/** Runs a tool asked for by the model. Errors are answers too: the model can correct itself. */
export function runTool(snapshot: PageSnapshot, name: string, rawArguments: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return `Error: the arguments of ${name} are not valid JSON.`;
  }

  if (name === "read_section") {
    const args = ReadSectionArgs.safeParse(parsed);
    const section =
      args.success && snapshot.sections.find((s) => s.sectionId === args.data.sectionId);
    if (!section) return "Error: unknown section ID. Use an ID from the page outline.";
    return asData(renderPageContent({ sections: [section], blocks: snapshot.blocks }));
  }

  if (name === "search_text") {
    const args = SearchTextArgs.safeParse(parsed);
    if (!args.success) return "Error: search_text needs a non-empty query.";
    const query = args.data.query.slice(0, MAX_QUERY).toLowerCase();
    const names = new Map(snapshot.sections.map((s) => [s.sectionId, s.name]));
    const hits = snapshot.blocks.filter((block) => block.text.toLowerCase().includes(query));
    if (hits.length === 0) return "No block contains this text.";
    const lines = hits
      .slice(0, MAX_SEARCH_RESULTS)
      .map(
        (block) =>
          `[${block.elementId} ${block.role}] ${neutralize(block.text)} ` +
          `(${block.sectionId} "${neutralize(names.get(block.sectionId) ?? "")}", ${block.viewport})`,
      );
    if (hits.length > MAX_SEARCH_RESULTS) {
      lines.push(`(${hits.length - MAX_SEARCH_RESULTS} more results not shown)`);
    }
    return asData(lines.join("\n"));
  }

  return `Error: unknown tool ${name}.`;
}
