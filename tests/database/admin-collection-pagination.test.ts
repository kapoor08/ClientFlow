import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import {
  organizations,
  organizationMemberships,
  roles,
  clients,
  projects,
  statusComponents,
  statusIncidents,
  statusIncidentComponents,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  planFeatureLimits,
  auditLogs,
} from "@/db/schema";
import { getAdminOrgDetail } from "@/server/admin/organizations";
import { listAdminIncidents } from "@/server/admin/status-incidents";

const prefix = `po024-${randomUUID().slice(0, 12)}`;
const id = (value: string) => `${prefix}-${value}`;
const n = 240;
const at = new Date("2026-01-01T00:00:00Z");
beforeAll(async () => {
  await db
    .insert(organizations)
    .values(["a", "b"].map((key) => ({ id: id(key), name: `Workspace ${key}`, slug: id(key) })));
  await db.insert(plans).values({
    id: id("plan"),
    code: "professional",
    name: "Large synthetic workspace",
    maxSeats: 5000,
    maxClients: 5000,
    maxProjects: 5000,
  });
  await db.insert(planFeatureLimits).values(
    ["clients", "projects", "team_members"].map((featureKey) => ({
      id: id(`limit-${featureKey}`),
      planId: id("plan"),
      featureKey,
      limitValue: 5000,
    })),
  );
  await db
    .insert(subscriptions)
    .values({ id: id("sub"), organizationId: id("a"), planId: id("plan"), status: "active" });
  await db
    .insert(organizationCurrentSubscriptions)
    .values({ id: id("current"), organizationId: id("a"), subscriptionId: id("sub") });
  await db
    .insert(roles)
    .values({ id: id("role"), scope: "organization", key: id("role"), name: "Custom role" });
  // Bulk statements keep fixture setup bounded in time without bypassing real constraints.
  await db.execute(
    sql`INSERT INTO "user" (id,name,email) SELECT ${prefix}||'-user-'||g, 'Member '||lpad(g::text,4,'0'), ${prefix}||'-'||g||'@example.invalid' FROM generate_series(1,${n}) g`,
  );
  await db.execute(
    sql`INSERT INTO organization_memberships (id,organization_id,user_id,role_id,status,joined_at) SELECT ${prefix}||'-member-'||lpad(g::text,4,'0'), ${id("a")}, ${prefix}||'-user-'||g, ${id("role")}, CASE WHEN g%2=0 THEN 'active' ELSE 'suspended' END, ${at.toISOString()}::timestamp FROM generate_series(1,${n}) g`,
  );
  await db.execute(
    sql`INSERT INTO clients (id,organization_id,name,status,created_at) SELECT ${prefix}||'-client-'||lpad(g::text,4,'0'), ${id("a")}, 'Client '||lpad(g::text,4,'0'), CASE WHEN g%2=0 THEN 'active' ELSE 'inactive' END, ${at.toISOString()}::timestamp FROM generate_series(1,${n}) g`,
  );
  await db.execute(
    sql`INSERT INTO projects (id,organization_id,client_id,name,status,created_at) SELECT ${prefix}||'-project-'||lpad(g::text,4,'0'), ${id("a")}, ${prefix}||'-client-'||lpad(g::text,4,'0'), 'Project '||lpad(g::text,4,'0'), CASE WHEN g%2=0 THEN 'planning' ELSE 'in_progress' END, ${at.toISOString()}::timestamp FROM generate_series(1,${n}) g`,
  );
  await db.insert(clients).values([
    { id: id("foreign"), organizationId: id("b"), name: "Foreign excluded", status: "active" },
    {
      id: id("deleted"),
      organizationId: id("a"),
      name: "Deleted excluded",
      status: "active",
      deletedAt: at,
    },
    {
      id: id("literal"),
      organizationId: id("a"),
      name: "literal_% token",
      status: "active",
      createdAt: at,
    },
  ]);
  await db.execute(
    sql`INSERT INTO status_incidents (id,slug,title,current_state,impact,started_at,resolved_at) SELECT ${prefix}||'-incident-'||lpad(g::text,4,'0'), ${prefix}||'-incident-'||g, 'Incident '||g, CASE WHEN g%2=0 THEN 'resolved' ELSE 'investigating' END, 'minor', ${at.toISOString()}::timestamp, CASE WHEN g%2=0 THEN ${at.toISOString()}::timestamp ELSE NULL END FROM generate_series(1,${n}) g`,
  );
  await db.insert(statusComponents).values(
    Array.from({ length: 25 }, (_, i) => ({
      id: id(`component-${i}`),
      slug: id(`component-${i}`),
      name: `Component ${String(i).padStart(2, "0")}`,
      probeConfig: { kind: "signal" as const, signalKey: "fixture", staleAfterMin: 5 },
    })),
  );
  await db.insert(statusIncidentComponents).values(
    Array.from({ length: 25 }, (_, i) => ({
      incidentId: id("incident-0239"),
      componentId: id(`component-${i}`),
    })),
  );
}, 180_000);
afterAll(async () => {
  await db.delete(statusIncidents).where(sql`${statusIncidents.id} LIKE ${`${prefix}%`}`);
  await db.delete(statusComponents).where(sql`${statusComponents.id} LIKE ${`${prefix}%`}`);
  await db.delete(projects).where(eq(projects.organizationId, id("a")));
  await db.delete(clients).where(inArray(clients.organizationId, [id("a"), id("b")]));
  await db
    .delete(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, id("a")));
  await db.delete(auditLogs).where(inArray(auditLogs.organizationId, [id("a"), id("b")]));
  await db.delete(organizations).where(inArray(organizations.id, [id("a"), id("b")]));
  await db.delete(user).where(sql`${user.id} LIKE ${`${prefix}%`}`);
  await db.delete(roles).where(eq(roles.id, id("role")));
  await db.delete(plans).where(eq(plans.id, id("plan")));
}, 120_000);
describe("bounded admin collections against large organizations/history", () => {
  it("loads no related collections for overview or invalid tabs", async () => {
    for (const tab of ["overview", "__proto__", "bogus"]) {
      const detail = (await getAdminOrgDetail(id("a"), { tab }))!;
      expect(detail).toMatchObject({
        tab: "overview",
        members: [],
        projects: [],
        clients: [],
        settings: null,
        subscription: null,
        collection: null,
      });
      expect(Buffer.byteLength(JSON.stringify(detail))).toBeLessThan(1500);
    }
  });
  it.each(["members", "projects", "clients"])(
    "returns only one bounded %s page with deterministic ties",
    async (tab) => {
      const page1 = (await getAdminOrgDetail(id("a"), { tab, [`${tab}PageSize`]: "20" }))!;
      const page2 = (await getAdminOrgDetail(id("a"), {
        tab,
        [`${tab}Page`]: "2",
        [`${tab}PageSize`]: "20",
      }))!;
      const key = tab as "members" | "projects" | "clients";
      expect(page1[key]).toHaveLength(20);
      expect(page2[key]).toHaveLength(20);
      expect(new Set([...page1[key], ...page2[key]].map((row) => row.id)).size).toBe(40);
      for (const other of ["members", "projects", "clients"] as const)
        if (other !== key) expect(page1[other]).toEqual([]);
      expect(page1.collection!.pagination.total).toBe(tab === "clients" ? n + 1 : n);
      expect(page1[key].map((row) => row.id)).toEqual(page1[key].map((row) => row.id).sort());
      expect(Buffer.byteLength(JSON.stringify(page1))).toBeLessThan(15000);
    },
  );
  it("searches and filters the entire organization rather than just the first page", async () => {
    const detail = (await getAdminOrgDetail(id("a"), {
      tab: "members",
      membersQ: "Member 0240",
      membersStatus: "active",
      membersRole: id("role"),
    }))!;
    expect(detail.members.map((row) => row.userName)).toEqual(["Member 0240"]);
    expect(detail.collection!.pagination.total).toBe(1);
    const projectsPage = (await getAdminOrgDetail(id("a"), {
      tab: "projects",
      projectsStatus: "planning",
      projectsSort: "name",
      projectsOrder: "desc",
    }))!;
    expect(projectsPage.collection!.pagination.total).toBe(n / 2);
    expect(projectsPage.projects[0].name).toBe("Project 0240");
  });
  it("excludes deleted/foreign clients and treats search wildcards literally", async () => {
    for (const q of ["Foreign excluded", "Deleted excluded"])
      expect((await getAdminOrgDetail(id("a"), { tab: "clients", clientsQ: q }))!.clients).toEqual(
        [],
      );
    const page = (await getAdminOrgDetail(id("a"), { tab: "clients", clientsQ: "_%" }))!;
    expect(page.clients.map((row) => row.id)).toEqual([id("literal")]);
  });
  it("normalizes unsafe page sizes/offsets and preserves empty out-of-range pages", async () => {
    const detail = (await getAdminOrgDetail(id("a"), {
      tab: "projects",
      projectsPageSize: "999999",
      projectsPage: "999999",
    }))!;
    expect(detail.collection!.pagination).toMatchObject({ page: 1, pageSize: 20 });
    const empty = (await getAdminOrgDetail(id("a"), { tab: "projects", projectsPage: "100" }))!;
    expect(empty.projects).toEqual([]);
    expect(empty.collection!.pagination.total).toBe(n);
    expect(empty.collection!.pagination.hasPreviousPage).toBe(true);
  });
  it("pages active and resolved incidents independently with stable ID tie breakers", async () => {
    const first = await listAdminIncidents({ state: "active", pageSize: 20 });
    const next = await listAdminIncidents({ state: "active", pageSize: 20, page: 2 });
    const resolved = await listAdminIncidents({ state: "resolved", pageSize: 10 });
    expect(first.pagination.total).toBe(n / 2);
    expect(resolved.pagination.total).toBe(n / 2);
    expect(new Set([...first.data, ...next.data].map((row) => row.id)).size).toBe(40);
    expect(first.data.every((row) => row.resolvedAt === null)).toBe(true);
    expect(resolved.data.every((row) => row.resolvedAt !== null)).toBe(true);
    expect(first.data[0].id).toBe(id("incident-0239"));
    expect(first.data[0].componentNames).toHaveLength(20);
    expect(first.data[0].componentCount).toBe(25);
    expect(first.data[1].componentNames).toEqual([]);
  });
  it("rejects unbounded service pagination and returns empty incident pages safely", async () => {
    await expect(listAdminIncidents({ pageSize: 100000 })).rejects.toThrow();
    const page = await listAdminIncidents({ state: "active", page: 100 });
    expect(page.data).toEqual([]);
    expect(page.pagination.total).toBe(n / 2);
  });
  it("records representative payload sizes and latency without imposing machine-specific timing limits", async () => {
    const start = performance.now();
    const overview = await getAdminOrgDetail(id("a"));
    const projectsPage = await getAdminOrgDetail(id("a"), { tab: "projects" });
    const incidents = await listAdminIncidents();
    const elapsed = Math.round(performance.now() - start);
    const metrics = {
      rowsPerCollection: n,
      overviewBytes: Buffer.byteLength(JSON.stringify(overview)),
      projectsBytes: Buffer.byteLength(JSON.stringify(projectsPage)),
      incidentsBytes: Buffer.byteLength(JSON.stringify(incidents)),
      threeReadsMs: elapsed,
    };
    console.info("PO024 synthetic collection metrics", JSON.stringify(metrics));
    expect(projectsPage!.projects).toHaveLength(20);
    expect(incidents.data).toHaveLength(20);
  });
});
