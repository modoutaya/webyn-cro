import type { AnalysisProgress, AnalysisResult } from "@webyn-cro/shared";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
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

  const idle = state.status === "idle" || state.status === "error";

  return (
    <div style={page.root}>
      <header style={page.hero}>
        {/* Wide before an analysis; once it starts, as wide as the results. */}
        <div style={{ ...page.heroInner, maxWidth: idle ? 1080 : 760 }}>
          <div style={page.heroText}>
            <h1 style={page.title}>
              Pourquoi votre page produit <span style={{ whiteSpace: "nowrap" }}>vend-elle</span>{" "}
              peu ?
            </h1>
            <p style={page.lead}>
              Collez l'adresse de votre page. En une minute environ, un agent IA la lit comme un
              client sur téléphone et vous dit quoi changer, dans quel ordre et pourquoi.
            </p>
            <form onSubmit={onSubmit} style={page.form}>
              <input
                type="url"
                required
                placeholder="https://votre-boutique.fr/products/…"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                style={page.input}
                aria-label="URL de la page produit"
              />
              <button type="submit" disabled={state.status === "loading"} style={page.button}>
                {state.status === "loading" ? "Analyse…" : "Analyser ma page"}
              </button>
            </form>
            <p style={page.note}>Jusqu'à 10 suggestions, classées par impact</p>
          </div>
          {idle && <ExampleCard />}
        </div>
      </header>

      <main style={{ ...page.main, maxWidth: idle ? 1080 : 760 }}>
        {state.status === "loading" && (
          <Waiting startedAt={state.startedAt} progress={state.progress} />
        )}

        {state.status === "error" && (
          <p role="alert" style={{ color: "#b00020" }}>
            {ERROR_COPY[state.outcome.code]}
          </p>
        )}

        {state.status === "done" && <Results result={state.result} />}

        {idle && <HowItWorks />}
      </main>
    </div>
  );
}

const DARK = "#16142a";
const GREEN = "#5ee6a0";
const ACCENT = "#0b6e4f";

const page = {
  root: { fontFamily: "system-ui, sans-serif", color: "#1a1a1a", minHeight: "100vh" },
  hero: { background: DARK, color: "#fff", padding: "56px 16px 64px" },
  // Text and example side by side when there is room, stacked on a phone.
  heroInner: {
    margin: "0 auto",
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 40,
  },
  heroText: { flex: "1 1 420px", minWidth: 0 },
  title: {
    margin: "0 0 20px",
    fontSize: "clamp(30px, 5vw, 52px)",
    lineHeight: 1.05,
    fontWeight: 800,
    textTransform: "uppercase",
  },
  lead: { margin: "0 0 28px", maxWidth: 560, fontSize: 18, lineHeight: 1.5, color: "#c9c7d8" },
  // One white box around the field and the button; the button goes under the field on a phone.
  form: {
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    padding: 8,
    background: "#fff",
    border: `2px solid ${GREEN}`,
    borderRadius: 12,
  },
  input: {
    flex: "1 1 220px",
    minWidth: 0,
    padding: "12px 12px",
    fontSize: 16,
    border: "none",
    outlineOffset: 2,
    color: "#1a1a1a",
  },
  button: {
    flex: "0 1 auto",
    padding: "14px 22px",
    fontSize: 15,
    fontWeight: 700,
    letterSpacing: 0.5,
    textTransform: "uppercase",
    color: DARK,
    background: GREEN,
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
  },
  note: { margin: "14px 0 0", fontSize: 15, fontWeight: 600, color: GREEN },
  main: { margin: "0 auto", padding: "8px 16px 56px" },
  heading: { margin: "40px 0 16px", fontSize: 22 },
  // Three tiles side by side when there is room, stacked on a phone.
  tiles: { display: "flex", flexWrap: "wrap", gap: 12, listStyle: "none", padding: 0, margin: 0 },
  tile: {
    flex: "1 1 200px",
    border: "1px solid #ddd",
    borderRadius: 12,
    padding: "16px 18px",
    background: "#fff",
  },
  number: {
    width: 28,
    height: 28,
    borderRadius: "50%",
    background: "#e3f4ec",
    color: ACCENT,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 13,
    fontWeight: 700,
    marginBottom: 10,
  },
  tileTitle: { margin: "0 0 6px", fontSize: 16 },
  tileText: { margin: 0, fontSize: 14, lineHeight: 1.5, color: "#555" },
  example: {
    flex: "1 1 300px",
    maxWidth: 420,
    background: "#fff",
    color: "#1a1a1a",
    borderRadius: 16,
    padding: "18px 20px",
    boxShadow: "0 20px 50px rgba(0, 0, 0, 0.35)",
  },
  exampleTag: { margin: "0 0 10px", fontSize: 12, color: "#666" },
  chip: {
    display: "inline-block",
    fontSize: 12,
    padding: "3px 9px",
    borderRadius: 999,
    color: ACCENT,
    background: "#e3f4ec",
  },
  exampleTitle: { margin: "10px 0 4px", fontSize: 17 },
  exampleProblem: { margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, color: "#555" },
  label: { margin: "0 0 4px", fontSize: 12, color: "#666" },
  before: {
    borderRadius: 8,
    padding: "10px 12px",
    background: "#f5f5f5",
    color: "#555",
    marginBottom: 10,
  },
  after: {
    borderRadius: 8,
    padding: "10px 12px",
    background: "#eef8f3",
    border: "1px solid #b7e0cb",
    fontWeight: 600,
  },
} satisfies Record<string, CSSProperties>;

/** A made-up suggestion, labelled as an example, to show what the merchant gets. */
function ExampleCard() {
  return (
    <aside style={page.example} aria-label="Exemple de suggestion">
      <p style={page.exampleTag}>Exemple de suggestion</p>
      <span style={page.chip}>Impact fort</span>
      <h2 style={page.exampleTitle}>Bouton d'achat</h2>
      <p style={page.exampleProblem}>
        Le bouton dit « Envoyer » : le client ne sait pas s'il achète ou s'il remplit un formulaire.
      </p>
      <p style={page.label}>Avant</p>
      <div style={page.before}>Envoyer</div>
      <p style={page.label}>Après</p>
      <div style={page.after}>Ajouter au panier</div>
    </aside>
  );
}

const STEPS = [
  {
    title: "Ouverture de la page",
    text: "La page est ouverte comme sur un téléphone, puis parcourue jusqu'en bas pour tout charger.",
  },
  {
    title: "Lecture par l'agent",
    text: "L'agent choisit les sections à lire, cherche les mots utiles, puis propose ses modifications.",
  },
  {
    title: "Vérification",
    text: "Chaque citation doit exister telle quelle sur la page, puis un second modèle relit tout. Ce qui ne tient pas est écarté.",
  },
];

const ACTIONS = [
  { title: "Réécrire un texte", text: "Un titre, une description, un message de réassurance." },
  { title: "Changer un bouton", text: "Son libellé, pour dire clairement ce qu'il fait." },
  {
    title: "Réordonner les sections",
    text: "Montrer plus tôt ce qui rassure, plus tard ce qui distrait.",
  },
];

/** Shown before an analysis: what the tool does, and what the merchant will be able to change. */
function HowItWorks() {
  return (
    <>
      <section>
        <h2 style={page.heading}>Comment ça marche</h2>
        <ol style={page.tiles}>
          {STEPS.map((step, index) => (
            <li key={step.title} style={page.tile}>
              <div style={page.number} aria-hidden="true">
                {index + 1}
              </div>
              <h3 style={page.tileTitle}>{step.title}</h3>
              <p style={page.tileText}>{step.text}</p>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h2 style={page.heading}>Ce que vous pourrez changer</h2>
        <ul style={page.tiles}>
          {ACTIONS.map((action) => (
            <li key={action.title} style={page.tile}>
              <h3 style={page.tileTitle}>{action.title}</h3>
              <p style={page.tileText}>{action.text}</p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

const STEP_LABEL: Record<AnalysisProgress["step"], string> = {
  capture: "Ouverture de la page, comme sur un téléphone",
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
