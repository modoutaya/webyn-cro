import type { AnalysisResult, SuggestionDraft } from "@webyn-cro/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ERROR_COPY, requestAnalysis, type AnalyzeOutcome } from "./api";

/**
 * Phase 1 walking skeleton UI: URL field, analysis, raw suggestion list.
 * UI copy stays in French: the end user is a French-speaking merchant.
 * All page-derived text is rendered as React text nodes (escaped), never as HTML.
 */

type State =
  | { status: "idle" }
  | { status: "loading"; startedAt: number }
  | { status: "done"; result: AnalysisResult }
  | { status: "error"; outcome: Extract<AnalyzeOutcome, { ok: false }> };

const IMPACT_LABEL: Record<SuggestionDraft["impact"], string> = {
  high: "Impact fort",
  medium: "Impact moyen",
  low: "Impact faible",
};

export function App() {
  const [url, setUrl] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    controller.current?.abort();
    controller.current = new AbortController();
    setState({ status: "loading", startedAt: Date.now() });
    try {
      const outcome = await requestAnalysis(url.trim(), controller.current.signal);
      setState(
        outcome.ok ? { status: "done", result: outcome.result } : { status: "error", outcome },
      );
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    }
  };

  return (
    <main
      style={{
        fontFamily: "system-ui, sans-serif",
        maxWidth: 760,
        margin: "40px auto",
        padding: "0 16px",
      }}
    >
      <h1>Analyse de page produit</h1>
      <form onSubmit={onSubmit} style={{ display: "flex", gap: 8 }}>
        <input
          type="url"
          required
          placeholder="https://votre-boutique.fr/products/…"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          style={{ flex: 1, padding: 8 }}
          aria-label="URL de la page produit"
        />
        <button type="submit" disabled={state.status === "loading"}>
          {state.status === "loading" ? "Analyse…" : "Analyser"}
        </button>
      </form>

      {state.status === "loading" && <Waiting startedAt={state.startedAt} />}

      {state.status === "error" && (
        <p role="alert" style={{ color: "#b00020" }}>
          {ERROR_COPY[state.outcome.code]}
        </p>
      )}

      {state.status === "done" && <Results result={state.result} />}
    </main>
  );
}

function Waiting({ startedAt }: { startedAt: number }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return (
    <p aria-live="polite">
      Analyse en cours ({elapsed} s). Nous ouvrons la page puis l'analysons, cela peut prendre une
      minute.
    </p>
  );
}

function Results({ result }: { result: AnalysisResult }) {
  const { page, suggestions, meta } = result;
  return (
    <section>
      <p>
        <strong>{page.title}</strong> — {page.blockCount} blocs de texte lus
        {page.truncated ? " (page tronquée)" : ""}, analyse en {Math.round(meta.durationMs / 1000)}{" "}
        s.
      </p>
      {suggestions.length === 0 ? (
        <p>Nous n'avons rien trouvé de solide à changer sur cette page.</p>
      ) : (
        <ol style={{ paddingLeft: 20 }}>
          {suggestions.map((suggestion) => (
            <li key={suggestion.id} style={{ marginBottom: 20 }}>
              <SuggestionCard suggestion={suggestion} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function SuggestionCard({ suggestion }: { suggestion: SuggestionDraft }) {
  const { action } = suggestion;
  return (
    <article>
      <h3 style={{ margin: "0 0 4px" }}>
        {suggestion.element.label} <small>· {IMPACT_LABEL[suggestion.impact]}</small>
      </h3>
      <p style={{ margin: "4px 0" }}>
        <strong>Problème :</strong> {suggestion.problem}
      </p>
      {action.type === "reorder_sections" ? (
        <p style={{ margin: "4px 0" }}>
          <strong>Modification :</strong> déplacer la section {action.move} après la section{" "}
          {action.placeAfter}.
        </p>
      ) : (
        <p style={{ margin: "4px 0" }}>
          <strong>Avant :</strong> « {action.before} »<br />
          <strong>Après :</strong> « {action.after} »
        </p>
      )}
      <p style={{ margin: "4px 0" }}>
        <strong>Pourquoi :</strong> {suggestion.rationale}
      </p>
      <p style={{ margin: "4px 0" }}>
        <strong>Comment mesurer :</strong> {suggestion.howToMeasure}
      </p>
    </article>
  );
}
