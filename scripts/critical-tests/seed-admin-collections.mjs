/** Called only inside the owned disposable database callback. */
async function seedPaginationBrowser(client) {
  await client.query(
    "UPDATE plans SET max_seats=5000,max_clients=5000,max_projects=5000 WHERE id='gate-plan'",
  );
  for (const feature of ["team_members", "clients", "projects"])
    await client.query(
      "INSERT INTO plan_feature_limits(id,plan_id,feature_key,limit_value) VALUES($1,'gate-plan',$2,5000) ON CONFLICT(plan_id,feature_key) DO UPDATE SET limit_value=5000",
      ["po024-limit-" + feature, feature],
    );
  await client.query(
    "INSERT INTO clients(id,organization_id,name,status,created_at) SELECT 'po024-client-'||lpad(g::text,3,'0'),'gate-org-a','PO024 client '||lpad(g::text,3,'0'),'active','2026-01-01'::timestamp FROM generate_series(1,45) g",
  );
  await client.query(
    "INSERT INTO projects(id,organization_id,client_id,name,status,created_at) SELECT 'po024-project-'||lpad(g::text,3,'0'),'gate-org-a','po024-client-'||lpad(g::text,3,'0'),'PO024 project '||lpad(g::text,3,'0'),'planning','2026-01-01'::timestamp FROM generate_series(1,45) g",
  );
  await client.query(
    "INSERT INTO status_incidents(id,slug,title,current_state,impact,started_at,resolved_at) SELECT 'po024-incident-'||lpad(g::text,3,'0'),'po024-incident-'||g,'PO024 incident '||lpad(g::text,3,'0'),CASE WHEN g%2=0 THEN 'resolved' ELSE 'investigating' END,'minor','2026-01-01'::timestamp,CASE WHEN g%2=0 THEN '2026-01-01'::timestamp ELSE NULL END FROM generate_series(1,90) g",
  );
}

async function seedPlanFilterBrowser(client) {
  await client.query(
    "INSERT INTO plans(id,code,name,is_active,monthly_price_cents,currency_code) VALUES('po025-active-id','agency_plus','Agency Plus',true,3900,'USD'),('po025-retired-id','legacy_agency','Legacy Agency',false,1900,'USD')",
  );
  await client.query(
    "INSERT INTO organizations(id,name,slug,created_at) SELECT 'po025-org-'||lpad(g::text,3,'0'), CASE WHEN g<=25 THEN 'Agency workspace ' ELSE 'Legacy workspace ' END||lpad(g::text,3,'0'),'po025-org-'||g,'2020-01-01'::timestamp FROM generate_series(1,50) g",
  );
  await client.query(
    "INSERT INTO subscriptions(id,organization_id,plan_id,status,billing_cycle) SELECT 'po025-sub-'||g,'po025-org-'||lpad(g::text,3,'0'),CASE WHEN g<=25 THEN 'po025-active-id' ELSE 'po025-retired-id' END,'active','monthly' FROM generate_series(1,50) g",
  );
  await client.query(
    "INSERT INTO organization_current_subscriptions(id,organization_id,subscription_id) SELECT 'po025-pointer-'||g,'po025-org-'||lpad(g::text,3,'0'),'po025-sub-'||g FROM generate_series(1,50) g",
  );
  await client.query(
    "INSERT INTO plans(id,code,name,is_active) VALUES('po025-sentinel-id','__all__','All Named Plan',true)",
  );
  await client.query(
    "INSERT INTO organizations(id,name,slug) VALUES('po025-sentinel-org','Reserved-code workspace','po025-sentinel-org')",
  );
  await client.query(
    "INSERT INTO subscriptions(id,organization_id,plan_id,status) VALUES('po025-sentinel-sub','po025-sentinel-org','po025-sentinel-id','active')",
  );
  await client.query(
    "INSERT INTO organization_current_subscriptions(id,organization_id,subscription_id) VALUES('po025-sentinel-pointer','po025-sentinel-org','po025-sentinel-sub')",
  );
}

/** Adds the catalog and page-size fixtures inside the critical seed transaction. */
export async function seedAdminCollections(client) {
  await seedPaginationBrowser(client);
  await seedPlanFilterBrowser(client);
}
