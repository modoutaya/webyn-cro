import type { AnalysisResult, AnalyzedSuggestion } from "@webyn-cro/shared";
import { useState, type CSSProperties } from "react";

/**
 * The result shown to the merchant: the 3 suggestions to start with, then the others, in the
 * order computed by the API. Every text from the page or the model is rendered as a React text
 * node (escaped by React), never as HTML.
 */

type Section = AnalysisResult["page"]["sections"][number];
type Impact = AnalyzedSuggestion["impact"];

/** Text and background pairs, all above the WCAG 4.5:1 contrast ratio for small text. */
const IMPACT: Record<Impact, { label: string; count: string; color: string; background: string }> =
  {
    high: { label: "Impact fort", count: "à impact fort", color: "#0b6e4f", background: "#e3f4ec" },
    medium: {
      label: "Impact moyen",
      count: "à impact moyen",
      color: "#8a5a00",
      background: "#fbf0dc",
    },
    low: { label: "Impact faible", count: "à impact faible", color: "#555", background: "#eee" },
  };

const SCREEN: Record<AnalyzedSuggestion["viewport"], string> = {
  mobile: "Mobile",
  desktop: "Ordinateur",
};

/** Suggestions shown first, as "start here". */
export const FIRST = 3;

/** Longest reorder excerpt shown in full; longer ones keep both ends. */
const MAX_EXCERPT = 5;

const style = {
  card: {
    display: "flex",
    gap: 14,
    border: "1px solid #ddd",
    borderRadius: 12,
    padding: "16px 20px",
    background: "#fff",
  },
  rank: {
    flex: "0 0 28px",
    height: 28,
    borderRadius: "50%",
    background: "#f1f1f1",
    color: "#444",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 13,
    fontWeight: 600,
  },
  chips: { display: "flex", gap: 6, flexWrap: "wrap", margin: "0 0 8px" },
  chip: {
    fontSize: 12,
    padding: "3px 9px",
    borderRadius: 999,
    background: "#f1f1f1",
    color: "#555",
  },
  title: { margin: "0 0 4px", fontSize: 17 },
  problem: { margin: "0 0 12px", color: "#555", lineHeight: 1.5 },
  // Side by side when there is room, stacked on a phone (columns of at least 240 px).
  compare: { display: "flex", flexWrap: "wrap", gap: 12, margin: "0 0 12px" },
  column: { flex: "1 1 240px", minWidth: 0 },
  label: { margin: "0 0 4px", fontSize: 12, color: "#666" },
  before: { borderRadius: 8, padding: "10px 12px", background: "#f5f5f5", color: "#555" },
  after: {
    borderRadius: 8,
    padding: "10px 12px",
    background: "#eef8f3",
    border: "1px solid #b7e0cb",
    color: "#1a1a1a",
    fontWeight: 600,
  },
  section: {
    fontSize: 13,
    padding: "6px 10px",
    borderRadius: 8,
    border: "1px solid #ddd",
    marginBottom: 6,
  },
  moved: { background: "#eef8f3", borderColor: "#b7e0cb", fontWeight: 600 },
  footer: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
    borderTop: "1px solid #eee",
    paddingTop: 10,
  },
  small: { fontSize: 13, color: "#666" },
} satisfies Record<string, CSSProperties>;

export function Results({ result }: { result: AnalysisResult }) {
  const { page, suggestions, meta } = result;
  const first = suggestions.slice(0, FIRST);
  const others = suggestions.slice(FIRST);
  const card = (suggestion: AnalyzedSuggestion, index: number) => (
    <li key={suggestion.id} style={{ marginBottom: 16 }}>
      <SuggestionCard suggestion={suggestion} rank={index + 1} sections={page.sections} />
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
          <ImpactSummary suggestions={suggestions} />
          <h2>Commencez par {first.length === 1 ? "celle-ci" : `ces ${first.length}`}</h2>
          <ol style={{ listStyle: "none", padding: 0 }}>{first.map(card)}</ol>
          {others.length > 0 && (
            <>
              <h2>Ensuite</h2>
              <ol start={FIRST + 1} style={{ listStyle: "none", padding: 0 }}>
                {others.map((suggestion, index) => card(suggestion, FIRST + index))}
              </ol>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** "3 à impact fort · 2 à impact moyen": the shape of the list at a glance. */
function ImpactSummary({ suggestions }: { suggestions: readonly AnalyzedSuggestion[] }) {
  const impacts: Impact[] = ["high", "medium", "low"];
  return (
    <p style={style.chips}>
      {impacts.map((impact) => {
        const count = suggestions.filter((suggestion) => suggestion.impact === impact).length;
        if (count === 0) return null;
        const { count: label, color, background } = IMPACT[impact];
        return (
          <span key={impact} style={{ ...style.chip, color, background }}>
            {count} {label}
          </span>
        );
      })}
    </p>
  );
}

export function SuggestionCard({
  suggestion,
  rank,
  sections,
}: {
  suggestion: AnalyzedSuggestion;
  rank: number;
  sections: readonly Section[];
}) {
  const [done, setDone] = useState(false);
  const { action, impact, viewport } = suggestion;
  const nameOf = (id: string) => sections.find((section) => section.id === id)?.name ?? id;
  const isReorder = action.type === "reorder_sections";

  return (
    <article style={{ ...style.card, opacity: done ? 0.55 : 1 }}>
      <div style={style.rank} aria-label={`Priorité ${rank}`}>
        {rank}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={style.chips}>
          <span
            style={{
              ...style.chip,
              color: IMPACT[impact].color,
              background: IMPACT[impact].background,
            }}
          >
            {IMPACT[impact].label}
          </span>
          <span style={style.chip}>{SCREEN[viewport]}</span>
          <span style={style.chip}>
            {isReorder ? "Ordre des sections" : nameOf(suggestion.element.sectionId)}
          </span>
        </p>
        <h3 style={style.title}>{suggestion.element.label}</h3>
        <p style={style.problem}>{suggestion.problem}</p>

        {isReorder ? (
          <ReorderPreview
            sections={sections}
            move={action.move}
            placeAfter={action.placeAfter}
            nameOf={nameOf}
          />
        ) : (
          <div style={style.compare}>
            <div style={style.column}>
              <p style={style.label}>Avant</p>
              <div style={style.before}>{action.before}</div>
            </div>
            <div style={style.column}>
              <p style={style.label}>Après</p>
              <div style={style.after}>
                {action.after}
                <div style={{ marginTop: 8 }}>
                  <CopyButton text={action.after} />
                </div>
              </div>
            </div>
          </div>
        )}

        <p style={{ margin: "0 0 10px", lineHeight: 1.5 }}>
          <strong>Pourquoi :</strong> {suggestion.rationale}
        </p>
        <div style={style.footer}>
          <span style={style.small}>
            <strong>À mesurer :</strong> {suggestion.howToMeasure}
          </span>
          <button type="button" aria-pressed={done} onClick={() => setDone(!done)}>
            {done ? "Fait — annuler" : "Marquer comme fait"}
          </button>
        </div>
      </div>
    </article>
  );
}

/**
 * The sections between the moved one and the one it goes after, before and after the move,
 * on the suggestion's screen size only (section IDs are numbered across screen sizes).
 * Returns null when a section is unknown: the card then shows the sentence alone.
 */
export function reorderExcerpt(
  sections: readonly Section[],
  move: string,
  placeAfter: string,
): { before: string[]; after: string[] } | null {
  const moved = sections.find((section) => section.id === move);
  if (!moved) return null;
  const order = sections
    .filter((section) => section.viewport === moved.viewport)
    .map((section) => section.id);
  const from = order.indexOf(move);
  const anchor = order.indexOf(placeAfter);
  if (anchor === -1 || from === anchor) return null;

  const before = order.slice(Math.min(from, anchor), Math.max(from, anchor) + 1);
  const after = before.filter((id) => id !== move);
  after.splice(after.indexOf(placeAfter) + 1, 0, move);
  return { before, after };
}

function ReorderPreview({
  sections,
  move,
  placeAfter,
  nameOf,
}: {
  sections: readonly Section[];
  move: string;
  placeAfter: string;
  nameOf: (id: string) => string;
}) {
  const excerpt = reorderExcerpt(sections, move, placeAfter);
  const sentence = (
    <p style={{ margin: "0 0 12px", fontWeight: 600 }}>
      Déplacer la section « {nameOf(move)} » juste après la section « {nameOf(placeAfter)} ».
    </p>
  );
  if (!excerpt) return sentence;

  const list = (ids: string[], highlight: boolean) => (
    <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
      {shorten(ids).map((id, index) =>
        id === null ? (
          <li key={`gap-${index}`} style={{ ...style.small, padding: "0 10px 6px" }}>
            …
          </li>
        ) : (
          <li
            key={id}
            style={{ ...style.section, ...(highlight && id === move ? style.moved : {}) }}
          >
            {nameOf(id)}
          </li>
        ),
      )}
    </ol>
  );
  return (
    <>
      <div style={style.compare}>
        <div style={style.column}>
          <p style={style.label}>Avant</p>
          {list(excerpt.before, false)}
        </div>
        <div style={style.column}>
          <p style={style.label}>Après</p>
          {list(excerpt.after, true)}
        </div>
      </div>
      {sentence}
    </>
  );
}

/** Keeps both ends of a long list, with a gap (null) in the middle. */
function shorten(ids: string[]): (string | null)[] {
  if (ids.length <= MAX_EXCERPT) return ids;
  return [...ids.slice(0, 2), null, ...ids.slice(-2)];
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
    <button type="button" onClick={copy} style={{ fontSize: 12, fontWeight: 400 }}>
      {state === "copied" ? "Copié ✓" : state === "failed" ? "Copie impossible" : "Copier"}
    </button>
  );
}
