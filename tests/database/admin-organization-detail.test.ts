import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import {
  organizations,
  organizationSettings,
  organizationMemberships,
  roles,
  clients,
  projects,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  auditLogs,
} from "@/db/schema";
import { getAdminOrgDetail } from "@/server/admin/organizations";
const prefix = `po017-${randomUUID()}`;
const id = (key: string) => `${prefix}-${key}`;
const secret = "po017-synthetic-sso-secret-must-stay-server-side";
const logoSecret = "po017-synthetic-signed-logo-token";
const at = new Date("2020-01-02T12:00:00Z");
beforeAll(async () => {
  await db.insert(organizations).values(
    ["a", "b"].map((key) => ({
      id: id(key),
      name: `Workspace ${key}`,
      slug: id(key),
      timezone: "Asia/Kolkata",
      currencyCode: "USD",
      createdAt: at,
      gstin: "27ABCDE1234F1Z5",
    })),
  );
  await db.insert(organizationSettings).values({
    id: id("settings"),
    organizationId: id("a"),
    requireEmailVerification: true,
    sessionTimeoutHours: 12,
    ipAllowlist: ["203.0.113.1"],
    brandColor: "#123456",
    logoUrl: `https://assets.example.invalid/logo?token=${logoSecret}`,
    onboardingCompletedAt: at,
    ssoConfig: { clientSecret: secret, nested: { token: secret } },
  });
  await db
    .insert(user)
    .values({ id: id("user"), name: "Fixture member", email: `${prefix}@example.invalid` });
  await db
    .insert(roles)
    .values({ id: id("role"), scope: "organization", key: id("role"), name: "Fixture role" });
  await db.insert(organizationMemberships).values({
    id: id("member"),
    organizationId: id("a"),
    userId: id("user"),
    roleId: id("role"),
    status: "active",
    joinedAt: at,
  });
  await db.insert(clients).values(
    ["a", "b", "deleted"].map((key) => ({
      id: id(`client-${key}`),
      organizationId: id(key === "b" ? "b" : "a"),
      name: `Client ${key}`,
      status: "active",
      createdAt: at,
      deletedAt: key === "deleted" ? at : null,
    })),
  );
  await db.insert(projects).values(
    ["a", "b", "deleted"].map((key) => ({
      id: id(`project-${key}`),
      organizationId: id(key === "b" ? "b" : "a"),
      clientId: id(`client-${key}`),
      name: `Project ${key}`,
      status: "in_progress",
      createdAt: at,
      deletedAt: key === "deleted" ? at : null,
    })),
  );
  await db
    .insert(plans)
    .values({ id: id("plan"), code: id("plan"), name: "Fixture plan", monthlyPriceCents: 2900 });
  await db.insert(subscriptions).values({
    id: id("sub"),
    organizationId: id("a"),
    planId: id("plan"),
    status: "active",
    billingCycle: "monthly",
    stripeCustomerId: "cus_fixture",
    stripeSubscriptionId: "sub_fixture",
  });
  await db
    .insert(organizationCurrentSubscriptions)
    .values({ id: id("pointer"), organizationId: id("a"), subscriptionId: id("sub") });
});
afterAll(async () => {
  await db.delete(projects).where(inArray(projects.organizationId, [id("a"), id("b")]));
  await db.delete(clients).where(inArray(clients.organizationId, [id("a"), id("b")]));
  await db
    .delete(organizationCurrentSubscriptions)
    .where(eq(organizationCurrentSubscriptions.organizationId, id("a")));
  await db.delete(subscriptions).where(eq(subscriptions.organizationId, id("a")));
  await db
    .delete(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, id("a")));
  await db.delete(organizationSettings).where(eq(organizationSettings.organizationId, id("a")));
  await db.delete(auditLogs).where(inArray(auditLogs.organizationId, [id("a"), id("b")]));
  await db.delete(organizations).where(inArray(organizations.id, [id("a"), id("b")]));
  await db.delete(plans).where(eq(plans.id, id("plan")));
  await db.delete(user).where(eq(user.id, id("user")));
  await db.delete(roles).where(eq(roles.id, id("role")));
});
async function allTabs(orgId: string) {
  const overview = await getAdminOrgDetail(orgId);
  if (!overview) return null;
  const tabs = await Promise.all(
    ["settings", "subscription", "members", "projects", "clients"].map((tab) =>
      getAdminOrgDetail(orgId, { tab }),
    ),
  );
  return {
    ...overview,
    settings: tabs[0]!.settings,
    subscription: tabs[1]!.subscription,
    members: tabs[2]!.members,
    projects: tabs[3]!.projects,
    clients: tabs[4]!.clients,
  };
}
describe("admin organization browser contract", () => {
  it("returns only reviewed fields at every level", async () => {
    const detail = await allTabs(id("a"));
    expect(detail).not.toBeNull();
    const keys = (value: object) => Object.keys(value).sort();
    expect(keys(detail!)).toEqual([
      "clients",
      "collection",
      "members",
      "org",
      "projects",
      "settings",
      "subscription",
      "tab",
    ]);
    expect(keys(detail!.org)).toEqual([
      "createdAt",
      "currencyCode",
      "id",
      "isActive",
      "name",
      "slug",
      "status",
      "suspendedReason",
      "timezone",
    ]);
    expect(keys(detail!.settings!)).toEqual([
      "brandColor",
      "hasLogo",
      "ipAllowlist",
      "onboardingCompletedAt",
      "requireEmailVerification",
      "sessionTimeoutHours",
    ]);
    expect(keys(detail!.members[0])).toEqual([
      "id",
      "joinedAt",
      "roleKey",
      "roleName",
      "status",
      "userEmail",
      "userName",
    ]);
    for (const item of [detail!.projects[0], detail!.clients[0]])
      expect(keys(item)).toEqual(["createdAt", "id", "name", "status"]);
    expect(keys(detail!.subscription!)).toEqual([
      "billingCycle",
      "currentPeriodEnd",
      "planName",
      "status",
      "stripeCustomerId",
      "stripeSubscriptionId",
    ]);
  });
  it("does not serialize secrets, SSO configuration, logo URLs or unrelated settings", async () => {
    const payload = JSON.stringify(await allTabs(id("a")));
    for (const value of [
      secret,
      logoSecret,
      "clientSecret",
      "ssoConfig",
      "rolePermissionsConfig",
      "logoUrl",
      "gstin",
    ])
      expect(payload).not.toContain(value);
    const [saved] = await db
      .select()
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, id("a")));
    expect(saved.ssoConfig).toEqual({ clientSecret: secret, nested: { token: secret } });
  });
  it("retains display values, date types, identifiers and tenant-scoped lists", async () => {
    const detail = (await allTabs(id("a")))!;
    expect(detail.settings).toMatchObject({
      requireEmailVerification: true,
      sessionTimeoutHours: 12,
      ipAllowlist: ["203.0.113.1"],
      brandColor: "#123456",
      onboardingCompletedAt: at,
    });
    expect(detail.org.createdAt).toEqual(at);
    expect(detail.members).toHaveLength(1);
    expect(detail.members[0].userName).toBe("Fixture member");
    expect(detail.projects.map((row) => row.id)).toEqual([id("project-a")]);
    expect(detail.clients.map((row) => row.id)).toEqual([id("client-a")]);
    expect(detail.subscription).toMatchObject({
      planName: "Fixture plan",
      stripeCustomerId: "cus_fixture",
      stripeSubscriptionId: "sub_fixture",
    });
  });
  it.each([null, "", "https://assets.example.invalid/logo?token=synthetic"])(
    "exposes only logo presence for %s",
    async (logoUrl) => {
      await db
        .update(organizationSettings)
        .set({ logoUrl })
        .where(eq(organizationSettings.organizationId, id("a")));
      expect((await allTabs(id("a")))!.settings!.hasLogo).toBe(Boolean(logoUrl));
    },
  );
  it("preserves absent settings/subscription and empty member lists", async () => {
    const detail = (await allTabs(id("b")))!;
    expect(detail.settings).toBeNull();
    expect(detail.subscription).toBeNull();
    expect(detail.members).toEqual([]);
    expect(detail.clients.map((row) => row.id)).toEqual([id("client-b")]);
  });
  it("returns null for an unknown organization", async () =>
    expect(await allTabs(id("missing"))).toBeNull());
  it("does not include a newly added operational settings column", async () => {
    // Only the guarded disposable database: simulate a future schema addition.
    await db.execute(sql`ALTER TABLE organization_settings ADD COLUMN po017_private_future text`);
    try {
      await db.execute(
        sql`UPDATE organization_settings SET po017_private_future=${secret} WHERE organization_id=${id("a")}`,
      );
      expect(JSON.stringify(await allTabs(id("a")))).not.toContain(secret);
      expect((await allTabs(id("a")))!.settings).not.toHaveProperty("po017_private_future");
    } finally {
      await db.execute(sql`ALTER TABLE organization_settings DROP COLUMN po017_private_future`);
    }
  });
});
