# Manual invoice lifecycle (CF-034)

Migration `0041_manual_invoice_lifecycle.sql` enforces manual invoice transitions in PostgreSQL. The API services issue one organization-scoped UPDATE containing the requested status. The trigger derives timestamps and paid amounts from the currently locked invoice row. A stale service read cannot settle an obsolete total, and another request cannot edit content after issuance wins the row lock.

## State policy

| Current state           | Allowed action               | Result                                                                     |
| ----------------------- | ---------------------------- | -------------------------------------------------------------------------- |
| Draft                   | Edit documented draft fields | Validated content/total changes; still unpaid                              |
| Draft                   | Mark sent                    | Sent, first sent timestamp, paid amount zero                               |
| Draft                   | Mark paid                    | Paid, current full total, first paid timestamp; no invented sent timestamp |
| Draft                   | Void                         | Retained terminal void record                                              |
| Draft                   | Delete                       | Only if never issued; CF-032 still retains its number reservation          |
| Sent                    | Mark paid                    | Paid, current full total; original sent timestamp retained                 |
| Sent                    | Void                         | Retained terminal void record with original sent timestamp                 |
| Retained payment_failed | Mark sent, paid or void      | Same issued-content protection; retry preserves original sent timestamp    |
| Paid                    | Repeat mark paid             | Financial no-op with original timestamps and updatedAt                     |
| Void                    | Repeat void                  | Financial no-op with original timestamps and updatedAt                     |
| Sent                    | Repeat mark sent             | Financial no-op with original timestamps and updatedAt                     |

New manual invoices must start as coherent unpaid drafts. `payment_failed` is a supported retained historical state, not a new application action. Unknown statuses, paid-to-sent/draft, issued-to-draft and reopening void invoices are rejected. Zero-value invoices may be explicitly marked paid, with paidAt and a paid amount of zero. Partial manual payments are unsupported: a paid invoice must record the full persisted amount due.

Mark sent records issuance; it does not introduce an email-delivery workflow. Mark paid records confirmation that full payment has already been received; it does not collect a payment. Both invoice UIs require payment confirmation and derive available actions from a shared status policy. Stripe/provider invoice processing retains its separate lifecycle and is excluded from this trigger.

## Protected content and metadata

Once an invoice is issued, paid or voided, content-changing edits are rejected. Protection compares the complete row content, covering client, title, lines, amount due, currency, notes, due date, creation time, provider references and tax/recipient snapshot fields. Identity immutability remains CF-032. A direct SQL status change cannot be combined with a content edit, even from draft. Identical content submissions are harmless no-ops.

Payment amount, paidAt and sentAt cannot be assigned independently. The lifecycle trigger derives them on an allowed transition. Generic create/update payloads cannot set status, payment fields or action/edit mixtures. Clients use `PATCH /api/invoices/:id` with exactly `{ "action": "mark_sent" }`, `{ "action": "mark_paid" }` or `{ "action": "void" }`. The service actor must be authorized and the final UPDATE includes invoice ID, organization and manual classification; foreign/provider IDs return 404.

Pending reminder bookkeeping may change on issued unpaid records. Payment or voiding atomically clears dunning state; late bookkeeping cannot mutate a paid/void invoice. Reminder dispatch itself and existing best-effort audit delivery are outside the invoice transaction. Repeated successful action requests may create repeated audit entries even though financial state and timestamps remain unchanged; this does not add request-level event deduplication.

Database identity errors retain their CF-032 responses. New lifecycle denials return sanitized HTTP 409 codes, including `INVOICE_STATE_CONFLICT`, `INVOICE_ISSUED_IMMUTABLE`, `INVOICE_PAYMENT_METADATA_PROTECTED` and `INVOICE_LEGACY_REQUIRES_REVIEW`. Generic status input is an unsupported field and returns 422. SQL/query diagnostics are not returned to callers.

## Corrections and reversals

An unpaid issued invoice can be voided, then replaced by a newly created draft with a new reserved number. The original remains available for inspection. Replacement creation is explicit and does not copy data or imply a financial relationship automatically.

Paid and voided invoices cannot be edited, deleted, reset to draft or reopened. Paid manual reversals, refunds, partial settlements and credit notes are deliberately unsupported and rejected. They require a separately designed correction/ledger workflow that preserves the original record; changing a paid amount or clearing paidAt is not an acceptable substitute. This resolves the existing contradictory-state behavior without presenting an incomplete refund feature as supported. Provider-side Stripe refund handling is unchanged.

## Migration and deployment

1. Stop/drain old invoice writers. The new status-only service depends on the database guard; do not expose it before migration.
2. Inspect current manual invoices and the durable number registry. The migration takes an invoice write lock and validates retained states before installing the trigger.
3. Apply with `npm run db:migrate` (`npm.cmd run db:migrate` on Windows).
4. Deploy the API and UIs together, then reopen writes. Old generic status payloads and old services assigning payment metadata are incompatible and will be rejected.

The preflight rejects missing/negative amounts, mismatched paid totals, missing required sent/paid timestamps, contradictory unpaid metadata, unsupported manual refund state, unknown statuses, and drafts whose registry already records issuance. Coherent historical manual records remain byte-for-byte unchanged. The migration does not invent dates, infer payments, change totals or silently reconcile financial history. Inconsistent records require explicit operator review before rollout.

The trigger also refuses to operate on contradictory retained state if privileged writes later create it. Database owners can bypass triggers, so application database access controls remain necessary. Atomicity covers the invoice and registry in the same transaction; it does not make external notification delivery or post-commit audit logging atomic. CF-035 tax snapshot population/rendering and its separate consistency guard are documented in `MANUAL_INVOICE_TAX.md`.

## Verification

Migration 0041 was applied to the configured database on 2026-11-26 with `npm.cmd run db:migrate`. Postflight confirmed the enabled trigger, unchanged existing invoice data, no invalid manual states, no pending migrations and zero leftover fixture schemas. There were no existing manual invoice rows to reconcile in that database; contradictory-history cases were exercised in isolated schemas.

The complete PostgreSQL run passed 191 tests across eight files, including 21 lifecycle cases. Backend/non-TSX checks passed 2,518 tests across 65 files; the focused unit/API/UI run passed 218 checks across five files. Application/desktop and integration typechecks, lint, migration consistency, formatting and whitespace checks passed.

`tests/integration/invoice-lifecycle.test.ts` exercises real Neon HTTP statements, migration preflight, row locks, persisted values and rollback in a disposable schema. Cases include repeated actions, frozen fields, malicious/mixed updates, terminal-state races, concurrent edits versus issuance/settlement, foreign/provider boundaries, reminder state and retained history. The numbering and financial validation suites run with the new migration, and provider billing regressions use coherent manual collision fixtures. Authentication/context and audit delivery are test dependencies. Unit/API/UI checks cover strict error parsing, status-input rejection, tenant-scoped action SQL, payment confirmation and hidden invalid controls.
