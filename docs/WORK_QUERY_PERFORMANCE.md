# Work query performance (CF-054)

CF-054 adds measured indexes and moves task enrichment after page selection. This is a reproducible synthetic PostgreSQL benchmark, not a claim about a measured production incident or a universal production latency SLA.

## Measured problem and changes

The original task list selected enriched rows before applying OFFSET. At the existing maximum offset of 10,000, attachment/comment/assignee subqueries ran for 10,050 rows even though the response contained only 50. The attachment table had no suitable lookup index, so its 100,400 rows were scanned 10,050 times. The original measured database execution sum was **53,956.983 ms**.

The service now selects the authorized, filtered, ordered page IDs inside the same SQL statement, then enriches those IDs. It preserves tenant predicates on the outer query, parent-project eligibility in page selection, existing filters, ordering, response fields, totals and pagination limits. The ID query remains lazy and embedded; it adds no database round trip. Related enrichment runs only for the returned page. File lookup by project also includes its organization predicate so the tenant/project index can serve that path directly.

Migration **0052_work_query_indexes.sql** adds eleven B-tree indexes:

| Table            | Index paths                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| clients          | Live tenant + updated/name/id ordering; live tenant + status + ordering                                |
| projects         | Live tenant + updated/name/id ordering; live tenant + status + ordering; live tenant + client          |
| tasks            | Live root tasks by tenant + board order; tenant + status + board order; tenant + project + board order |
| task_attachments | Tenant + task lookup for correlated counts                                                             |
| project_files    | Tenant + created/id ordering; tenant + project + created/id ordering                                   |

Live partial indexes exclude deleted rows; task board indexes also exclude child tasks. Their conditions match the actual queries. The project/task relationship prefixes also serve page-scoped counts. Every candidate index was selected by at least one captured query in the measured large-tenant matrix. Existing indexes are retained, since other workloads and constraints can depend on them.

## Results and evidence

PostgreSQL **17.12** on Neon HTTP was used. The large tenant contains 5,000 clients, 10,000 projects, 50,000 tasks and 5,000 files; another tenant has the same volume, and a small tenant has 40/80/400/40 respectively. There are also 200,800 comments and 100,400 attachments. Fixtures include status skew, archived rows, dates and recurring search matches. The supplemental profile adds 50,000 assignments and changes 4,000 large-tenant tasks into same-project child tasks.

| Workload                | Original SQL + old indexes (ms) | Page-first SQL + old indexes (ms) | Indexed, worst of 3 samples (ms) |
| ----------------------- | ------------------------------: | --------------------------------: | -------------------------------: |
| Clients, default        |                           3.756 |                             4.738 |                            1.165 |
| Projects, default       |                          10.181 |                            14.199 |                            2.119 |
| Tasks, default          |                         364.530 |                           414.885 |                           31.711 |
| Tasks, status           |                         283.733 |                           342.953 |                            7.488 |
| Tasks, substring search |                         474.374 |                           432.270 |                           96.868 |
| Tasks, offset 10,000    |                      53,956.983 |                           418.824 |                           79.142 |
| Files, default          |                          10.913 |                            15.752 |                            1.130 |

These numbers are the sum of PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` execution times for each service's business queries. Count/list queries may run in parallel, so this conservative sum is not request wall time. Original and unindexed runs use one sample; indexed measurements use the worst of three. Captures are warm, after fixture analysis/vacuum and actual service execution. Plan estimates, actual rows/loops, buffers and chosen indexes are retained in [query evidence](performance/CF054_QUERY_EVIDENCE.json), including full original/indexed deep-task plans. The complete raw capture is generated at `test-results/performance/cf054-work-query-plans.json`.

The main large-tenant matrix has 15 cases, including selective and two-character searches, status/date filtering, project filtering and maximum offset. Four small-tenant cases and four assignment-heavy cases also passed. The largest indexed aggregate database time across these profiles was **100.454 ms**; the largest measured service wall time was **414.136 ms**. The eleven added indexes occupied **36,544,512 bytes (34.9 MiB)** in this fixture. Small-tenant query totals stayed below 1.5 ms of database execution. Search is not uniformly faster: client substring filtering remains scan work and did not improve in this capture.

Original/new common-case response hashes match, and the unindexed/indexed phases assert complete response equality. Each returned ID must belong to the selected fixture tenant and every result stays within the requested page size. PostgreSQL plans must show related enrichment loops bounded by the 50-row measured page, rather than the offset.

## Search strategy and capacity limits

Existing case-insensitive substring and wildcard behavior is retained, including two-character queries. The measured fixes narrow tenant/filter/order paths and bound enrichment, rather than changing search semantics or forcing index scans. Leading-wildcard `ILIKE` still requires filtering; a B-tree on the text itself is not presented as a substring index. The tested 5,000-client/file and 50,000-task tenant fits the budgets without an extension or additional search index write cost.

If search breaches its database budget at the deployment's intended size, capture its actual plan and profile selective versus broad/short terms before adding a search-specific index. PostgreSQL's [trigram indexes](https://www.postgresql.org/docs/17/pgtrgm.html) support non-prefix ILIKE, but terms with no extractable trigrams can still degenerate to a full index scan. Cross-table OR searches also need a measured query strategy. Extension installation, full-text/ranking behavior and changed minimum query length are outside this change. PostgreSQL [partial index guidance](https://www.postgresql.org/docs/17/indexes-partial.html) explains why the query must imply the index predicate; the new indexes use the existing literal lifecycle predicates.

Exact counts and broad searches still scale with eligible tenant data; the 10,000-offset cap and current page caps remain in place. These results cover the stated data size, query variants and cache conditions. They do not measure concurrent load, cold starts, authentication/SSO, live provider operations, production write throughput or every alternative sort. Repeat the benchmark for a larger target tenant or a materially different data distribution.

## Repeatable budgets

The opt-in `vitest.performance.config.ts` workload enforces:

- At most **3 business queries for clients** and **2 for projects/tasks/files**, independent of page row count. It counts actual service SQL; identity/permission context is a fixture and transaction-context setup is not a business query.
- Indexed aggregate database execution below **500 ms** and service execution, including the fixture's Neon round trips, below **5,000 ms** for the measured cases.
- Main-matrix related enrichment loops at most **50**, with result/tenant/page and before/after equality checks.
- Candidate index storage below **64 MiB** for this dataset.

The latency values are test acceptance budgets, not runtime request timeouts or production promises. Indexed profiles take three samples and retain the worst; the sample list is available in the evidence. The benchmark copies pre-existing public index definitions into its owned random schema, excluding `cf054_` candidates, then applies the actual index migration there. Production tables, their triggers and their indexes are not changed. Bulk fixture writes disable user triggers only in the disposable schema; this is a read/index benchmark, not a mutation/outbox throughput test. Existing regular PostgreSQL suites cover domain behavior.

Run against the intended test database (`CLIENTFLOW_TRANSACTION_TEST_DATABASE_URL` overrides the normal connection). On PowerShell:

```powershell
$env:CLIENTFLOW_TRANSACTION_TESTS='1'
$env:CLIENTFLOW_PERFORMANCE_TESTS='1'
$env:CLIENTFLOW_PERFORMANCE_BASELINE_ONLY='0'
npm.cmd test -- --config vitest.performance.config.ts
node scripts/performance/summarize-work-query-plans.mjs
```

The benchmark cleans up its owned schema in `afterAll`. It is separate from normal unit/transaction runs because it seeds hundreds of thousands of rows and consumes database resources. The optional local original-query capture is used for the historical comparison when present; fresh runs always validate page-first unindexed/indexed equality and budgets. A dedicated test database is appropriate for CI capacity testing.

## Rollout

Migration 0052 was **applied to the configured database on 2026-12-02** using **`npm.cmd run db:migrate`** at the user's request. Postflight verified the exact source hash in the migration journal, all eleven index definitions (table, key order/direction and partial predicate), B-tree method, valid/ready state and zero pending repository migrations. For other environments, apply using **`npm run db:migrate`**. Drizzle uses a transaction, so these are regular index builds with a 5-second lock timeout and 60-second statement timeout. They can block writes while building; use a maintenance window and retry after a safe timeout failure. Do not silently replace them with `CREATE INDEX CONCURRENTLY` inside the migration transaction. A larger production deployment can use a separately reviewed concurrent-build/invalid-index recovery plan.

The task page-boundary improvement works before migration; the measured indexed budget requires the indexes to be installed. After deployment, check index definitions/validity and refresh relevant statistics through the normal database maintenance process. No extension, RLS toggle, role change or dependency update is required. There is no automatic index deletion or history rewrite.

CF-054 validation: 3,072 unit tests (94 files), 80 PostgreSQL regressions (three files) and the separate large-data performance suite passed. Application, desktop and integration/performance typechecks, changed-source ESLint and formatting/whitespace checks passed. The implementation checks did not include a production build, dependency update or deployment. The subsequent configured-database migration and postflight are recorded above.
