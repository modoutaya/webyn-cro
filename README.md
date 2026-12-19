# webyn-cro

Case study Senior AI Engineer (Webyn) : un produit qui reçoit l'URL d'une page produit e-commerce et dit au marchand quoi changer, dans quel ordre et pourquoi, avec des modifications qu'il peut faire lui-même.

## Démarrage

Prérequis : Docker avec Docker Compose.

```bash
cp .env.example .env        # puis renseigner les LLM_MODEL_* et OPENAI_API_KEY
docker compose up --build   # API sur http://localhost:3000, front sur http://localhost:5173
```

Pour développer avec synchronisation du code à chaud : `docker compose watch`.

Vérifier qu'une page produit se capture en headless :

```bash
docker compose run --rm api pnpm capture:check <url>
```

## Vérifications

```bash
pnpm install
pnpm check   # format, lint, typage, tests
```

## Structure

| Dossier           | Rôle                                                |
| ----------------- | --------------------------------------------------- |
| `packages/shared` | Schémas Zod partagés (contrat LLM ↔ API ↔ front)    |
| `apps/api`        | API Fastify, capture Playwright, pipeline d'analyse |
| `apps/web`        | Front React + Vite                                  |

## Documentation

- [Architecture de l'analyseur CRO agentique](docs/architecture.md)
- [Plan de mise en œuvre](PLAN.md)
- [Pages cibles](docs/target-pages.md)
- [Journal d'usage de l'agent de code](docs/agent-log.md)
