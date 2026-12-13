LOCK TABLE public.invoices IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_manual_invoice_state_valid(i public.invoices) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
 SELECT coalesce(
  i.amount_due_cents >= 0 AND i.amount_paid_cents >= 0
  AND i.amount_refunded_cents=0 AND i.refunded_at IS NULL AND i.refund_reason IS NULL
  AND CASE i.status
   WHEN 'draft' THEN i.sent_at IS NULL AND i.paid_at IS NULL AND i.amount_paid_cents=0
   WHEN 'sent' THEN i.sent_at IS NOT NULL AND i.paid_at IS NULL AND i.amount_paid_cents=0
   WHEN 'payment_failed' THEN i.sent_at IS NOT NULL AND i.paid_at IS NULL AND i.amount_paid_cents=0
   WHEN 'paid' THEN i.paid_at IS NOT NULL AND i.amount_paid_cents=i.amount_due_cents
     AND (i.sent_at IS NULL OR i.paid_at>=i.sent_at)
   WHEN 'void' THEN i.paid_at IS NULL AND i.amount_paid_cents=0
   ELSE false END, false)
$$;
--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.invoices i WHERE i.is_manual AND NOT public.clientflow_manual_invoice_state_valid(i))
 OR EXISTS(SELECT 1 FROM public.invoices i JOIN public.manual_invoice_numbers n ON n.invoice_id=i.id
   WHERE i.is_manual AND i.status='draft' AND n.issued_at IS NOT NULL) THEN
  RAISE EXCEPTION 'CF-034: reconcile inconsistent manual invoice state before migrating';
 END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_enforce_manual_invoice_lifecycle() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
DECLARE old_content jsonb; new_content jsonb; was_issued boolean;
BEGIN
 IF NOT NEW.is_manual THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'draft' OR NOT public.clientflow_manual_invoice_state_valid(NEW) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF034_INITIAL_STATE';
  END IF;
  RETURN NEW;
 END IF;
 SELECT issued_at IS NOT NULL INTO was_issued FROM public.manual_invoice_numbers WHERE invoice_id=OLD.id;
 IF NOT public.clientflow_manual_invoice_state_valid(OLD) OR (OLD.status='draft' AND coalesce(was_issued,false)) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF034_LEGACY_REVIEW';
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
   (OLD.status='draft' AND NEW.status IN ('sent','paid','void')) OR
   (OLD.status='sent' AND NEW.status IN ('paid','void')) OR
   (OLD.status='payment_failed' AND NEW.status IN ('sent','paid','void'))
 ) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF034_INVALID_TRANSITION';
 END IF;
 IF NEW.sent_at IS DISTINCT FROM OLD.sent_at OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
   OR NEW.amount_paid_cents IS DISTINCT FROM OLD.amount_paid_cents THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF034_METADATA_PROTECTED';
 END IF;
 -- Reminder delivery fields may advance only while still issued and unpaid.
 IF (NEW.dunning_stage IS DISTINCT FROM OLD.dunning_stage OR NEW.last_dunning_at IS DISTINCT FROM OLD.last_dunning_at)
  AND NOT (OLD.status IN ('sent','payment_failed') AND NEW.status=OLD.status) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF034_METADATA_PROTECTED';
 END IF;
 old_content:=to_jsonb(OLD)-ARRAY['status','sent_at','paid_at','amount_paid_cents','updated_at','dunning_stage','last_dunning_at'];
 new_content:=to_jsonb(NEW)-ARRAY['status','sent_at','paid_at','amount_paid_cents','updated_at','dunning_stage','last_dunning_at'];
 IF old_content IS DISTINCT FROM new_content THEN
  IF OLD.status<>'draft' OR coalesce(was_issued,false) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF034_ISSUED_IMMUTABLE';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF034_MIXED_TRANSITION';
  END IF;
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  IF NEW.status='sent' THEN NEW.sent_at:=coalesce(OLD.sent_at,clock_timestamp() AT TIME ZONE 'UTC'); END IF;
  IF NEW.status='paid' THEN
   NEW.paid_at:=clock_timestamp() AT TIME ZONE 'UTC';
   NEW.amount_paid_cents:=OLD.amount_due_cents;
  END IF;
  IF NEW.status IN ('paid','void') THEN NEW.dunning_stage:=0; NEW.last_dunning_at:=NULL; END IF;
 END IF;
 IF NOT public.clientflow_manual_invoice_state_valid(NEW) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF034_METADATA_PROTECTED';
 END IF;
 IF to_jsonb(NEW)-'updated_at'=to_jsonb(OLD)-'updated_at' THEN NEW.updated_at:=OLD.updated_at;
 ELSE NEW.updated_at:=clock_timestamp() AT TIME ZONE 'UTC'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_manual_invoice_lifecycle BEFORE INSERT OR UPDATE ON public.invoices
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_enforce_manual_invoice_lifecycle();
