# webyn-cro

Senior AI Engineer case study (Webyn): a product that takes the URL of an e-commerce product page and tells the merchant what to change, in what order and why, with changes they can make themselves.

## Getting started

Everything runs in Docker. The only prerequisite is Docker with Docker Compose.

```bash
cp .env.example .env        # then fill in the LLM_MODEL_* variables and OPENAI_API_KEY
docker compose up --build   # API on http://localhost:3000, front end on http://localhost:5173
```

To develop with live code sync: `docker compose watch`.

## Commands

| Task                                        | Command                                                                    |
| ------------------------------------------- | -------------------------------------------------------------------------- |
| Start the app                               | `docker compose up --build`                                                |
| Start with live code sync                   | `docker compose watch`                                                     |
| Run all checks (format, lint, types, tests) | `docker compose run --rm --build api pnpm check`                           |
| Run tests only                              | `docker compose run --rm --build api pnpm test`                            |
| Check that a product page can be captured   | `docker compose run --rm --build api pnpm capture:check <url> [<url> ...]` |
| Check the analysis against a trapped page   | `docker compose run --rm --build api pnpm trap:check`                      |

`--build` rebuilds the image first, so the checks run on your current code. Docker's layer cache keeps it fast when dependencies have not changed.

### Optional: local Node.js

Installing dependencies locally is not required to run or check the project. It is only useful for editor integration (type checking, ESLint and Prettier in your IDE). It requires Node.js 22.12+ and pnpm 10.28.0:

```bash
pnpm install
pnpm check
```

## Project structure

| Folder            | Role                                                                     |
| ----------------- | ------------------------------------------------------------------------ |
| `packages/shared` | Shared Zod schemas (contract between the LLM, the API and the front end) |
| `apps/api`        | Fastify API, Playwright capture, analysis pipeline                       |
| `apps/web`        | React + Vite front end                                                   |

## Documentation

Project documentation is written in French.

- [CRO agentic analyzer architecture](docs/architecture.md)
- [Implementation plan](PLAN.md)
- [Target pages](docs/target-pages.md)
- [Egress proxy (SSRF protection)](docs/egress-proxy.md)
- [From a web page to the PageModel](docs/page-model.md)
- [Measured facts](docs/facts.md)
- [Coding agent log](docs/agent-log.md)
