CREATE TABLE "billing_resource_claims" (
	"resource_key" text PRIMARY KEY NOT NULL,
	"claim_token" text,
	"lease_expires_at" timestamp,
	"last_event_created" bigint
);
