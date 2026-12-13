# Webhook mutation validation (CF-049)

Implemented 2026-11-30. Deploy the browser, route handlers and services together. No database migration, dependency update or signing-secret rotation is required.

## Shared payload contract

`schemas/webhooks.ts` exports `createWebhookSchema`, `updateWebhookSchema` and their inferred input types. The browser form and server commands share these schemas; `core/webhooks/entity.ts` re-exports the input types. The service validates after webhook administration access is established, so direct server callers cannot bypass runtime validation.

Creation accepts exactly `name`, `url` and `events`, all required. It generates the signing secret server-side and retains the database's active-by-default behavior. To deactivate an endpoint, use the update operation.

Updates accept only `name`, `url`, `events` and `isActive`. At least one defined field is required. An empty patch, unknown fields, explicit null values and nonboolean `isActive` values are rejected. `false` is valid. Supplied arrays replace the current event list; they are not merged.

| Field      | Validation                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | String, at most 200 raw characters, trimmed and nonempty. Create and update use the same normalization.                                              |
| `url`      | String, at most 2,048 raw characters, trimmed and an absolute URL. The server additionally enforces the CF-020 public HTTPS destination policy.      |
| `events`   | Nonempty array with at most `WEBHOOK_EVENTS.length` entries (currently 12). Each entry must exactly match a declared event. Duplicates are rejected. |
| `isActive` | Boolean, update only. No coercion of strings, numbers or null.                                                                                       |

Unknown fields such as `secret`, `organizationId`, `createdByUserId`, `id` or caller timestamps are rejected, including when mixed with legitimate fields. They are not silently discarded. Routes pass the complete decoded object to the service so unexpected fields remain visible to strict validation. Services still construct explicit tenant-scoped writes.

## Destination policy and error behavior

The shared schema checks URL type, length and syntax. Public-address eligibility requires server-side DNS resolution; browser validation cannot establish it. `resolvePublicHttpsUrl` remains the authoritative CF-020 check on creation and whenever an update supplies a URL. It normalizes valid destinations, requires public HTTPS on port 443, and rejects credentials, fragments, internal/literal private addresses and any hostname resolving to a non-public address. Saving a valid destination does not send a webhook request. Delivery/test/replay retain their independent network revalidation. See [outbound network policy](OUTBOUND_NETWORK_POLICY.md).

Schema failures return HTTP 422 with `code: "VALIDATION_FAILED"` and an actionable first-issue message through the existing error adapter. Network-policy failures retain `UNSAFE_OUTBOUND_URL` and their existing status. Resolution/provider failures retain their existing infrastructure error contract. Validation errors are not logged as unexpected server failures, and submitted values or signing secrets are not included in schema messages.

Malformed JSON remains 400; null/array/scalar JSON envelopes remain 422. Session authentication precedes body reading. Webhook role/permission checks precede service field validation and DNS. A valid update for a missing or foreign-organization ID returns the same 404. Validation precedes entity lookup, so malformed fields need not return a resource-specific 404.

The create form uses the shared schema before its mutation, submits normalized values, reports validation errors, supplies matching input length limits and explains the destination policy. The server remains authoritative for scripted requests and DNS checks.

## Compatibility and verification

Previously ignored extra fields, empty updates, duplicate/unsupported events, oversized values and incorrectly typed booleans now fail. Update names are trimmed consistently with creation. Existing correctly shaped creates and independent activation/name/URL/event patches remain supported; response shapes and signing-secret handling are unchanged.

Unit regressions exercise shared schemas, actual route/service functions with mocked SQL/network boundaries, authorization precedence, protected-field rejection, existing secret handling and real form submission. PostgreSQL regressions use actual handlers, services and tenant-scoped SQL in a disposable schema, verifying unchanged rows (including timestamps/secrets) after invalid mutations, normalized valid persistence, false toggles, all supported events, matching missing/foreign 404s and CF-020 URL/DNS rejection. Session/organization context, audit delivery, DNS and HTTPS request boundaries are fixtures; no external webhook is delivered.

No historical webhook rows are rewritten or recertified. Partial updates validate supplied fields; unchanged legacy fields retain their values. This does not add database constraints, serialized permission revocation, transactional audit delivery, new webhook event producers or a credential-rotation workflow. Privileged writes outside these commands remain outside this application validation contract.
