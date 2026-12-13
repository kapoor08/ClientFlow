-- Additive rollout: apply before deploying code that reads SSO session provenance.
-- Existing sessions remain NULL and must verify SSO before accessing SSO-required tenants.
ALTER TABLE "session" ADD COLUMN "sso_organization_id" text;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "sso_provider_key" text;
