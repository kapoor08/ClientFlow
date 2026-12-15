# Platform revenue metrics

Platform MRR is a **USD catalog-price estimate**, not invoice collections, recognized revenue, or an authoritative Stripe balance. The shared calculation lives in `server/admin/revenue.ts`.

## Cohort and calculation

- Use only the subscription selected by `organization_current_subscriptions`, for a non-deleted organization. Historical active subscription rows do not contribute.
- MRR requires subscription status `active`. Trialing, past-due and canceled subscriptions contribute no MRR. Scheduling cancellation does not remove an otherwise active subscription before its period ends.
- Include only plans explicitly denominated in USD (case insensitive). Other and unspecified currencies are excluded without exchange-rate conversion.
- Monthly subscriptions use the monthly catalog price in cents. Annual subscriptions use the annual catalog price divided by 12, rounded to the nearest cent **per subscription** before aggregation.
- A missing/unknown billing cycle or missing price for that cycle is excluded. Annual subscriptions never fall back to monthly prices. Explicit zero prices contribute zero and remain in the eligible cohort.
- ARR is MRR × 12. Dashboard ARPU divides MRR by the count of active subscriptions eligible for this same USD calculation. Other subscription-count cards still count current subscriptions across currencies.

The dashboard, billing totals, billing row MRR, platform analytics and platform monthly rollover use this calculation. Row MRR displays `-` for ineligible subscriptions. Revenue descriptions identify USD estimates.

## Time and historical data

The analytics chart groups **current eligible MRR by subscription creation month**. It is not historical acquisition MRR, a churn report, or a record of prices previously charged.

The monthly rollover retains its existing behavior: it writes a live revenue estimate when it runs, alongside the previous month's activity aggregates. This fix does not reconstruct month-end subscription state or rewrite prior rollups. Organization invoice/collection analytics have a separate meaning and are not combined into platform MRR.

Editing catalog prices or manually changing entitlement plans changes this estimate. Exact billed recurring revenue would require provider-price snapshots, discounts, taxes and currency-aware reporting; these are not inferred from the current plan catalog. Future MRR exports should call the shared calculation rather than copy the arithmetic. No current dedicated platform MRR export endpoint was found in this review.

## Verification

`tests/database/admin-revenue.test.ts` checks the real PostgreSQL query paths across dashboard, billing, analytics and the rollover route. Cases include mixed cycles, annual rounding, current versus historical subscriptions, excluded currencies, missing cycle/price, subscription states, deleted organizations and zero pricing. Run it through the repository's guarded disposable-database test workflow; it must never target a hosted application database.
