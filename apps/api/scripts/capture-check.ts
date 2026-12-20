/**
 * Captures product pages exactly as an analysis does (egress proxy, two screen sizes) and prints
 * what the analysis would receive about each: block counts and measured facts. No LLM call.
 *
 * Usage (in Docker):
 *   docker compose run --rm --build api pnpm capture:check <url> [<url> ...]
 */
import { VIEWPORTS } from "@webyn-cro/shared";
import { CaptureError, capturePage } from "../src/capture/capture";

const urls = process.argv.slice(2);
if (urls.length === 0) {
  console.error("Usage: pnpm capture:check <url> [<url> ...]");
  process.exit(1);
}

let failed = 0;
for (const url of urls) {
  const started = Date.now();
  try {
    // CHROMIUM_EXECUTABLE_PATH: another Chromium binary, as in the tests (unset in Docker).
    const snapshot = await capturePage(url, {
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    });
    const blocks = Object.fromEntries(
      VIEWPORTS.map((viewport) => [
        viewport,
        snapshot.blocks.filter((block) => block.viewport === viewport).length,
      ]),
    );
    const { finalUrl, status, title, truncated, facts } = snapshot;
    const durationMs = Date.now() - started;
    console.log(
      JSON.stringify(
        { url, finalUrl, status, title, blocks, truncated, facts, durationMs },
        null,
        2,
      ),
    );
  } catch (error) {
    failed += 1;
    const code = error instanceof CaptureError ? error.code : "UNEXPECTED";
    const message = error instanceof Error ? error.message : String(error);
    console.log(JSON.stringify({ url, error: code, message, durationMs: Date.now() - started }));
  }
}

console.log(`\n${urls.length - failed}/${urls.length} page(s) captured.`);
process.exit(failed === 0 ? 0 : 2);
