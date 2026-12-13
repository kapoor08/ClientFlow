# Manual invoice validation (CF-033)

The shared contract is `schemas/invoices.ts`. Both the browser form and trusted invoice services use it. Services accept unknown input and validate it after authorization; routes no longer cast JSON into a trusted invoice type. Direct service calls cannot bypass validation. This change needs no database migration and does not rewrite historical invoices.

## Accepted input

Create accepts only `clientId`, `title`, `number`, `currencyCode`, `lineItems`, `notes`, `dueAt` and the CF-035 `tax` policy input. Server-owned fields such as organization, manual classification, status, computed tax/totals, seller identity and actor are rejected. Client references are still checked against the active tenant and soft-deletion policy. Number allocation and immutability remain enforced by CF-032.

Update accepts a nonempty subset of `clientId`, `title`, `lineItems`, `notes`, `dueAt` and the CF-035 `tax` input, and content changes require a never-issued draft. Status now requires an explicit action under CF-034. Number edits return 409. Currency edits and unknown fields are rejected; changing a currency must never silently relabel existing amounts. Replacement lines are also checked against the stored currency/policy and compare the previous financial tuple to prevent lost updates. An old invoice with an unsupported or missing currency requires explicit review before monetary edits.

Action PATCH requests contain exactly one `action`: `mark_paid`, `mark_sent`, or `void`. Unknown actions and action/edit mixtures are rejected rather than ignored. Malformed JSON and non-object HTTP envelopes return 400; field validation returns 422 with a stable code and field path. Existing unavailable-client responses retain `INVALID_INVOICE_REFERENCE`; number errors retain the CF-032 contract. Authorization runs first. No raw database diagnostics or submitted financial values are returned as validation details.

| Field       | Contract                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| Client ID   | Nonblank string, at most 200 characters; exact tenant reference is checked                                  |
| Title       | Nonblank trimmed text, at most 200 characters                                                               |
| Line items  | 1–100 strict objects containing description, quantity and unitPriceCents                                    |
| Description | Nonblank trimmed text, at most 1,000 characters                                                             |
| Quantity    | Finite number from 0.001 through 1,000,000, with at most three decimal places                               |
| Unit price  | Finite integer cents, 0 through 2,147,483,647; numeric strings and fractional cents are rejected            |
| Total       | Sum of individually rounded lines, no greater than 2,147,483,647 cents                                      |
| Notes       | Text up to 10,000 characters; update null clears notes                                                      |
| Due date    | Valid ISO calendar date or timestamp with Z/offset, within 1900–9999; empty string or update null clears it |
| Number      | Optional trimmed text up to 64 characters without ASCII controls; CF-032 reserves the numeric namespace     |

Text fields reject null characters, which PostgreSQL cannot store. Fields are not silently coerced from strings, booleans, arrays or objects. Zero prices and zero totals are permitted; negative credit/refund values are not part of this invoice-create contract.

## Money and currencies

The existing columns store hundredths of a major currency unit as PostgreSQL signed integers. Supported manual currencies are the configured two-decimal currencies: USD, EUR, GBP, CAD, AUD, CHF, CNY, INR, SGD, AED, MXN, BRL, NOK, SEK, DKK, ZAR, HKD, NZD and THB. Codes are trimmed and uppercased. JPY, currencies with three minor-unit decimals, and arbitrary three-letter codes are rejected. Supporting other scales needs an explicit storage/formatting design; this implementation does not reinterpret historical values or provider billing.

Create uses an explicit supported currency, otherwise a validated organization default, otherwise USD when no default exists. An unsupported organization default does not silently become USD. The form asks the user to choose a supported invoice denomination. That choice records the invoice's currency; it does not convert prices or apply an exchange rate.

Quantities are converted from their validated decimal representation into integer thousandths. Each line computes `quantityThousandths × unitPriceCents`, adds 500, and divides by 1,000 using BigInt integer arithmetic. Positive half-cent ties round up. Only bounded final results convert to JavaScript numbers. For example, two lines of `0.005 × 100 cents` each round to one cent and total two cents. Rounding their combined floating-point product would incorrectly total one cent under this policy.

The form preserves entered price strings and converts at most two decimal places into cents without binary multiplication or silent rounding. `1.005` as a unit price is rejected; `0.29` becomes exactly 29 cents. It supports fractional quantities, previews the selected currency and uses the same line calculator as persistence. The detail modal and PDF use that line rounding and the persisted invoice total. Retained out-of-contract historical lines keep their prior display calculation rather than being silently migrated; they still require reconciliation if their financial data is inconsistent.

## Dates, rendering and compatibility

Calendar selections are submitted as `YYYY-MM-DD`, interpreted at UTC midnight. API timestamps with explicit offsets preserve their instant. Invoice due dates display by UTC calendar day in the active table, detail modal, older row view, client portal and PDF, avoiding browser/server timezone shifts. Created and paid timestamps keep their existing presentation.

PDF downloads use an ASCII fallback filename and an encoded UTF-8 `filename*`. Controls and path separators are removed from retained labels, and Unicode, quotes, malformed surrogate code units and long labels cannot break header construction. The PDF's invoice label remains the original stored value.

The active table now follows the same draft-delete and unpaid-void policy as the older row component. The detail view resets when switching invoices, aborts obsolete requests and ignores late responses so another invoice's amounts cannot overwrite the active view.

Deploy the services, routes and form together. Clients must stop sending ignored/server-owned fields, generic status edits, numeric money strings, unsupported currencies and mixed action/edit payloads. Invalid requests no longer become partial writes or unexpected internal errors. CF-033 validation required no migration or historical renumbering; the current lifecycle requires migration 0041 before enabling the new action services, as documented in `INVOICE_LIFECYCLE.md`. These service checks do not replace database permissions or validate arbitrary privileged SQL writes.

CF-034 enforces transitions and immutable issued/paid content. Unpaid issued invoices can be voided and replaced; paid manual reversals/refunds and credit notes remain deliberately unsupported. See `INVOICE_LIFECYCLE.md`. CF-035 tax snapshots and gross-overflow admission are described in `MANUAL_INVOICE_TAX.md`; a general legal recipient/address snapshot remains separate. This task establishes an explicit arithmetic contract, not tax or accounting compliance.

## Verification

The tests cover schemas, direct services, actual route responses, UI preview/submission, the active table and modal, PDF amounts and filename headers. Real PostgreSQL fixtures verify exact persisted cents, replacement totals, integer boundaries, invalid-update retention, dates, currency fallback, and absence of invoice/counter/registry writes on failed validation. CF-032's 24 database cases are rerun with the new validators. Authentication/context and audit delivery are test dependencies; SQL responses and transaction behavior are real.
