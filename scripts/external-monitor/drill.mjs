import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { request } from "node:http";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectMonitor, monitorExitCode } from "./probe.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "test-results/external-monitor/drill-report.json");
const children = new Set();
async function fixture(mode) {
  const env = { CLIENTFLOW_MONITOR_DRILL: "1" };
  for (const key of ["PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP"])
    if (process.env[key]) env[key] = process.env[key];
  const child = fork(resolve(root, "scripts/external-monitor/fixtures/service.mjs"), [mode], {
    env,
    windowsHide: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  children.add(child);
  const port = await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("Owned fixture startup timed out.")), 10000);
    child.once("error", fail);
    child.once("exit", () => fail(new Error("Owned fixture exited early.")));
    child.once("message", (message) => {
      clearTimeout(timer);
      if (!message?.ready || !Number.isInteger(message.port))
        fail(new Error("Invalid owned fixture identity."));
      else ok(message.port);
    });
  });
  return { child, port };
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode) {
    children.delete(child);
    return;
  }
  await new Promise((ok) => {
    child.once("exit", ok);
    child.kill();
  });
  children.delete(child);
}
function localRequest(port, path, method = "GET") {
  return new Promise((ok, fail) => {
    const req = request(
      { hostname: "127.0.0.1", port, path, method, agent: false, timeout: 2000 },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 65536) {
            res.destroy();
            fail(new Error("Owned fixture response too large."));
          } else chunks.push(chunk);
        });
        res.on("error", fail);
        res.on("end", () =>
          ok({
            status: res.statusCode,
            type: String(res.headers["content-type"] || ""),
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("Owned request timed out.")));
    req.on("error", fail);
    req.end(method === "POST" ? "synthetic-attention-only" : undefined);
  });
}
export async function runMonitorDrill() {
  mkdirSync(dirname(output), { recursive: true });
  rmSync(output, { force: true });
  try {
    let app = await fixture("application");
    const communication = await fixture("communication");
    const config = {
      origin: "https://application.fixture.test",
      fallback: "https://communication.fixture.test/",
    };
    // This adapter maps two exact synthetic hostnames to child-owned loopback
    // ports. It is never exposed by production config, CLI flags or environment.
    const transport = (value) => {
      const url = new URL(value);
      if (url.origin === config.origin) return localRequest(app.port, url.pathname);
      if (url.href === config.fallback) return localRequest(communication.port, "/");
      throw new Error("Unowned fixture destination.");
    };
    const collect = () => collectMonitor(config, transport, async () => {});
    assert.equal(monitorExitCode(await collect()), 0);
    await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error("Fixture update timed out.")), 5000);
      app.child.once("message", () => {
        clearTimeout(timer);
        ok();
      });
      app.child.send({ type: "database", available: false });
    });
    const dbOutage = await collect();
    assert.equal(monitorExitCode(dbOutage), 1);
    assert.equal(dbOutage.rounds[0].application, true);
    assert.equal(dbOutage.rounds[0].databaseReadiness, false);
    assert.equal(dbOutage.fallbackReachable, true);
    await localRequest(communication.port, "/alert-drill", "POST");
    await stop(app.child);
    const appOutage = await collect();
    assert.equal(monitorExitCode(appOutage), 1);
    assert.equal(appOutage.rounds[0].application, false);
    assert.equal(appOutage.fallbackReachable, true);
    await localRequest(communication.port, "/alert-drill", "POST");
    const alerts = JSON.parse(
      (await localRequest(communication.port, "/alert-drill-count")).body,
    ).alerts;
    assert.equal(alerts, 2);
    app = await fixture("application");
    assert.equal(monitorExitCode(await collect()), 0);
    await stop(communication.child);
    const communicationFailure = await collect();
    assert.equal(communicationFailure.applicationState, "reachable");
    assert.equal(communicationFailure.fallbackReachable, false);
    assert.equal(monitorExitCode(communicationFailure), 1);
    const report = {
      passed: true,
      scope: "owned-loopback-fixtures",
      simulatedDatabaseFailureDetected: true,
      appProcessFailureDetected: true,
      fallbackSurvivedOutages: true,
      localAlertReceipts: alerts,
      recoveryDetected: true,
      fallbackFailureDetected: true,
      realDatabaseOutageTested: false,
      liveNotificationDeliveryVerified: false,
    };
    writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify(report));
  } finally {
    await Promise.all([...children].map(stop));
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runMonitorDrill();
  } catch {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(
      output,
      JSON.stringify({
        passed: false,
        status: "unavailable",
        liveNotificationDeliveryVerified: false,
      }) + "\n",
    );
    console.error("Independent outage drill failed; no live delivery was established.");
    process.exitCode = 1;
  }
}
