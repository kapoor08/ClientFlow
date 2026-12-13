// Loaded only by the isolated smoke runner's migration subprocesses.
import { neonConfig } from "@neondatabase/serverless";
import { createRequire } from "node:module";
import ws from "ws";
const require = createRequire(import.meta.url);
const port = Number(process.env.CLIENTFLOW_MIGRATION_PROXY_PORT);
if (
  process.env.CLIENTFLOW_MIGRATION_SMOKE !== "1" ||
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535
)
  throw new Error("Local migration transport requires the isolated smoke runner.");
// drizzle-kit can resolve the CommonJS or ESM entry depending on its loader.
for (const config of [neonConfig, require("@neondatabase/serverless").neonConfig]) {
  config.webSocketConstructor = ws;
  config.wsProxy = () => `127.0.0.1:${port}`;
  config.useSecureWebSocket = false;
  config.forceDisablePgSSL = true;
  config.pipelineConnect = false;
  config.poolQueryViaFetch = false;
}
