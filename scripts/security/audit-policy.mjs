import { createHash } from "node:crypto";

export const severityOrder = ["info", "low", "moderate", "high", "critical"];
export const remediationDays = { info: 90, low: 90, moderate: 30, high: 7, critical: 3 };
const day = 86400000;
const fail = (message) => {
  throw new Error(message);
};
const text = (value) => typeof value === "string" && value.trim().length > 0;
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const lockfileDigest = (lockfile) => hash(lockfile);
function date(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) fail("Security dates must use YYYY-MM-DD.");
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value)
    fail("Invalid security date.");
  return parsed;
}
export function normalizeAudit(report, exitCode) {
  if (
    ![0, 1].includes(exitCode) ||
    report?.error ||
    report?.auditReportVersion !== 2 ||
    !report.vulnerabilities ||
    Array.isArray(report.vulnerabilities) ||
    typeof report.vulnerabilities !== "object"
  )
    fail("Audit unavailable or invalid; no clean result can be established.");
  const records = Object.entries(report.vulnerabilities);
  const counts = report.metadata?.vulnerabilities;
  if (
    !counts ||
    !Number.isInteger(report.metadata?.dependencies?.total) ||
    report.metadata.dependencies.total < 1 ||
    counts.total !== records.length ||
    (exitCode === 0) !== (records.length === 0)
  )
    fail("Audit metadata or exit status is inconsistent.");
  for (const severity of severityOrder) {
    if (
      !Number.isInteger(counts[severity]) ||
      counts[severity] < 0 ||
      counts[severity] !== records.filter(([, row]) => row.severity === severity).length
    )
      fail("Audit severity counts are inconsistent.");
  }
  function causes(name, visited = new Set()) {
    if (visited.has(name)) return [];
    const row = report.vulnerabilities[name];
    if (!row || !Array.isArray(row.via) || !row.via.length)
      fail("Audit advisory graph is incomplete.");
    const next = new Set(visited).add(name);
    return row.via.flatMap((item) => {
      if (typeof item === "string") return causes(item, next);
      const id =
        typeof item?.url === "string"
          ? item.url.match(/^https:\/\/github\.com\/advisories\/(GHSA-[a-z0-9-]+)$/)?.[1]
          : undefined;
      if (!id || !severityOrder.includes(item.severity) || !text(item.range))
        fail("Audit advisory identity is invalid or unsupported.");
      return [{ id, severity: item.severity, url: item.url }];
    });
  }
  return records
    .map(([name, row]) => {
      if (
        row.name !== name ||
        !severityOrder.includes(row.severity) ||
        !text(row.range) ||
        !Array.isArray(row.nodes) ||
        !row.nodes.length ||
        row.nodes.some((node) => !text(node) || !node.startsWith("node_modules/"))
      )
        fail("Audit package scope is malformed.");
      const roots = causes(name);
      if (!roots.length) fail("Audit package has no resolvable advisory.");
      const severity =
        severityOrder[
          Math.max(
            severityOrder.indexOf(row.severity),
            ...roots.map((root) => severityOrder.indexOf(root.severity)),
          )
        ];
      const scope = {
        package: name,
        severity,
        range: row.range,
        nodes: [...new Set(row.nodes)].sort(),
        advisories: [...new Set(roots.map((root) => root.id))].sort(),
      };
      return { ...scope, fingerprint: hash(scope) };
    })
    .sort((a, b) => a.package.localeCompare(b.package));
}
/** Triage is observation, not permission to defer high/critical findings. */
export function evaluateAudit(envelope, lockfile, registry, policy, now = new Date()) {
  const current = now.getTime();
  if (!Number.isFinite(current)) fail("Invalid security clock.");
  const captured = Date.parse(envelope?.capturedAt);
  const lockHash = lockfileDigest(lockfile);
  if (
    !Number.isFinite(captured) ||
    captured > current + 300000 ||
    current - captured > day ||
    envelope.lockfileSha256 !== lockHash
  )
    fail("Audit is stale or does not describe the current lockfile.");
  const findings = normalizeAudit(envelope.report, envelope.npmExitCode);
  if (
    registry?.version !== 1 ||
    !Array.isArray(registry.entries) ||
    policy?.version !== 1 ||
    !Array.isArray(policy.exceptions)
  )
    fail("Invalid security registers.");
  if (Object.keys(policy).some((key) => !["version", "exceptions"].includes(key)))
    fail("Unsupported exception-policy field.");
  const triage = new Map();
  for (const entry of registry.entries) {
    if (
      !text(entry.package) ||
      !text(entry.owner) ||
      !text(entry.tracking) ||
      triage.has(entry.package) ||
      date(entry.firstSeen) > current
    )
      fail("Invalid or duplicate triage entry.");
    triage.set(entry.package, entry);
  }
  const exceptions = new Map();
  for (const entry of policy.exceptions) {
    const approved = date(entry.approvedAt),
      expiry = date(entry.expiresAt);
    if (
      !text(entry.package) ||
      !text(entry.owner) ||
      !text(entry.reason) ||
      !text(entry.mitigation) ||
      !text(entry.review) ||
      !/^[a-f0-9]{64}$/.test(entry.fingerprint || "") ||
      entry.lockfileSha256 !== lockHash ||
      exceptions.has(entry.package) ||
      approved > current ||
      expiry <= current ||
      expiry <= approved ||
      expiry - approved > 7 * day
    )
      fail("Exception is invalid, expired, too broad or outside its seven-day review window.");
    const finding = findings.find((finding) => finding.package === entry.package);
    if (!finding || finding.fingerprint !== entry.fingerprint || finding.severity === "critical")
      fail("Exception no longer matches an eligible finding.");
    exceptions.set(entry.package, entry);
  }
  const rows = findings.map((finding) => {
    const entry = triage.get(finding.package);
    const due = entry ? date(entry.firstSeen) + remediationDays[finding.severity] * day : undefined;
    const reasons = [];
    if (!entry) reasons.push("untriaged");
    if (["high", "critical"].includes(finding.severity)) reasons.push("severity");
    if (due !== undefined && current >= due) reasons.push("remediation-overdue");
    const exception = exceptions.get(finding.package);
    const excepted = Boolean(exception && entry && reasons.length);
    return {
      ...finding,
      owner: entry?.owner ?? null,
      firstSeen: entry?.firstSeen ?? null,
      dueAt: due === undefined ? null : new Date(due).toISOString(),
      reasons,
      status: excepted ? "excepted" : reasons.length ? "blocked" : "tracked",
      exceptionExpiresAt: excepted ? exception.expiresAt : null,
    };
  });
  return {
    version: 1,
    capturedAt: envelope.capturedAt,
    evaluatedAt: now.toISOString(),
    lockfileSha256: lockHash,
    counts: envelope.report.metadata.vulnerabilities,
    blocked: rows.filter((row) => row.status === "blocked").length,
    findings: rows,
  };
}
