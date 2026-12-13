-- Stop old writers while validating the complete bucket key and time contract.
LOCK TABLE "usage_counters" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "usage_counters" GROUP BY "organization_id","feature_key","period_start" HAVING count(*)>1) THEN
    RAISE EXCEPTION 'CF-030: reconcile duplicate usage buckets before migrating';
  END IF;
  IF EXISTS (SELECT 1 FROM "usage_counters" WHERE "period_start"<>date_trunc('month',"period_start")
    OR "used_value"<0 OR ("period_end"<>"period_start"+interval '1 month'
      AND "period_end"<>"period_start"+interval '1 month'-interval '1 millisecond')) THEN
    RAISE EXCEPTION 'CF-030: reconcile noncanonical usage periods or counts before migrating';
  END IF;
END $$;--> statement-breakpoint
-- Exact UTC legacy inclusive ends can be normalized without changing usage.
UPDATE "usage_counters" SET "period_end"="period_start"+interval '1 month'
 WHERE "period_end"="period_start"+interval '1 month'-interval '1 millisecond';--> statement-breakpoint
CREATE UNIQUE INDEX "usage_counters_org_feature_month_unique" ON "usage_counters" USING btree ("organization_id","feature_key","period_start");--> statement-breakpoint
ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_month_start_check" CHECK ("usage_counters"."period_start" = date_trunc('month', "usage_counters"."period_start"));--> statement-breakpoint
ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_month_end_check" CHECK ("usage_counters"."period_end" = "usage_counters"."period_start" + interval '1 month');--> statement-breakpoint
ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_nonnegative_check" CHECK ("usage_counters"."used_value" >= 0);
