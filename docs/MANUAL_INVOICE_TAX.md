# Manual invoice tax snapshots (CF-035)

Manual invoices now persist `subtotalCents`, `taxBreakdown`, `gstinAtInvoice` and `hsnSacCode` together with the tax-inclusive `amountDueCents`. The versioned `taxBreakdown.manual` context records the chosen policy, seller legal/name snapshot, registration/state, supplied buyer GSTIN/state and any declared exemption reason. PDF/detail reads use these stored values rather than recalculating from current organization settings.

## Supported policy

| Request                                                   | Behavior                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Omitted tax or `{ mode: "none" }`                         | No GST applied; supported invoice currencies remain available. This is not an inferred legal exemption.                                          |
| `{ mode: "gst18", buyerStateCode, buyerGstin? }`          | The existing 18% tax-exclusive service policy, INR only, SAC 998314. Equal seller/supply states split into CGST/SGST; different states use IGST. |
| `{ mode: "exempt", buyerStateCode, buyerGstin?, reason }` | An explicit user-declared zero-tax treatment for INR, with its reason retained.                                                                  |

GST/exemption modes require a configured seller GSTIN and a matching seller state. Supply state is required; unknown location is not automatically classified as inter-state. A supplied buyer GSTIN must match the supply state. GSTIN/state checks validate format and consistency, not registration status, checksum, legal place of supply or entitlement to an exemption. Users must choose the correct treatment. The fixed service policy is the application's supported feature scope, not a general GST engine or a legal compliance assessment.

Manual prices are tax-exclusive. Mixed classifications/rates, tax-inclusive manual pricing, reverse charge, cess, automatic export/SEZ determination and automatic exemption qualification are unsupported. None of these are inferred from a missing GSTIN or another currency. Seller registration can be configured in the existing settings GST section. No seller identity, tax rate, SAC code, component amount or total is accepted from the invoice request.

For example, a 10,000-paise subtotal under the service policy stores a total of 11,800 paise. Intra-state components are 900 CGST + 900 SGST; inter-state IGST is 1,800. An explicitly declared exemption stores the subtotal unchanged and tax zero, retaining its reason. These examples describe the implemented calculation policy.

## Calculation and snapshot contract

CF-033 rounds each validated line half-up to whole paise/cents before summing the subtotal. Manual GST uses BigInt basis-point arithmetic: round subtotal × 1,800 / 10,000 half-up. For intra-state supply, CGST is rounded at 900 basis points and SGST receives the remainder of the full rounded tax, so the split and IGST-equivalent always reconcile. The final gross, including tax, must fit the existing 2,147,483,647 integer-column limit.

The server reads the seller fields together from the authorized organization and captures them for the request. It never uses the platform seller configuration for client-facing manual invoices. Creation writes all snapshot fields and the final total in the same invoice INSERT/number-reservation transaction. A concurrent organization-settings change is not globally serialized with creation; the snapshot reflects the coherent seller row read for that request.

Draft line edits recalculate amounts using the stored policy, seller and state context. They do not silently refresh registration or name from settings. Explicit draft `tax` input replaces the context using the current seller configuration. Changing the client of a taxed/exempt draft requires explicit new tax input. The creation form also clears the previous client's tax identifiers/reason when another client is selected.

Financial edits compare the previous complete financial input tuple in the final UPDATE, including lines, client, currency, subtotal, gross and tax fields. A competing edit returns `INVOICE_EDIT_CONFLICT` (409) rather than overwriting a newer policy/amount combination. This avoids timestamp precision and clock assumptions. Issuance/payment races remain protected by CF-034's row-locked immutable-content guard.

Migration 0042 installs a PostgreSQL tax-snapshot validator and trigger. Marked manual snapshots must agree with rounded lines, subtotal, currency/policy, tax split, registration/state/SAC and gross total. The guard rejects stale old-writer totals, component forgery and erasure of an existing manual policy with a sanitized `INVOICE_TAX_SNAPSHOT_CONFLICT` response. New application writes always supply a marker; unmarked historical/provider records are deliberately not inferred or backfilled. Privileged SQL and old unmarked writers are not a substitute for the validated services.

## Rendering and retained history

The form previews the chosen currency, subtotal, GST and gross using the same manual calculator. The invoice detail view and PDF display persisted subtotal and CGST/SGST/IGST rows, or the explicit declared/no-GST treatment, plus the persisted total due. PDF seller name/registration comes from the snapshot, including document metadata/footer. Manual buyer tax identifiers and state are explicitly supplied snapshot data; live client-name/contact masking remains governed by the existing tenant relationship policy.

Legacy invoices without tax snapshots are labelled as unavailable rather than presented as having zero tax. Known historical snapshots render their recorded components; a recorded subtotal/tax/gross mismatch is flagged for review without rewriting it. Unmarked `gstinAtInvoice` is labelled generically because its role may differ from the new manual seller field.

Provider subscription invoices retain their separate platform/buyer GST semantics. Their prices remain gross-inclusive. `calculateGstFromGross` now backs out the rounded subtotal with integer arithmetic and allocates the exact gross-minus-subtotal remainder, preventing one-paise round-trip discrepancies in newly recorded receipts. It never changes the provider's authoritative gross. Existing receipts/snapshots are not recalculated by this migration.

## Rollout and limits

Drain old invoice writers, apply migration 0042 using `npm run db:migrate` (`npm.cmd run db:migrate` on Windows), and deploy services, form and renderers together. The migration preflight rejects malformed existing manual markers for explicit review; it does not guess historical tax from today's settings. There are no new database columns or historical financial rewrites; the migration adds enforcement for the versioned metadata stored in the existing JSON field.

New tax snapshots and all issued content remain immutable under CF-034. Manual credits/refunds/partial settlements, tax filing, authority verification and a general recipient/address snapshot model are outside this task. Audit delivery and external provider/notification operations retain their existing boundaries. Supported code behavior does not establish tax compliance.

## Verification

Migration 0042 was applied to the configured database on 2026-11-27 using `npm.cmd run db:migrate`. Postflight confirmed the enabled trigger, unchanged existing invoice data, no invalid marked snapshots or pending migrations, and zero leftover fixture schemas. That database had no existing manual invoices to reconcile.

The full PostgreSQL run passed 205 tests across nine files, including 14 tax cases. Backend/non-TSX verification passed 2,547 tests across 66 files; the final focused unit/API/UI/PDF run passed 126 checks across six files. Typechecks, lint, migration consistency, formatting and whitespace checks passed.

Tests cover no-GST, declared exemption, intra/inter-state fixtures; exact paise rounding and inclusive-gross preservation; missing/mismatched seller or buyer data; total-overflow admission; snapshot/PDF stability after settings changes; explicit draft repricing; client changes; concurrent tax/line edits; issued immutability; SQL tampering; rollback; and preflight rejection without rewriting history. The real PostgreSQL suite applies migration 0042 inside isolated schemas. Context/audit and external services are test dependencies; SQL values, triggers and transactions are real.
