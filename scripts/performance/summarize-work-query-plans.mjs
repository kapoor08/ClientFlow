import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import prettier from "prettier";

const input = "test-results/performance/cf054-work-query-plans.json";
const source = await readFile(input, "utf8");
const report = JSON.parse(source);
if (!report.after?.length) throw new Error("Run the complete CF-054 benchmark first.");
function nodes(value) {
  if (!value || typeof value !== "object") return [];
  return [...(value["Node Type"] ? [value] : []), ...Object.values(value).flatMap(nodes)];
}
function summarize(cases) {
  return cases?.map(
    ({
      name,
      queries,
      returnedRows,
      resultHash,
      databaseMs,
      databaseSamplesMs,
      serviceWallMs,
      serviceSamplesMs,
      plans,
    }) => ({
      name,
      queries,
      returnedRows,
      resultHash,
      databaseMs,
      databaseSamplesMs,
      serviceWallMs,
      serviceSamplesMs,
      plans: plans.map(({ plan }) => ({
        planningMs: plan["Planning Time"],
        executionMs: plan["Execution Time"],
        scans: nodes(plan.Plan)
          .filter((n) => n["Relation Name"])
          .map((n) => ({
            type: n["Node Type"],
            relation: n["Relation Name"],
            alias: n.Alias,
            index: n["Index Name"],
            rows: n["Actual Rows"],
            loops: n["Actual Loops"],
            rowsRemoved: n["Rows Removed by Filter"],
            sharedHitBlocks: n["Shared Hit Blocks"],
            sharedReadBlocks: n["Shared Read Blocks"],
          })),
      })),
    }),
  );
}
const evidence = {
  sourceArtifact: input,
  sourceArtifactSha256: createHash("sha256").update(source).digest("hex"),
  database: report.serverVersion,
  dataset: report.dataset,
  supplementalProfile: report.assignmentHeavyProfile,
  budgets: {
    pageSize: 50,
    aggregateDatabaseMs: 500,
    serviceWallMs: 5000,
    clientsSql: 3,
    otherListSql: 2,
    relatedEnrichmentLoops: 50,
    indexBytes: 64 * 1024 * 1024,
    indexedSamples: 3,
  },
  indexStorage: report.indexStorage,
  original: summarize(report.original),
  pageFirstWithoutIndexes: summarize(report.before),
  indexed: summarize(report.after),
  smallBefore: summarize(report.smallBefore),
  smallAfter: summarize(report.smallAfter),
  assignmentHeavy: summarize(report.assignmentHeavy),
  representativeFullPlans: {
    originalDeepTaskPage: report.original?.find((c) => c.name === "tasks-max-offset"),
    indexedDeepTaskPage: report.after.find((c) => c.name === "tasks-max-offset"),
  },
};
await mkdir("docs/performance", { recursive: true });
const output = "docs/performance/CF054_QUERY_EVIDENCE.json";
await writeFile(
  output,
  await prettier.format(JSON.stringify(evidence), {
    ...(await prettier.resolveConfig(output)),
    filepath: output,
  }),
);
console.log("Wrote docs/performance/CF054_QUERY_EVIDENCE.json");
