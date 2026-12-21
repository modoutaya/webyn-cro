# CLAUDE.md

Contexte pour l'agent de code qui travaille sur ce repo.

## Le projet

Case study Webyn : un produit qui reçoit l'URL d'une page produit e-commerce et dit au marchand
quoi changer, dans quel ordre et pourquoi. Le marchand ne peut modifier que les textes, les boutons
et l'ordre des sections.

- Architecture : `docs/architecture.md` (à lire avant toute modification structurante).
- Plan et avancement : `PLAN.md` (cocher les tâches terminées).
- Pages cibles : `docs/target-pages.md`.
- Proxy de sortie (SSRF) : `docs/egress-proxy.md`.
- De la page web au PageModel : `docs/page-model.md`.
- Faits mesurés : `docs/facts.md`.
- Journal d'usage de l'agent de code : `docs/agent-log.md` (y ajouter une entrée par session).

## Structure

- `packages/shared` : schémas Zod partagés (contrat LLM ↔ API ↔ front). Source de vérité des types.
- `apps/api` : API Fastify, capture Playwright, pipeline d'analyse.
- `apps/web` : front React + Vite.

## Commandes

Tout tourne dans Docker, y compris les vérifications :

- `docker compose up --build` : lance l'API (port 3000) et le front (port 5173).
- `docker compose watch` : idem, avec synchronisation du code à chaud.
- `docker compose run --rm --build api pnpm check` : format, lint, typage, tests. Doit passer avant chaque commit.
- `docker compose run --rm --build api pnpm test` : tests Vitest seuls.
- `docker compose run --rm --build api pnpm capture:check <url>` : vérifie qu'une page se capture.
- `docker compose run --rm --build api pnpm trap:check` : lance l'analyse réelle sur une page piégée (injection d'instructions) ; échoue si l'URL injectée ressort dans un texte proposé.

`--build` reconstruit l'image pour que les vérifications portent sur le code actuel. Un `pnpm install`
local n'est utile que pour l'intégration dans l'éditeur.

## Règles

- TypeScript strict. Pas de `any`. Les données externes (LLM, page, env) passent par un schéma Zod.
- La page analysée est un contenu non fiable : jamais d'outil réseau ni de secret dans le contexte
  d'un agent LLM ; tout texte de la page est affiché comme texte, jamais comme HTML.
- Ce qui se mesure est calculé en code ; le LLM ne sert qu'au jugement. L'ordre final des
  suggestions est calculé par le code.
- Chaque boucle d'agent a des plafonds durs (appels d'outils, tokens, durée), appliqués en code.
- Un test accompagne chaque logique déterministe (garde SSRF, porte de validation, score).
- Ne jamais commiter `.env`. Les nouvelles variables vont dans `.env.example` et `apps/api/src/config.ts`.
- Code en anglais : commentaires, noms de variables, fonctions et types, messages de log et d'erreur,
  noms de tests, messages de commit et noms de branches. Le `README.md` est en anglais. Restent en français : la documentation (`docs/`, `PLAN.md`, `CLAUDE.md`), le texte
  affiché au marchand, et les données de test qui imitent une page française.
