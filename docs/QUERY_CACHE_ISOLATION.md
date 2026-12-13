# Session and workspace query isolation (CF-061)

CF-070 threads TanStack signals through repository HTTP reads and cursor callbacks, and retires managed uploads with the transition cleanup registry. See [request cancellation](REQUEST_CANCELLATION.md). These transport controls supplement the distinct-client boundary described below.

CF-051 already binds requests/actions to an immutable document workspace and switches organizations with a full document navigation. CF-061 adds explicit query-cache namespaces, cancellation and disposal around session/workspace transitions. Server authorization, membership checks and transport bindings remain mandatory.

## Cache namespace

Every authenticated route boundary owns a separate TanStack Query client. Its React identity is the tuple `[userId, sessionId, organizationId ?? null]`, supplied by the server after its existing session/access checks. The ID is the session record ID, not its bearer token. A different user, login session or organization mounts a new client and new descendants before private queries render. Protected app, admin, onboarding and plans surfaces all use this boundary. Admin has a session/user scope without a tenant; onboarding may initially have no organization.

The namespace is a **distinct QueryClient instance**, including its query and mutation caches. Existing factories such as `clientKeys.list(filters)` retain their local keys and prefix invalidations. Identical keys, detail IDs and filters in two organizations cannot address the same cache object. Inline keys and optimistic writes receive the same isolation. Ordinary navigation within an unchanged protected layout retains the current client/cache. Crossing authenticated route groups can additionally create a fresh instance even for the same identity.

The root provider remains separate from authenticated clients. Tenant/private queries belong inside `AuthenticatedQueryProvider`; do not hoist them above that boundary. A new authenticated route group needs an equivalent server-verified boundary. No browser storage/persisted-query cache is added. Future persistence, cross-tab cache sharing or hydration must retain and validate the complete identity namespace; raw key strings alone are insufficient.

## Transition protocol

`core/infrastructure/query-transition.ts` tracks mounted clients within the browser document. `ClientProviders` subscribes to its transition state. Starting a transition hides the old tree, cancels queries and clears registered query/mutation caches **before** issuing the cookie-changing operation. A second transition is rejected while one is pending. A stale rollback handle cannot release a newer transition.

| Event                                                                       | Behavior                                                                                                                             |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Switch to the already active organization                                   | No operation.                                                                                                                        |
| Switch succeeds                                                             | Keep the old tree blocked; navigate to a fresh document at the role-appropriate dashboard/client portal.                             |
| Switch explicitly rejected                                                  | Restore the old scope through newly mounted clients and forms, with fresh reads. The discarded clients are not revived.              |
| Switch returns 401                                                          | Keep blocked and reload to resolve authentication.                                                                                   |
| Switch response is lost/transport throws                                    | Cookie state may already have changed; keep blocked and reload instead of restoring a possibly stale selection or retrying the POST. |
| Sign-out succeeds, including the SSO enrollment sign-out path               | Keep blocked and navigate to a fresh sign-in document. All existing sign-out entry points use the same helper.                       |
| Sign-out explicitly rejected                                                | Restore fresh clients and report failure. A 401 navigates to sign-in; a 403 reloads for fresh access checks.                         |
| Sign-out response lost                                                      | Keep blocked and reload; do not infer whether the server committed logout.                                                           |
| Verified session loss, changed user/session, or 401/403 session observation | Withhold private descendants immediately, discard caches and reload.                                                                 |
| RSC supplies a workspace different from the document binding                | Withhold the mismatched subtree and reload; never retarget the document transport.                                                   |
| Provider really unmounts                                                    | Cancel and clear its client. Deferred cleanup allows React Strict Mode's effect replay to re-register the same live client.          |

The transition placeholder offers a reload button if navigation was interrupted. There is no action that resumes discarded data after an ambiguous successful operation. An explicit rejection restores a newly created tree; unsaved local form state is not retained through that recovery.

Better Auth's session observer supplies verified identity changes to the boundary. A pending observation or transient session-check network/server error does not invent a new identity or trigger a logout loop. This is not an instantaneous remote-revocation guarantee: an offline tab cannot learn a remote session change until it receives a new observation. Server access checks still decide every request.

## Delayed operations

TanStack query cancellation prevents an older query completion from being adopted, including a transport that ignores AbortSignal. Physical network work only stops when the underlying transport cooperates. Disposal unregisters the old client; a new namespace never references it.

An already-running mutation is different: clearing its cache cannot undo or cancel a committed database write. Its closure may still run `onSuccess` and even call `setQueryData` on the detached old client. That old instance is isolated from the fresh root/private clients and cannot populate the next workspace's cache. CF-051's pinned request/action context separately prevents silent tenant retargeting. No automatic mutation replay is introduced.

CF-062 additionally registers notification/support EventSources and retry timers with the transition boundary, disposing them synchronously before logout or another cookie transition. Saved callbacks from retired connections cannot invalidate, append or reconnect. See [sign-out lifecycle](SIGN_OUT_LIFECYCLE.md) for the entry-point inventory, resource teardown and same-root logout/login regression.

CF-063 stores recent search selections only within a user/organization-keyed entry in the authenticated client. It deletes the old shared browser-storage key without importing it; history and pending search work retire with the same boundaries. See [search history privacy](SEARCH_HISTORY_PRIVACY.md) for the memory-only retention contract and legacy cleanup.

Another tab remains bound to its own original workspace. A workspace switch does not mutate that tab's document ID or merge caches across tabs. Existing stale-form conflict handling remains in force. Query namespacing is a UI/cache separation boundary, not an authorization credential or a substitute for server tenancy checks.

## Verification

`tests/unit/query-scope.test.tsx` mounts the actual providers with TanStack Query and checks visible DOM/cache contents using two synthetic organizations, identical filters/record IDs and controlled delayed promises. Identity lookup, navigation, transport and dropdown presentation are fixtures; cache operations, React updates and race completions are real. Cases include A → B → A, user/session replacement, ordinary same-identity navigation, ignored cancellation, late mutation writes, root-cache disposal, switch success/rejection/ambiguous failure, logout results, session observations, document mismatch, Strict Mode cleanup and stale transition handles.

Related workspace/authentication suites verify the existing transport pinning, membership/IP selection policy, read permissions, session wiring and sign-in/SSO behavior. These checks do not claim a deployed two-account browser exercise or live-provider verification. No database schema or migration is required.

Focused command:

```powershell
npm test -- --pool=threads --maxWorkers=1 tests/unit/query-scope.test.tsx tests/unit/workspace-fetch.test.ts tests/unit/workspace-context.test.ts tests/unit/workspace-ip-switch.test.ts tests/unit/sso-enrollment-navigation.test.ts tests/unit/sign-in-navigation.test.tsx tests/unit/auth-email-pipeline.test.ts tests/unit/workspace-read-permissions.test.ts tests/unit/account-session-lifecycle.test.ts tests/unit/session-policy-wiring.test.ts tests/unit/sign-in-transport.test.ts
```

Verification (2026-12-07): **231 focused tests across 11 files passed**, including real React/TanStack cache and DOM races with two synthetic tenants using identical filters/record IDs, late ignored-cancellation responses, detached mutation callbacks, user/session replacement, switch/logout failure paths and Strict Mode cleanup. Related workspace/authentication regression suites passed. Application and transaction/performance typechecks, changed-source ESLint, formatting and whitespace checks passed. Navigation, session observations and network results in the new component suite are controlled fixtures; no live two-account browser exercise, database change, migration, production build, deployment or dependency update was performed.
