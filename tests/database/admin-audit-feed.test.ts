import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, like, sql } from "drizzle-orm";
const actor = vi.hoisted(() => ({ id: "", allowed: true }));
vi.mock("@/server/auth/session", () => ({
  getServerSession: async () =>
    actor.allowed ? { user: { id: actor.id, isPlatformAdmin: true } } : null,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { auditLogs, platformAdminActions, organizations, statusComponents } from "@/db/schema";
import { listAdminAuditLogs, exportAdminAuditLogs } from "@/server/admin/audit-logs";
import {
  createComponentAction,
  updateComponentAction,
  toggleComponentActiveAction,
  deleteComponentAction,
  moveComponentAction,
} from "@/server/actions/admin/status-components";
import { componentFormSchema } from "@/schemas/admin/status-components";
import { GET as exportRoute } from "@/app/api/admin/audit-logs/export/route";
import { NextRequest } from "next/server";
const prefix = `po015-${randomUUID().slice(0, 18)}`;
const id = (key: string) => `${prefix}-${key}`;
const secret = "secret-marker-must-never-reach-audit-client";
const values = (key: string) =>
  componentFormSchema.parse({
    name: id(key),
    slug: id(key),
    probeConfig: {
      kind: "http",
      url: `https://example.invalid/?token=${secret}`,
      method: "GET",
      expectedStatus: 200,
    },
    displayOrder: key === "one" ? 0 : 1,
  });
beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://example.invalid");
  actor.id = id("admin");
  await db.insert(user).values({
    id: actor.id,
    name: "Synthetic audit admin",
    email: `${prefix}@example.invalid`,
    isPlatformAdmin: true,
  });
  await db
    .insert(organizations)
    .values({ id: id("org"), name: "Synthetic audit org", slug: id("org") });
  for (let n = 0; n < 3; n++)
    await db.insert(platformAdminActions).values({
      id: id(String(n)),
      platformAdminUserId: actor.id,
      organizationId: n === 2 ? null : id("org"),
      action: id("change_plan"),
      entityType: "subscription",
      entityId: id("sub"),
      reason: "Customer requested upgrade",
      beforeSnapshot: { planId: "old", token: secret },
      afterSnapshot: { newPlanId: "new", probeConfig: { secret }, url: secret },
      createdAt: new Date(`2020-01-0${n + 1}T23:59:59.999Z`),
    });
  for (let n = 0; n < 2; n++)
    await db.insert(auditLogs).values({
      id: id(String(n)),
      actorUserId: n === 0 ? actor.id : null,
      organizationId: id("org"),
      action: id("workspace_change"),
      entityType: "task",
      entityId: id("task"),
      metadata: { status: "done", secret, nested: { password: secret } },
      createdAt: new Date(`2020-01-0${n + 1}T23:59:59.999Z`),
    });
});
beforeEach(() => {
  actor.id = id("admin");
  actor.allowed = true;
});
afterAll(async () => {
  await db.delete(statusComponents).where(like(statusComponents.slug, `${prefix}%`));
  await db
    .delete(platformAdminActions)
    .where(eq(platformAdminActions.platformAdminUserId, id("admin")));
  await db.delete(auditLogs).where(like(auditLogs.id, `${prefix}%`));
  await db.delete(organizations).where(eq(organizations.id, id("org")));
  await db.delete(user).where(eq(user.id, id("admin")));
  vi.unstubAllEnvs();
});
describe("combined sanitized audit feed", () => {
  it("caps CSV data at 10,000 events", async () => {
    await db.execute(
      sql`INSERT INTO ${platformAdminActions} (id,platform_admin_user_id,action,entity_type) SELECT ${id("cap-")} || n::text, ${id("admin")}, ${id("cap-action")}, 'plan' FROM generate_series(1,10001) n`,
    );
    try {
      expect(await exportAdminAuditLogs({ query: id("cap-action") })).toHaveLength(10000);
    } finally {
      await db.delete(platformAdminActions).where(like(platformAdminActions.id, `${id("cap-")}%`));
    }
  });
  it("combines both sources without ID collisions and sanitizes every snapshot", async () => {
    const result = await listAdminAuditLogs({ query: prefix });
    expect(result.pagination.total).toBe(5);
    expect(new Set(result.data.map((row) => row.id)).size).toBe(5);
    expect(result.data[0]).toMatchObject({
      source: "platform",
      reason: "Customer requested upgrade",
      outcome: "recorded",
      orgName: null,
    });
    expect(JSON.stringify(result.data)).not.toContain(secret);
    expect(result.data.find((row) => row.source === "platform")?.beforeSnapshot).toEqual({
      planId: "old",
    });
    expect(result.data.find((row) => row.source === "workspace")?.metadata).toEqual({
      status: "done",
    });
  });
  it("paginates ties deterministically and exports the same filtered set", async () => {
    const all = await exportAdminAuditLogs({ query: prefix });
    const pages = [];
    for (let page = 1; page <= 3; page++)
      pages.push(...(await listAdminAuditLogs({ query: prefix, page, pageSize: 2 })).data);
    expect(pages.map((row) => row.id)).toEqual(all.map((row) => row.id));
  });
  it.each([
    ["platform", 3],
    ["workspace", 2],
  ])("filters source %s", async (source, total) => {
    expect(
      (await listAdminAuditLogs({ query: prefix, source: String(source) })).pagination.total,
    ).toBe(total);
  });
  it("filters actor, entity and inclusive UTC dates consistently", async () => {
    const opts = {
      query: prefix,
      source: "platform",
      actor: `${prefix}@example.invalid`,
      entityType: "subscription",
      dateFrom: "2020-01-02",
      dateTo: "2020-01-02",
    };
    const result = await listAdminAuditLogs(opts);
    expect(result.pagination.total).toBe(1);
    expect(result.data[0].createdAt.toISOString()).toBe("2020-01-02T23:59:59.999Z");
    expect(await exportAdminAuditLogs(opts)).toEqual(result.data);
  });
  it.each([
    { source: "bogus" },
    { dateFrom: "invalid" },
    { dateTo: "2020-02-31" },
    { dateFrom: "2020-02-02", dateTo: "2020-01-01" },
  ])("rejects invalid filters %#", async (opts) => {
    await expect(listAdminAuditLogs(opts)).rejects.toMatchObject({ status: 422 });
    await expect(exportAdminAuditLogs(opts)).rejects.toMatchObject({ status: 422 });
  });
  it("exports source, reason and safe state while guarding the route", async () => {
    actor.allowed = false;
    expect(
      (await exportRoute(new NextRequest("http://localhost/api/admin/audit-logs/export"))).status,
    ).toBe(403);
    actor.allowed = true;
    const response = await exportRoute(
      new NextRequest(`http://localhost/api/admin/audit-logs/export?q=${prefix}&source=platform`),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).toContain("beforeSnapshot,afterSnapshot");
    expect(text).toContain("Customer requested upgrade");
    expect(text).not.toContain(secret);
    expect(text).not.toContain("workspace_change");
  });
  it("neutralizes spreadsheet formula prefixes in CSV free text", async () => {
    await db
      .update(platformAdminActions)
      .set({ reason: "=SUM(1,2)" })
      .where(eq(platformAdminActions.id, id("2")));
    const response = await exportRoute(
      new NextRequest(`http://localhost/api/admin/audit-logs/export?q=${prefix}&source=platform`),
    );
    expect(await response.text()).toContain("'=SUM(1,2)");
  });
  it("retains reasons stored in legacy after snapshots", async () => {
    await db
      .update(platformAdminActions)
      .set({ reason: null, afterSnapshot: { reason: "Legacy operator reason", token: secret } })
      .where(eq(platformAdminActions.id, id("2")));
    expect((await listAdminAuditLogs({ query: prefix, source: "platform" })).data[0].reason).toBe(
      "Legacy operator reason",
    );
  });
});
describe("atomic status component audit coverage", () => {
  it.each(["origin", "credential-alias", "credential-destination"])(
    "rejects unsafe %s without a component or audit insert",
    async (kind) => {
      const input = values(`unsafe-${kind}`);
      input.probeConfig = {
        kind: "http",
        method: "GET",
        expectedStatus: 200,
        url:
          kind === "credential-alias"
            ? "{APP_URL}/api/v1/clients"
            : "https://unapproved.example/api/v1/clients",
        ...(kind === "origin"
          ? {}
          : {
              authHeader: "X-API-Key",
              authValueEnv:
                kind === "credential-alias" ? "DATABASE_URL" : "STATUS_MONITORING_API_KEY",
            }),
      } as typeof input.probeConfig;
      expect((await createComponentAction(input)).error).toBeTruthy();
      expect(
        await db.select().from(statusComponents).where(eq(statusComponents.slug, input.slug)),
      ).toHaveLength(0);
      expect((await listAdminAuditLogs({ query: input.slug })).pagination.total).toBe(0);
    },
  );
  it("keeps the saved component and audit count unchanged after an unsafe update", async () => {
    const input = values("policy-update");
    const row = await createComponentAction(input);
    expect(row.id).toBeTruthy();
    const before = await listAdminAuditLogs({ query: row.id });
    const result = await updateComponentAction(row.id!, {
      ...input,
      probeConfig: {
        kind: "http",
        url: "https://unapproved.example/",
        method: "GET",
        expectedStatus: 200,
      },
    });
    expect(result.error).toBeTruthy();
    const [saved] = await db
      .select()
      .from(statusComponents)
      .where(eq(statusComponents.id, row.id!));
    expect(saved.probeConfig).toEqual(input.probeConfig);
    expect((await listAdminAuditLogs({ query: row.id })).pagination.total).toBe(
      before.pagination.total,
    );
  });
  it("persists the supported monitoring alias without storing its raw key", async () => {
    vi.stubEnv("STATUS_MONITORING_API_KEY", "cf_po016_synthetic_key_only");
    const input = {
      ...values("policy-monitoring"),
      probeConfig: {
        kind: "http" as const,
        url: "{APP_URL}/api/v1/clients",
        method: "GET" as const,
        expectedStatus: 200,
        authHeader: "X-API-Key" as const,
        authValueEnv: "STATUS_MONITORING_API_KEY" as const,
      },
    };
    const result = await createComponentAction(input);
    expect(result.error).toBeUndefined();
    const [saved] = await db
      .select()
      .from(statusComponents)
      .where(eq(statusComponents.id, result.id!));
    expect(saved.probeConfig).toEqual(input.probeConfig);
    expect(JSON.stringify(saved)).not.toContain("cf_po016_synthetic_key_only");
  });
  it.each(["update", "toggle", "delete", "move"])(
    "rolls back %s if its audit insert fails",
    async (operation) => {
      const row = await createComponentAction(values(`failure-${operation}`));
      expect(row.id).toBeTruthy();
      actor.id = id("missing");
      const result =
        operation === "update"
          ? await updateComponentAction(row.id!, {
              ...values(`failure-${operation}`),
              name: "Do not persist",
            })
          : operation === "toggle"
            ? await toggleComponentActiveAction(row.id!, false)
            : operation === "delete"
              ? await deleteComponentAction(row.id!)
              : await moveComponentAction(row.id!, "up");
      expect(result.error).toBeTruthy();
      const [saved] = await db
        .select()
        .from(statusComponents)
        .where(eq(statusComponents.id, row.id!));
      expect(saved).toBeDefined();
      expect(saved.name).toBe(id(`failure-${operation}`));
      expect(saved.isActive).toBe(true);
    },
  );
  it("records create, update, toggle, reorder and delete without probe credentials", async () => {
    const one = await createComponentAction(values("one"));
    const two = await createComponentAction(values("two"));
    expect(one.error).toBeUndefined();
    expect(two.error).toBeUndefined();
    expect(one.id).toBeTruthy();
    expect(
      await updateComponentAction(one.id!, { ...values("one"), name: "Updated name" }),
    ).toEqual({});
    expect(await toggleComponentActiveAction(one.id!, false)).toEqual({});
    expect(await moveComponentAction(two.id!, "up")).toEqual({});
    expect(await deleteComponentAction(one.id!)).toEqual({});
    const result = await listAdminAuditLogs({
      entityType: "status_component",
      actor: `${prefix}@example.invalid`,
    });
    const actions = result.data.map((row) => row.action);
    for (const action of [
      "create_status_component",
      "update_status_component",
      "toggle_status_component",
      "reorder_status_component",
      "delete_status_component",
    ])
      expect(actions).toContain(action);
    expect(result.data.every((row) => row.outcome === "completed")).toBe(true);
    expect(JSON.stringify(result.data)).not.toContain(secret);
    const update = result.data.find((row) => row.action === "update_status_component")!;
    expect(update.beforeSnapshot?.name).toBe(id("one"));
    expect(update.afterSnapshot?.name).toBe("Updated name");
  });
  it("rolls back a create when the audit actor cannot be inserted", async () => {
    actor.id = id("missing");
    const result = await createComponentAction(values("rollback"));
    expect(result.error).toBeTruthy();
    expect(result.error).not.toContain(secret);
    expect(
      await db
        .select()
        .from(statusComponents)
        .where(eq(statusComponents.slug, id("rollback"))),
    ).toHaveLength(0);
  });
  it("rejects non-admin writes and missing targets without phantom audit events", async () => {
    actor.allowed = false;
    expect((await createComponentAction(values("denied"))).error).toBeTruthy();
    actor.allowed = true;
    expect((await deleteComponentAction(id("missing"))).error).toBeTruthy();
    expect((await listAdminAuditLogs({ query: id("missing") })).pagination.total).toBe(0);
  });
});
