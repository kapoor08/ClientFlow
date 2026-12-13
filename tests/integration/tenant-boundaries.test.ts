import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, or, sql } from "drizzle-orm";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({ organizationId: "org", roleKey: "owner" }),
}));
import {
  db,
  setup,
  reset,
  cleanup,
  raw,
  table,
  applyTenantRelationshipMigration,
  tenantRelationshipPreflight,
  attemptUnreviewedRlsEnable,
} from "./transaction-harness";
import { user } from "@/db/auth-schema";
import { organizations } from "@/db/schemas/access";
import { plans, subscriptions } from "@/db/schemas/billing";
import { clients, projects, tasks } from "@/db/schemas/work";
import { domainEvents } from "@/db/schemas/domain-events";
import { tenantWhere, tenantRecordWhere } from "@/server/db/tenant-scope";
import { updateProjectForUser, deleteProjectForUser, listProjectsForUser } from "@/server/projects";
import { listTasksForUser } from "@/server/tasks";
import { getDefaultProjectFormValues } from "@/schemas/projects";

const relationships = [
  [
    "projects_client_org_fk",
    "projects",
    "client_id",
    "client-b",
    { name: "Project", status: "planning" },
  ],
  ["client_notes_client_org_fk", "client_notes", "client_id", "client-b", { content: "Note" }],
  [
    "project_files_project_org_fk",
    "project_files",
    "project_id",
    "project-b",
    {
      storage_provider: "cloudinary",
      storage_key: "fixture/file",
      storage_url: "https://fixture.invalid/file",
      file_name: "File",
    },
  ],
  [
    "project_members_project_org_fk",
    "project_members",
    "project_id",
    "project-b",
    { user_id: "a" },
  ],
  [
    "task_comments_task_org_fk",
    "task_comments",
    "task_id",
    "task-b",
    { author_user_id: "a", body: "Comment" },
  ],
  [
    "task_attachments_task_org_fk",
    "task_attachments",
    "task_id",
    "task-b",
    { storage_provider: "cloudinary", storage_key: "fixture/attachment", file_name: "Attachment" },
  ],
  ["task_audit_logs_task_org_fk", "task_audit_logs", "task_id", "task-b", { action: "fixture" }],
  [
    "current_subscriptions_subscription_org_fk",
    "organization_current_subscriptions",
    "subscription_id",
    "sub-b",
    {},
  ],
  ["invoices_subscription_org_fk", "invoices", "subscription_id", "sub-b", { status: "draft" }],
] as const;
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
async function insert(name: string, values: Record<string, unknown>) {
  const keys = Object.keys(values);
  await raw(
    `insert into ${table(name)} (${keys.map(quote).join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(values),
  );
}
beforeAll(async () => {
  await setup();
  // LIKE does not copy FKs: install original ID cascades as well as the new migration.
  for (const [, name, column, target] of relationships) {
    const parent = target.startsWith("client")
      ? "clients"
      : target.startsWith("project")
        ? "projects"
        : target.startsWith("task")
          ? "tasks"
          : "subscriptions";
    await raw(
      `alter table ${table(name)} add constraint ${quote(`cf053_legacy_${name}`)} foreign key (${quote(column)}) references ${table(parent)} (id) on delete ${name === "invoices" ? "no action" : "cascade"}`,
    );
  }
  await applyTenantRelationshipMigration();
});
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  await db.batch([
    db.insert(organizations).values([
      { id: "org", name: "Org", slug: "org" },
      { id: "other", name: "Other", slug: "other" },
    ]),
    db.insert(user).values({ id: "a", name: "A", email: "a@tenant.invalid" }),
    db.insert(plans).values({ id: "pro", code: "professional", name: "Pro" }),
    db.insert(subscriptions).values([
      { id: "sub-a", organizationId: "org", planId: "pro", status: "active" },
      { id: "sub-b", organizationId: "other", planId: "pro", status: "active" },
    ]),
    db.insert(clients).values([
      { id: "client-a", organizationId: "org", name: "A", status: "active" },
      { id: "client-b", organizationId: "other", name: "B", status: "active" },
      {
        id: "client-deleted",
        organizationId: "org",
        name: "Deleted",
        status: "active",
        deletedAt: new Date(),
      },
    ]),
    db.insert(projects).values([
      {
        id: "project-a",
        organizationId: "org",
        clientId: "client-a",
        name: "A",
        status: "planning",
      },
      {
        id: "project-b",
        organizationId: "other",
        clientId: "client-b",
        name: "B",
        status: "planning",
      },
    ]),
    db.insert(tasks).values([
      { id: "task-a", organizationId: "org", projectId: "project-a", title: "A", status: "todo" },
      { id: "task-b", organizationId: "other", projectId: "project-b", title: "B", status: "todo" },
    ]),
  ]);
  // Isolate FK behavior from the independent upload-receipt trigger for raw file fixtures.
  await raw(`alter table ${table("project_files")} disable trigger user`);
  await db.delete(domainEvents);
});
describe("CF-053 database tenant constraints", () => {
  it.each(relationships)(
    "rejects foreign inserts through %s even without application validation",
    async (constraint, name, column, parent, fields) => {
      await expect(
        insert(name, { id: "bad", organization_id: "org", [column]: parent, ...fields }),
      ).rejects.toMatchObject({ code: "23503", constraint });
      expect(await raw(`select id from ${table(name)} where id='bad'`)).toEqual([]);
    },
  );
  it.each(relationships)(
    "accepts same-tenant links but rejects tenant reassignment through %s",
    async (constraint, name, column, parent, fields) => {
      await insert(name, { id: "valid", organization_id: "other", [column]: parent, ...fields });
      await expect(
        raw(`update ${table(name)} set organization_id='org' where id='valid'`),
      ).rejects.toMatchObject({ code: "23503", constraint });
      expect(await raw(`select organization_id from ${table(name)} where id='valid'`)).toEqual([
        { organization_id: "other" },
      ]);
    },
  );
  it("keeps nullable invoice subscriptions legitimate", async () => {
    await insert("invoices", {
      id: "manual",
      organization_id: "org",
      subscription_id: null,
      status: "draft",
    });
    expect(await raw(`select subscription_id from ${table("invoices")} where id='manual'`)).toEqual(
      [{ subscription_id: null }],
    );
  });
  it("blocks parent tenant changes while dependants still reference that tenant", async () => {
    await expect(
      raw(`update ${table("clients")} set organization_id='org' where id='client-b'`),
    ).rejects.toMatchObject({ code: "23503", constraint: "projects_client_org_fk" });
  });
  it("preserves original project cascades despite deferred composite checks", async () => {
    await insert("client_notes", {
      id: "note",
      organization_id: "org",
      client_id: "client-a",
      content: "Note",
    });
    await insert("project_members", {
      id: "member",
      organization_id: "org",
      project_id: "project-a",
      user_id: "a",
    });
    // The harness lacks the legacy tasks -> projects ID cascade; install the production behavior.
    await raw(
      `alter table ${table("tasks")} add constraint cf053_task_project_cascade foreign key (project_id) references ${table("projects")} (id) on delete cascade`,
    );
    try {
      await raw(`delete from ${table("clients")} where id='client-a'`);
      expect(await raw(`select id from ${table("projects")} where id='project-a'`)).toEqual([]);
      expect(await raw(`select id from ${table("project_members")} where id='member'`)).toEqual([]);
    } finally {
      await raw(`alter table ${table("tasks")} drop constraint cf053_task_project_cascade`);
    }
  });
  it("aborts legacy preflight without rewriting or silently deleting a bad link", async () => {
    await raw(`alter table ${table("projects")} drop constraint projects_client_org_fk`);
    try {
      await insert("projects", {
        id: "legacy-bad",
        organization_id: "org",
        client_id: "client-b",
        name: "Legacy",
        status: "planning",
      });
      await expect(tenantRelationshipPreflight()).rejects.toThrow(
        "CF053_TENANT_RELATIONSHIP_PREFLIGHT",
      );
      await expect(applyTenantRelationshipMigration()).rejects.toThrow(
        "CF053_TENANT_RELATIONSHIP_PREFLIGHT",
      );
      expect(await raw(`select client_id from ${table("projects")} where id='legacy-bad'`)).toEqual(
        [{ client_id: "client-b" }],
      );
    } finally {
      await raw(`delete from ${table("projects")} where id='legacy-bad'`);
      await raw(
        `alter table ${table("projects")} add constraint projects_client_org_fk foreign key (client_id,organization_id) references ${table("clients")} (id,organization_id) deferrable initially deferred`,
      );
    }
  });
  it("installs every new FK validated and deferred", async () => {
    const constraints = await raw(
      `select conname,convalidated,condeferrable,condeferred from pg_constraint where connamespace=$1::regnamespace and conname=any($2::text[])`,
      [table("projects").split(".")[0].replaceAll('"', ""), relationships.map(([name]) => name)],
    );
    expect(constraints).toHaveLength(9);
    for (const row of constraints as {
      convalidated: boolean;
      condeferrable: boolean;
      condeferred: boolean;
    }[])
      expect(row).toMatchObject({ convalidated: true, condeferrable: true, condeferred: true });
  });
});
describe("CF-053 scoped query and service boundaries", () => {
  it("does not count historical foreign task/comment/attachment links in workspace lists", async () => {
    for (const name of ["task_comments", "task_attachments"])
      await raw(`alter table ${table(name)} drop constraint ${quote(`${name}_task_org_fk`)}`);
    try {
      // Simulate historical rows retained by the older NOT VALID relationship rollout.
      await insert("tasks", {
        id: "legacy-task",
        organization_id: "other",
        project_id: "project-a",
        title: "Foreign",
        status: "todo",
      });
      await insert("task_comments", {
        id: "legacy-comment",
        organization_id: "other",
        task_id: "task-a",
        author_user_id: "a",
        body: "Foreign",
      });
      await insert("task_attachments", {
        id: "legacy-attachment",
        organization_id: "other",
        task_id: "task-a",
        storage_provider: "cloudinary",
        storage_key: "fixture/legacy",
        file_name: "Foreign",
      });
      expect(
        (await listProjectsForUser("a"))?.projects.find((p) => p.id === "project-a")?.taskCount,
      ).toBe(1);
      expect((await listTasksForUser("a"))?.tasks.find((t) => t.id === "task-a")).toMatchObject({
        commentCount: 0,
        attachmentCount: 0,
      });
    } finally {
      await raw(`delete from ${table("tasks")} where id='legacy-task'`);
      await raw(`delete from ${table("task_comments")} where id='legacy-comment'`);
      await raw(`delete from ${table("task_attachments")} where id='legacy-attachment'`);
      for (const name of ["task_comments", "task_attachments"])
        await raw(
          `alter table ${table(name)} add constraint ${quote(`${name}_task_org_fk`)} foreign key (task_id,organization_id) references ${table("tasks")} (id,organization_id) deferrable initially deferred`,
        );
    }
  });
  it("refuses an unreviewed RLS rollout without enabling any fixture table", async () => {
    await expect(attemptUnreviewedRlsEnable()).rejects.toThrow("CF053_RLS_ROLLOUT_NOT_REVIEWED");
    expect(
      await raw(
        `select relname from pg_class where relnamespace=$1::regnamespace and relrowsecurity`,
        [table("clients").split(".")[0].replaceAll('"', "")],
      ),
    ).toEqual([]);
  });
  it("prevents an OR branch from widening a read to another tenant", async () => {
    const rows = await db
      .select({ id: clients.id })
      .from(clients)
      .where(tenantWhere(clients, "org", or(eq(clients.id, "client-b"), sql`true`)));
    expect(rows.map((row) => row.id).sort()).toEqual(["client-a", "client-deleted"]);
  });
  it("returns no rows for a foreign update even when the caller has its exact ID", async () => {
    const result = await db
      .update(clients)
      .set({ name: "Changed" })
      .where(tenantRecordWhere(clients, "org", "client-b"))
      .returning();
    expect(result).toEqual([]);
    expect((await db.select().from(clients).where(eq(clients.id, "client-b")))[0].name).toBe("B");
  });
  it.each(["client-b", "client-deleted", "missing"])(
    "rejects project update to %s with no row/outbox changes",
    async (clientId) => {
      const before = await db.select().from(projects).where(eq(projects.id, "project-a"));
      await expect(
        updateProjectForUser("a", "project-a", {
          ...getDefaultProjectFormValues(),
          name: "Changed",
          clientId,
        }),
      ).rejects.toMatchObject({ status: 404 });
      expect(await db.select().from(projects).where(eq(projects.id, "project-a"))).toEqual(before);
      expect(await db.select().from(domainEvents)).toEqual([]);
    },
  );
  it("rejects a foreign project delete before writing", async () => {
    await expect(deleteProjectForUser("a", "project-b")).rejects.toMatchObject({ status: 404 });
    expect(
      (await db.select().from(projects).where(eq(projects.id, "project-b")))[0].deletedAt,
    ).toBeNull();
    expect(await db.select().from(domainEvents)).toEqual([]);
  });
});
