import { useEffect, useState } from "react";

type ApiStatus = "checking" | "ok" | "unreachable";

/**
 * Phase 0: minimal page that only checks the API is up. The real UI comes in phase 1.
 * UI copy stays in French: the end user is a French-speaking merchant.
 */
export function App() {
  const [status, setStatus] = useState<ApiStatus>("checking");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal })
      .then((response) => setStatus(response.ok ? "ok" : "unreachable"))
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setStatus("unreachable");
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "48px auto" }}>
      <h1>Analyse de page produit</h1>
      <p>
        API :{" "}
        {status === "checking" ? "vérification…" : status === "ok" ? "disponible" : "injoignable"}
      </p>
    </main>
  );
}
