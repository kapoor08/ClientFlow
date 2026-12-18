# Encrypted Stripe plan mappings and account setup

The `plans` table stores `stripe_product_id`, `stripe_monthly_price_id`, and
`stripe_yearly_price_id` using AES-256-GCM with a fresh random 12-byte nonce and
16-byte authentication tag per write. The versioned text begins `cfstripe:v1:`.
Column-specific authenticated data prevents moving ciphertext between product,
monthly-price and yearly-price columns. The key is server-only and independent of
Stripe credentials and the Better Auth secret.

Drizzle encrypts writes and decrypts reads. Checkout and plan changes receive the
original identifiers on the server. Webhooks match incoming price IDs against the
decrypted global plan catalog; randomized ciphertext cannot use the old equality
filter. This scans the small plan catalog, including retired plans. Reconsider a
blind index if the catalog becomes large. No new database columns or schema
migration are required: the existing columns remain PostgreSQL `text`.

This covers the three plan catalog columns, not internal plan IDs, subscription or
customer IDs, existing provider event payloads, historical audit records, analytics
or backups. New create/clone audit snapshots record synchronization status instead
of the product ID. Encryption is reversible server-side, not masking or hashing.

## Deploy encryption first

1. Generate a separate key for each database with `openssl rand -hex 32`. Keep each
   output in a password manager; losing it makes encrypted mappings unreadable.
2. Save it as `STRIPE_PLAN_ENCRYPTION_KEY`, type **Secret**, in Vercel's
   **Preview / develop** scope. Save a different key in **Production**. Supply the
   matching key to every local operator/worker using each database, including local
   development when it connects to the hosted development database.
3. Put that same development key in the private `.env.develop.secrets` file used
   below. This file also needs the development `DATABASE_URL` and, for account
   mapping, the destination `STRIPE_SECRET_KEY`. Neither script auto-loads `.env`.
   Existing process environment variables override Node's `--env-file`; host/name
   checks reject an unintended database. If both database URLs exist,
   `NEON_DATABASE_URL` takes precedence.
4. Deploy this code to development before converting any rows. New mapping writes
   require the key and fail closed if it is missing. Legacy plaintext reads remain
   compatible during rollout. Do not deploy an older application revision after
   conversion: it cannot interpret encrypted mappings.
5. Preview the existing-row conversion, replacing the placeholders:

   ```powershell
   node --env-file=.env.develop.secrets scripts/encrypt-stripe-plan-ids.mjs --database-host DEV_NEON_HOST --database-name neondb
   ```

6. Review the host/database/counts, then rerun with `--apply`. The script validates
   the whole catalog and existing ciphertext before changes. It uses per-row
   compare-and-swap updates, stops on a concurrent edit and does not roll back
   earlier rows. Reruns preserve ciphertext and are safe with the same key.
7. Verify counts with the dry run again: `needsEncryption` must be zero. Test
   checkout, a subscription update webhook and admin plan editing. A raw SQL check
   can count remaining plaintext without printing identifiers:

   ```sql
   SELECT count(*) AS remaining_plaintext_plans
   FROM plans
   WHERE (stripe_product_id IS NOT NULL AND stripe_product_id NOT LIKE 'cfstripe:v1:%')
      OR (stripe_monthly_price_id IS NOT NULL AND stripe_monthly_price_id NOT LIKE 'cfstripe:v1:%')
      OR (stripe_yearly_price_id IS NOT NULL AND stripe_yearly_price_id NOT LIKE 'cfstripe:v1:%');
   ```

Repeat the rollout with Production's key and connection only after development
verification. No hosted conversion has been run as part of this implementation.
Do not generate a replacement key after conversion. Key rotation needs a separate
controlled decrypt/re-encrypt process; this implementation does not silently rotate
or fall back to plaintext writes. Historical backups can still contain plaintext.

## Connect the new Stripe account to development

1. In the destination Stripe account, open/create a general sandbox dedicated to
   ClientFlow development. Keep the current Production account untouched. Stripe
   recommends isolated sandboxes for new testing work:
   <https://docs.stripe.com/sandboxes>.
2. Obtain the sandbox secret key. Set `STRIPE_SECRET_KEY` as a Secret only under
   Vercel **Preview / develop** and in the private development operator file. The
   application's hosted Checkout flow does not currently use the publishable key.
3. Review the actual database plan definitions in ClientFlow's admin Plans page.
   Match their current currency and amounts; do not assume seeded default amounts
   are still the desired catalog. In Stripe's Product catalog create one product
   per paid plan and flat-rate recurring monthly/yearly prices for its priced
   intervals. Use exactly the amounts and currency advertised by ClientFlow.
   Optional product metadata `planCode` must match the application plan code.
   See <https://docs.stripe.com/products-prices/manage-prices>.
4. Copy the destination account ID (`acct_...`), product ID (`prod_...`), monthly
   price ID and yearly price ID (`price_...`). Each environment/account has its own
   mappings. For a Starter plan, verify the intended mapping without writing:

   ```powershell
   node --env-file=.env.develop.secrets scripts/link-stripe-plan.mjs --database-host DEV_NEON_HOST --database-name neondb --stripe-account acct_DESTINATION --plan-code starter --product prod_NEW --monthly price_MONTH --yearly price_YEAR
   ```

   Omit an interval flag only when that plan has no positive amount for it. The
   tool retrieves account/product/prices using the destination key and validates
   the account, product, currency, amount, mode and billing intervals.

5. If that plan already points to the old account, add `--replace-existing` to the
   dry run. Replacement is refused when the plan has Stripe-linked subscriptions,
   including canceled history. Those references need a separate subscription and
   account migration; changing API keys does not migrate customers/subscriptions.
   Do not clear mapping fields or delete subscriptions to bypass that protection.
6. Once the dry run verifies the mapping, rerun the exact command with `--apply`.
   Repeat for each paid plan. The mapping is saved as ciphertext. This tool does
   not create/charge/cancel anything in Stripe, change plan amounts or copy customer
   subscriptions. Concurrent edits/subscription links cause the update to stop.
7. For newly seeded plans with **no** Stripe mappings, the existing
   `npm run stripe:backfill-plans` can instead create products and prices and save
   encrypted mappings. It auto-loads `.env`, so explicitly configure the matching
   development connection, key and encryption key first. It skips existing product
   mappings and is not an account-migration tool.
8. Create a **snapshot** webhook destination for your account at
   `https://dev.client-flow.in/api/billing/webhook`. Select:
   `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`,
   `invoice.payment_failed`, `charge.refunded`. Use the app's Stripe API version
   (`2026-02-25.clover`) where offered. Set the destination's signing secret as
   `STRIPE_WEBHOOK_SECRET` in Vercel **Preview / develop**. Configure customer portal
   settings, branding and payment methods separately; product creation does not
   copy these settings. See <https://docs.stripe.com/webhooks>.
9. Database mappings take precedence over legacy `STRIPE_PRICE_ID_STARTER` and
   `STRIPE_PRICE_ID_PROFESSIONAL` environment fallbacks. Remove old-account fallback
   values after verifying paid plans have valid database mappings. No extra
   price-ID variable is needed per plan. Retain the same encryption key even when
   changing Stripe accounts.
10. Redeploy development. Test checkout with a new development workspace, confirm
    successful webhook processing and subscription activation, then test plan
    changes, cancellation and the customer portal. Initial Checkout currently
    resolves the monthly price; storing a yearly ID does not add an annual
    initial-checkout flow automatically. Current plan-change routes support their
    billing-cycle selection separately.

Admin-created new plans attempt Stripe synchronization automatically. This remains
best-effort; verify the mapping rather than assuming a saved plan means Stripe
creation succeeded. Production account migration and changes to this synchronization
policy are separate work.
