# Sign-out cache and stream lifecycle (CF-062)

CF-061 already clears registered root/private query and mutation caches before logout, isolates authenticated clients by user/session/workspace, and centralizes fresh-document sign-out navigation. CF-062 completes explicit teardown of document-private EventSource connections and their retry work. CF-063 subsequently removes legacy persistent search history and keeps recents only in scoped memory; see [search history privacy](SEARCH_HISTORY_PRIVACY.md).

## Shared sign-out path

| Caller                                | Shared path                                               |
| ------------------------------------- | --------------------------------------------------------- |
| App sign-out button and public header | `useSignOut` → `signOutUser` → `signOutAndNavigate`       |
| Admin shell                           | `signOutUser` → `signOutAndNavigate`                      |
| SSO enrollment sign-out               | `signOutAndNavigate` with its fixed enrollment return URL |

The shared helper begins a query/session transition before calling Better Auth. That transition synchronously retires registered streams/timers, hides the old tree and cancels/clears its query caches. Successful logout keeps the old tree blocked through fresh-document navigation. Explicit rejection restores freshly mounted clients and streams, never the retired instances. A lost response retains the blocked state and reloads to resolve whether logout committed. Existing 401/403 handling and reload recovery remain documented in [query cache isolation](QUERY_CACHE_ISOLATION.md).

`tests/unit/sign-out-entrypoints.test.ts` inventories direct imported auth-client `signOut` calls, including aliased imports, and requires the shared repository helper to be the only caller. It also checks the four current presentation entry points remain connected to that path without their old router push/refresh fallback. This is a source regression guard for the reviewed entry points; server authentication/authorization still owns session validity.

## Resource retirement

`registerTransitionCleanup` in `core/infrastructure/query-transition.ts` registers a synchronous, idempotent disposer. Component cleanup and a document transition call the same disposer. A transition removes and runs all registered cleanups before retiring caches or issuing the cookie-changing request. A disposer failure cannot prevent other resources/caches being retired. Resources registered while the document is already blocked are immediately disposed.

### Notification stream

`useNotificationStream` registers its connection and retry timer together. Retirement marks the effect inactive, cancels pending backoff, removes both EventSource handlers and closes the current connection. Saved/queued message and error handlers check both the active effect and the exact current source before invalidating queries or scheduling a retry. A failed/replaced source cannot schedule multiple retries or close/invalidate a newer connection.

Backoff remains bounded from three seconds to one minute and resets on a successfully parsed message. Constructor failures use the same guarded retry path. No retry creates a new connection after retirement, including a timer callback that was already queued. Development retains its existing polling-only behavior; TanStack observer/cache teardown stops that polling when the private tree is removed.

### Support thread

`TicketThread` registers its EventSource with the same transition lifecycle. Closing removes handlers and marks the effect inactive. Both the message callback and the queued React state updater reject inactive effects. Unmount, history-window changes, stream error and the bounded-message refresh state retire the old connection. Constructor failure also releases its registration.

The bounded-message state updater stays free of disposal side effects. An effect cleanup closes the capped stream after the refresh-needed state commits, preserving Strict Mode behavior. Existing duplicate prevention, history positions, message cap and explicit refresh behavior remain in place.

## Account changes and delayed work

The authenticated provider replaces the query client and its descendants when a server-verified user/session/workspace identity changes. Stream effect cleanup retires the old connections; verified session loss/replacement also initiates the shared blocked transition before reloading. Later callbacks cannot invalidate a new account's queries, append to its support thread or reconnect the old account's EventSource.

Clearing a mutation cache cannot roll back an operation already committed by the server. Late mutation closures retain detached old clients; they do not gain access to the new identity's cache. No automatic mutation retry or replay is introduced. Physical HTTP cancellation and server-side SSE cleanup still depend on browser/transport cancellation reaching the server. Existing notification/support server endpoints retain their response-cancellation cleanup; this task did not perform a live Redis/EventSource exercise.

This is not a browser-storage wipe or a promise that already displayed data can be remotely erased from an offline tab. CF-063 deletes only the legacy shared search-history key and stops new history persistence. Consent/sidebar/device preferences, service-worker Web Push subscriptions and background notification delivery retain their existing policies; they are distinct from the document's SSE connections and query caches. No service worker, browser permission or subscription record is changed here.

## Verification

`tests/unit/sign-out-resources.test.tsx` uses the real React providers, TanStack clients, notification hook, support thread and sign-out repository helper. A controlled EventSource, auth response and navigation functions replace external/browser services. It proves both connections close before the auth SDK is called, not just after React unmounts.

The logout/login case deliberately retains the root provider, simulates subsequent client navigation into another account using identical query keys and ticket/message IDs, and resolves saved old callbacks. Old account data stays absent, its client is cleared, and the second account's notification invalidation/live support updates still work. Additional cases cover pending backoff, duplicate/stale error callbacks, constructor failure, registration during a blocked transition, ordinary unmount, cleanup exceptions and rejected logout restoring fresh resources.

Related cache, workspace, authentication, history-control and server-stream transport suites protect the existing behavior. The tests use controlled account/transport fixtures; they do not claim an actual two-account hosted browser session, real sign-out, push delivery or Redis connection teardown. No migration is required.

Verification (2026-12-07): **249 focused tests across 15 files passed**, including eight new resource-retirement cases and five sign-out caller inventory checks, plus cache/workspace/authentication/history/server-stream regressions. Tests retain the root provider during logout/login as another synthetic account and exercise real React/TanStack caches with controlled auth, navigation and EventSource fixtures. Application and transaction/performance typechecks, changed-source ESLint, formatting and whitespace checks passed. No real-account logout, hosted browser workflow, live Redis/EventSource/Web Push delivery, database change, migration, production build, deployment or dependency update was performed.
