/**
 * Captures product pages exactly as an analysis does (address check, phone screen) and prints
 * what the analysis would receive about each: block count and the blocks on the first screen,
 * with the duration of each capture step. No LLM call.
 *
 * Usage (in Docker):
 *   docker compose run --rm --build api pnpm capture:check <url> [<url> ...]
 */
import { CaptureError, capturePage, type CaptureStep } from "../src/capture/capture";

const urls = process.argv.slice(2);
if (urls.length === 0) {
  console.error("Usage: pnpm capture:check <url> [<url> ...]");
  process.exit(1);
}

let failed = 0;
for (const url of urls) {
  const started = Date.now();
  const stepsMs: Partial<Record<CaptureStep, number>> = {};
  try {
    // CHROMIUM_EXECUTABLE_PATH: another Chromium binary, as in the tests (unset in Docker).
    const snapshot = await capturePage(url, {
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
      onStep: (step, durationMs) => (stepsMs[step] = durationMs),
    });
    const { finalUrl, status, title, truncated, screen } = snapshot;
    const blocks = snapshot.blocks.length;
    // What the model is told is visible without scrolling.
    const firstScreen = snapshot.blocks
      .filter((block) => block.firstScreen)
      .map((block) => `[${block.role}${block.disabled ? ", disabled" : ""}] ${block.text}`);
    const durationMs = Date.now() - started;
    console.log(
      JSON.stringify(
        {
          url,
          finalUrl,
          status,
          title,
          screen,
          blocks,
          truncated,
          firstScreen,
          durationMs,
          stepsMs,
        },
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
