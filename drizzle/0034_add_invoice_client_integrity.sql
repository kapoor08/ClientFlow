-- CF-018: create referenced keys first; retain historical links for deliberate review.
CREATE UNIQUE INDEX "clients_id_org_unique" ON "clients" USING btree ("id","organization_id");
--> statement-breakpoint
CREATE INDEX "invoices_client_org_idx" ON "invoices" USING btree ("client_id","organization_id");
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_client_org_fk" FOREIGN KEY ("client_id","organization_id") REFERENCES "public"."clients"("id","organization_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED NOT VALID;
