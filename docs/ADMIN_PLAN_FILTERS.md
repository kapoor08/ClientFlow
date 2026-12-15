# Admin plan filter policy

Organizations and Billing share `getAdminPlanChoices` in `server/admin/plan-choices.ts`. It reads only catalog ID, code, name and active state, sorted by display order, code and ID. Browser props contain only value/label pairs; prices, provider IDs and feature-limit records are unnecessary for these choices.

Both plan filters include every catalog entry, including retired plans with current subscribers and retired plans with no subscribers. Retired entries are labelled Retired; empty results are valid. Labels include name and code so two offers with the same name remain distinguishable. A new, cloned, renamed or retired plan is reflected on the next server navigation/refresh, without a hardcoded tier list or a second filter catalog.

Filter values are plan **codes**, matching the existing URL/query contracts. New plan assignment values remain database **IDs** and include only active plans. The current inactive plan remains visible in Change plan as an inactive current value, with an active replacement required. Existing backend checks still reject unavailable targets, including targets retired during a concurrent operation. Selecting a retired filter does not make that plan assignable or purchasable.

Organization plan filtering now runs as a correlated current-subscription SQL predicate before both count and pagination. Historical subscriptions, another organization's pointer and soft-deleted organizations cannot introduce false matches. SQL counts and returned pages use the same predicate, including when search/status filters are also applied. A workspace without a current plan displays No plan and is not silently counted as Free. Billing retains its current-subscription SQL filter. Both lists have ID tie breakers for stable ordering of equal timestamps in a fixed dataset; concurrent writes can still move offset pages.

Changing/clearing a plan resets the current page while retaining unrelated URL filters. Page navigation and reload retain the selected code. An unknown code yields zero matching totals; no implicit fallback grants access or changes a subscription. This change does not alter permissions, pricing, quota rules or provider operations.

The shared filter selector encodes option values internally, keeping its All sentinel distinct from valid catalog codes such as `__all__`. Callbacks and URL parameters continue to use the original unencoded value. Browser checks wait for the committed filtered count before paging, because a URL update can precede its server rows.

Verification uses focused unit checks, real PostgreSQL tests and Chromium workflows in owned disposable fixtures. Coverage includes custom/duplicate-name/retired/unused plans, code-versus-ID semantics, live catalog refresh, correct counts across pages, current-versus-historical assignment, deleted organizations, combined filters, unknown codes, page reset/clearing and active-only assignment choices. Existing plan-change and billing-dialog regressions are included. Provider responses in database mutation regressions are synthetic, and browser filter/selection flows submit no billing mutation.

No migration, environment key or production data update is required.
