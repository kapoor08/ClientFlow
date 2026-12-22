import { Client } from "@neondatabase/serverless";
import { hashPassword, symmetricEncrypt } from "better-auth/crypto";
import { createHash } from "node:crypto";
import { seedAdminCollections } from "./seed-admin-collections.mjs";
export const password = "Gate-Fixture-Password1!";
export const apiKey = "cf_gate_fixture_key_only";
export const platformTotpSecret = "disposable-platform-totp-secret-only";
export async function seedCriticalDatabase(
  databaseUrl,
  { platformMfaSecret, adminCollections = false } = {},
) {
  const client = new Client(databaseUrl);
  await client.connect();
  try {
    await client.query("BEGIN");
    const hash = await hashPassword(password);
    for (const role of ["owner", "admin", "manager", "member", "client"]) {
      await client.query("insert into roles(id,scope,key,name) values($1,'organization',$2,$2)", [
        `gate-role-${role}`,
        role,
      ]);
    }
    await client.query(
      "insert into plans(id,code,name) values('gate-plan','professional','Gate professional')",
    );
    await client.query(
      "insert into plans(id,code,name,trial_days,monthly_price_cents) values('gate-free-plan','free','Free trial',7,0)",
    );
    for (const tenant of ["a", "b", "sso", "ip", "expired", "fresh"]) {
      const org = `gate-org-${tenant}`;
      await client.query(
        "insert into organizations(id,name,slug,currency_code) values($1,$2,$1,'USD')",
        [org, `Gate workspace ${tenant.toUpperCase()}`],
      );
      const sso =
        tenant === "sso"
          ? {
              enabled: true,
              providerType: "oidc",
              clientId: "fixture-client",
              discoveryUrl: "https://idp.example.invalid/.well-known/openid-configuration",
              clientSecret: "po017-browser-private-sso-marker",
              futurePrivate: { token: "po017-browser-private-sso-marker" },
            }
          : null;
      await client.query(
        "insert into organization_settings(id,organization_id,onboarding_completed_at,ip_allowlist,sso_config,logo_url) values($1,$2,now(),$3::jsonb,$4::jsonb,$5)",
        [
          `settings-${tenant}`,
          org,
          tenant === "ip" ? JSON.stringify(["192.0.2.0/24"]) : null,
          sso ? JSON.stringify(sso) : null,
          ["a", "sso"].includes(tenant)
            ? "https://assets.example.invalid/logo?token=po017-browser-private-logo-marker"
            : null,
        ],
      );
      if (tenant === "fresh") continue;
      await client.query(
        "insert into subscriptions(id,organization_id,plan_id,status) values($1,$2,'gate-plan',$3)",
        [`gate-sub-${tenant}`, org, tenant === "expired" ? "canceled" : "active"],
      );
      await client.query(
        "insert into organization_current_subscriptions(id,organization_id,subscription_id) values($1,$2,$3)",
        [`gate-current-${tenant}`, org, `gate-sub-${tenant}`],
      );
    }
    for (const name of [
      "owner",
      "admin",
      "manager",
      "member",
      "client",
      "foreign",
      "sso",
      "ip",
      "expired",
      "fresh",
      "onboarding",
      "suspended",
      "platform",
      "platform-enroll",
    ]) {
      const tenant = ["sso", "ip", "expired", "fresh"].includes(name)
        ? name
        : name === "foreign"
          ? "b"
          : "a";
      const role = ["admin", "manager", "member", "client"].includes(name) ? name : "owner";
      const id = `gate-user-${name}`;
      await client.query(
        'insert into public."user"(id,name,email,email_verified,is_suspended,is_platform_admin) values($1,$2,$3,true,$4,$5)',
        [
          id,
          `Gate ${name}`,
          `gate-${name}@example.invalid`,
          name === "suspended",
          name === "platform" || name === "platform-enroll",
        ],
      );
      await client.query(
        "insert into account(id,account_id,provider_id,user_id,password,updated_at) values($1,$2,'credential',$2,$3,now())",
        [`gate-account-${name}`, id, hash],
      );
      if (name !== "onboarding") {
        await client.query(
          "insert into organization_memberships(id,organization_id,user_id,role_id,status) values($1,$2,$3,$4,'active')",
          [`gate-member-${name}`, `gate-org-${tenant}`, id, `gate-role-${role}`],
        );
      }
    }
    if (platformMfaSecret) {
      await client.query(
        "UPDATE \"user\" SET two_factor_enabled=true WHERE id='gate-user-platform'",
      );
      await client.query(
        "INSERT INTO two_factor(id,user_id,secret,backup_codes,verified) VALUES($1,$2,$3,$4,true)",
        [
          "gate-platform-factor",
          "gate-user-platform",
          await symmetricEncrypt({ key: platformMfaSecret, data: platformTotpSecret }),
          await symmetricEncrypt({
            key: platformMfaSecret,
            data: JSON.stringify(["Gate1-Code1", "Gate2-Code2"]),
          }),
        ],
      );
    }
    for (const tenant of ["a", "b"]) {
      const org = `gate-org-${tenant}`;
      await client.query(
        "insert into clients(id,organization_id,name,status) values($1,$2,$3,'active')",
        [`gate-client-${tenant}`, org, `Gate client ${tenant.toUpperCase()}`],
      );
      await client.query(
        "insert into projects(id,organization_id,client_id,name,status) values($1,$2,$3,$4,'in_progress')",
        [
          `gate-project-${tenant}`,
          org,
          `gate-client-${tenant}`,
          `Gate project ${tenant.toUpperCase()}`,
        ],
      );
      await client.query(
        "insert into task_board_columns(id,organization_id,name,column_type) values($1,$2,'To do','todo')",
        [`gate-column-${tenant}`, org],
      );
      await client.query(
        "insert into tasks(id,organization_id,project_id,column_id,title,status,priority) values($1,$2,$3,$4,$5,'todo','medium')",
        [
          `gate-task-${tenant}`,
          org,
          `gate-project-${tenant}`,
          `gate-column-${tenant}`,
          `Gate task ${tenant.toUpperCase()}`,
        ],
      );
      await client.query(
        "insert into file_upload_intents(id,organization_id,project_id,user_id,storage_key,resource_type,upload_protocol,content_verified_at,expires_at,cleanup_after) values($1,$2,$3,$4,$1,'raw','bounded-v1',now(),now()+interval '1 day',now()+interval '2 days')",
        [
          `gate-upload-${tenant}`,
          org,
          `gate-project-${tenant}`,
          tenant === "a" ? "gate-user-owner" : "gate-user-foreign",
        ],
      );
      await client.query(
        "insert into project_files(id,organization_id,project_id,storage_key,storage_url,file_name,size_bytes,uploaded_by_user_id,upload_intent_id,resource_type) values($1,$2,$3,$5,'https://files.example.invalid/fixture',$4,10,$6,$5,'raw')",
        [
          `gate-file-${tenant}`,
          org,
          `gate-project-${tenant}`,
          `Gate file ${tenant.toUpperCase()}`,
          `gate-upload-${tenant}`,
          tenant === "a" ? "gate-user-owner" : "gate-user-foreign",
        ],
      );
    }
    await client.query(
      "insert into api_keys(id,organization_id,name,key_hash,key_prefix) values('gate-key','gate-org-a','Gate key',$1,'cf_gate')",
      [createHash("sha256").update(apiKey).digest("hex")],
    );
    await client.query(
      "INSERT INTO status_components(id,slug,name,probe_config,current_state) VALUES('gate-diagnostic-api','gate-diagnostic-api','Diagnostic API',$1::jsonb,'outage')",
      [
        JSON.stringify({
          kind: "http",
          url: "{APP_URL}/api/v1/clients",
          method: "GET",
          expectedStatus: 200,
          authHeader: "X-API-Key",
          authValueEnv: "STATUS_MONITORING_API_KEY",
        }),
      ],
    );
    await client.query(
      "INSERT INTO status_check_results(id,component_id,checked_at,success,http_status,latency_ms,error) VALUES('gate-diagnostic-check','gate-diagnostic-api',timezone('UTC',now())-interval '1 day',false,401,136,'legacy-error-po019-private-token')",
    );
    if (adminCollections) await seedAdminCollections(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
