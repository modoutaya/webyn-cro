import type { AnalysisProgress, AnalysisResult } from "@webyn-cro/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ERROR_COPY, requestAnalysis, type AnalyzeOutcome } from "./api";
import { Results } from "./Suggestions";

/**
 * UI: URL field, live progress of the analysis (server-sent events), suggestion list.
 * UI copy stays in French: the end user is a French-speaking merchant.
 * All page-derived text is rendered as React text nodes (escaped), never as HTML.
 */

type State =
  | { status: "idle" }
  | { status: "loading"; startedAt: number; progress: AnalysisProgress[] }
  | { status: "done"; result: AnalysisResult }
  | { status: "error"; outcome: Extract<AnalyzeOutcome, { ok: false }> };

export function App() {
  const [url, setUrl] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    controller.current?.abort();
    controller.current = new AbortController();
    setState({ status: "loading", startedAt: Date.now(), progress: [] });
    const onProgress = (progress: AnalysisProgress) =>
      setState((previous) =>
        previous.status === "loading"
          ? { ...previous, progress: [...previous.progress, progress] }
          : previous,
      );
    try {
      const outcome = await requestAnalysis(url.trim(), {
        signal: controller.current.signal,
        onProgress,
      });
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

      {state.status === "loading" && (
        <Waiting startedAt={state.startedAt} progress={state.progress} />
      )}

      {state.status === "error" && (
        <p role="alert" style={{ color: "#b00020" }}>
          {ERROR_COPY[state.outcome.code]}
        </p>
      )}

      {state.status === "done" && <Results result={state.result} />}
    </main>
  );
}

const STEP_LABEL: Record<AnalysisProgress["step"], string> = {
  capture: "Ouverture de la page, sur mobile et sur ordinateur",
  analysis: "Analyse de la page par l'agent",
  reading: "Lecture",
  verification: "Vérification des suggestions",
};

/** The real steps of the analysis, streamed by the API, with the time elapsed. */
function Waiting({ startedAt, progress }: { startedAt: number; progress: AnalysisProgress[] }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return (
    <section aria-live="polite">
      <p>Analyse en cours ({elapsed} s). Cela prend environ une minute.</p>
      <ol style={{ paddingLeft: 20, color: "#555" }}>
        {progress.map((step, index) => (
          <li key={index} style={{ fontWeight: index === progress.length - 1 ? 600 : 400 }}>
            {STEP_LABEL[step.step]}
            {step.detail ? ` : ${step.detail}` : ""}
            {index === progress.length - 1 ? "…" : " ✓"}
          </li>
        ))}
      </ol>
    </section>
  );
}
