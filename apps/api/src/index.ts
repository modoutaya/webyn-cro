import { buildApp } from "./app";
import { loadConfig } from "./config";
import { createDefaultAnalyzer } from "./wiring";

const config = loadConfig();
const app = buildApp(config, { analyze: createDefaultAnalyzer(config) });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await app.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
