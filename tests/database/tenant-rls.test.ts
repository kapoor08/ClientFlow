import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { neon, neonConfig } from "@neondatabase/serverless";
import { eq, sql } from "drizzle-orm";
import {
  clients,
  organizations,
  taskAssignees,
  supportTicketMessages,
  supportTicketEvents,
  supportTicketAttachments,
} from "@/db/schema";
import { createTenantDatabase, verifyTenantRuntime } from "@/server/db/tenant-client";
import { runWithWorkspaceActor } from "@/server/auth/workspace-scope";
import { listClientsForUser, updateClientForUser } from "@/server/clients";
import { createInvoiceForUser, getInvoiceForUser, listInvoicesForUser } from "@/server/invoices";
import {
  protectedTables,
  tenantTables,
  globalTables,
  identityReadColumns,
  readCatalogTables,
} from "@/db/tenant-ownership-v1.mjs";
import { connectFixtureDatabase } from "../../scripts/database-tests/connection.mjs";
import { startHttpGateway } from "../../scripts/database-tests/http-gateway.mjs";

const role = `cf053_${randomUUID().replaceAll("-", "")}`;
const a = randomUUID(),
  b = randomUUID();
let admin: Awaited<ReturnType<typeof connectFixtureDatabase>>;
let gateway: Awaited<ReturnType<typeof startHttpGateway>> | undefined;
let tenantA: ReturnType<typeof createTenantDatabase>, tenantB: typeof tenantA;
let raw: ReturnType<typeof neon<boolean, boolean>>;
const previousFetch = neonConfig.fetchFunction;
let roleCreated = false;
beforeAll(async () => {
  admin = await connectFixtureDatabase();
  await admin.query(
    `CREATE ROLE "${role}" LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD 'cf053-test-only'`,
  );
  roleCreated = true;
  await admin.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
  await admin.query(
    `GRANT SELECT ON ${readCatalogTables.map((table) => `public."${table}"`).join(",")} TO "${role}"`,
  );
  await admin.query(
    `GRANT SELECT (${identityReadColumns.map((column) => `"${column}"`).join(",")}) ON public."user" TO "${role}"`,
  );
  for (const table of protectedTables) {
    await admin.query(`ALTER TABLE public."${table}" ENABLE ROW LEVEL SECURITY`);
    await admin.query(`ALTER TABLE public."${table}" FORCE ROW LEVEL SECURITY`);
    if (table !== "user")
      await admin.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON public."${table}" TO "${role}"`);
  }
  for (const org of [a, b]) {
    await admin.query("insert into organizations(id,name,slug) values($1,'RLS',$1)", [org]);
    await admin.query("insert into \"user\"(id,name,email) values($1,'RLS',$2)", [
      org,
      `${org}@rls.invalid`,
    ]);
    await admin.query(
      "insert into clients(id,organization_id,name,status) values($1,$1,'RLS','active')",
      [org],
    );
    await admin.query(
      "insert into projects(id,organization_id,client_id,name,status) values($1,$1,$1,'RLS','planning')",
      [org],
    );
    await admin.query(
      "insert into tasks(id,organization_id,project_id,title,status) values($1,$1,$1,'RLS','todo')",
      [org],
    );
    await admin.query(
      "insert into roles(id,scope,key,name) values($1,'organization','owner','Owner') on conflict (scope,key) do nothing",
      [org],
    );
    const owner = (
      await admin.query("select id from roles where scope='organization' and key='owner'")
    ).rows[0].id;
    await admin.query(
      "insert into organization_memberships(id,organization_id,user_id,role_id,status) values($1,$1,$1,$2,'active')",
      [org, owner],
    );
    await admin.query("BEGIN");
    try {
      await admin.query("insert into task_assignees(id,task_id,user_id) values($1,$1,$1)", [org]);
      await admin.query("update tasks set assignee_user_id=$1 where id=$1", [org]);
      await admin.query("COMMIT");
    } catch (error) {
      await admin.query("ROLLBACK");
      throw error;
    }
    await admin.query(
      "insert into support_tickets(id,organization_id,created_by_user_id,subject,description,category) values($1,$1,$1,'RLS','RLS','general')",
      [org],
    );
    await admin.query(
      "insert into support_ticket_messages(id,ticket_id,author_user_id,author_role,body) values($1,$1,$1,'user','RLS')",
      [org],
    );
    await admin.query(
      "insert into support_ticket_events(id,ticket_id,event_type) values($1,$1,'fixture')",
      [org],
    );
    await admin.query(
      "insert into support_ticket_attachments(id,message_id,uploaded_by_user_id,storage_provider,storage_key,storage_url,file_name,mime_type,size_bytes) values($1,$1,$1,'fixture',$1,'https://fixture.invalid/file','file','text/plain',1)",
      [org],
    );
  }
  gateway = await startHttpGateway(process.env.DATABASE_URL!, { runtimeRole: role });
  // Route the exact second sealed fixture connection to its real role-authenticated
  // HTTP gateway. SQL/results and the application database implementation remain real.
  const runtime = gateway;
  neonConfig.fetchFunction = (input: RequestInfo | URL, init?: RequestInit) => {
    if (new Headers(init?.headers).get("neon-connection-string") === runtime.connectionString)
      return fetch(runtime.endpoint, init);
    return previousFetch ? previousFetch(input, init) : fetch(input, init);
  };
  raw = neon<boolean, boolean>(runtime.connectionString);
  tenantA = createTenantDatabase(raw, a);
  tenantB = createTenantDatabase(raw, b);
}, 120000);
afterAll(async () => {
  neonConfig.fetchFunction = previousFetch;
  try {
    if (gateway) await gateway.close();
  } finally {
    if (admin) {
      try {
        for (const table of protectedTables) {
          await admin.query(`ALTER TABLE public."${table}" NO FORCE ROW LEVEL SECURITY`);
          await admin.query(`ALTER TABLE public."${table}" DISABLE ROW LEVEL SECURITY`);
        }
        await admin.query(
          "delete from organization_memberships where organization_id=any($1::text[])",
          [[a, b]],
        );
        await admin.query("delete from roles where id=any($1::text[])", [[a, b]]);
        if (roleCreated) {
          await admin.query(`DROP OWNED BY "${role}"`);
          await admin.query(`DROP ROLE "${role}"`);
        }
      } finally {
        await admin.end();
      }
    }
  }
});

describe("CF-053 real restricted-login tenant RLS", () => {
  it("creates and reads a manual invoice through the real scoped services", async () => {
    const previous = {
      mode: process.env.CLIENTFLOW_TENANT_ISOLATION,
      tenant: process.env.NEON_TENANT_DATABASE_URL,
      privileged: process.env.NEON_PRIVILEGED_DATABASE_URL,
    };
    process.env.CLIENTFLOW_TENANT_ISOLATION = "rls";
    process.env.NEON_TENANT_DATABASE_URL = gateway!.connectionString;
    process.env.NEON_PRIVILEGED_DATABASE_URL = process.env.DATABASE_URL;
    try {
      const created = await runWithWorkspaceActor({ userId: a, organizationId: a }, () =>
        createInvoiceForUser(a, {
          clientId: a,
          title: "RLS invoice",
          lineItems: [{ description: "Work", quantity: 1, unitPriceCents: 1500 }],
        }),
      );
      const detail = await runWithWorkspaceActor({ userId: a, organizationId: a }, () =>
        getInvoiceForUser(a, created.invoiceId),
      );
      expect(detail?.id).toBe(created.invoiceId);
      const page = await runWithWorkspaceActor({ userId: a, organizationId: a }, () =>
        listInvoicesForUser(a, { page: 1, pageSize: 10 }),
      );
      expect(page?.invoices.map((row) => row.id)).toContain(created.invoiceId);
      expect(
        await runWithWorkspaceActor({ userId: b, organizationId: b }, () =>
          getInvoiceForUser(b, created.invoiceId),
        ),
      ).toBeNull();
    } finally {
      for (const [key, value] of Object.entries({
        CLIENTFLOW_TENANT_ISOLATION: previous.mode,
        NEON_TENANT_DATABASE_URL: previous.tenant,
        NEON_PRIVILEGED_DATABASE_URL: previous.privileged,
      })) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  it("runs the real authorized client service and atomic update through the restricted connection", async () => {
    const mode = process.env.CLIENTFLOW_TENANT_ISOLATION,
      connection = process.env.NEON_TENANT_DATABASE_URL;
    process.env.CLIENTFLOW_TENANT_ISOLATION = "rls";
    process.env.NEON_TENANT_DATABASE_URL = gateway!.connectionString;
    try {
      const result = await runWithWorkspaceActor({ userId: a, organizationId: a }, () =>
        listClientsForUser(a, { page: 1, pageSize: 10 }),
      );
      expect(result?.clients.map((row) => row.id)).toEqual([a]);
      await runWithWorkspaceActor({ userId: a, organizationId: a }, () =>
        updateClientForUser(a, a, {
          name: "Updated through RLS",
          company: "",
          contactName: "",
          contactEmail: "",
          contactPhone: "",
          status: "active",
          notes: "",
        }),
      );
      expect((await admin.query("select name from clients where id=$1", [a])).rows[0].name).toBe(
        "Updated through RLS",
      );
    } finally {
      if (mode === undefined) delete process.env.CLIENTFLOW_TENANT_ISOLATION;
      else process.env.CLIENTFLOW_TENANT_ISOLATION = mode;
      if (connection === undefined) delete process.env.NEON_TENANT_DATABASE_URL;
      else process.env.NEON_TENANT_DATABASE_URL = connection;
      await admin.query("update clients set name='RLS' where id=$1", [a]);
    }
  });
  it("uses a non-owner non-bypass login, including the session identity", async () => {
    const result = await tenantA.execute(sql`select current_user as actor,session_user as login`);
    expect(result.rows).toEqual([{ actor: role, login: role }]);
  });
  it("installs both policy kinds on all reviewed tenant and identity tables", async () => {
    const result = await admin.query(
      "select count(*)::integer as count from pg_policies where schemaname='public' and policyname in ('clientflow_tenant_allow','clientflow_tenant_guard')",
    );
    expect(result.rows[0].count).toBe(protectedTables.length * 2);
  });
  it("isolates predicate-free reads and organization roots", async () => {
    expect((await tenantA.select({ id: clients.id }).from(clients)).map((r) => r.id)).toEqual([a]);
    expect((await tenantB.select({ id: clients.id }).from(clients)).map((r) => r.id)).toEqual([b]);
    expect(
      (await tenantA.select({ id: organizations.id }).from(organizations)).map((r) => r.id),
    ).toEqual([a]);
  });
  it.each(tenantTables)(
    "reads reviewed table %s only within the selected organization",
    async (table) => {
      // Identifiers come only from the frozen inventory, never request input.
      const ownership =
        table === "organizations"
          ? "t.id=$1"
          : table === "task_assignees"
            ? "exists(select 1 from tasks p where p.id=t.task_id and p.organization_id=$1)"
            : table === "support_ticket_messages" || table === "support_ticket_events"
              ? "exists(select 1 from support_tickets p where p.id=t.ticket_id and p.organization_id=$1)"
              : table === "support_ticket_attachments"
                ? "exists(select 1 from support_ticket_messages m join support_tickets p on p.id=m.ticket_id where m.id=t.message_id and p.organization_id=$1)"
                : "t.organization_id=$1";
      for (const [organizationId, scoped] of [
        [a, tenantA],
        [b, tenantB],
      ] as const) {
        const expected = await admin.query(
          `select to_jsonb(t)::text as record from public."${table}" t where ${ownership} order by 1`,
          [organizationId],
        );
        const actual = await scoped.execute(
          sql.raw(`select to_jsonb(t)::text as record from public."${table}" t order by 1`),
        );
        expect(actual.rows).toEqual(expected.rows);
      }
    },
  );
  it.each(Object.keys(globalTables).filter((table) => !readCatalogTables.includes(table)))(
    "does not grant the tenant login access to private global table %s",
    async (table) => {
      await expect(
        tenantA.execute(sql.raw(`select * from public."${table}" limit 1`)),
      ).rejects.toThrow();
    },
  );
  it("limits shared identity reads to the current tenant's relationships", async () => {
    expect((await tenantA.execute(sql`select id from public."user"`)).rows).toEqual([{ id: a }]);
    expect((await tenantB.execute(sql`select id from public."user"`)).rows).toEqual([{ id: b }]);
    await expect(
      tenantA.execute(sql`select two_factor_enabled from public."user"`),
    ).rejects.toThrow();
    await expect(tenantA.execute(sql`select * from public.account`)).rejects.toThrow();
    await expect(tenantA.execute(sql`select * from public.session`)).rejects.toThrow();
    await expect(tenantA.execute(sql`select * from public.two_factor`)).rejects.toThrow();
  });
  it("retains visibility of a referenced global admin author without exposing unrelated identities", async () => {
    const author = randomUUID(),
      unrelated = randomUUID(),
      message = randomUUID();
    await admin.query(
      "insert into \"user\"(id,name,email) values($1,'Admin',$2),($3,'Unrelated',$4)",
      [author, `${author}@rls.invalid`, unrelated, `${unrelated}@rls.invalid`],
    );
    await admin.query(
      "insert into support_ticket_messages(id,ticket_id,author_user_id,author_role,body) values($1,$2,$3,'admin','Admin response')",
      [message, a, author],
    );
    try {
      const rows = (await tenantA.execute(sql`select id from public."user" order by id`)).rows;
      expect(rows).toEqual([a, author].sort().map((id) => ({ id })));
    } finally {
      await admin.query("delete from support_ticket_messages where id=$1", [message]);
      await admin.query('delete from "user" where id=any($1::text[])', [[author, unrelated]]);
    }
  });
  it.each(["", undefined])(
    "returns no tenant rows without usable context (%s)",
    async (context) => {
      const queries =
        context === undefined
          ? [raw.query("select id from clients")]
          : [
              raw.query("select set_config('app.current_org_id',$1,true)", [context]),
              raw.query("select id from clients"),
            ];
      const result = await raw.transaction<false, false>(queries, {
        arrayMode: false,
        fullResults: false,
      });
      expect(result.at(-1)).toEqual([]);
    },
  );
  it("rejects writes without context", async () => {
    await expect(
      raw.query(
        "insert into clients(id,organization_id,name,status) values($1,$2,'Denied','active')",
        [randomUUID(), a],
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
  it("commits a valid tenant write with production quota and outbox triggers enabled", async () => {
    const id = randomUUID();
    try {
      expect(
        await tenantA
          .insert(clients)
          .values({ id, organizationId: a, name: "Allowed", status: "active" })
          .returning({ id: clients.id }),
      ).toEqual([{ id }]);
      expect(
        (
          await admin.query(
            "select id from domain_events where organization_id=$1 and entity_id=$2",
            [a, id],
          )
        ).rows,
      ).toHaveLength(1);
    } finally {
      await admin.query("delete from clients where id=$1", [id]);
    }
  });
  it("cannot widen access through an additional permissive policy", async () => {
    await admin.query("create policy cf053_test_wide on clients using(true) with check(true)");
    try {
      expect((await tenantA.select({ id: clients.id }).from(clients)).map((r) => r.id)).toEqual([
        a,
      ]);
    } finally {
      await admin.query("drop policy cf053_test_wide on clients");
    }
  });
  it("rejects a foreign insert and tenant reassignment", async () => {
    await expect(
      tenantA
        .insert(clients)
        .values({ id: randomUUID(), organizationId: b, name: "Denied", status: "active" }),
    ).rejects.toThrow();
    await expect(
      tenantA.update(clients).set({ organizationId: b }).where(eq(clients.id, a)),
    ).rejects.toThrow();
    expect((await tenantA.select({ id: clients.id }).from(clients)).map((r) => r.id)).toEqual([a]);
  });
  it("foreign updates/deletes affect no rows", async () => {
    expect(
      await tenantA.update(clients).set({ name: "Denied" }).where(eq(clients.id, b)).returning(),
    ).toEqual([]);
    expect(await tenantA.delete(clients).where(eq(clients.id, b)).returning()).toEqual([]);
    expect((await tenantB.select({ name: clients.name }).from(clients))[0].name).toBe("RLS");
  });
  it("rolls back the entire batch when a later operation violates RLS", async () => {
    const id = randomUUID();
    await expect(
      tenantA.batch([
        tenantA
          .insert(clients)
          .values({ id, organizationId: a, name: "Rollback", status: "active" }),
        tenantA
          .insert(clients)
          .values({ id: randomUUID(), organizationId: b, name: "Denied", status: "active" }),
      ]),
    ).rejects.toThrow();
    expect((await admin.query("select id from clients where id=$1", [id])).rows).toEqual([]);
  });
  it("binds batch context once and preserves mapped results", async () => {
    const results = await tenantA.batch([
      tenantA.select({ id: clients.id }).from(clients),
      tenantA.execute(sql`select current_setting('app.current_org_id',true) as tenant`),
    ]);
    expect(results[0]).toEqual([{ id: a }]);
    expect(results[1].rows).toEqual([{ tenant: a }]);
  });
  it("pins public table resolution ahead of temporary shadow tables", async () => {
    const results = await tenantA.batch([
      tenantA.execute(
        sql`create temporary table clients on commit drop as select 'shadow'::text as id`,
      ),
      tenantA.select({ id: clients.id }).from(clients),
    ]);
    expect(results[1]).toEqual([{ id: a }]);
  });
  it("keeps concurrent contexts isolated and clears pooled session state", async () => {
    const contexts = [tenantA, tenantB, tenantB, tenantA, tenantA, tenantB];
    const results = await Promise.all(
      contexts.map((db) => db.select({ id: clients.id }).from(clients)),
    );
    expect(results).toEqual([
      [{ id: a }],
      [{ id: b }],
      [{ id: b }],
      [{ id: a }],
      [{ id: a }],
      [{ id: b }],
    ]);
    const outside = await raw.query<false, false>(
      "select coalesce(current_setting('app.current_org_id',true),'') as tenant",
    );
    expect(outside).toEqual([{ tenant: "" }]);
  });
  it("inherits task ownership for assignee rows", async () => {
    expect(
      (await tenantA.select({ id: taskAssignees.id }).from(taskAssignees)).map((r) => r.id),
    ).toEqual([a]);
  });
  it("inherits support-ticket ownership through both child levels", async () => {
    expect(
      (await tenantA.select({ id: supportTicketMessages.id }).from(supportTicketMessages)).map(
        (r) => r.id,
      ),
    ).toEqual([a]);
    expect(
      (await tenantA.select({ id: supportTicketEvents.id }).from(supportTicketEvents)).map(
        (r) => r.id,
      ),
    ).toEqual([a]);
    expect(
      (
        await tenantA.select({ id: supportTicketAttachments.id }).from(supportTicketAttachments)
      ).map((r) => r.id),
    ).toEqual([a]);
  });
  it("rejects a child moved to another tenant's parent", async () => {
    await expect(
      tenantA
        .update(supportTicketMessages)
        .set({ ticketId: b })
        .where(eq(supportTicketMessages.id, a)),
    ).rejects.toThrow();
    await expect(
      tenantA.insert(supportTicketMessages).values({
        id: randomUUID(),
        ticketId: b,
        authorUserId: a,
        authorRole: "user",
        body: "Denied",
      }),
    ).rejects.toThrow();
  });
  it("fails closed before business work if any covered table loses enforcement", async () => {
    await admin.query("alter table project_templates disable row level security");
    try {
      await expect(tenantA.select().from(clients)).rejects.toThrow();
    } finally {
      await admin.query("alter table project_templates enable row level security");
    }
  });
  it("rejects the privileged connection instead of accepting an owner bypass", async () => {
    const owner = createTenantDatabase(neon<boolean, boolean>(process.env.DATABASE_URL!), a);
    await expect(owner.select().from(clients)).rejects.toThrow();
  });
  it("checks restricted-role readiness without selecting tenant rows", async () => {
    const previous = process.env.NEON_TENANT_DATABASE_URL;
    try {
      process.env.NEON_TENANT_DATABASE_URL = gateway!.connectionString;
      await expect(verifyTenantRuntime()).resolves.toBeUndefined();
      process.env.NEON_TENANT_DATABASE_URL = process.env.DATABASE_URL;
      await expect(verifyTenantRuntime()).rejects.toThrow();
    } finally {
      if (previous === undefined) delete process.env.NEON_TENANT_DATABASE_URL;
      else process.env.NEON_TENANT_DATABASE_URL = previous;
    }
  });
  it("keeps the separately privileged connection usable for global work", async () => {
    const result = await admin.query(
      "select id from clients where id=any($1::text[]) order by id",
      [[a, b]],
    );
    expect(result.rows.map((r: { id: string }) => r.id)).toEqual([a, b].sort());
  });
});
