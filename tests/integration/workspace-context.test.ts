import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq, asc } from "drizzle-orm";
const mocks = vi.hoisted(() => ({ cookie: vi.fn(), session: vi.fn(), audit: vi.fn() }));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/auth/active-org", () => ({ getActiveOrgIdFromCookie: mocks.cookie }));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { db, setup, reset, cleanup } from "./transaction-harness";
import {
  organizations,
  organizationMemberships,
  organizationSettings,
  roles,
} from "@/db/schemas/access";
import { user } from "@/db/auth-schema";
import { clients } from "@/db/schemas/work";
import { domainEvents } from "@/db/schemas/domain-events";
import { usageCounters } from "@/db/schemas/billing";
import { POST as clientPost } from "@/app/api/clients/route";
import { createClientForUser } from "@/server/clients";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { runWithWorkspaceActor, withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { updateOrganizationSettingsAction } from "@/server/actions/settings";
import { clientFormSchema } from "@/schemas/clients";
const input = clientFormSchema.parse({
  name: "Bound client",
  status: "active",
  company: "Company",
  contactName: "Contact",
  contactEmail: "",
  contactPhone: "",
  notes: "",
});
const request = (org?: string) =>
  new NextRequest("http://localhost/api/clients", {
    method: "POST",
    headers: org ? { "X-ClientFlow-Workspace": org } : {},
    body: JSON.stringify(input),
  });
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.cookie.mockResolvedValue("org-a");
  mocks.audit.mockResolvedValue(undefined);
  mocks.session.mockResolvedValue({ user: { id: "actor" } });
  await reset();
  await db.batch([
    db
      .insert(organizations)
      .values(["a", "b"].map((id) => ({ id: `org-${id}`, name: `Org ${id}`, slug: `org-${id}` }))),
    db.insert(user).values({ id: "actor", name: "Actor", email: "actor@fixture.invalid" }),
    db.insert(roles).values({ id: "owner", scope: "organization", key: "owner", name: "Owner" }),
    db.insert(organizationMemberships).values(
      ["a", "b"].map((id) => ({
        id: `membership-${id}`,
        organizationId: `org-${id}`,
        userId: "actor",
        roleId: "owner",
        status: "active",
      })),
    ),
    db
      .insert(organizationSettings)
      .values(["a", "b"].map((id) => ({ id: `settings-${id}`, organizationId: `org-${id}` }))),
  ]);
});
describe("CF-051 explicit workspace PostgreSQL boundary", () => {
  it("supports the rendered fallback after a cookie's membership is revoked without changing the target", async () => {
    await db
      .update(organizationMemberships)
      .set({ status: "suspended" })
      .where(eq(organizationMemberships.id, "membership-a"));
    expect((await clientPost(request("org-b"))).status).toBe(201);
    expect(await db.select().from(clients)).toMatchObject([{ organizationId: "org-b" }]);
  });
  it.each([undefined, "org-b"])(
    "rejects missing/mismatched binding %s without ghost client, quota or outbox writes",
    async (org) => {
      const response = await clientPost(request(org));
      expect(response.status).toBe(409);
      expect((await response.json()).code).toMatch(/WORKSPACE_CHANGED|WORKSPACE_CONTEXT_REQUIRED/);
      expect(await db.select().from(clients)).toEqual([]);
      expect(await db.select().from(domainEvents)).toEqual([]);
      expect(await db.select().from(usageCounters)).toEqual([]);
    },
  );
  it("rejects tab A's create after tab B switches, while a refreshed B form writes only B", async () => {
    mocks.cookie.mockResolvedValue("org-b");
    expect((await clientPost(request("org-a"))).status).toBe(409);
    const result = await clientPost(request("org-b"));
    expect(result.status).toBe(201);
    expect(await db.select().from(clients)).toMatchObject([{ organizationId: "org-b" }]);
    expect(
      (await db.select().from(domainEvents)).every((event) => event.organizationId === "org-b"),
    ).toBe(true);
  });
  it.each(["revoked", "inactive", "deleted"])(
    "never falls back to B after org A becomes %s",
    async (state) => {
      if (state === "revoked")
        await db
          .update(organizationMemberships)
          .set({ status: "suspended" })
          .where(eq(organizationMemberships.id, "membership-a"));
      if (state === "inactive")
        await db
          .update(organizations)
          .set({ isActive: false })
          .where(eq(organizations.id, "org-a"));
      if (state === "deleted")
        await db
          .update(organizations)
          .set({ deletedAt: new Date() })
          .where(eq(organizations.id, "org-a"));
      expect((await clientPost(request("org-a"))).status).toBe(403);
      expect(await db.select().from(clients)).toEqual([]);
      expect(await db.select().from(domainEvents)).toEqual([]);
    },
  );
  it("selects the explicit member tenant with no cookie and rejects a nonmember", async () => {
    mocks.cookie.mockResolvedValue(null);
    expect((await clientPost(request("org-b"))).status).toBe(201);
    expect((await clientPost(request("foreign"))).status).toBe(403);
    expect(await db.select().from(clients)).toMatchObject([{ organizationId: "org-b" }]);
  });
  it("binds native Server Action form state and leaves both organizations unchanged on conflict", async () => {
    const form = new FormData();
    form.set("_workspace", "org-a");
    form.set("name", "Wrong workspace");
    form.set("slug", "wrong");
    form.set("timezone", "UTC");
    form.set("currencyCode", "USD");
    mocks.cookie.mockResolvedValue("org-b");
    const response = await updateOrganizationSettingsAction({ status: "idle", message: "" }, form);
    expect(response).toMatchObject({ status: "error", message: expect.stringContaining("Reload") });
    expect(
      (await db.select().from(organizations).orderBy(asc(organizations.id))).map((org) => org.name),
    ).toEqual(["Org a", "Org b"]);
  });
  it("runs explicit trusted actor commands for A despite browser selection B, with fresh membership checks", async () => {
    mocks.cookie.mockRejectedValue(new Error("No request context"));
    await runWithWorkspaceActor({ userId: "actor", organizationId: "org-a" }, (actor) =>
      createClientForUser(actor.userId, input),
    );
    expect((await db.select().from(clients))[0].organizationId).toBe("org-a");
    expect(mocks.cookie).not.toHaveBeenCalled();
    await db
      .update(organizationMemberships)
      .set({ status: "suspended" })
      .where(eq(organizationMemberships.id, "membership-a"));
    await expect(
      runWithWorkspaceActor({ userId: "actor", organizationId: "org-a" }, (actor) =>
        createClientForUser(actor.userId, input),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await db.select().from(clients)).toHaveLength(1);
  });
  it("isolates simultaneous actor scopes for two organizations", async () => {
    mocks.cookie.mockRejectedValue(new Error("No request context"));
    await Promise.all(
      ["org-a", "org-b"].map((organizationId) =>
        runWithWorkspaceActor({ userId: "actor", organizationId }, async (actor) => {
          await Promise.resolve();
          return createClientForUser(actor.userId, input);
        }),
      ),
    );
    expect(
      (await db.select().from(clients).orderBy(asc(clients.organizationId))).map(
        (row) => row.organizationId,
      ),
    ).toEqual(["org-a", "org-b"]);
  });
  it("revalidates permissions during a long operation against the pinned tenant", async () => {
    await withWorkspaceRequest(async (_req: Request) => {
      void _req;
      expect((await getOrganizationSettingsContextForUser("actor"))?.organizationId).toBe("org-a");
      await db
        .update(organizationMemberships)
        .set({ status: "suspended" })
        .where(eq(organizationMemberships.id, "membership-a"));
      await expect(
        getOrganizationSettingsContextForUser("actor", { revalidate: true }),
      ).rejects.toMatchObject({ status: 403 });
    })(request("org-a"));
    expect(await db.select().from(clients)).toEqual([]);
  });
  it("rejects unavailable accounts before explicit actor commands", async () => {
    await db.update(user).set({ isSuspended: true }).where(eq(user.id, "actor"));
    await expect(
      runWithWorkspaceActor({ userId: "actor", organizationId: "org-a" }, (actor) =>
        createClientForUser(actor.userId, input),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await db.select().from(clients)).toEqual([]);
  });
});
