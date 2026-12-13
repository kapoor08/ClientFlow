-- Reconcile drift from earlier manual partial indexes while keeping the
-- duplicate check and replacement atomic with respect to invoice writers.
LOCK TABLE "invoices" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "invoices" WHERE "external_invoice_id" IS NOT NULL
    GROUP BY "external_invoice_id" HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'CF-028: reconcile duplicate provider invoices before migrating';
  END IF;
END $$;--> statement-breakpoint
DROP INDEX IF EXISTS "invoices_external_invoice_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "invoices_external_invoice_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_external_invoice_unique" ON "invoices" USING btree ("external_invoice_id");
