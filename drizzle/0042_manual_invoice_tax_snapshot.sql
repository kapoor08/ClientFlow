LOCK TABLE public.invoices IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_manual_invoice_tax_valid(i public.invoices) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE m jsonb; t jsonb; li jsonb; k text; q numeric; p numeric; subtotal numeric:=0;
 mode text; total_tax numeric:=0; cgst numeric:=0; sgst numeric:=0; igst numeric:=0; regime text;
BEGIN
 t:=i.tax_breakdown; m:=t->'manual';
 -- Historical/provider snapshots have no manual policy marker; never infer one.
 IF m IS NULL THEN RETURN true; END IF;
 IF jsonb_typeof(m)<>'object' OR m->'version' IS DISTINCT FROM '1'::jsonb THEN RETURN false; END IF;
 mode:=m->>'mode';
 IF mode IS NULL OR mode NOT IN ('none','gst18','exempt') THEN RETURN false; END IF;
 IF jsonb_typeof(m->'sellerName') IS DISTINCT FROM 'string' OR length(btrim(m->>'sellerName'))=0 THEN RETURN false; END IF;
 IF m->'rateBasisPoints' IS DISTINCT FROM to_jsonb(CASE WHEN mode='gst18' THEN 1800 ELSE 0 END) THEN RETURN false; END IF;
 IF m->>'sellerGstin' IS NOT NULL THEN
  IF m->>'sellerGstin' !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$'
   OR m->>'sellerStateCode' IS DISTINCT FROM left(m->>'sellerGstin',2)
   OR m->>'sellerStateCode' !~ '^(0[1-9]|[1-9][0-9])$' THEN RETURN false; END IF;
 ELSIF m->>'sellerStateCode' IS NOT NULL THEN RETURN false;
 END IF;
 IF mode='none' THEN
  IF m->>'buyerStateCode' IS NOT NULL OR m->>'buyerGstin' IS NOT NULL OR m->>'exemptionReason' IS NOT NULL THEN RETURN false; END IF;
 ELSE
  IF i.currency_code IS DISTINCT FROM 'INR' OR m->>'sellerGstin' IS NULL OR m->>'buyerStateCode' IS NULL
   OR m->>'buyerStateCode' !~ '^(0[1-9]|[1-9][0-9])$' THEN RETURN false; END IF;
  IF m->>'buyerGstin' IS NOT NULL AND (m->>'buyerGstin' !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$'
    OR left(m->>'buyerGstin',2) IS DISTINCT FROM m->>'buyerStateCode') THEN RETURN false; END IF;
 END IF;
 IF mode='exempt' THEN
  IF jsonb_typeof(m->'exemptionReason') IS DISTINCT FROM 'string' OR length(btrim(m->>'exemptionReason')) NOT BETWEEN 1 AND 500 THEN RETURN false; END IF;
 ELSIF m->>'exemptionReason' IS NOT NULL THEN RETURN false;
 END IF;
 IF jsonb_typeof(i.line_items) IS DISTINCT FROM 'array' OR jsonb_array_length(i.line_items) NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
 FOR li IN SELECT value FROM jsonb_array_elements(i.line_items) LOOP
  IF jsonb_typeof(li->'quantity') IS DISTINCT FROM 'number' OR jsonb_typeof(li->'unitPriceCents') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  q:=(li->>'quantity')::numeric; p:=(li->>'unitPriceCents')::numeric;
  IF q<0.001 OR q>1000000 OR q*1000<>trunc(q*1000) OR p<0 OR p>2147483647 OR p<>trunc(p) THEN RETURN false; END IF;
  subtotal:=subtotal+round(q*p);
 END LOOP;
 IF subtotal>2147483647 OR i.subtotal_cents IS DISTINCT FROM subtotal THEN RETURN false; END IF;
 IF mode='gst18' THEN
  total_tax:=round(subtotal*1800/10000);
  IF m->>'sellerStateCode'=m->>'buyerStateCode' THEN
   regime:='intra_state'; cgst:=round(subtotal*900/10000); sgst:=total_tax-cgst;
  ELSE regime:='inter_state'; igst:=total_tax; END IF;
 ELSE regime:='exempt'; END IF;
 IF subtotal+total_tax>2147483647 OR i.amount_due_cents IS DISTINCT FROM subtotal+total_tax THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['cgstCents','sgstCents','igstCents','totalTaxCents'] LOOP
  IF jsonb_typeof(t->k) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
 END LOOP;
 RETURN coalesce(t->>'regime'=regime AND (t->>'cgstCents')::numeric=cgst AND (t->>'sgstCents')::numeric=sgst
  AND (t->>'igstCents')::numeric=igst AND (t->>'totalTaxCents')::numeric=total_tax
  AND i.gstin_at_invoice IS NOT DISTINCT FROM m->>'sellerGstin'
  AND i.hsn_sac_code IS NOT DISTINCT FROM CASE WHEN mode='none' THEN NULL ELSE '998314' END,false);
EXCEPTION WHEN others THEN RETURN false;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.invoices i WHERE i.is_manual AND NOT public.clientflow_manual_invoice_tax_valid(i)) THEN
  RAISE EXCEPTION 'CF-035: reconcile invalid manual invoice tax snapshots before migrating';
 END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_enforce_manual_invoice_tax() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
BEGIN
 IF NEW.is_manual THEN
  IF TG_OP='UPDATE' AND OLD.tax_breakdown->'manual' IS NOT NULL AND NEW.tax_breakdown->'manual' IS NULL THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF035_INVALID_SNAPSHOT';
  END IF;
  IF NOT public.clientflow_manual_invoice_tax_valid(NEW) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF035_INVALID_SNAPSHOT';
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_manual_invoice_tax BEFORE INSERT OR UPDATE ON public.invoices
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_enforce_manual_invoice_tax();
