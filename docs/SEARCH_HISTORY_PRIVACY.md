# Search history privacy (CF-063)

Recent search items are now **memory-only, scoped to the current account/session/workspace**. The shared `localStorage` history is no longer read or written. This prevents another account or tenant using the same browser from inheriting stored client names, project names or routes.

## Retention and namespace

`GlobalSearch` receives user and organization IDs from the server-rendered `AppShell`. `useSearchHistory` stores a local query entry keyed by `["search-history", userId, organizationId]`. The authenticated QueryClient itself is separated by the server-verified user/session/workspace identity established in CF-061. Missing identity disables history instead of falling back to a shared key. IDs label a cache namespace; server membership and authorization checks still decide access to every search and destination.

The store keeps at most **six** most recently selected items, deduplicated by destination. Each contains only:

- A display label, trimmed and limited to 160 characters.
- An internal route, limited to 1,024 characters.
- An item kind (`client`, `project`, `task` or `nav`).

Company/project subtitles, typed search text, timestamps and response payloads are not copied into recent history. External/protocol-relative destinations, control characters, backslashes and oversized destinations are rejected by the history store. Task references are encoded when building their navigation query string. The currently displayed search results still show their normal authorized context; this policy concerns what is retained as a recent item.

Recents remain available during navigation within the same authenticated workspace client. They reset when a fresh document loads, a new login/session/workspace client is created, or a logout/switch transition clears that client. There is no cross-tab sync or cross-device persistence. Rejected transitions restore fresh clients, so they also start with empty recents. Future query persistence/hydration must exclude this private history rather than serializing it into browser storage.

## Legacy cleanup

`purgeLegacySearchHistory` removes only `cf_search_history` when the root client provider mounts and when a history consumer mounts. It does not parse, import or assign the unscoped value to the current user, because the value has no trustworthy owner. Cleanup runs on public/root documents as well as authenticated search surfaces; opening the dialog is not required.

Other browser keys, such as consent and sidebar preferences, remain untouched. If browser policy refuses storage access/removal, the error is contained: the old value is still never read, the current scoped in-memory history remains usable, and later mounts can attempt cleanup again. The code cannot promise physical deletion when the browser rejects the operation. It performs no server-side history migration or deletion.

## Search response lifecycle

The search view is keyed by user/organization, so a context change resets its dialog, query, loading state and results together. Existing authenticated session-client replacement supplies the session boundary. A replaced view cannot render its old results under the new identity.

Debounce timers and requests register with CF-062's transition cleanup. Closing/replacing the view, changing the query, or starting a cookie/session transition cancels the timer and aborts the request. Active-effect checks fence both the response and delayed JSON-body completion, so even a transport ignoring AbortSignal cannot populate a replaced view. Loading/results are derived from the active search term, avoiding synchronous effect-driven clearing and mismatched stale results. Failed requests remain contained without unhandled promise rejections.

History is recorded only when the user selects a result or navigation item, not when a response arrives. Removing a recent item updates only the current namespace and does not navigate. The removal control has an accessible label. These caches and route hints do not grant access or replace server authorization/revalidation of resources that changed or were deleted.

## Verification

`tests/unit/search-history.test.tsx` mounts the real search view/history hook, TanStack clients and identity providers. Auth/network/navigation and command presentation are fixtures. Tests cover valid/malformed legacy values never being imported; root-only legacy purge; preserving unrelated keys; disabled storage; bounded/minimal/deduplicated entries; unsafe routes; missing identity; visible recent-item removal; account, organization and session changes; a fresh equivalent document; same-root transition recovery into a different account; and debounce, response and delayed-body races.

Related query-scope, sign-out resource/caller, workspace, session and sign-in/SSO regression suites retain the existing boundaries. These are React/DOM/cache tests with synthetic identities, not a claim of a hosted two-account browser exercise or live provider verification. No database migration, deployment or dependency change is required.

Verification (2026-12-07): **109 tests across ten files passed**, including **25 search-history cases** covering two synthetic accounts/organizations, session replacement, retained-root client navigation, equivalent fresh documents, legacy cleanup, disabled storage, minimal/bounded entries, removal and debounce/response/body races. Related cache, logout/stream, workspace, session and sign-in/SSO regressions passed. Application and transaction/performance typechecks, changed-source ESLint, formatting and whitespace checks passed. Search UI/cache behaviour uses real React/TanStack with controlled auth, command presentation, network and navigation fixtures; no hosted browser/account exercise, database change, migration, production build, deployment or dependency update was performed.
