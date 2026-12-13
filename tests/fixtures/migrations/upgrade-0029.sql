-- Synthetic, valid historical data. No provider credentials or real identities.
INSERT INTO public."user" (id,name,email) VALUES ('cf083-user','Migration fixture','fixture@example.invalid');
INSERT INTO public.session (id,token,user_id,expires_at,updated_at)
 VALUES ('cf083-session','synthetic-token','cf083-user','2099-01-01',now());
INSERT INTO public.two_factor (id,secret,backup_codes,user_id)
 VALUES ('cf083-two-factor','synthetic-secret','[]','cf083-user');
INSERT INTO public.roles (id,scope,key,name) VALUES ('cf083-role','organization','cf083-test','Fixture role');
INSERT INTO public.organizations (id,name,slug) VALUES ('cf083-org','Fixture workspace','cf083-fixture');
INSERT INTO public.organization_memberships (id,organization_id,user_id,role_id,status)
 VALUES ('cf083-member','cf083-org','cf083-user','cf083-role','active');
INSERT INTO public.clients (id,organization_id,name,status)
 VALUES ('cf083-client','cf083-org','Fixture client','active');
INSERT INTO public.projects (id,organization_id,client_id,name,status,priority)
 VALUES ('cf083-project','cf083-org','cf083-client','Fixture project','in_progress','medium');
INSERT INTO public.task_board_columns (id,organization_id,name,column_type)
 VALUES ('cf083-column','cf083-org','Fixture column','todo');
INSERT INTO public.tasks (id,organization_id,project_id,title,status,priority,column_id,assignee_user_id)
 VALUES ('cf083-task','cf083-org','cf083-project','Preserved task','todo','medium','cf083-column','cf083-user');
-- Legacy attachment metadata is preserved without inventing provider ownership.
INSERT INTO public.task_attachments (id,organization_id,task_id,uploaded_by_user_id,storage_provider,storage_key,storage_url,file_name,mime_type,size_bytes)
 VALUES ('cf104-legacy','cf083-org','cf083-task','cf083-user','cloudinary','legacy/unverified','https://example.invalid/legacy.png','legacy.png','image/png',8);
INSERT INTO public.invoices (id,organization_id,client_id,number,is_manual,status,amount_due_cents,amount_paid_cents,currency_code)
 VALUES ('cf083-invoice','cf083-org','cf083-client','INV-0042',true,'draft',1200,0,'USD');
-- Supported legacy inclusive end is normalized by migration 0038.
INSERT INTO public.usage_counters (id,organization_id,feature_key,period_start,period_end,used_value)
 VALUES ('cf083-usage','cf083-org','tasks','2026-01-01','2026-01-31 23:59:59.999',7);
