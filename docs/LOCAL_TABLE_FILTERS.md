# Local table URL filters (CF-069)

`components/data-table/LocalDataTable.tsx` uses one unconditional `useQueryStates` call for its dynamic filter parser map. The separate existing query-state mapping for search, pagination and sorting remains unchanged. No hook is called inside a filter loop, no placeholder URL keys are registered, and there is no six-filter limit.

Filters are identified by their declared URL key, independent of display order. Each uses a string parser with an empty default. Selecting “All” or using “Clear all” removes the corresponding URL parameters; filter writes retain `shallow: false` and `clearOnDefault: true`.

## Configuration changes

- Adding a filter reads its key from the current URL, including a value that was present before the filter was configured.
- Reordering filters preserves their key/value association and does not rewrite the URL.
- Removing a previously configured filter clears its URL key and stops applying its predicate. Removing all filters is supported.
- Unknown URL parameters are preserved. Search, page, page size, sorting and other page state are not cleared by filter retirement.

Removed keys remain in the parser map briefly while their null writes flush through Nuqs: the installed library ignores writes to unregistered keys. A successful flush unregisters those retired parsers. Completion checks the originating configuration so a late flush cannot discard a newer parser mapping. Retirements whose URL write fails remain registered and can be retried on a later configuration change. Unmount cancels completion bookkeeping; it does not initiate a URL cleanup.

The hook returns values and its setter separately, so a filter named `setters` cannot collide with internal bookkeeping. Callers still need unique filter keys and must avoid the shared table keys `q`, `page`, `pageSize`, `sort` and `order`. As before, mount only one local table per page because table URL state is shared. There is no global registry that deletes parameters belonging to another table or route.

Search matching, in-memory predicates, sorting, pagination bounds and the public `LocalFilterConfig` interface retain their existing behavior. Filter changes do not introduce a new pagination-reset policy.

## Verification

`tests/unit/local-data-table.test.tsx` mounts the actual local table, table toolbar, filter popover and Radix selects with the installed Nuqs testing adapter in memory mode. Its ten cases cover initial URLs, real selection/Clear-all controls, zero/one/eight filters under Strict Mode, reorder, removal, retained/unowned parameters, newly configured keys, the `setters` key, rapid remove/re-add, simulated URL navigation, search and sorting. Queue reset happens once between tests, rather than on each adapter render, so an in-flight search write can overlap filter retirement. Only the browser scrolling method absent from jsdom is shimmed.

Related pagination and root-provider suites check existing bounds and the installed Next/App adapter composition. A root-composition case also checks overlapping search/filter-retirement writes through the actual root body, real Next navigation contexts and installed Nuqs Next/App adapter, including preservation of unrelated parameters and the hash. Component checks simulate routing and do not claim real-browser/server-navigation end-to-end coverage. No database migration is required.
