// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import catalog from "../../config/cron-jobs.json";
import {
  checkInventory,
  classifyCronResult,
  evaluateReadiness,
  routeMetadata,
  validCron,
} from "../../scripts/operations/policy.mjs";
import {
  assertOwnedTarget,
  digest,
  pgCommand,
  verifyArchive,
} from "../../scripts/operations/restore-policy.mjs";
import { runOperationsDrill } from "../../scripts/operations/drill.mjs";
import { diagnosticContext } from "../../server/observability/diagnostics";
const { load } = createRequire(import.meta.url)("js-yaml");
const now = new Date("2026-12-08T12:00:00Z"),
  sha = "a".repeat(40);
function evidence() {
  const common = {
    status: "verified",
    owner: "platform-owner",
    verifiedAt: now.toISOString(),
    evidenceRef: "review/fixture-only",
  };
  return {
    version: 1,
    environment: "synthetic-fixture",
    sourceSha: sha,
    checks: [
      {
        ...common,
        id: "release",
        details: {
          sourceSha: sha,
          provider: "fixture",
          deploymentRef: "deployment/fixture",
          ready: true,
          promotionControlled: true,
          rollbackRef: "release/previous",
        },
      },
      {
        ...common,
        id: "secrets",
        details: {
          names: [
            "CRON_SECRET",
            "BETTER_AUTH_SECRET",
            "DATABASE_URL",
            "UPSTASH_REDIS_REST_URL",
            "UPSTASH_REDIS_REST_TOKEN",
            "INNGEST_EVENT_KEY",
            "INNGEST_SIGNING_KEY",
          ],
          featureProviderReview: true,
          rotationVerified: true,
          leastPrivilegeVerified: true,
          secretStoreRef: "vault/fixture",
        },
      },
      {
        ...common,
        id: "alerts",
        details: {
          failureDelivered: true,
          missedRunDelivered: true,
          destinationRef: "channel/fixture",
        },
      },
      {
        ...common,
        id: "backups",
        details: {
          provider: "fixture",
          backupRef: "backup/checkpoint",
          encrypted: true,
          retentionHours: 168,
          rpoSeconds: 900,
          rtoSeconds: 3600,
          latestBackupAt: now.toISOString(),
          restoreCompletedAt: now.toISOString(),
          observedRpoSeconds: 60,
          observedRtoSeconds: 120,
          integrityVerified: true,
          scopes: ["database", "object-storage", "secrets-and-config"],
        },
      },
      {
        ...common,
        id: "drills",
        details: {
          cronPassed: true,
          restorePassed: true,
          sourceSha: sha,
          completedAt: now.toISOString(),
        },
      },
      ...catalog.jobs.map((job) => ({
        ...common,
        id: `schedule/${job.id}`,
        details: {
          enabled: true,
          provider: "http",
          method: "POST",
          cron: job.cron,
          timezone: "UTC",
          scheduleRef: "scheduler/fixture",
          bodyChecked: true,
          lastOutcome: "succeeded",
          recipientRef: "monitor/fixture-recipient",
          unauthorizedDenied: true,
          missedRunAlertDelivered: true,
          failureAlertDelivered: true,
          successfulInvocationAt: now.toISOString(),
          signalStaleAfterSeconds: 100000,
        },
      })),
    ],
  };
}
describe("CF-093 source inventory and evidence boundaries", () => {
  it("validates five-field UTC schedule syntax and numeric bounds", () => {
    for (const job of catalog.jobs) expect(validCron(job.cron)).toBe(true);
    for (const expression of [
      "99 * * * *",
      "0 24 * * *",
      "*/0 * * * *",
      "0 0 0 * *",
      "0 0 * * *;command",
    ])
      expect(validCron(expression)).toBe(false);
  });
  it("inventories all fourteen guarded routes, budgets and three queue alternatives without claiming hosted state", () => {
    expect(checkInventory(process.cwd()).report).toEqual({
      jobs: 14,
      inngestAlternatives: 3,
      sourceInventoryPassed: true,
      hostedState: "unverified",
    });
  });
  it("parses actual exported handlers/aliases and requires authentication before any work", () => {
    const valid =
      "export async function GET(request: Request) { const denied = assertCronAuth(request); if (denied) return denied; return work(); } export const POST = GET;";
    expect(routeMetadata(valid)).toEqual({ methods: ["GET", "POST"], guarded: true });
    expect(routeMetadata(valid.replace("const denied =", "work(); const denied =")).guarded).toBe(
      false,
    );
    expect(
      routeMetadata("/* assertCronAuth(request) */ export async function POST() { return work(); }")
        .guarded,
    ).toBe(false);
    expect(routeMetadata("export const POST = GET; export const GET = POST;").guarded).toBe(false);
  });
  it("requires complete operator evidence while explicitly declining account verification", () => {
    expect(evaluateReadiness(evidence(), catalog, sha, now)).toMatchObject({
      requiredChecks: 20,
      pendingChecks: 0,
      readyByOperatorEvidence: true,
      liveAccountVerifiedByTool: false,
    });
    expect(evaluateReadiness({ version: 1, checks: [] }, catalog, sha, now).pendingChecks).toBe(20);
  });
  it.each([
    "source",
    "stale",
    "owner",
    "reference",
    "backup-age",
    "restore-time",
    "rpo",
    "scope",
    "alert",
    "method",
    "cadence",
    "missing-run",
    "heartbeat-ttl",
    "secret",
  ])("rejects incomplete or inconsistent %s evidence", (kind) => {
    const input = evidence();
    const set = (id: string, changes: object) =>
      Object.assign(input.checks.find((row) => row.id === id)!.details, changes);
    if (kind === "source") input.sourceSha = "b".repeat(40);
    if (kind === "stale") input.checks[0].verifiedAt = "2026-11-01T00:00:00Z";
    if (kind === "owner") input.checks[0].owner = "";
    if (kind === "reference") input.checks[0].evidenceRef = "https://user:secret@example.invalid";
    if (kind === "backup-age") set("backups", { latestBackupAt: "2026-12-08T10:00:00Z" });
    if (kind === "restore-time") set("backups", { observedRtoSeconds: 99999 });
    if (kind === "rpo") set("backups", { observedRpoSeconds: 99999 });
    if (kind === "scope") set("backups", { scopes: ["database"] });
    if (kind === "alert") set("alerts", { missedRunDelivered: false });
    if (kind === "method") set("schedule/nightly-housekeeping", { method: "GET" });
    if (kind === "cadence") set("schedule/domain-outbox", { cron: "0 0 * * *" });
    if (kind === "missing-run")
      set("schedule/domain-outbox", { successfulInvocationAt: "2026-12-08T11:00:00Z" });
    if (kind === "heartbeat-ttl")
      set("schedule/status-email-heartbeat", { signalStaleAfterSeconds: 1800 });
    if (kind === "secret") set("secrets", { names: [] });
    expect(evaluateReadiness(input, catalog, sha, now).readyByOperatorEvidence).toBe(false);
  });
  it("requires registered Inngest identities and secret references for queue alternatives", () => {
    const input = evidence();
    const row = input.checks.find((row) => row.id === "schedule/domain-outbox")!;
    Object.assign(row.details, { provider: "inngest", functionId: "domain-outbox" });
    expect(evaluateReadiness(input, catalog, sha, now).readyByOperatorEvidence).toBe(true);
    Object.assign(row.details, { functionId: "unregistered" });
    expect(evaluateReadiness(input, catalog, sha, now).readyByOperatorEvidence).toBe(false);
  });
  it("rejects unknown/duplicate evidence records", () => {
    const input = evidence();
    input.checks.push(input.checks[0]);
    expect(() => evaluateReadiness(input, catalog, sha, now)).toThrow();
  });
  it("permits an optional heartbeat only with a current reviewed disabled-signal decision", () => {
    const input = evidence();
    const row = input.checks.find((item) => item.id === "schedule/status-email-heartbeat")!;
    Object.assign(row.details, {
      enabled: false,
      disabledReviewed: true,
      signalMonitoringDisabled: true,
      disableReasonRef: "review/signal-disabled",
    });
    expect(evaluateReadiness(input, catalog, sha, now).readyByOperatorEvidence).toBe(true);
    Object.assign(row.details, { disabledReviewed: false });
    expect(evaluateReadiness(input, catalog, sha, now).readyByOperatorEvidence).toBe(false);
  });
  it.each([
    [200, { ok: true }, "succeeded"],
    [200, { ok: true, deleted: "error" }, "partial"],
    [200, { ok: true, failed: 1 }, "partial"],
    [200, { ok: true, skipped: "unconfigured" }, "skipped"],
    [200, { ok: true, clientsPurged: 2, stripeReconciled: "skipped" }, "partial"],
    [200, { ok: true, results: [{ skipped: "provider_disabled" }] }, "partial"],
    [200, { ok: true, results: { skipped: 2, succeeded: 1 } }, "partial"],
    [200, { ok: true, results: { skipped: 0, failed: 0, succeeded: 1 } }, "succeeded"],
    [200, { ok: true, results: { skipped: false } }, "succeeded"],
    [200, { ok: true, skipped: "unconfigured", results: { errors: 1 } }, "partial"],
    [200, { ok: false }, "failed"],
    [503, { ok: true }, "failed"],
  ])("classifies cron outcome %s without printing its body", (status, body, expected) => {
    expect(classifyCronResult(status, body)).toBe(expected);
  });
  it("retains every reviewed cron identity and excludes arbitrary labels from diagnostics", () => {
    for (const job of catalog.jobs)
      expect(diagnosticContext({ cron: job.id })).toMatchObject({ cron: job.id });
    expect(diagnosticContext({ cron: "untrusted-secret" })).not.toHaveProperty("cron");
  });
  it("puts only synthetic operations drills and scoped evidence in the disposable CI job", () => {
    const ci = load(readFileSync(".github/workflows/ci.yml", "utf8"));
    const steps = ci.jobs["migration-smoke"].steps;
    expect(steps).toContainEqual(
      expect.objectContaining({
        run: "npm run ops:drill",
        env: expect.objectContaining({ CLIENTFLOW_OPERATIONS_DRILL: "1" }),
      }),
    );
    const upload = steps.find(
      (row: { with?: { name?: string } }) => row.with?.name === "isolated-operations-drill",
    );
    expect(upload.with.path).toBe("test-results/operations/drill-summary.json");
  });
});
describe("CF-093 restore drill admission", () => {
  it("allows only local generated fixture targets and fixed pg_dump/pg_restore commands", async () => {
    const name = `cf083_${"a".repeat(32)}`;
    expect(
      assertOwnedTarget(`postgresql://cf083:cf083-test-only@127.0.0.1:5432/${name}`).pathname,
    ).toBe(`/${name}`);
    for (const target of [
      "postgresql://production.invalid/app",
      `postgresql://cf083:cf083-test-only@127.0.0.1:5432/production`,
    ])
      expect(() => assertOwnedTarget(target)).toThrow();
    expect(() => pgCommand("pg_restore", "production", "a".repeat(64))).toThrow();
    expect(() => pgCommand("pg_restore", name, "container;echo unsafe")).toThrow();
    const command = pgCommand("pg_restore", name, "b".repeat(64));
    expect(command.command).toBe("docker");
    expect(command.args).toContain("--exit-on-error");
    expect(command.args.at(-1)).toBe(name);
    if (process.env.CLIENTFLOW_OPERATIONS_DRILL !== "1")
      await expect(runOperationsDrill()).rejects.toThrow("Opt in");
  });
  it("rejects corrupted, unexpected or oversized archive bytes before pg_restore", () => {
    const bytes = Buffer.from("PGDMPsynthetic-policy-fixture");
    expect(() => verifyArchive(bytes, digest(bytes))).not.toThrow();
    const corrupt = Buffer.from(bytes);
    corrupt[10] ^= 1;
    expect(() => verifyArchive(corrupt, digest(bytes))).toThrow();
    expect(() => verifyArchive(Buffer.from("not-an-archive"), digest(bytes))).toThrow();
  });
});
