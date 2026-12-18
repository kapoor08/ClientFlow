import policy from "./policy.cjs";
const { configuration, origin, routes, lighthouseVersion } = policy;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
export function evaluateReports(reports, profile, now = new Date()) {
  const assertions = configuration(profile).ci.assert.assertions;
  if (
    !Array.isArray(reports) ||
    reports.length !== routes.length * 3 ||
    !Number.isFinite(now.getTime())
  )
    throw new Error("Require three fresh reports for every expected route.");
  const groups = new Map(routes.map((route) => [origin + route, []]));
  const seen = new Set();
  for (const report of reports) {
    const fetched = Date.parse(report?.fetchTime);
    const key = `${report?.requestedUrl}:${report?.fetchTime}`;
    if (
      !groups.has(report?.requestedUrl) ||
      seen.has(key) ||
      !Number.isFinite(fetched) ||
      fetched > now.getTime() + 300000 ||
      now.getTime() - fetched > 86400000 ||
      report.runtimeError ||
      (report.finalDisplayedUrl || report.finalUrl) !== report.requestedUrl ||
      report.configSettings?.formFactor !== profile ||
      report.configSettings?.throttlingMethod !== "simulate" ||
      report.configSettings?.screenEmulation?.mobile !== (profile === "mobile") ||
      report.lighthouseVersion !== lighthouseVersion
    )
      throw new Error("Unexpected, stale, duplicate, redirected or failed Lighthouse report.");
    seen.add(key);
    groups.get(report.requestedUrl).push(report);
  }
  const measurements = [],
    breaches = [];
  for (const [url, runs] of groups) {
    if (runs.length !== 3) throw new Error("Missing route repetitions.");
    for (const [id, [, budget]] of Object.entries(assertions)) {
      const values = runs.map((report) => {
        const category = id.startsWith("categories:");
        const audit = category ? report.categories?.[id.slice(11)] : report.audits?.[id];
        const value = "maxNumericValue" in budget ? audit?.numericValue : audit?.score;
        // Genuine not-applicable audit results are valid, absent audits are not.
        if (!category && audit?.scoreDisplayMode === "notApplicable" && value === null) return 1;
        if (!Number.isFinite(value) || value < 0 || (!("maxNumericValue" in budget) && value > 1))
          throw new Error("Required Lighthouse measurement is missing or invalid.");
        return value;
      });
      const value =
        budget.aggregationMethod === "pessimistic" ? Math.min(...values) : median(values);
      const threshold = budget.minScore ?? budget.maxNumericValue;
      const passed = "minScore" in budget ? value >= threshold : value <= threshold;
      const row = {
        route: new URL(url).pathname,
        audit: id,
        value,
        threshold,
        aggregation: budget.aggregationMethod,
        passed,
      };
      measurements.push(row);
      if (!passed) breaches.push(row);
    }
  }
  return {
    profile,
    routes: routes.length,
    runs: reports.length,
    measurements,
    breaches,
    passed: !breaches.length,
  };
}
