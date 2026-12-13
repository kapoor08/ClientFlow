# Provider invoice identity

CF-028 uses `invoices.external_invoice_id` as the identity of a Stripe invoice in the configured Stripe account. A PostgreSQL unique index enforces one local row per non-null identity. Manual invoices normally have NULL identities; PostgreSQL allows multiple such rows. This does not introduce multiple payment providers or Stripe Connect account namespaces.

## Writes and lifecycle

Both `invoice.paid` and `invoice.payment_failed` stage `INSERT ... ON CONFLICT (external_invoice_id) DO UPDATE` through `server/billing/provider-invoice.ts`. A preparation-time existence check is no longer the concurrency boundary. The paid handler still reads invoice state for its existing analytics calculation; that read does not decide whether to insert or update.

The conflict path preserves the local primary key, organization, subscription and creation time. A conflicting identity owned by another organization/subscription, or attached to a manual invoice, fails the ownership assertion in the same CF-027 transaction. Domain changes, effects and receipt completion then roll back together. It never transfers invoice ownership or marks an incompatible conflict successfully handled.

| Incoming event  | Existing state            | Result                                                                                    |
| --------------- | ------------------------- | ----------------------------------------------------------------------------------------- |
| Payment failure | Unpaid                    | Update failure metadata on the same row; preserve dunning progress                        |
| Payment failure | Paid or refunded          | Preserve the existing financial record                                                    |
| Payment success | Unpaid                    | Mark paid, populate payment fields and clear dunning state                                |
| Payment success | Partially/fully refunded  | Preserve refund status, amounts and timestamps while updating payment metadata            |
| Refund          | Existing provider invoice | Keep the greatest observed cumulative refunded amount; never downgrade full-refund status |

Refund comparisons use the cumulative amount in Stripe's charge payload. This does not redesign aggregation across multiple charges or the admin refund API. General provider ordering, subscription reconciliation and notification semantics across distinct events remain separate work. In particular, effects remain attached to provider event IDs: two different events can each produce an intent even though their invoice upserts converge. The first-paid analytics calculation is not serialized across different events.

## Migration and duplicate reconciliation

Apply `0036_provider_invoice_identity.sql` with `npm run db:migrate` (`npm.cmd` on Windows). It locks invoice writers for the migration transaction, checks for non-null duplicate identities, replaces either the old nonunique index or a manually installed partial unique index, and creates the schema's full unique index. NULL remains distinct under this index.

The migration aborts on duplicate identities before removing indexes or changing records. It does not guess a winner, delete financial history, merge conflicting organizations, or sum repeated payment/refund amounts. For a database with duplicates:

1. Pause old invoice writers and take a backup. Inventory duplicate identities using a restricted operator connection; avoid publishing financial identifiers or customer data in logs.
2. Reconcile each group against the authoritative Stripe invoice, subscription and organization. Compare local payment/refund/tax/dunning fields and any external references before selecting the canonical record. Cross-tenant, manual/provider or contradictory financial records require investigation.
3. Record the evidence and approved repair, preserve historical records in the chosen archival process, and update references before any deliberate consolidation. Do not run a blanket DELETE or add duplicate amounts together.
4. Rerun the duplicate check and migration, then verify the unique index and resume the new writers.

This repository has no declared invoice foreign-key dependents, but deployed integrations and external references must still be checked. Repairing a populated production database is a separate reviewed operation when duplicates exist.

The configured database preflight found zero provider invoice rows and zero duplicate groups. It already had a valid partial unique index, which is why the migration explicitly handles that drift. No financial row reconciliation was needed. Migration 0036 was applied on 2026-11-24 with `npm.cmd run db:migrate`; postflight confirmed the valid full unique index and no pending migrations. Final verification is recorded in the production issue register.

Ordinary index creation holds a write-blocking table lock; schedule a maintenance window for a large populated invoice table. A future online rollout would need a separately staged concurrent index strategy outside Drizzle's transactional migration. Deploy the migration before the new upsert code; a partial index without an inference predicate does not satisfy its full-index conflict target.

## Verification

The billing PostgreSQL integration suite runs actual signed webhook handlers and SQL in isolated synthetic schemas with mocked Stripe reads and external deliveries. CF-028 cases cover distinct-event concurrent paid/failure deliveries, mixed delivery races, repeated failure updates, dunning reset/preservation, paid/refund lifecycle, stale refund payloads, ownership collisions, NULL manual identities, direct duplicate rejection, duplicate-blocking migration rollback and upgrade from a partial index. The harness applies the exact migration in its own schema, with no public search-path fallback.

All 76 PostgreSQL integration cases and 2,321 backend/non-TSX regression cases passed, along with application/integration typechecks, lint and formatting. Run the opt-in integration suite and its typecheck as described in `DATABASE_TRANSACTIONS.md`. These cases do not send real payments, emails or webhooks, or certify a deployed rollout.
