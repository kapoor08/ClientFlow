# Explicit workspace context (CF-051)

Implemented 2026-11-30. Deploy the browser, route handlers and Server Actions together. Old unbound workspace mutation requests must reload or adopt the binding contract. No database migration, dependency change or historical data rewrite is required.

## Actor and tenant resolution

`server/auth/workspace-scope.ts` provides a Node.js `AsyncLocalStorage` scope for an entire operation, including asynchronous calls. It uses `run`, never process-global actors or `enterWith`. A scope pins one actor and intended organization, holds the membership/settings lookup promise, and rejects attempts to resolve another actor inside that operation. Concurrent scopes do not share tenant state.

Workspace route handlers use `withWorkspaceRequest`. Existing authentication/session policy still runs inside the handler; it resolves the organization against the explicit binding. The context loader checks the current user's active membership and the organization's active/not-deleted state with an exact organization predicate. It never falls back to a different membership when an explicit tenant is unavailable. Roles, permission overrides and organization settings come from the database, not the client.

Existing `*ForUser` exports remain UI/service adapters. Their calls to `getOrganizationSettingsContextForUser` consume the pinned context while inside a scope, rather than independently selecting the mutable cookie. Ordinary requests reuse one membership/settings snapshot. A mismatch may require an additional lookup to distinguish a valid changed selection from an invalid cookie. Existing service permissions, resource scope predicates, quotas, SSO and session feature checks remain in their respective layers.

Unbound server rendering and workspace discovery retain cookie/oldest-membership selection to bootstrap a document. That selection does not authorize an unbound mutation. New workspace mutation entry points must use the request/action scope; they must not call a legacy adapter outside the boundary.

```mermaid
flowchart LR
  D[Document workspace] --> R[Request or action scope]
  R --> S[Existing session policy]
  S --> M[Exact active membership lookup]
  J[Trusted server actor] --> A[Fresh account check]
  A --> M
  M --> C[Pinned actor and tenant snapshot]
  C --> F[Domain permission checks and scoped SQL]
```

## Browser and API contract

The rendered protected/onboarding/plans document supplies `meta[name="clientflow-workspace"]`. The client transport captures it once per document. It does not read the shared active-org cookie or update its tenant when another tab switches. This keeps delayed requests, upload continuations and action callbacks associated with the original form's workspace.

`workspaceFetch` attaches `X-ClientFlow-Workspace` to same-origin workspace APIs, preserving the request body, cancellation signal and other headers. A caller cannot override the document binding through its header options. External destinations and explicitly separate admin/auth/public/v1/switch transports do not receive this header. The common repository HTTP client and existing direct workspace fetch callers use this transport.

| Entry                                                                 | Binding and behavior                                                                                                                                                                                             |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session workspace mutation                                            | Required `X-ClientFlow-Workspace`; missing/malformed values return 409 `WORKSPACE_CONTEXT_REQUIRED`.                                                                                                             |
| Bound request with a different valid active selection                 | 409 `WORKSPACE_CHANGED`; reload before retrying. No domain mutation is attempted.                                                                                                                                |
| Explicit organization without active membership / active organization | 403; never substitute another organization.                                                                                                                                                                      |
| Workspace read                                                        | Uses the document header when supplied. Unbound reads retain bootstrap compatibility.                                                                                                                            |
| EventSource/native GET                                                | `workspaceUrl` adds `_workspace`; a GET query hint receives the same validation. Query hints cannot bind POST/PATCH/DELETE mutations.                                                                            |
| Slack OAuth installation start                                        | Requires a workspace binding, including its native navigation query hint. The callback retains its signed-state actor/organization checks.                                                                       |
| Server Action                                                         | Workspace actions receive the document ID through `bindWorkspaceAction`; native settings/onboarding forms submit a hidden `_workspace` field. Existing session checks and action result/error transports remain. |
| Organization switch                                                   | Its explicit target body and existing fresh membership/IP checks remain separate from the source document binding.                                                                                               |
| API-key/v1 operation                                                  | The key's verified organization remains authoritative; this does not add browser tenant requirements to machine APIs.                                                                                            |

The organization ID is an untrusted target hint, not an authorization credential. Authentication and membership revalidation remain mandatory. A forged or replayed binding cannot grant access to an organization.

A different **valid** active cookie selection rejects stale forms even if the user belongs to both organizations. If the cookie points to a revoked/deleted/otherwise unavailable membership, SSR may render a valid fallback workspace. Requests explicitly bound to that rendered fallback are allowed after fresh membership checks; an invalid selector has no authority to redirect their target. A request explicitly targeting the revoked organization still fails instead of falling back.

## Navigation, forms and long operations

Organization switching uses a full document navigation. This discards old forms, document bindings, pending component state and in-memory query caches together. If an RSC refresh supplies another organization inside an existing document, `WorkspaceBoundary` withholds that new subtree and reloads the document. The transport does not silently change its tenant in response to new metadata.

CF-061 additionally isolates authenticated query clients by user/session/workspace and hides/cancels/discards the old tree before a switch or sign-out. Explicit rejection mounts fresh clients; ambiguous responses reload to resolve cookie state. Late query/mutation completions cannot populate the next scope. See [query cache isolation](QUERY_CACHE_ISOLATION.md) for the physical cache namespace, auth observer, failure behavior and race tests.

An old tab can retain its form contents and receive a 409; the server does not replay the mutation against the new organization. HTTP clients retain their existing actionable error display. Server Actions retain their existing framework/result contracts; native settings forms return an error state on binding conflicts. Other throwing actions use the existing framework error transport. No global `fetch` monkey patch or mutable cross-tab tenant store is installed.

Use `getOrganizationSettingsContextForUser(userId, { revalidate: true })` when authorization must be checked again after a long await. It refreshes membership and permissions against the **pinned tenant**, not a newly selected cookie. Project/task/branding upload paths preserve their post-body rechecks through this option. Ordinary requests otherwise use a snapshot; this does not serialize membership revocation with an already authorized in-flight database commit.

## Trusted server/background composition

`runWithWorkspaceActor` accepts an explicit trusted actor/organization pair, checks current account eligibility and exact active membership, and supplies a read-only resolved actor to the operation. It never reads an active-org cookie or request headers. Existing domain service adapters can be used inside this scope:

```ts
await runWithWorkspaceActor(
  { userId: verifiedJob.actorUserId, organizationId: verifiedJob.organizationId },
  async (actor) => createClientForUser(actor.userId, validatedInput),
);
```

This is a server-only composition primitive, not an authentication endpoint or a generic service-account grant. The calling job/command boundary must authenticate the principal, authorize its purpose/feature/subscription policy and obtain the actor from trusted job/session state. Never take `userId`, permissions or a resolved context from a browser payload or model output. Domain role/resource/quota checks still run. SSO-enabled tenants require an appropriate trusted session attestation; the helper does not invent browser SSO provenance for background jobs. Existing machine API keys and outbox worker authorization contracts are unchanged.

The scope does not inject SQL predicates, enable RLS or authorize arbitrary raw database calls. Low-level operations still need explicit organization predicates and resource checks. It also does not replace interactive session/IP/subscription policy: browser entries retain that existing policy, and noninteractive callers must choose their own reviewed authorization policy.

## Verification and rollout

Unit cases exercise operation snapshot reuse, fresh requests, stale/invalid bindings, revoked membership, concurrent actor isolation, explicit cookie-free server composition, SSO denial, native GET binding, immutable browser headers and external-header exclusion. PostgreSQL regressions run actual client creation/settings actions, membership resolution and domain SQL in disposable schemas, verifying no ghost rows/quota/outbox work after conflict, correct refreshed-tenant writes, revocation without fallback, invalid-cookie recovery, simultaneous tenant scopes and explicit permission refresh. Identity/cookie/provider boundaries are fixtures; these are not a live two-browser authentication test.

Normal production builds on this local Windows drive encounter `readlink` EISDIR failures on ordinary paths, followed by a Next action-manifest error. Verification uses a temporary build-only preload that normalizes that non-link filesystem error to EINVAL; it does not patch dependencies or production runtime behavior. A resolver-only compatibility attempt was reverted because it did not resolve the issue. Run ordinary deployment builds on a supported filesystem/CI environment; the existing middleware-to-proxy deprecation is separate work.

Upgrade any first-party integrations calling session mutation APIs directly to supply the binding header. Deploy source, browser assets and Server Action manifests together. No live deployment, credential rotation, worker migration or database migration is performed by this fix. Future routes/actions must opt into the shared boundary, and future background entry points must provide an explicitly authorized actor.

Retire old unbound mutation handlers before relying on the stale-tab guarantee. During a mixed server deployment, an old handler can ignore the new binding hint. Existing low-level service signatures are retained as adapters; this change does not consolidate every mutation into a new command API.
