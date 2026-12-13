// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  rate: vi.fn(),
  usage: vi.fn(),
  session: vi.fn(),
  cookie: vi.fn(),
  headers: vi.fn(),
  wrapper: vi.fn(),
  mutation: vi.fn(),
  orgContext: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.execute,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/auth/active-org", () => ({ getActiveOrgIdFromCookie: mocks.cookie }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/server/rate-limit", () => ({
  apiKeyRatelimit: { limit: mocks.rate },
  incrementApiKeyMonthlyUsage: mocks.usage,
}));
vi.mock("@/server/api/v1-mutations", () => ({
  createClientV1: mocks.mutation,
  createProjectV1: mocks.mutation,
  createTaskV1: mocks.mutation,
}));
vi.mock("@/server/api/v1-with-idempotency", () => ({ withIdempotency: mocks.wrapper }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.orgContext,
}));
import { requireV1Auth } from "@/server/api/v1";
import { requireSessionOrApiKeyAuth, apiErrorResponse } from "@/server/api/helpers";
import { validateApiKey } from "@/server/auth/api-key-auth";
import { evaluateSubscriptionAccess } from "@/server/subscription/access";
import { getSubscriptionContextForUser } from "@/server/subscription/context";
import { isIpAllowed } from "@/server/security/ip-allowlist";
import { RateLimitUnavailableError } from "@/server/rate-limit-resilience";
import { GET as clientsGet, POST as clientsPost } from "@/app/api/v1/clients/route";
import { GET as projectsGet, POST as projectsPost } from "@/app/api/v1/projects/route";
import { GET as tasksGet, POST as tasksPost } from "@/app/api/v1/tasks/route";
import { GET as invoicesGet } from "@/app/api/v1/invoices/route";
const routes = [
  { name: "clients GET", path: "clients", method: "GET", run: clientsGet },
  { name: "projects GET", path: "projects", method: "GET", run: projectsGet },
  { name: "tasks GET", path: "tasks", method: "GET", run: tasksGet },
  { name: "invoices GET", path: "invoices", method: "GET", run: invoicesGet },
  { name: "clients POST", path: "clients", method: "POST", run: clientsPost },
  { name: "projects POST", path: "projects", method: "POST", run: projectsPost },
  { name: "tasks POST", path: "tasks", method: "POST", run: tasksPost },
];
type Row = Record<string, unknown>;
let orgs: Row[], keys: Row[], subscriptions: Row[], allowlist: string[] | null;
let used: string[], resources: string[], brokenStage: string | null;
const rawA = "cf_TEST_RAW_SECRET_A",
  rawB = "cf_TEST_RAW_SECRET_B";
const now = new Date("2026-11-23T12:00:00.000Z");
function equal(sql: string, params: unknown[], table: string, column: string) {
  const match = sql.match(new RegExp(`"${table}"\\."${column}" = \\$(\\d+)`));
  expect(match, `${table}.${column}`).not.toBeNull();
  return params[Number(match![1]) - 1];
}
function project(sql: string, row: Row) {
  const fields = sql.slice(7, sql.indexOf(" from ")).split(", ");
  return fields.map((field) => {
    const key = [...field.matchAll(/"(\w+)"/g)].at(-1)![1];
    const value = row[key] ?? null;
    return value instanceof Date ? value.toISOString().replace("Z", "") : value;
  });
}
function execute(sql: string, params: unknown[]) {
  if (sql.startsWith('update "api_keys"')) {
    if (brokenStage === "telemetry") throw new Error("Telemetry unavailable");
    expect(sql).toContain('"api_keys"."revoked_at" is null');
    expect(sql).toContain('"api_keys"."expires_at" >');
    const id = equal(sql, params, "api_keys", "id");
    equal(sql, params, "api_keys", "organization_id");
    used.push(String(id));
    return { rows: [] };
  }
  expect(sql).toMatch(/^select /);
  const table = sql.match(/from "(\w+)"/)![1];
  if (brokenStage === table) throw new Error("Database unavailable");
  if (table === "api_keys") {
    expect(sql).toContain('"api_keys"."revoked_at" is null');
    const hash = equal(sql, params, table, "key_hash");
    return {
      rows: keys
        .filter(
          (k) => createHash("sha256").update(String(k.raw)).digest("hex") === hash && !k.revoked_at,
        )
        .map((k) => project(sql, k)),
    };
  }
  if (table === "organizations") {
    const id = equal(sql, params, table, "id");
    return { rows: orgs.filter((o) => o.id === id).map((o) => project(sql, o)) };
  }
  if (table === "organization_settings") {
    const id = equal(sql, params, table, "organization_id");
    return { rows: [[id === "org-a" ? allowlist : ["198.51.100.0/24"]]] };
  }
  if (table === "organization_current_subscriptions") {
    expect(sql).toContain(
      '"organization_current_subscriptions"."organization_id" = "subscriptions"."organization_id"',
    );
    const org = equal(sql, params, table, "organization_id");
    return {
      rows: subscriptions
        .filter((s) => s.organization_id === org && s.linked_organization === org && s.plan_exists)
        .map((s) => project(sql, s)),
    };
  }
  if (table === "organization_memberships") return { rows: [] };
  resources.push(table);
  expect(equal(sql, params, table, "organization_id")).toBe("org-a");
  return { rows: [] };
}
function req(route = routes[0], key: string | null = rawA, ip: string | null = "203.0.113.5") {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    cookie: "active-org=org-b; session=fake",
    "idempotency-key": "replay-key",
  };
  if (key !== null) headers["x-api-key"] = key;
  if (ip !== null) headers["x-real-ip"] = ip;
  return new NextRequest(`http://localhost/api/v1/${route.path}`, {
    method: route.method,
    headers,
    ...(route.method === "POST"
      ? {
          body: JSON.stringify({
            name: "Resource",
            title: "Task",
            clientId: "client-a",
            projectId: "project-a",
            organizationId: "org-b",
          }),
        }
      : {}),
  });
}
function noAcceptedEffects() {
  expect(used).toEqual([]);
  expect(resources).toEqual([]);
  expect(mocks.usage).not.toHaveBeenCalled();
  expect(mocks.wrapper).not.toHaveBeenCalled();
  expect(mocks.mutation).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  orgs = [
    { id: "org-a", is_active: true, status: "active", deleted_at: null },
    { id: "org-b", is_active: true, status: "active", deleted_at: null },
  ];
  keys = [
    { id: "key-a", raw: rawA, organization_id: "org-a", expires_at: null, revoked_at: null },
    { id: "key-b", raw: rawB, organization_id: "org-b", expires_at: null, revoked_at: null },
  ];
  subscriptions = ["org-a", "org-b"].map((org) => ({
    organization_id: org,
    linked_organization: org,
    plan_exists: true,
    status: "active",
    trial_ends_at: null,
    code: "professional",
  }));
  allowlist = ["203.0.113.0/24"];
  used = [];
  resources = [];
  brokenStage = null;
  mocks.execute.mockImplementation(execute);
  mocks.rate.mockResolvedValue({
    success: true,
    limit: 1000,
    remaining: 999,
    reset: now.getTime() + 60_000,
  });
  mocks.usage.mockResolvedValue(undefined);
  mocks.session.mockResolvedValue({ user: { id: "browser-user" } });
  mocks.cookie.mockResolvedValue("org-b");
  mocks.headers.mockImplementation(() => {
    throw new Error("API-key policy must use request headers");
  });
  mocks.wrapper.mockResolvedValue(NextResponse.json({ replayed: true }, { status: 201 }));
  mocks.mutation.mockResolvedValue({ id: "created" });
  mocks.orgContext.mockResolvedValue({ organizationId: "org-a", roleKey: "owner" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
describe.each(routes)("CF-021 $name authorization boundary", (route) => {
  it.each(["revoked", "expired", "invalid", "missing", "exact-expiry"])(
    "rejects %s credentials before organization/resource work",
    async (state) => {
      if (state === "revoked") keys[0].revoked_at = now;
      if (state === "expired") keys[0].expires_at = new Date(now.getTime() - 1);
      if (state === "exact-expiry") keys[0].expires_at = now;
      const response = await route.run(
        req(route, state === "missing" ? null : state === "invalid" ? "incorrect" : rawA),
      );
      expect(response.status).toBe(401);
      noAcceptedEffects();
      expect(mocks.rate).not.toHaveBeenCalled();
      expect(mocks.execute.mock.calls.some(([q]) => q.includes('from "organizations"'))).toBe(
        false,
      );
      expect(mocks.session).not.toHaveBeenCalled();
    },
  );
  it.each(["missing", "inactive-flag", "suspended", "deleted", "unknown-status"])(
    "rejects %s organization despite a valid key",
    async (state) => {
      if (state === "missing") orgs = orgs.slice(1);
      if (state === "inactive-flag") orgs[0].is_active = false;
      if (state === "suspended") orgs[0].status = "suspended";
      if (state === "deleted") orgs[0].deleted_at = now;
      if (state === "unknown-status") orgs[0].status = "unknown";
      const response = await route.run(req(route));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "ORGANIZATION_ACCESS_DENIED" });
      noAcceptedEffects();
      expect(mocks.rate).not.toHaveBeenCalled();
    },
  );
  it.each(["wrong-ip", "missing-ip", "malformed-ip"])(
    "rejects %s using the key's organization policy",
    async (state) => {
      const ip =
        state === "missing-ip"
          ? null
          : state === "malformed-ip"
            ? "203.0.113.5junk"
            : "198.51.100.5";
      expect((await route.run(req(route, rawA, ip))).status).toBe(403);
      noAcceptedEffects();
      expect(mocks.rate).not.toHaveBeenCalled();
      expect(mocks.cookie).not.toHaveBeenCalled();
    },
  );
  it.each([
    "past_due",
    "unpaid",
    "canceled",
    "incomplete",
    "incomplete_expired",
    "paused",
    "unknown",
    "missing",
    "foreign-subscription",
    "missing-plan",
    "expired-free-trial",
  ])("denies %s subscriptions before any read/write/replay", async (status) => {
    if (status === "missing") subscriptions = subscriptions.slice(1);
    else if (status === "foreign-subscription") subscriptions[0].linked_organization = "org-b";
    else if (status === "missing-plan") subscriptions[0].plan_exists = false;
    else if (status === "expired-free-trial")
      Object.assign(subscriptions[0], {
        status: "trialing",
        code: "free",
        trial_ends_at: new Date(now.getTime() - 1),
      });
    else subscriptions[0].status = status;
    const response = await route.run(req(route));
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ code: "SUBSCRIPTION_ACCESS_REQUIRED" });
    noAcceptedEffects();
    expect(mocks.rate).not.toHaveBeenCalled();
  });
  it("admits an eligible key, with no session/cookie fallback and no raw key in database/rate/accounting parameters", async () => {
    const response = await route.run(req(route));
    expect(response.status).toBe(route.method === "POST" ? 201 : 200);
    await Promise.resolve();
    expect(mocks.rate).toHaveBeenCalledExactlyOnceWith("key-a");
    expect(mocks.usage).toHaveBeenCalledExactlyOnceWith("key-a");
    expect(used).toEqual(["key-a"]);
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.cookie).not.toHaveBeenCalled();
    expect(mocks.headers).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.execute.mock.calls)).not.toContain(rawA);
    if (route.method === "POST")
      expect(mocks.wrapper).toHaveBeenCalledWith(
        expect.any(Request),
        "org-a",
        expect.any(String),
        expect.any(Function),
        { method: "POST", apiVersion: "v1", path: `/api/v1/${route.name.split(" ")[0]}` },
      );
  });
});
describe("shared request and billing policy", () => {
  it("applies the same organization/IP/subscription decisions to the alternate API-key entry point", async () => {
    expect(await requireSessionOrApiKeyAuth(req())).toEqual({
      type: "apiKey",
      organizationId: "org-a",
    });
    orgs[0].status = "suspended";
    await expect(requireSessionOrApiKeyAuth(req())).rejects.toMatchObject({ status: 403 });
    orgs[0].status = "active";
    subscriptions[0].status = "past_due";
    await expect(requireSessionOrApiKeyAuth(req())).rejects.toMatchObject({ status: 402 });
    subscriptions[0].status = "active";
    await expect(
      requireSessionOrApiKeyAuth(req(routes[0], rawA, "198.51.100.5")),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("refuses empty/invalid explicit key headers even with a valid browser session", async () => {
    for (const value of ["", "invalid"])
      await expect(requireSessionOrApiKeyAuth(req(routes[0], value))).rejects.toMatchObject({
        status: 401,
      });
    expect(mocks.session).not.toHaveBeenCalled();
    noAcceptedEffects();
  });
  it("preserves the alternate guard's session branch only when no key header was supplied", async () => {
    expect(await requireSessionOrApiKeyAuth(req(routes[0], null))).toEqual({
      type: "session",
      userId: "browser-user",
    });
    expect(mocks.session).toHaveBeenCalledOnce();
    expect(mocks.rate).not.toHaveBeenCalled();
    expect(used).toEqual([]);
  });
  it("uses the second key's tenant and IP policy despite conflicting cookies/body fields", async () => {
    expect(await requireV1Auth(req(routes[0], rawB, "198.51.100.5"))).toEqual({
      organizationId: "org-b",
      keyId: "key-b",
    });
    await expect(requireV1Auth(req(routes[0], rawB, "203.0.113.5"))).rejects.toMatchObject({
      statusCode: 403,
    });
  });
  it.each([{ entries: null }, { entries: [] }])(
    "permits requests without IP headers when the organization has no allowlist %j",
    async ({ entries }) => {
      allowlist = entries as string[] | null;
      expect(await requireV1Auth(req(routes[0], rawA, null))).toMatchObject({
        organizationId: "org-a",
      });
    },
  );
  it("keeps limits and infrastructure failures fail-closed without accepted usage", async () => {
    mocks.rate.mockResolvedValue({
      success: false,
      limit: 1000,
      remaining: 0,
      reset: now.getTime() + 60_000,
    });
    expect((await clientsGet(req())).status).toBe(429);
    noAcceptedEffects();
    mocks.rate.mockRejectedValue(new RateLimitUnavailableError());
    const response = await clientsGet(req());
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
    noAcceptedEffects();
  });
  it.each([
    "api_keys",
    "organizations",
    "organization_settings",
    "organization_current_subscriptions",
  ])("fails closed on %s database errors", async (stage) => {
    brokenStage = stage;
    expect((await clientsGet(req())).status).toBe(500);
    noAcceptedEffects();
  });
  it("keeps post-admission telemetry best-effort", async () => {
    brokenStage = "telemetry";
    mocks.usage.mockRejectedValue(new Error("Counter unavailable"));
    expect((await clientsGet(req())).status).toBe(200);
  });
  it("does not record usage during raw credential validation", async () => {
    expect(await validateApiKey(rawA)).toEqual({ organizationId: "org-a", keyId: "key-a" });
    expect(used).toEqual([]);
    expect(mocks.usage).not.toHaveBeenCalled();
    expect(await validateApiKey("x".repeat(1025))).toBeNull();
  });
  it("applies fresh database status on each request", async () => {
    await requireV1Auth(req());
    orgs[0].is_active = false;
    await expect(requireV1Auth(req())).rejects.toMatchObject({ status: 403 });
    expect(mocks.rate).toHaveBeenCalledOnce();
  });
  it.each([
    { planCode: "free", status: "active", trialEndsAt: null, allowed: true },
    {
      planCode: "free",
      status: "trialing",
      trialEndsAt: new Date(now.getTime() + 86_400_000),
      allowed: true,
    },
    { planCode: "free", status: "trialing", trialEndsAt: now, allowed: false },
    { planCode: "free", status: "trialing", trialEndsAt: null, allowed: false },
    { planCode: "free", status: "trialing", trialEndsAt: new Date("invalid"), allowed: false },
    {
      planCode: "professional",
      status: "trialing",
      trialEndsAt: new Date(now.getTime() - 1),
      allowed: true,
    },
    { planCode: "professional", status: "trialing", trialEndsAt: null, allowed: true },
    { planCode: "professional", status: "past_due", trialEndsAt: null, allowed: false },
  ])(
    "shares browser/machine subscription semantics %#",
    async ({ planCode, status, trialEndsAt, allowed }) => {
      expect(evaluateSubscriptionAccess({ planCode, status, trialEndsAt }, now).hasAccess).toBe(
        allowed,
      );
      if (trialEndsAt && !Number.isFinite(trialEndsAt.getTime())) return;
      Object.assign(subscriptions[0], { code: planCode, status, trial_ends_at: trialEndsAt });
      expect((await getSubscriptionContextForUser("browser-user"))?.hasAccess).toBe(allowed);
      const response = await clientsGet(req());
      expect(response.status).toBe(allowed ? 200 : 402);
    },
  );
  it.each(["203.0.113.5junk", "203.0.113.5e0", "203.0.113.-1", "0203.0.113.5"])(
    "rejects malformed IP %s rather than partially parsing it",
    (ip) => expect(isIpAllowed(ip, ["203.0.113.0/24"])).toBe(false),
  );
  it.each(["203.0.113.0/24junk", "203.0.113.0/2e1", "203.0.113.0/", "203.0.113.0/33"])(
    "does not grant malformed CIDR %s",
    (cidr) => expect(isIpAllowed("203.0.113.5", [cidr])).toBe(false),
  );
  it("retains exact/CIDR/mapped IPv4 matching", () => {
    expect(isIpAllowed("::FFFF:203.0.113.5", ["203.0.113.0/24"])).toBe(true);
    expect(isIpAllowed("203.0.113.5", ["203.0.113.5/32"])).toBe(true);
    expect(isIpAllowed("198.51.100.5", ["0.0.0.0/0"])).toBe(true);
  });
  it("maps policy failures without exposing subscription/key/tenant details", async () => {
    subscriptions[0].status = "past_due";
    const response = await clientsGet(req());
    const body = await response.text();
    expect(body).not.toContain(rawA);
    expect(body).not.toContain("past_due");
    expect(body).not.toContain("org-a");
    const denied = await requireV1Auth(req()).catch(apiErrorResponse);
    expect(denied).toBeInstanceOf(Response);
  });
});
