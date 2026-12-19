# Journal d'usage de l'agent de code

Une entrée par session : ce qui a été confié à l'agent, ce qu'il a produit, ce qu'il a fallu corriger.

## 2026-12-19 · Phase 0 (Claude)

**Confié :** mise en place du monorepo, schéma Zod, dockerisation, script de vérification de
capture, choix des pages cibles.

**Produit :**

- Monorepo pnpm (`apps/api`, `apps/web`, `packages/shared`), TypeScript strict, ESLint, Prettier, Vitest.
- Schéma `SuggestionDraft` / `Suggestion` avec 6 tests.
- API Fastify avec `GET /health` et configuration validée par Zod (4 tests).
- `Dockerfile` multi-cible (api avec Chromium, web avec Vite) et `compose.yaml` avec `watch`.
- Script `capture:check`.

**Corrigé en cours de route :**

- TypeScript 7 refusé : `typescript-eslint` 8.76 exige TypeScript < 6.1. Version fixée à `~6.0.3`.
- `passWithNoTests` déplacé de la config du projet web vers la config racine de Vitest (option non
  acceptée au niveau projet, détectée par le typage).
- Détection du bouton d'achat : les boutons de Le Slip Français et de Cabaïa disent seulement
  « Ajouter », et ceux de Cabaïa contiennent du JSON de suivi GA4 dans leur texte. Expression
  régulière élargie et libellé limité à sa première ligne, testé sur une page locale.

**Non vérifié dans cette session :**

- Construction des images Docker : le réseau de l'environnement de l'agent bloquait Docker Hub.
- Capture headless des pages réelles : même cause. Le script a été testé sur des pages locales.

## 2026-12-19 · Changement de fournisseur LLM (Claude)

Passage d'Anthropic à OpenAI, à la demande : `LLM_PROVIDER=openai` et `OPENAI_API_KEY` dans la
configuration validée (`apps/api/src/config.ts`), `.env.example`, README et tests mis à jour.

## 2026-12-19 · Un modèle par rôle (Claude)

`LLM_MODEL` remplacé par `LLM_MODEL_ANALYST`, `LLM_MODEL_VERIFIER` et `LLM_MODEL_FAST`, à la
remarque de Mamadou : une variable unique contredisait l'architecture, qui prévoit un modèle fort
pour le jugement et un modèle bon marché pour le tri. Ajout de `modelFor(config, role)`, qui échoue
en nommant la variable manquante (2 tests).

## 2026-12-19 · Premier lancement Docker (Claude)

`docker compose up --build` fonctionne sur la machine de Mamadou (API et front démarrés, `/health`
en 200 via le proxy Vite). `docker compose run --rm api pnpm capture:check …` échouait :
le script n'existait que dans `apps/api`, alors que le conteneur s'exécute depuis la racine.

**Corrigé :**

- Raccourci `capture:check` ajouté au `package.json` racine ; transmission des URL vérifiée.
- `compose.yaml` : reconstruction aussi sur modification du `package.json` racine.
- `capture-check.ts` : le lancement de Chromium était hors du `try`, donc un navigateur absent
  faisait planter le script au lieu de produire une erreur propre. Vérifié en simulant un navigateur absent.

## 2026-12-19 · Phase 0 terminée

Capture headless validée dans Docker par Mamadou : 3/3 pages cibles en 200, JSON-LD Product et
bouton d'achat détectés. Constats reportés dans `docs/target-pages.md`.

## 2026-12-19 · Code en anglais

À la demande de Mamadou, avant le premier commit : commentaires, messages de log et d'erreur, noms
de tests et sorties du script `capture:check` traduits en anglais. Restent en français, à dessein :
le texte affiché au marchand, les données de test qui imitent une page française, et les mots-clés
français que le script détecte (« Ajouter », etc.). Règle ajoutée dans `CLAUDE.md`.

## 2026-12-19 · README cohérent avec Docker

Remarque de Mamadou : le README disait « tout tourne dans Docker » mais demandait `pnpm` en local
pour les vérifications. Les vérifications passent désormais par
`docker compose run --rm --build api pnpm check` ; `pnpm` en local devient optionnel (intégration
éditeur). README traduit en anglais.

`.dockerignore` excluait tous les `.md` : Prettier n'aurait pas vérifié `README.md` ni `CLAUDE.md`
dans le conteneur, d'où un résultat différent du local. Seuls `docs/` et `PLAN.md` restent exclus.
Vérifié en simulant le contexte de l'image (36 fichiers, `pnpm install --frozen-lockfile` puis
`pnpm check` : 12 tests verts). L'image elle-même n'a pas été construite dans cette session.
