LOCK TABLE "invoices" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM "invoices" WHERE is_manual AND (number IS NULL OR btrim(number)='')) THEN
  RAISE EXCEPTION 'CF-032: reconcile missing manual invoice numbers before migrating';
 END IF;
 IF EXISTS(SELECT 1 FROM "invoices" WHERE is_manual GROUP BY organization_id,btrim(number) HAVING count(*)>1) THEN
  RAISE EXCEPTION 'CF-032: reconcile duplicate manual invoice numbers before migrating';
 END IF;
 IF EXISTS(SELECT 1 FROM "invoices" WHERE is_manual AND CASE WHEN btrim(number) ~ '^INV-[0-9]+$' THEN
   CASE WHEN length(ltrim(substring(btrim(number) from 5),'0'))>19 THEN true
   ELSE coalesce(nullif(ltrim(substring(btrim(number) from 5),'0'),''),'0')::numeric>9223372036854775807 END
   ELSE false END) THEN
  RAISE EXCEPTION 'CF-032: reconcile out-of-range invoice sequence identifiers before migrating';
 END IF;
END $$;--> statement-breakpoint
CREATE TABLE "manual_invoice_counters" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"last_value" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "manual_invoice_counters_nonnegative" CHECK ("manual_invoice_counters"."last_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "manual_invoice_numbers" (
	"organization_id" text NOT NULL,
	"number" text NOT NULL,
	"invoice_id" text NOT NULL,
	"issued_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "manual_invoice_numbers_organization_id_number_pk" PRIMARY KEY("organization_id","number")
);
--> statement-breakpoint
ALTER TABLE "manual_invoice_counters" ADD CONSTRAINT "manual_invoice_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_invoice_numbers" ADD CONSTRAINT "manual_invoice_numbers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "manual_invoice_numbers_invoice_unique" ON "manual_invoice_numbers" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_manual_org_number_unique" ON "invoices" USING btree ("organization_id",btrim("number")) WHERE "invoices"."is_manual" = true;

--> statement-breakpoint
CREATE FUNCTION public.clientflow_invoice_ordinal(label text) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE digits text;
BEGIN
 IF label !~ '^INV-[0-9]+$' THEN RETURN NULL; END IF;
 digits:=coalesce(nullif(ltrim(substring(label from 5),'0'),''),'0');
 IF length(digits)>19 OR digits::numeric>9223372036854775807 THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_NUMBER_INVALID';
 END IF;
 RETURN digits::bigint;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_invoice_label(ordinal bigint) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
 SELECT 'INV-'||CASE WHEN length(ordinal::text)<4 THEN lpad(ordinal::text,4,'0') ELSE ordinal::text END
$$;
--> statement-breakpoint
INSERT INTO public.manual_invoice_counters(organization_id,last_value)
 SELECT organization_id,coalesce(max(public.clientflow_invoice_ordinal(btrim(number))),0)
 FROM public.invoices WHERE is_manual GROUP BY organization_id;
--> statement-breakpoint
INSERT INTO public.manual_invoice_numbers(organization_id,number,invoice_id,issued_at,created_at)
 SELECT organization_id,btrim(number),id,
 CASE WHEN status<>'draft' OR sent_at IS NOT NULL OR paid_at IS NOT NULL OR coalesce(amount_paid_cents,0)>0
  THEN coalesce(sent_at,paid_at,created_at) ELSE NULL END,created_at
 FROM public.invoices WHERE is_manual;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_prepare_manual_invoice() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
DECLARE last_ordinal bigint; requested bigint;
BEGIN
 IF NOT NEW.is_manual THEN RETURN NEW; END IF;
 INSERT INTO public.manual_invoice_counters(organization_id,last_value) VALUES(NEW.organization_id,0)
 ON CONFLICT(organization_id) DO NOTHING;
 SELECT last_value INTO last_ordinal FROM public.manual_invoice_counters WHERE organization_id=NEW.organization_id FOR UPDATE;
 NEW.number:=nullif(btrim(NEW.number),'');
 IF NEW.number IS NULL THEN
  IF last_ordinal=9223372036854775807 THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_SEQUENCE_EXHAUSTED'; END IF;
  requested:=last_ordinal+1;
  NEW.number:=public.clientflow_invoice_label(requested);
 ELSE
  IF char_length(NEW.number)>64 OR NEW.number ~ '[[:cntrl:]]' THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_NUMBER_INVALID';
  END IF;
  requested:=public.clientflow_invoice_ordinal(NEW.number);
  IF requested IS NOT NULL THEN
   IF requested<1 OR NEW.number<>public.clientflow_invoice_label(requested) THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_NUMBER_INVALID';
   END IF;
   IF requested<=last_ordinal THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_NUMBER_TAKEN'; END IF;
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.manual_invoice_numbers WHERE organization_id=NEW.organization_id AND number=NEW.number) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_NUMBER_TAKEN';
 END IF;
 IF requested IS NOT NULL THEN
  UPDATE public.manual_invoice_counters SET last_value=requested,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE organization_id=NEW.organization_id;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_guard_invoice_identity() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
DECLARE registered public.manual_invoice_numbers%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.is_manual OR NEW.is_manual THEN
   IF NEW.is_manual IS DISTINCT FROM OLD.is_manual OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.id IS DISTINCT FROM OLD.id OR NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_NUMBER_IMMUTABLE';
   END IF;
   IF NOT EXISTS(SELECT 1 FROM public.manual_invoice_numbers WHERE organization_id=OLD.organization_id AND number=btrim(OLD.number) AND invoice_id=OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_REGISTRY_IMMUTABLE';
   END IF;
   IF OLD.status='void' AND NEW.status<>'void' THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_VOID_FINAL';
   END IF;
   IF NEW.status='void' AND (OLD.status='paid' OR OLD.paid_at IS NOT NULL OR coalesce(OLD.amount_paid_cents,0)>0) THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_PAID_NOT_VOIDABLE';
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 IF OLD.is_manual AND EXISTS(SELECT 1 FROM public.organizations WHERE id=OLD.organization_id) THEN
  SELECT * INTO registered FROM public.manual_invoice_numbers WHERE organization_id=OLD.organization_id AND number=btrim(OLD.number) AND invoice_id=OLD.id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_REGISTRY_IMMUTABLE'; END IF;
  IF registered.issued_at IS NOT NULL OR OLD.status<>'draft' OR OLD.sent_at IS NOT NULL OR OLD.paid_at IS NOT NULL OR coalesce(OLD.amount_paid_cents,0)>0 THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_ISSUED_REQUIRES_VOID';
  END IF;
 END IF;
 RETURN OLD;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_register_manual_invoice() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
BEGIN
 IF NOT NEW.is_manual THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  INSERT INTO public.manual_invoice_numbers(organization_id,number,invoice_id,issued_at,created_at)
   VALUES(NEW.organization_id,btrim(NEW.number),NEW.id,
    CASE WHEN NEW.status<>'draft' OR NEW.sent_at IS NOT NULL OR NEW.paid_at IS NOT NULL OR coalesce(NEW.amount_paid_cents,0)>0
      THEN coalesce(NEW.sent_at,NEW.paid_at,NEW.created_at) ELSE NULL END,NEW.created_at);
 ELSIF NEW.status<>'draft' OR NEW.sent_at IS NOT NULL OR NEW.paid_at IS NOT NULL OR coalesce(NEW.amount_paid_cents,0)>0 THEN
  UPDATE public.manual_invoice_numbers SET issued_at=coalesce(issued_at,NEW.sent_at,NEW.paid_at,clock_timestamp() AT TIME ZONE 'UTC')
   WHERE organization_id=NEW.organization_id AND number=btrim(NEW.number) AND invoice_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_guard_invoice_registry() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM public.organizations WHERE id=OLD.organization_id) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_REGISTRY_IMMUTABLE';
  END IF;
  RETURN OLD;
 END IF;
 IF TG_TABLE_NAME='manual_invoice_counters' THEN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.last_value<OLD.last_value THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_REGISTRY_IMMUTABLE';
  END IF;
 ELSE
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.issued_at IS NOT NULL AND NEW.issued_at IS DISTINCT FROM OLD.issued_at) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF032_REGISTRY_IMMUTABLE';
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_manual_invoice_prepare BEFORE INSERT ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.clientflow_prepare_manual_invoice();
--> statement-breakpoint
CREATE TRIGGER clientflow_invoice_identity BEFORE UPDATE OR DELETE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.clientflow_guard_invoice_identity();
--> statement-breakpoint
CREATE TRIGGER clientflow_manual_invoice_register AFTER INSERT OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.clientflow_register_manual_invoice();
--> statement-breakpoint
CREATE TRIGGER clientflow_invoice_counter_guard BEFORE UPDATE OR DELETE ON public.manual_invoice_counters FOR EACH ROW EXECUTE FUNCTION public.clientflow_guard_invoice_registry();
--> statement-breakpoint
CREATE TRIGGER clientflow_invoice_registry_guard BEFORE UPDATE OR DELETE ON public.manual_invoice_numbers FOR EACH ROW EXECUTE FUNCTION public.clientflow_guard_invoice_registry();

