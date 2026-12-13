# Manual invoice numbering (CF-032)

Manual invoices use an organization counter and durable number registry installed by migration `0040_manual_invoice_numbering.sql`. PostgreSQL allocates the number inside the invoice INSERT transaction. The service reads the assigned number with RETURNING for its audit event; it no longer loads historical invoice numbers into JavaScript.

## Number contract

- Each organization has its own sequence: `INV-0001`, `INV-0002`, continuing to `INV-10000` and beyond. A row lock serializes allocations within that organization. Sequence order describes database allocation, not HTTP response completion order.
- A blank create number requests automatic allocation. Custom labels are optional, case sensitive, limited to 64 characters without control characters, and trimmed by the application. Database keys trim surrounding ordinary spaces. Historical labels are preserved byte for byte in invoice rows.
- The numeric `INV-<digits>` namespace is reserved. New explicit numeric labels must use the canonical padded format, be positive, and exceed the organization's high water mark. For example, choosing `INV-0200` makes the next automatic number `INV-0201`. Lower gaps cannot be backfilled. Other prefixes do not advance the sequence.
- A partial unique index protects current manual `(organization_id, btrim(number))` pairs. A separate registry reserves every committed manual label and its invoice ID, including deleted drafts. Provider invoices have an independent namespace and continue using their external provider identity.
- Number, invoice ID, organization and manual classification are immutable for manual invoices. Provider invoices cannot be converted into manual invoices by an UPDATE. Counter rewinds and registry removal are rejected while the organization exists.
- A failed INSERT or later transaction failure rolls back invoice, counter and registry together. Allocation is monotonic, not guaranteed gapless: custom jumps and ignored INSERTs can leave gaps. This is not request deduplication; retrying a committed unkeyed create after a lost response can create another invoice.
- The counter is a signed PostgreSQL bigint. Exhaustion fails closed. Application code does not convert its value to an unsafe JavaScript number.

## Retention and voiding

Only never-issued drafts can be deleted. Their numbers remain reserved. The registry records the first non-draft status or sent/paid metadata; resetting an issued record to draft cannot make it deletable. Existing historical issuance can only be inferred from retained state and timestamps.

Unpaid manual invoices can be voided through `PATCH /api/invoices/:id` with `{ "action": "void" }`. Voiding retains the invoice and number and is terminal. Paid invoices require a future correction/refund workflow. The UI offers deletion for drafts and voiding for unpaid records; database guards enforce these rules for older callers as well. Permanent organization deletion ends its namespace and cascades its registry/counter.

These are identity and retention rules. Monetary input validation and rounding are covered by CF-033 in `INVOICE_INPUT_VALIDATION.md`; CF-034 transition rules, issued-content immutability and correction/refund policy are documented in `INVOICE_LIFECYCLE.md`. This does not establish jurisdiction-specific invoice or tax compliance. Database owners can bypass triggers or TRUNCATE tables; production roles and operational access controls must prevent such bypasses.

## Migration and rollout

Drain old writers, apply the migration with `npm run db:migrate`, and deploy the API/UI together. The migration locks invoice writes while checking and backfilling. Missing/blank manual labels, duplicate organization/trimmed-label pairs, and numeric identifiers beyond bigint range abort the transaction for explicit reconciliation. It does not silently renumber ambiguous invoices.

Valid legacy labels remain unchanged. The registry backfills all current manual invoices and issuance metadata; counters start at the largest retained numeric `INV-*` ordinal per organization, including legacy padding. Provider labels do not influence that maximum. Previously deleted invoices have no recoverable history here: a known historical high water mark must be reconciled before reopening writes. Automatic rollback to the former scan allocator is unsafe because it can propose already-reserved labels.

After rollout, verify the two tables, three unique indexes, five triggers, no pending migrations, and unchanged existing invoice data. A sanitized conflict returns HTTP 409; malformed number input returns 422. Database/query diagnostics are not returned to the caller.

Migration 0040 was applied to the configured database on 2026-11-26 using `npm.cmd run db:migrate`. Postflight confirmed those objects and unchanged invoice fingerprints. That database had no existing manual invoice rows; the legacy-data upgrade is covered by the isolated integration fixtures. Application deployment is a separate operation.

## Verification

`tests/integration/invoice-numbering.test.ts` runs the actual migration and services through Neon HTTP in a disposable schema. It covers concurrent auto/custom creation, tenant isolation, tombstones, custom high water marks, bigint boundaries, rollback, legacy backfill, migration rejection, immutable identities, issued retention, terminal voiding, provider separation, and organization deletion. Identity/context and audit delivery are mocked; SQL allocation and transaction behavior are real. Unit tests check input and strict database-error parsing. No live billing provider operation is required.
