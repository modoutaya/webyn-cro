import { describe, expect, it, vi } from "vitest";
import type { PageSnapshot } from "../capture/capture";
import type { Box } from "../capture/page-model";
import { createAgent, type AgentLimits, type AgentModelCall } from "./agent";
import { LlmError, type ParsedResponse } from "./openai";
import { SYSTEM_PROMPT, renderUserPrompt } from "./prompt";

const box = (y: number): Box => ({ x: 0, y, width: 390, height: 30 });

// Sample data mimics a French product page, hence the French text.
const snapshot: PageSnapshot = {
  requestedUrl: "https://shop.example/products/bag",
  finalUrl: "https://shop.example/products/bag",
  status: 200,
  title: "Sac",
  truncated: false,
  facts: { screen: { width: 390, height: 664 }, price: null, buyButton: null },
  sections: [{ sectionId: "s1", name: "Sac à dos", box: box(0) }],
  blocks: [
    {
      elementId: "e1",
      sectionId: "s1",
      role: "button",
      text: "Envoyer",
      box: box(0),
    },
  ],
};

const suggestion = {
  id: "sug-1",
  element: { id: "e1", sectionId: "s1", label: "Bouton d'achat" },
  category: "clarity",
  problem: "Le bouton dit « Envoyer », ce qui ne dit pas qu'on ajoute au panier.",
  action: { type: "edit_button", before: "Envoyer", after: "Ajouter au panier" },
  rationale: "Un libellé explicite réduit l'hésitation.",
  howToMeasure: "Taux de clic sur le bouton.",
  evidence: [{ elementId: "e1", quote: "Envoyer" }],
  impact: "high",
} as const;

/** A response asking for tools: one request per call ID. */
const asksFor = (id: string, ...calls: [callId: string, name: string, args: string][]) =>
  ({
    id,
    status: "completed",
    output: calls.map(([call_id, name, args]) => ({
      type: "function_call",
      call_id,
      name,
      arguments: args,
    })),
    output_parsed: null,
    usage: { input_tokens: 100, output_tokens: 10 },
  }) satisfies ParsedResponse;

const answer: ParsedResponse = {
  id: "final",
  status: "completed",
  output: [{ type: "message", content: [{ type: "output_text" }] }],
  output_parsed: { suggestions: [suggestion] },
  usage: { input_tokens: 500, output_tokens: 200 },
};

const LIMITS: AgentLimits = { maxTurns: 6, maxToolCalls: 20, maxDurationMs: 60_000 };
const READ_S1: [string, string, string] = ["c1", "read_section", '{"sectionId":"s1"}'];

describe("createAgent", () => {
  it("runs the tools the model asks for, sends back their results, then returns its answer", async () => {
    const call = vi
      .fn<AgentModelCall>()
      .mockResolvedValueOnce(asksFor("r1", READ_S1))
      .mockResolvedValueOnce(answer);
    const result = await createAgent({ model: "m", call, limits: LIMITS })(snapshot);

    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[0]?.[0]).toEqual({
      model: "m",
      input: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: renderUserPrompt(snapshot) },
      ],
      previousResponseId: null,
      toolChoice: "auto",
    });
    // Second call: only the tool result, the API keeps the conversation.
    const second = call.mock.calls[1]?.[0];
    expect(second?.previousResponseId).toBe("r1");
    expect(second?.input).toEqual([
      {
        type: "function_call_output",
        call_id: "c1",
        output: expect.stringContaining("[e1 button] Envoyer"),
      },
    ]);
    expect(result.suggestions).toHaveLength(1);
    expect(result.usage).toEqual({ inputTokens: 600, outputTokens: 210 });
    expect(result.toolCalls).toBe(1);
  });

  it("reports each tool call as a reading step, naming the section or the search", async () => {
    const call = vi
      .fn<AgentModelCall>()
      .mockResolvedValueOnce(asksFor("r1", READ_S1, ["c2", "search_text", '{"query":"livraison"}']))
      .mockResolvedValueOnce(answer);
    const progress = vi.fn();
    await createAgent({ model: "m", call, limits: LIMITS })(snapshot, progress);
    expect(progress.mock.calls.map(([event]) => event)).toEqual([
      { step: "reading", detail: "Sac à dos" },
      { step: "reading", detail: "« livraison »" },
    ]);
  });

  it("forces the final answer on the last turn", async () => {
    const call = vi.fn<AgentModelCall>().mockResolvedValue(asksFor("r", READ_S1));
    call.mockImplementation(async ({ toolChoice }) =>
      toolChoice === "none" ? answer : asksFor("r", READ_S1),
    );
    const result = await createAgent({ model: "m", call, limits: { ...LIMITS, maxTurns: 3 } })(
      snapshot,
    );
    expect(call.mock.calls.map(([request]) => request.toolChoice)).toEqual([
      "auto",
      "auto",
      "none",
    ]);
    expect(result.suggestions).toHaveLength(1);
  });

  it("answers tool requests past the budget with a refusal, then forces the answer", async () => {
    const call = vi
      .fn<AgentModelCall>()
      .mockResolvedValueOnce(
        asksFor(
          "r1",
          READ_S1,
          ["c2", "search_text", '{"query":"Envoyer"}'],
          ["c3", "read_section", '{"sectionId":"s1"}'],
        ),
      )
      .mockResolvedValueOnce(answer);
    await createAgent({ model: "m", call, limits: { ...LIMITS, maxToolCalls: 2 } })(snapshot);

    const outputs = call.mock.calls[1]?.[0].input.map((item) =>
      "output" in item ? item.output : "",
    );
    expect(outputs?.[0]).toContain("[e1 button] Envoyer");
    expect(outputs?.[1]).toContain("[e1 button] Envoyer");
    expect(outputs?.[2]).toBe("Tool budget used up: answer now with what you have read.");
    expect(call.mock.calls[1]?.[0].toolChoice).toBe("none");
  });

  it("forces the answer once the time budget is spent", async () => {
    let clock = 0;
    const call = vi.fn<AgentModelCall>().mockImplementation(async ({ toolChoice }) => {
      clock += 40_000; // each call takes 40 s
      return toolChoice === "none" ? answer : asksFor("r", READ_S1);
    });
    await createAgent({ model: "m", call, limits: LIMITS, now: () => clock })(snapshot);
    // 0 s: auto; 40 s: auto; 80 s > 60 s: none.
    expect(call.mock.calls.map(([request]) => request.toolChoice)).toEqual([
      "auto",
      "auto",
      "none",
    ]);
  });

  it("wraps a failed call in LLM_ERROR", async () => {
    const call = vi.fn<AgentModelCall>().mockRejectedValue(new Error("401 Unauthorized"));
    const agent = createAgent({ model: "m", call, limits: LIMITS });
    await expect(agent(snapshot)).rejects.toThrow(LlmError);
    await expect(agent(snapshot)).rejects.toThrow(/401 Unauthorized/);
  });
});
