import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
if (
  process.env.CLIENTFLOW_MONITOR_DRILL !== "1" ||
  !process.send ||
  !["application", "communication"].includes(process.argv[2])
)
  throw new Error("Owned monitor fixtures require the drill runner.");
const application = process.argv[2] === "application";
const html = readFileSync(
  fileURLToPath(new URL("../../../emergency-status/index.html", import.meta.url)),
  "utf8",
);
let database = true,
  alerts = 0;
process.on("message", (message) => {
  if (application && message?.type === "database") {
    database = message.available === true;
    process.send({ updated: true });
  }
});
const server = createServer((req, res) => {
  if (application && req.url === "/api/health") {
    res.writeHead(database ? 200 : 503, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(
      JSON.stringify({
        status: database ? "ok" : "degraded",
        db: database ? "ok" : "fail",
        ts: new Date().toISOString(),
      }),
    );
    return;
  }
  if (!application && req.url === "/alert-drill" && req.method === "POST") {
    let bytes = 0;
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 4096) req.destroy();
    });
    req.on("end", () => {
      alerts++;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ received: true, alerts }));
    });
    return;
  }
  if (!application && req.url === "/alert-drill-count") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ alerts }));
    return;
  }
  if (req.url !== "/") {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  res.end(
    application
      ? "<!doctype html><html lang='en'><title>Owned app fixture</title><main>Application fixture</main></html>"
      : html,
  );
});
server.listen(0, "127.0.0.1", () => process.send({ ready: true, port: server.address().port }));
