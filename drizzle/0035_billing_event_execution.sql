CREATE TABLE "billing_event_effects" (
	"id" text PRIMARY KEY NOT NULL,
	"event_row_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"claim_token" text,
	"lease_expires_at" timestamp,
	"dispatched_at" timestamp,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_webhook_events" ADD COLUMN "processing_state" text DEFAULT 'legacy_review' NOT NULL;--> statement-breakpoint
UPDATE "billing_webhook_events" SET "processing_state" = 'completed' WHERE "processed_at" IS NOT NULL;--> statement-breakpoint
UPDATE "billing_webhook_events" SET "processing_error" = 'Legacy unprocessed event requires reconciliation.' WHERE "processed_at" IS NULL AND "processing_error" IS NULL;--> statement-breakpoint
ALTER TABLE "billing_webhook_events" ALTER COLUMN "processing_state" SET DEFAULT 'pending';--> statement-breakpoint
ALTER TABLE "billing_webhook_events" ADD COLUMN "claim_token" text;--> statement-breakpoint
ALTER TABLE "billing_webhook_events" ADD COLUMN "lease_expires_at" timestamp;--> statement-breakpoint
ALTER TABLE "billing_webhook_events" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_event_effects" ADD CONSTRAINT "billing_event_effects_event_row_id_billing_webhook_events_id_fk" FOREIGN KEY ("event_row_id") REFERENCES "public"."billing_webhook_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_event_effects_state_idx" ON "billing_event_effects" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "billing_event_effects_event_idx" ON "billing_event_effects" USING btree ("event_row_id");
