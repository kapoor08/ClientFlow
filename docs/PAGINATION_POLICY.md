# Bounded pagination (CF-048)

CF-106 aligns new business timestamp defaults with history readers' existing
UTC snapshot contract. Cursor formats and stored historical values are unchanged.
See [UTC timestamp policy](UTC_TIMESTAMP_POLICY.md) for migration scope and
historical-data review.

Implemented 2026-11-30. Deploy the route handlers, services and UI together. No database migration or dependency change is required.

## Limits and validation

| Surface                                            |              Default size | Maximum size | Maximum offset |
| -------------------------------------------------- | ------------------------: | -----------: | -------------: |
| Session paginated HTTP lists                       |                        10 |          200 |         10,000 |
| Client/project/file load-more Server Actions       |                        10 |          200 |         10,000 |
| Organization time entries                          |                        25 |          100 |         10,000 |
| Public `/api/v1` lists                             |                        50 |          200 |         10,000 |
| Direct paginated services / fixed server selectors | Existing function default |          500 |         10,000 |
| Activity CSV export                                |               Fixed 5,000 |  Fixed 5,000 |    Always zero |

`config/pagination.ts` defines the shared limits. `schemas/pagination.ts` validates numeric service options, page/size pairs and offset/limit pairs. A page must be at least one and `(page - 1) * pageSize` must not exceed 10,000. v1 offsets may be zero. A valid maximum-offset request can return another size-limited batch starting at offset 10,000.

HTTP query values must occur once and use unsigned decimal integer notation. Missing values select defaults. Blank, signed, negative, fractional, exponential, hexadecimal, leading-zero, nonnumeric, infinite, unsafe, duplicate and out-of-range values return HTTP 422 through the existing API error adapter. Values are rejected rather than silently clamped. Authentication retains its existing precedence. `page=51&pageSize=200` is valid; `page=52&pageSize=200` is not. `limit=200&offset=10000` is valid; `offset=10001` is not.

The session parser is used by clients, projects, tasks, files, invitations, activity logs and organization-wide time entries. All four v1 lists share the offset parser. Existing response shapes remain. OpenAPI documents the v1 bounds and validation response.

The three load-more Server Actions validate their numeric browser inputs after authentication and before services, with the same 200-row/10,000-offset bounds. Invalid action options throw a validation error through the existing framework action transport; the HTTP JSON adapter's 422 envelope applies to route handlers. Signed-out actions retain their existing empty-array result.

Direct paginated workspace/admin services validate before their count/data queries, retaining their existing access checks. Fixed server-only client selectors can still request 500 rows; HTTP callers cannot select that limit. The activity export uses a dedicated service with an immutable page-one, 5,000-row window and the same organization/role checks; interactive activity listing cannot request 5,000 rows.

## Server-rendered query state and metadata

The shared nuqs parsers reject malformed integers. Server-rendered collection pages normalize the parsed page/size pair before calling services. Invalid or excessively deep pairs fall back to page one and a valid size, preserving each screen's default. This prevents a hostile URL from producing an unhandled service validation error. The URL itself is not redirected or rewritten.

SQL limits, offsets and response metadata use the same validated values. A valid page beyond the current dataset returns empty rows and preserves the requested page in metadata. It is not relabeled as the last populated page. Page counts and next-page links stop at the reachable offset window, even when `total` is larger. `total` remains the full filtered count. Empty table ranges display 0–0, and previous-page navigation remains available for out-of-range pages. Invalid database count results raise an internal error.

## Invoice session API contract (CF-101)

`GET /api/invoices` returns one envelope:

```json
{
  "invoices": [],
  "pagination": {
    "page": 1,
    "pageSize": 10,
    "total": 0,
    "pageCount": 1,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

Follow `pagination.hasNextPage` and request the next `page` with the same
filters. The default page size is 10, maximum 200, with the shared maximum
offset of 10,000. Out-of-range pages retain the requested page number and full
filtered total. An authenticated user without an active workspace gets an empty
envelope with the requested page/size. Authentication and invoice authorization
retain their existing 401/403 behavior; responses use `private, no-store`.

| Query                | Meaning                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `q`                  | Search number, title or available client name; maximum 500 characters                                                       |
| `status`             | Exact status, maximum 64 characters; supports both manual and provider status vocabulary                                    |
| `clientId`           | Exact available same-tenant client ID, maximum 200 characters                                                               |
| `sort`               | `number`, `amountDueCents`, `createdAt` (default), `subtotalCents`, `taxBreakdown`, `gstinAtInvoice`, `hsnSacCode`, `dueAt` |
| `order`              | `asc` or `desc` (default)                                                                                                   |
| `dateFrom`, `dateTo` | Inclusive creation-time bounds: ISO dates or timestamps with a timezone; lower bound must not exceed upper bound            |

Date-only bounds are midnight UTC, including `dateTo`; use an explicit timestamp
to include a later instant. Each supported query parameter may occur only once.
Malformed numeric notation, excessive windows, unknown sort/order values, invalid
dates, reversed ranges and duplicate parameters return 422 before list queries.
Empty optional filters are omitted. Pagination values must be valid integers.

The server-only transport mapper projects the shared invoice row DTO for both
HTTP and the server-rendered table. Timestamps are ISO strings, unavailable
client links remain null, and detail-only notes/line items are excluded. Existing
CF-099 predicates protect filtered counts and rows. Client-ID filtering uses the
authorized client join. Invoice sorting adds an ID tie-breaker so equal values
do not arbitrarily move between pages; concurrent writes can still shift offset
pages, and separate count/row queries do not promise snapshot consistency.

`fetchInvoices(params, { signal })` and `useInvoices(params)` return the envelope,
including metadata. Query keys include page, size and filters; requests retain
the abort signal and document workspace binding. The server-rendered default
also uses 10 rows. The developer API reference documents the same contract.

This changes the former plain-array response and hook result. Deploy the route
and all first-party consumers together; external callers of this session route
must read `.invoices` and `.pagination`. No implicit fetch-all loop is provided.
The public API-key `/api/v1/invoices` offset contract is unchanged. No database
migration or dependency change is required.

## Invoice client picker (CF-102)

The invoice page no longer loads a fixed first 200 clients. Opening the creation
dialog loads authorized options from the existing session `GET /api/clients`
endpoint, using `q`, `page`, `pageSize=20`, `sort=name` and `order=asc`.
The clients repository now forwards its optional page size. No new endpoint or
permission bypass is introduced; the existing client-module visibility,
workspace scope, non-deleted-record predicate and pagination limits apply.

The picker debounces search by 250ms and resets to page one when the search
changes. Previous/next controls follow page metadata. Options remain bounded to
one page, plus the selected client's ID/name when it is outside current results.
Searching, paging, empty results and load errors do not silently clear that
selection. Changing the client still clears the previous buyer's tax identifiers.
Successful creation resets the form as before. The API's 10,000-offset window
still applies; narrow the search for deeper matches rather than fetching every
client into the browser.

Requests use the normal document workspace binding and TanStack Query abort
signals. Query keys include search, page, size and ordering under the existing
client-list prefix, so normal client mutations invalidate active picker data.
Loading/debounce states disable result selection and navigation. Empty results,
permission failures and other request errors are explicit; failed requests have
a manual retry control and do not supply stale result rows. The selected label
is only a remembered display value, not proof of continuing authorization.

Invoice creation still validates the chosen ID on the server. A selection that
has since been deleted or belongs to another tenant is rejected by the existing
invoice-client checks. This change does not replace those checks or serialize
all concurrent soft-delete lifecycle operations. No schema migration or
dependency change is required.

## Bounded subscription billing history (CF-105)

Billing retains numeric pages over a **finite provider read window**. It no longer
walks every Stripe page to calculate a total. Each request inspects at most 100
tenant subscription bindings (the SQL read uses a 101-row truncation sentinel),
performs at most five explicit provider calls and examines at most 500 invoice
records. A ten-second provider-work budget limits further calls; each SDK call
has a timeout of at most 2.5 seconds or the remaining budget, with SDK retries
disabled for this read. These budgets are shared across all customer histories.
Customers are visited round-robin so one long history cannot consume every call
before another customer's first page. Missing/repeated terminal cursors and empty
pages with `has_more` stop that traversal and mark the result incomplete.

Customer/subscription bindings come from the authenticated workspace's database
rows. A single known subscription is also filtered at Stripe. Every returned
invoice is checked against its exact customer/subscription pair, status and date
range before inclusion. Expanded and historical subscription reference shapes
are supported. IDs are deduplicated and creation-time/ID ties sorted before the
requested numeric page is selected. Counts describe matches in this available
window, not an uncapped remote count. Invoice creation is bounded by the captured
`asOf` instant during a read; future-only and subsecond-empty ranges return empty
without sending inverted date bounds to Stripe.

The internal billing response and SSR data now include `invoiceHistory`:

| Field                         | Meaning                                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------------------------- |
| `source`                      | `stripe` observations or `database` stored-record fallback                                         |
| `coverage`                    | `complete` only when all selected linked histories finish within the budgets; otherwise `partial`  |
| `totalIsExact`                | Whether pagination's total represents the complete selected provider history as of this read       |
| `limitations`                 | Scan/time limit, stalled cursor, provider failure, truncated/unlinked mappings or invalid response |
| `requests`, `scanned`, `asOf` | Bounded read evidence and its captured instant; no provider mapping IDs are exposed                |

No usable mapping or no successful provider page uses the existing tenant-scoped
database fallback. Its local row count does **not** certify complete Stripe
history. A later provider failure retains already observed provider records and
marks them partial. An exhausted provider list with zero matches is a valid
complete empty result when mappings are complete; an incomplete empty result is
never presented as proof that no invoices exist.

The UI identifies stored-record fallback and partial history, uses **available
matches** for partial totals, and suggests narrowing the date range or reloading.
Older history outside the window requires narrower date filters; this is not an
external continuation-cursor API or a full billing export. Numeric pages cover
the available window only. Filters do not override mapping/request limits; large sets of historical customer mappings can still require provider review or a future persisted read model. These pages do not promise an immutable snapshot across
separate requests. Status changes reset the page. API status/date filters are
forwarded consistently with SSR, invalid or duplicate query values are rejected,
and responses use `private, no-store`. Invalid SSR filters fall back safely.

Deploy the matching browser/server contract together. Public API-key v1 and
invoice mutations are unchanged. CF-105 requires no new migration or dependency
change. The preceding CF-103/104 migrations were applied separately at the user's
request, with postflight recorded in `docs/PRODUCTION_EVIDENCE.md`.

Provider behavior was checked against the [Stripe invoice list reference](https://docs.stripe.com/api/invoices/list)
and [cursor pagination reference](https://docs.stripe.com/api/pagination), together
with the installed SDK types. The existing pinned API version is unchanged.

## Verification and remaining boundaries

Unit regressions cover malformed notation, duplicates, size/offset edges, combined offset validation, SSR fallback, metadata consistency and real HTTP handlers with mocked service/identity boundaries. PostgreSQL regressions exercise actual handlers/services and SQL in disposable schemas: tenant-filtered pages, empty pages, public offsets, direct service rejection and the fixed CSV export. Provider and identity boundaries remain fixtures.

The shared numeric-validation policy alone does not provide cursor traversal, stable ordering for every collection, snapshot consistency or universal query/count budgets. The invoice and billing-specific ordering/work budgets are described above. Other offset pagination may shift under concurrent changes and count queries can still scan large filtered datasets.

Legacy unpaginated task/project time histories and project-file lists retain their contracts. CF-101 resolves invoice session API response/paging consistency; CF-102 resolves the invoice creation client picker's fixed option cap. Other capped selectors, ordering/unbounded histories outside this invoice list (CF-055), CSV escaping and other export contracts remain separate findings. CF-105 bounds billing's provider work using the explicitly incomplete window described above. These changes do not certify every collection as bounded.
