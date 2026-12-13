import { Client, neonConfig } from "@neondatabase/serverless";
import ws from "ws";
import { fixtureHttpEndpoint } from "./target.mjs";

/** Dedicated native transaction connections to the exact sealed disposable target. */
export async function connectFixtureDatabase() {
  fixtureHttpEndpoint();
  const value = process.env.CLIENTFLOW_DATABASE_WS_PROXY_PORT ?? "";
  const port = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isInteger(port) || port > 65535)
    throw new Error("An owned local database WebSocket proxy is required.");
  neonConfig.webSocketConstructor = ws;
  neonConfig.wsProxy = () => `127.0.0.1:${port}`;
  neonConfig.useSecureWebSocket = false;
  neonConfig.forceDisablePgSSL = true;
  neonConfig.pipelineConnect = false;
  neonConfig.poolQueryViaFetch = false;
  const client = new Client(process.env.DATABASE_URL);
  try {
    await client.connect();
    await client.query("SET statement_timeout = '10s'");
    await client.query("SET lock_timeout = '5s'");
    return client;
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
}
