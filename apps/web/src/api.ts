import { AnalysisProgress, AnalysisResult, ApiError, type ErrorCode } from "@webyn-cro/shared";

export type AnalyzeOutcome =
  | { ok: true; result: AnalysisResult }
  | { ok: false; code: ErrorCode | "NETWORK" | "UNEXPECTED_RESPONSE"; message: string };

type Failure = Extract<AnalyzeOutcome, { ok: false }>;

/**
 * Calls POST /analyses and follows its progress: the API answers with server-sent events
 * ("progress", then "result" or "error"). A JSON answer (an invalid URL is refused before any
 * stream starts, a proxy can answer with an error page) is read as a final result or error.
 * Every payload is validated against the shared contract.
 */
export async function requestAnalysis(
  url: string,
  options: { signal?: AbortSignal; onProgress?: (progress: AnalysisProgress) => void } = {},
): Promise<AnalyzeOutcome> {
  let response: Response;
  try {
    response = await fetch("/api/analyses", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ url }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { ok: false, code: "NETWORK", message: String(error) };
  }

  if (!response.headers.get("content-type")?.startsWith("text/event-stream") || !response.body) {
    const body: unknown = await response.json().catch(() => null);
    return response.ok ? toResult(body) : toError(body, `HTTP ${response.status}`);
  }

  // Events are separated by a blank line; a chunk can end in the middle of one.
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return { ok: false, code: "NETWORK", message: "The stream ended without a result" };
    buffer += value;
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const { event, data } = parseFrame(frame);
      if (event === "progress") {
        const progress = AnalysisProgress.safeParse(data);
        if (progress.success) options.onProgress?.(progress.data);
      } else if (event === "result") {
        return toResult(data);
      } else if (event === "error") {
        return toError(data, "Malformed error event");
      }
    }
  }
}

/** One server-sent event: its "event:" name and its "data:" parsed as JSON. */
function parseFrame(frame: string): { event: string; data: unknown } {
  let event = "message";
  let data = "";
  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  try {
    return { event, data: JSON.parse(data) };
  } catch {
    return { event, data: null };
  }
}

function toResult(body: unknown): AnalyzeOutcome {
  const parsed = AnalysisResult.safeParse(body);
  return parsed.success
    ? { ok: true, result: parsed.data }
    : { ok: false, code: "UNEXPECTED_RESPONSE", message: parsed.error.message };
}

function toError(body: unknown, fallback: string): Failure {
  const parsed = ApiError.safeParse(body);
  return parsed.success
    ? { ok: false, ...parsed.data.error }
    : { ok: false, code: "UNEXPECTED_RESPONSE", message: fallback };
}

/** Merchant-facing copy (French) for each error code. */
export const ERROR_COPY: Record<ErrorCode | "NETWORK" | "UNEXPECTED_RESPONSE", string> = {
  INVALID_URL: "Cette adresse n'est pas valide. Collez l'URL complète de la page, en http(s)://.",
  CAPTURE_FAILED: "Nous n'avons pas pu ouvrir cette page. Vérifiez l'adresse et réessayez.",
  BLOCKED_URL: "Cette adresse n'est pas autorisée. Utilisez l'URL publique de votre page produit.",
  UNREACHABLE: "Ce site est introuvable ou ne répond pas. Vérifiez l'adresse.",
  BOT_PROTECTED:
    "Votre site a bloqué notre visite (protection anti-robots). Réessayez plus tard ou testez une autre page.",
  TIMEOUT: "La page a mis trop de temps à charger. Réessayez dans un instant.",
  EMPTY_PAGE: "Nous n'avons trouvé aucun texte visible sur cette page.",
  LLM_REFUSED: "L'analyse a été refusée par le modèle pour cette page.",
  LLM_INCOMPLETE: "L'analyse n'a pas pu aller au bout. Réessayez.",
  LLM_ERROR: "L'analyse a échoué. Réessayez dans un instant.",
  CONFIG_ERROR: "Le service n'est pas configuré (clé ou modèle manquant).",
  BUSY: "Trop d'analyses sont en cours. Réessayez dans un instant.",
  BAD_REQUEST: "La requête n'est pas valide.",
  INTERNAL_ERROR: "Une erreur inattendue s'est produite.",
  NETWORK: "Impossible de joindre le service. Vérifiez votre connexion.",
  UNEXPECTED_RESPONSE: "Le service a renvoyé une réponse inattendue.",
};
