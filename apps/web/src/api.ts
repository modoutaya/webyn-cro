import { AnalysisResult, ApiError, type ErrorCode } from "@webyn-cro/shared";

export type AnalyzeOutcome =
  | { ok: true; result: AnalysisResult }
  | { ok: false; code: ErrorCode | "NETWORK" | "UNEXPECTED_RESPONSE"; message: string };

/** Calls POST /analyses and validates the response against the shared contract. */
export async function requestAnalysis(url: string, signal?: AbortSignal): Promise<AnalyzeOutcome> {
  let response: Response;
  try {
    response = await fetch("/api/analyses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { ok: false, code: "NETWORK", message: String(error) };
  }

  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = AnalysisResult.safeParse(body);
    return parsed.success
      ? { ok: true, result: parsed.data }
      : { ok: false, code: "UNEXPECTED_RESPONSE", message: parsed.error.message };
  }
  const parsedError = ApiError.safeParse(body);
  return parsedError.success
    ? { ok: false, ...parsedError.data.error }
    : { ok: false, code: "UNEXPECTED_RESPONSE", message: `HTTP ${response.status}` };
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
