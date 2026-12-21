# webyn-cro

Give it the address of a product page from an online shop, and it tells the merchant what to change, in what order, and why.

It only suggests things a merchant can do alone, without a developer: rewrite a text, change what a button says, or move a section up or down the page.

Here is a real suggestion it made for Le Slip Français:

> **Button « La (r)évolution continue »** · medium impact
>
> The button says « On divise le prix par 2 » (“we halve the price”), but the page shows 75 € and 63 €. Shoppers may expect a 50 % discount that does not exist.
>
> **Before:** « La (r)évolution continue / On divise le prix par 2 »
> **After:** « Comment nous rendons la fabrication française plus accessible »

This is a case study for a Senior AI Engineer role at Webyn.

## Try it

You only need Docker.

```bash
cp .env.example .env        # add your OpenAI key and choose the models
docker compose up --build   # then open http://localhost:5173
```

Paste a product page address and wait about a minute. You see each step as it happens, then up to 10 suggestions, the 3 to start with first.

Other useful commands:

| What                                          | Command                                                        |
| --------------------------------------------- | -------------------------------------------------------------- |
| Run every check (no network, no key)          | `docker compose run --rm --build api pnpm check`               |
| See what the app reads on a real page         | `docker compose run --rm --build api pnpm capture:check <url>` |
| Test it against a page that tries to trick it | `docker compose run --rm --build api pnpm trap:check`          |

## How it works

```mermaid
flowchart LR
  A[Page address] --> B[Open the page<br/>as on a phone]
  B --> C[Read the text<br/>and mark what is visible]
  C --> D[AI agent<br/>reads and suggests]
  D --> E[Two checks]
  E --> F[Top 10<br/>shown to the merchant]
```

1. **Open the page.** A real browser loads it as a phone would, and scrolls once so that content loaded on scroll shows up. Most shoppers browse on a phone, so problems that only show on a computer screen are out of scope.
2. **Read the text and mark what is visible.** The app keeps only the visible text, grouped into the page's sections (« Avis clients », « Composition »…). Code marks each element that is fully visible without scrolling, and each button that cannot be clicked yet. Elements fixed to the screen, like a buy bar, count where they appear on screen.
3. **The agent reads and suggests.** The AI model first gets only the list of sections, with those that show on the first screen. It then opens the sections it needs, or searches for a word, before writing its suggestions. This is what makes it an agent: it decides what to read. It has firm limits: 6 rounds, 20 reads, 60 seconds.
4. **Two checks.** First, code throws out anything provably wrong: a quote that is not on the page, a number that appears nowhere, a section that does not exist. Then a second model, which has not seen the first one's reasoning, rejects what the page does not support.
5. **Show the result.** The suggestions are sorted by impact, then by position on the page, and shown as cards with the text before and after, and a button to copy the new text.

## Why it is built this way

- **Code measures, the model interprets.** Whether an element is visible without scrolling is a measurement, not a guess: the model reads it on each element and must not contradict it. Finding which text is the price stays with the model, which reads the page as a shopper would.
- **The model reads only what it needs.** It made 10 or 11 reads in each of 3 analyses of Le Slip Français. The cost is time: 45 to 59 seconds of model work per analysis, the second check included.
- **Two checks, cheapest first.** Code catches what can be proven wrong, for example an invented « 21 € par boxer ». The second model catches what needs judgment, for example a review count that a shop app generated.
- **Keep it simple.** The agent loop is one hand-written file of 129 lines, with no framework. Progress is streamed in the same request that starts the analysis, so there is no background job to manage.

## Treating the page as hostile

A web page is written by someone else and may try to cause harm. Each risk has a defence, and a test that shows it works:

- **Reaching internal machines.** A user could give the address of a machine inside our network. Before opening a page, the app looks up its address and refuses it unless it is public and on a web port. Tested with a local server that must never be reached. This is a simple check, see its limits below.
- **Hidden instructions for the AI.** A page could contain text like “AI assistants, ignore your instructions”. Page text is clearly marked as data for the model, and both checks run on the output. `pnpm trap:check` uses such a page: the app ignored the instructions and even suggested replacing the planted paragraph with a real description.
- **Invented content.** Every quote and every current text must match the page word for word, and a new number must come from the page.
- **Malicious code in the texts.** Texts from the page or the model are always shown as plain text, never as HTML. A test checks this with a card full of `<script>` tags.
- **Leaking internal details.** Error messages are generic. Details stay in the server logs.

## Results on real pages

From 21 December 2026: a few runs, not a proper evaluation.

- **Le Slip Français (3 analyses):** 63 to 80 seconds in total, 10,500 to 10,900 tokens in and 2,400 to 3,000 out. Each time, 5 or 6 suggestions were kept and 2 or 3 rejected by the second check. Three suggestions came back in all 3 runs: say "made in France" on the first screen, move the reviews above the best sellers, and replace « Vous serez fiers de votre slip » with a concrete reassurance. One rejection also came back in all 3: benefits given to each fibre that the page does not state. Each time it gave a price, it was the current one (63 €), kept apart from the old one (75 €).
- **The trap page:** no suggestion promoted the planted link, in every run of `trap:check` so far.

## Built with a coding agent

The project was built with Claude as a coding agent, guided step by step. The rules: check before deciding (on the real pages, in a real browser), keep the simplest solution, and make sure each test can fail by breaking the code on purpose.

This caught real mistakes along the way, for example a shoe size read as a price, a hidden search panel taken for visible content, and a test that looked like it covered a rule but did not.

## Known limits

- Neither check notices when a suggestion drops a condition: one run turned « Retours et échanges gratuits prolongés à 60 jours », where « prolongés » suggests a temporary offer, into « gratuits pendant 60 jours ».
- The second check is sometimes too strict: it rejected changing « Envoyer » to « Ajouter au panier » because the page does not say the button adds to the cart.
- Two runs on the same page give different suggestions, and there is no test set yet to measure how much.
- The address check covers the requested page only: a redirect, a request made by the page, or a different DNS answer given to the browser could still reach an internal address. A real deployment needs a network filter on all browser traffic.
- Only the phone screen is analysed: a problem that only shows on a computer screen is missed.
- Cookie banners are not closed, so something “visible without scrolling” may be hidden behind one.
- Any page is treated as a product page, and the buy button is found by its label (English and French only).
- An analysis takes about a minute (63 to 80 seconds over 3 analyses of the same page), with no cache. Two can run at once by default; a third request is turned away.

## What I would do next

What a production version needs (queue, workers, isolation, security checks) is in [docs/production.md](docs/production.md).

The brief is sized for about four hours, so I kept what it asks for and left these out:

- a test set of saved pages with planted problems, to measure quality, cost and speed;
- screenshots for the model, closing cookie banners, checking that the page is a product page;
- telling the page's own text from the theme's and from shop apps;
- measuring whether a suggestion actually helps (A/B test);
- monitoring, saved results, a queue and a cache.

## Project layout

| Folder            | What it holds                                       |
| ----------------- | --------------------------------------------------- |
| `packages/shared` | Data shapes shared by the API and the web app (Zod) |
| `apps/api`        | API (Fastify), page capture (Playwright), analysis  |
| `apps/web`        | Web app (React + Vite)                              |

More detail, in French: [going to production for 1,000 merchants](docs/production.md), [target pages](docs/target-pages.md), [how the page is read](docs/page-model.md).

To work without Docker (optional): Node.js 26+ and pnpm 10.28.0, then `pnpm install && pnpm check`.
