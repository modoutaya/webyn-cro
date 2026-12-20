import type { AnalysisResult, AnalyzedSuggestion } from "@webyn-cro/shared";
import { useState } from "react";

/**
 * The result shown to the merchant: the 3 suggestions to start with, then the others, in the
 * order computed by the API. Every text from the page or the model is rendered as a React text
 * node (escaped by React), never as HTML.
 */

const IMPACT: Record<AnalyzedSuggestion["impact"], { label: string; color: string }> = {
  high: { label: "Impact fort", color: "#0b6e4f" },
  medium: { label: "Impact moyen", color: "#8a5a00" },
  low: { label: "Impact faible", color: "#555" },
};

const SCREEN: Record<AnalyzedSuggestion["viewport"], string> = {
  mobile: "Sur mobile",
  desktop: "Sur ordinateur",
};

/** Suggestions shown first, as "start here". */
export const FIRST = 3;

export function Results({ result }: { result: AnalysisResult }) {
  const { page, suggestions, meta } = result;
  const first = suggestions.slice(0, FIRST);
  const others = suggestions.slice(FIRST);
  const card = (suggestion: AnalyzedSuggestion) => (
    <li key={suggestion.id} style={{ marginBottom: 16 }}>
      <SuggestionCard suggestion={suggestion} sectionNames={page.sectionNames} />
    </li>
  );

  return (
    <section>
      <p style={{ color: "#555" }}>
        <strong>{page.title}</strong> — analysée en {Math.round(meta.durationMs / 1000)} s.
        {page.truncated ? " Page très longue : seul son début a été lu." : ""}
      </p>
      {!meta.verified && (
        <p role="status" style={{ color: "#8a5a00" }}>
          Ces suggestions n'ont pas pu être vérifiées par une seconde relecture : lisez-les avec un
          œil critique.
        </p>
      )}
      {suggestions.length === 0 ? (
        <p>Nous n'avons rien trouvé de solide à changer sur cette page.</p>
      ) : (
        <>
          <h2>Commencez par {first.length === 1 ? "celle-ci" : `ces ${first.length}`}</h2>
          <ol style={{ listStyle: "none", padding: 0 }}>{first.map(card)}</ol>
          {others.length > 0 && (
            <>
              <h2>Ensuite</h2>
              <ol style={{ listStyle: "none", padding: 0 }}>{others.map(card)}</ol>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function SuggestionCard({
  suggestion,
  sectionNames,
}: {
  suggestion: AnalyzedSuggestion;
  sectionNames: Record<string, string>;
}) {
  const { action, impact, viewport } = suggestion;
  const section = (id: string) => `« ${sectionNames[id] ?? id} »`;
  return (
    <article style={{ border: "1px solid #ddd", borderRadius: 8, padding: 16 }}>
      <p style={{ margin: 0, fontSize: 13 }}>
        <span style={{ color: IMPACT[impact].color, fontWeight: 600 }}>{IMPACT[impact].label}</span>
        {" · "}
        {SCREEN[viewport]}
        {" · "}
        Section {section(suggestion.element.sectionId)}
      </p>
      <h3 style={{ margin: "6px 0" }}>{suggestion.element.label}</h3>
      <p style={{ margin: "6px 0" }}>{suggestion.problem}</p>

      {action.type === "reorder_sections" ? (
        <p style={{ margin: "10px 0", fontWeight: 600 }}>
          Déplacer la section {section(action.move)} juste après la section{" "}
          {section(action.placeAfter)}.
        </p>
      ) : (
        <div style={{ margin: "10px 0", display: "grid", gap: 6 }}>
          <div>
            <small>Texte actuel</small>
            <blockquote style={{ margin: 0, color: "#777" }}>{action.before}</blockquote>
          </div>
          <div>
            <small>Texte proposé</small>
            <blockquote style={{ margin: 0, fontWeight: 600 }}>{action.after}</blockquote>
            <CopyButton text={action.after} />
          </div>
        </div>
      )}

      <p style={{ margin: "6px 0" }}>
        <strong>Pourquoi :</strong> {suggestion.rationale}
      </p>
      <p style={{ margin: "6px 0", color: "#555" }}>
        <strong>Comment mesurer :</strong> {suggestion.howToMeasure}
      </p>
    </article>
  );
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      // Clipboard denied (permissions, insecure context): the text stays selectable.
      setState("failed");
    }
  };
  return (
    <button type="button" onClick={copy} style={{ marginTop: 4 }}>
      {state === "copied" ? "Copié" : state === "failed" ? "Copie impossible" : "Copier"}
    </button>
  );
}
