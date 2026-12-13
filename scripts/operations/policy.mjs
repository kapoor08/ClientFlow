import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
const ts = createRequire(import.meta.url)("typescript");
export function validCron(expression) {
  if (typeof expression !== "string") return false;
  const fields = expression.trim().split(/\s+/),
    limits = [
      [0, 59],
      [0, 23],
      [1, 31],
      [1, 12],
      [0, 7],
    ];
  return (
    fields.length === 5 &&
    fields.every((field, index) =>
      field.split(",").every((part) => {
        const [range, step, extra] = part.split("/");
        const [minimum, maximum] = limits[index];
        if (
          extra !== undefined ||
          (step !== undefined &&
            (!/^\d+$/.test(step) || Number(step) < 1 || Number(step) > maximum - minimum + 1))
        )
          return false;
        if (range === "*") return true;
        if (!/^\d+(?:-\d+)?$/.test(range)) return false;
        const [start, end = start] = range.split("-").map(Number);
        return start >= minimum && end <= maximum && start <= end;
      }),
    )
  );
}
export function routeMetadata(source) {
  const tree = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  if (tree.parseDiagnostics.length) throw new Error("Invalid cron source.");
  const handlers = new Map(),
    aliases = new Map();
  for (const statement of tree.statements) {
    if (!statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
      continue;
    if (ts.isFunctionDeclaration(statement) && statement.name)
      handlers.set(statement.name.text, statement);
    if (ts.isVariableStatement(statement))
      for (const item of statement.declarationList.declarations)
        if (ts.isIdentifier(item.name) && item.initializer && ts.isIdentifier(item.initializer))
          aliases.set(item.name.text, item.initializer.text);
  }
  function guarded(name, seen = new Set()) {
    if (seen.has(name)) return false;
    seen.add(name);
    if (aliases.has(name)) return guarded(aliases.get(name), seen);
    const body = handlers.get(name)?.body?.statements;
    const declaration = body?.[0]?.declarationList?.declarations?.[0];
    const call = declaration?.initializer;
    const denial = body?.[1];
    const returned = denial?.thenStatement;
    return Boolean(
      declaration &&
      ts.isIdentifier(declaration.name) &&
      call &&
      ts.isCallExpression(call) &&
      ts.isIdentifier(call.expression) &&
      call.expression.text === "assertCronAuth" &&
      denial &&
      ts.isIfStatement(denial) &&
      ts.isIdentifier(denial.expression) &&
      denial.expression.text === declaration.name.text &&
      returned &&
      ts.isReturnStatement(returned) &&
      returned.expression?.getText(tree) === declaration.name.text,
    );
  }
  const methods = [...new Set([...handlers.keys(), ...aliases.keys()])]
    .filter((name) => ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(name))
    .sort();
  return { methods, guarded: methods.length > 0 && methods.every((name) => guarded(name)) };
}
export function checkInventory(root) {
  const catalog = JSON.parse(readFileSync(resolve(root, "config/cron-jobs.json"), "utf8"));
  if (
    catalog.version !== 1 ||
    catalog.timezone !== "UTC" ||
    !Array.isArray(catalog.jobs) ||
    !catalog.jobs.length
  )
    throw new Error("Invalid operations catalog.");
  const actual = readdirSync(resolve(root, "app/api/cron"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const ids = catalog.jobs.map((job) => job.id).sort();
  if (new Set(ids).size !== ids.length || JSON.stringify(actual) !== JSON.stringify(ids))
    throw new Error("Cron route inventory drift.");
  const deployment = JSON.parse(readFileSync(resolve(root, "vercel.json"), "utf8"));
  const jobs = catalog.jobs.map((job) => {
    if (
      !/^[a-z][a-z-]+$/.test(job.id) ||
      !validCron(job.cron) ||
      !job.ownerRole ||
      !job.purpose ||
      !Number.isInteger(job.maxGapSeconds) ||
      job.maxGapSeconds <= 0 ||
      !Number.isInteger(job.maxDurationSeconds) ||
      job.maxDurationSeconds <= 0
    )
      throw new Error("Invalid job policy.");
    const file = `app/api/cron/${job.id}/route.ts`;
    const metadata = routeMetadata(readFileSync(resolve(root, file), "utf8"));
    if (!metadata.guarded || !metadata.methods.includes("POST"))
      throw new Error("Cron authentication/method drift.");
    if (deployment.functions?.[file]?.maxDuration !== job.maxDurationSeconds)
      throw new Error("Cron runtime budget drift.");
    if (job.inngest) {
      const source = readFileSync(
        resolve(root, `server/queue/functions/${job.inngest.file}.ts`),
        "utf8",
      );
      if (!source.includes(`id: "${job.inngest.id}"`) || !source.includes(`cron: "${job.cron}"`))
        throw new Error("Inngest schedule inventory drift.");
    }
    return {
      id: job.id,
      methods: metadata.methods,
      maxDurationSeconds: job.maxDurationSeconds,
      alternative: Boolean(job.inngest),
    };
  });
  const directory = resolve(root, "server/queue/functions");
  const scheduled = readdirSync(directory)
    .filter((name) => name.endsWith(".ts"))
    .filter((name) => {
      const tree = ts.createSourceFile(
        name,
        readFileSync(resolve(directory, name), "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      let found = false;
      function visit(node) {
        if (
          ts.isPropertyAssignment(node) &&
          node.name.getText(tree) === "cron" &&
          ts.isStringLiteral(node.initializer)
        )
          found = true;
        ts.forEachChild(node, visit);
      }
      visit(tree);
      return found;
    })
    .sort();
  const expected = catalog.jobs
    .filter((job) => job.inngest)
    .map((job) => `${job.inngest.file}.ts`)
    .sort();
  if (JSON.stringify(scheduled) !== JSON.stringify(expected))
    throw new Error("Uninventoried queue schedule.");
  return {
    catalog,
    report: {
      jobs: jobs.length,
      inngestAlternatives: jobs.filter((job) => job.alternative).length,
      sourceInventoryPassed: true,
      hostedState: "unverified",
    },
  };
}
export function classifyCronResult(status, body) {
  if (status < 200 || status >= 300 || !body || body.ok !== true) return "failed";
  function partial(value) {
    if (!value || typeof value !== "object") return value === "error";
    return Object.entries(value).some(
      ([key, child]) =>
        (["errors", "failed", "failures"].includes(key) &&
          typeof child === "number" &&
          child > 0) ||
        partial(child),
    );
  }
  if (partial(body)) return "partial";
  if (body.skipped) return "skipped";
  function skipped(value) {
    if (!value || typeof value !== "object") return value === "skipped";
    return Object.entries(value).some(
      ([key, child]) => (key === "skipped" && Boolean(child)) || skipped(child),
    );
  }
  // A job can finish its database work while omitting a provider subtask,
  // such as nightly housekeeping's stripeReconciled: "skipped" result.
  return skipped(body) ? "partial" : "succeeded";
}
const reference = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(value);
export function evaluateReadiness(evidence, catalog, expectedSha, now = new Date()) {
  const ids = [
    "release",
    "secrets",
    "alerts",
    "backups",
    "drills",
    ...catalog.jobs.map((job) => `schedule/${job.id}`),
  ];
  const pending = [];
  const current = now.getTime();
  const fresh = (value, maxAge = 7 * 86400000) => {
    const stamp = Date.parse(value);
    return Number.isFinite(stamp) && stamp <= current + 300000 && current - stamp <= maxAge;
  };
  if (!Number.isFinite(current) || evidence?.version !== 1 || !Array.isArray(evidence.checks))
    throw new Error("Invalid operations evidence.");
  if (
    !/^[a-f0-9]{40}$/.test(expectedSha || "") ||
    evidence.sourceSha !== expectedSha ||
    !reference(evidence.environment)
  )
    pending.push("environment/source");
  const checks = new Map();
  for (const item of evidence.checks) {
    if (
      !ids.includes(item.id) ||
      checks.has(item.id) ||
      Object.keys(item).some(
        (key) => !["id", "status", "owner", "verifiedAt", "evidenceRef", "details"].includes(key),
      )
    )
      throw new Error("Unknown, duplicate or unsupported evidence field.");
    checks.set(item.id, item);
  }
  for (const id of ids) {
    const item = checks.get(id),
      detail = item?.details;
    let valid =
      item?.status === "verified" &&
      reference(item.owner) &&
      reference(item.evidenceRef) &&
      fresh(item.verifiedAt) &&
      detail &&
      typeof detail === "object";
    if (valid && id === "release")
      valid =
        detail.sourceSha === expectedSha &&
        reference(detail.provider) &&
        reference(detail.deploymentRef) &&
        detail.ready === true &&
        detail.promotionControlled === true &&
        reference(detail.rollbackRef);
    if (valid && id === "secrets")
      valid =
        Array.isArray(detail.names) &&
        [
          "CRON_SECRET",
          "BETTER_AUTH_SECRET",
          "UPSTASH_REDIS_REST_URL",
          "UPSTASH_REDIS_REST_TOKEN",
        ].every((name) => detail.names.includes(name)) &&
        ["DATABASE_URL", "NEON_DATABASE_URL"].some((name) => detail.names.includes(name)) &&
        detail.featureProviderReview === true &&
        detail.rotationVerified === true &&
        detail.leastPrivilegeVerified === true &&
        reference(detail.secretStoreRef);
    if (valid && id === "alerts")
      valid =
        detail.failureDelivered === true &&
        detail.missedRunDelivered === true &&
        reference(detail.destinationRef);
    if (valid && id === "backups")
      valid =
        reference(detail.provider) &&
        reference(detail.backupRef) &&
        detail.encrypted === true &&
        Number.isFinite(detail.retentionHours) &&
        detail.retentionHours > 0 &&
        Number.isFinite(detail.rpoSeconds) &&
        detail.rpoSeconds > 0 &&
        Number.isFinite(detail.rtoSeconds) &&
        detail.rtoSeconds > 0 &&
        fresh(detail.latestBackupAt, detail.rpoSeconds * 1000) &&
        fresh(detail.restoreCompletedAt, 30 * 86400000) &&
        Number.isFinite(detail.observedRpoSeconds) &&
        detail.observedRpoSeconds >= 0 &&
        detail.observedRpoSeconds <= detail.rpoSeconds &&
        Number.isFinite(detail.observedRtoSeconds) &&
        detail.observedRtoSeconds >= 0 &&
        detail.observedRtoSeconds <= detail.rtoSeconds &&
        detail.integrityVerified === true &&
        ["database", "object-storage", "secrets-and-config"].every((scope) =>
          detail.scopes?.includes(scope),
        );
    if (valid && id === "drills")
      valid =
        detail.cronPassed === true &&
        detail.restorePassed === true &&
        detail.sourceSha === expectedSha &&
        fresh(detail.completedAt);
    if (valid && id.startsWith("schedule/")) {
      const job = catalog.jobs.find((job) => id === `schedule/${job.id}`);
      valid =
        detail.enabled === true &&
        detail.cron === job.cron &&
        detail.timezone === "UTC" &&
        reference(detail.scheduleRef) &&
        detail.bodyChecked === true &&
        detail.lastOutcome === "succeeded" &&
        detail.unauthorizedDenied === true &&
        detail.missedRunAlertDelivered === true &&
        detail.failureAlertDelivered === true &&
        fresh(detail.successfulInvocationAt, job.maxGapSeconds * 1000);
      if (detail.provider === "http") valid &&= detail.method === "POST";
      else if (detail.provider === "inngest")
        valid &&=
          Boolean(job.inngest) &&
          detail.functionId === job.inngest.id &&
          ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY"].every((name) =>
            checks.get("secrets")?.details?.names?.includes(name),
          );
      else valid = false;
      if (job.id === "status-email-heartbeat")
        valid &&=
          reference(detail.recipientRef) &&
          Number.isFinite(detail.signalStaleAfterSeconds) &&
          detail.signalStaleAfterSeconds > job.maxGapSeconds;
      if (job.optional && detail.enabled === false)
        valid =
          detail.disabledReviewed === true &&
          detail.signalMonitoringDisabled === true &&
          reference(detail.disableReasonRef);
    }
    if (!valid) pending.push(id);
  }
  return {
    requiredChecks: ids.length + 1,
    pendingChecks: pending.length,
    readyByOperatorEvidence: pending.length === 0,
    liveAccountVerifiedByTool: false,
  };
}
