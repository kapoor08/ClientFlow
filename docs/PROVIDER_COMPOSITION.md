# Provider composition (CF-067)

`app/layout.tsx` delegates URL state and query-cache composition to `ClientProviders`. There is one document-level `NuqsAdapter`, owned by `providers/ClientProviders.tsx`; route layouts should not add another adapter.

The normal route tree is:

```text
RootLayout
  ClientProviders
    NuqsAdapter
      QueryProvider (root client)
        route children
          AuthenticatedQueryProvider (where required)
            QueryProvider (separate identity-scoped client)
              SessionGuard
                private route children
        Toaster
```

The loader, consent banner and analytics component remain root-layout siblings of `ClientProviders`. Analytics reads Next's search-parameter context directly; it does not require the Nuqs adapter.

## One query policy, separate caches

`providers/QueryProvider.tsx` is the single location for provider-owned `QueryClient` construction. CF-061 already consolidated this configuration. Both root and authenticated clients use these explicit defaults:

| Option                       | Value               |
| ---------------------------- | ------------------- |
| Query `staleTime`            | 60,000 milliseconds |
| Query `retry`                | 1                   |
| Query `refetchOnWindowFocus` | false               |
| Mutation `retry`             | 0                   |

Other options retain TanStack Query defaults unless an individual query overrides them. CF-067 does not change these settings.

Separate client instances are intentional. Authenticated clients are keyed by `[userId, sessionId, organizationId ?? null]`; private queries must remain beneath the corresponding server-verified authenticated boundary. Sharing configuration must not merge these caches. New authenticated route groups need the same boundary. See [query cache isolation](QUERY_CACHE_ISOLATION.md) for identity, retirement and navigation rules.

During a session/workspace transition, `ClientProviders` retains the adapter while replacing the query subtree with the refresh state. An explicit rollback mounts a fresh client with the same defaults. Legacy search-history cleanup and private-resource cleanup retain the CF-062/063 behavior.

## Verification

`tests/unit/root-provider-composition.test.tsx` mounts the actual async root layout's body composition with the installed Next/App Nuqs adapter and real Next navigation hooks/context. A controlled router boundary simulates routing effects; fonts, analytics, consent, loader, session and toast presentation use fixtures.

The seven cases cover one adapter mount, shared defaults with distinct root/private caches, initial URL parsing, filter writes/default removal, preservation of unrelated parameters and hash, popstate updates, and query retirement/rollback without remounting the adapter. A source guard also checks that provider query-client construction remains in the shared implementation.

CF-069 adds an eighth case: overlapping local-table filter retirement and search writes retain both changes, unrelated parameters and the hash through this same root/installed-adapter boundary.

Related query-scope, search-history, sign-out resource/entrypoint, pagination and session-policy tests exercise existing boundaries. These checks do not constitute real-browser or server-navigation end-to-end verification. No database migration is required.
