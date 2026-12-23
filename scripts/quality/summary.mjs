import { appendFileSync, lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import policy from "./policy.cjs";

const unavailable =
  "Quality evidence is unavailable or invalid. Inspect the first failed setup/build/collection step and the private quality artifact. No passing result is established.";

/** Render only canonical routes/audit names and numbers, never raw report text. */
export function renderQualitySummary(result, profile) {
  const assertions = policy.configuration(profile).ci.assert.assertions;
  if (
    result?.profile !== profile ||
    result.routes !== policy.routes.length ||
    result.runs !== policy.routes.length * 3 ||
    !Array.isArray(result.measurements) ||
    result.measurements.length !== policy.routes.length * Object.keys(assertions).length
  )
    throw new Error(unavailable);
  const rows = new Map();
  for (const row of result.measurements) {
    const budget = assertions[row.audit]?.[1];
    const category = row.audit?.startsWith("categories:");
    if (
      !policy.routes.includes(row.route) ||
      !budget ||
      !Number.isFinite(row.value) ||
      row.value < 0 ||
      ((category || "minScore" in budget) && row.value > 1) ||
      row.threshold !== (budget.minScore ?? budget.maxNumericValue) ||
      row.aggregation !== budget.aggregationMethod
    )
      throw new Error(unavailable);
    const passed =
      "minScore" in budget ? row.value >= budget.minScore : row.value <= budget.maxNumericValue;
    const key = `${row.route}:${row.audit}`;
    if (rows.has(key) || row.passed !== passed) throw new Error(unavailable);
    rows.set(key, row);
  }
  const breaches = [...rows.values()].filter((row) => !row.passed);
  if (result.passed !== (breaches.length === 0)) throw new Error(unavailable);
  const lines = [
    `## Public page quality (${profile})`,
    "",
    `**${result.passed ? "PASSED" : "FAILED"}** — 5 routes, 3 runs per route. Metric/category values are medians; required accessibility audits use the worst repetition.`,
    "",
    "| Route | Performance / 100 | FCP (ms) | LCP (ms) | TBT (ms) | CLS |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const route of policy.routes) {
    const value = (audit) => rows.get(`${route}:${audit}`).value;
    lines.push(
      `| ${route} | ${Math.round(value("categories:performance") * 100)} | ${Math.round(value("first-contentful-paint"))} | ${Math.round(value("largest-contentful-paint"))} | ${Math.round(value("total-blocking-time"))} | ${value("cumulative-layout-shift").toFixed(3)} |`,
    );
  }
  if (breaches.length) {
    lines.push(
      "",
      "### Budget breaches",
      "",
      "| Route | Check | Measured | Required |",
      "| --- | --- | ---: | ---: |",
    );
    for (const row of breaches) {
      const minimum = "minScore" in assertions[row.audit][1];
      lines.push(
        `| ${row.route} | ${row.audit} | ${Number(row.value.toFixed(3))} | ${minimum ? ">=" : "<="} ${row.threshold} |`,
      );
    }
  }
  lines.push(
    "",
    `Inspect the private **public-quality-${profile}** artifact for all three raw JSON/HTML reports per route. A passing push run does not replace a failing PR merge run.`,
    "",
  );
  return { markdown: lines.join("\n"), passed: result.passed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [profile, input, ...extra] = process.argv.slice(2);
  let markdown;
  try {
    if (!input || extra.length) throw new Error(unavailable);
    const stat = lstatSync(input);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
      throw new Error(unavailable);
    const rendered = renderQualitySummary(JSON.parse(readFileSync(input, "utf8")), profile);
    markdown = rendered.markdown;
    process.exitCode = rendered.passed ? 0 : 1;
  } catch {
    markdown = `## Public page quality\n\n**UNAVAILABLE** — ${unavailable}\n`;
    process.exitCode = 2;
  }
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + "\n");
  else console.log(markdown);
}
