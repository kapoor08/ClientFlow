// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  context: vi.fn(),
  session: vi.fn(),
  audit: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/server/security/outbound-http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/security/outbound-http")>()),
  resolvePublicHttpsUrl: async (value: string) => ({ url: new URL(value) }),
  safeOutboundRequest: (...args: unknown[]) => mocks.fetch(...args),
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
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("@/server/auth/api-key-auth", () => ({ validateApiKey: vi.fn() }));
vi.mock("@/server/security/ip-allowlist", () => ({
  assertIpAllowedForUser: vi.fn(),
  assertIpAllowedForOrg: vi.fn(),
  IpAllowlistError: class extends Error {},
}));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  PlanLimitError: class extends Error {},
}));
import {
  listWebhooksForUser,
  createWebhookForUser,
  revealWebhookSecretForUser,
  updateWebhookForUser,
  deleteWebhookForUser,
} from "@/server/webhooks/data";
import { GET, POST } from "@/app/api/webhooks/route";
import { PATCH, DELETE } from "@/app/api/webhooks/[webhookId]/route";
import * as secretRoute from "@/app/api/webhooks/[webhookId]/secret/route";
import { POST as testPost } from "@/app/api/webhooks/[webhookId]/test/route";
import { dispatchWebhookEvent } from "@/server/webhooks/dispatch";
type Row = Record<string, unknown>;
let hooks: Row[];
const ownSecret = "wh_SENTINEL_OWN_SIGNING_SECRET";
const foreignSecret = "wh_SENTINEL_FOREIGN_SIGNING_SECRET";
const input = { name: "Endpoint", url: "https://receiver.example/hooks", events: ["task.created"] };
function equal(sql: string, params: unknown[], field: string, required = true) {
  const match = sql.match(new RegExp(`"outbound_webhooks"\\."${field}" = \\$(\\d+)`));
  if (required) expect(match, field).not.toBeNull();
  return match ? params[Number(match[1]) - 1] : undefined;
}
function projected(sql: string, row: Row) {
  const columns = sql.startsWith("select ")
    ? sql.slice(7, sql.indexOf(" from "))
    : sql.slice(sql.indexOf(" returning ") + 11);
  return columns.split(", ").map((c) => row[[...c.matchAll(/"(\w+)"/g)].at(-1)![1]] ?? null);
}
function execute(sql: string, params: unknown[]) {
  if (sql.startsWith('insert into "outbound_webhook_deliveries"')) return { rows: [] };
  if (sql.startsWith('insert into "outbound_webhooks"')) {
    const insert = sql.match(/\(([^)]+)\) values \(([^)]+)\)/)!;
    const columns = [...insert[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
    const values = insert[2].split(", ").map((v) => {
      const match = v.match(/\$(\d+)/);
      return match ? params[Number(match[1]) - 1] : null;
    });
    const row = {
      ...Object.fromEntries(columns.map((c, i) => [c, values[i]])),
      is_active: true,
      created_at: "2026-11-22 00:00:00",
    };
    hooks.push(row);
    return { rows: [projected(sql, row)] };
  }
  if (
    sql.startsWith('update "outbound_webhooks"') ||
    sql.startsWith('delete from "outbound_webhooks"')
  ) {
    const id = equal(sql, params, "id");
    const deliveryUpdate = sql.includes('set "last_triggered_at"');
    const org = equal(sql, params, "organization_id", !deliveryUpdate);
    const row = hooks.find((r) => r.id === id && (deliveryUpdate || r.organization_id === org));
    if (!row) return { rows: [] };
    if (sql.startsWith("delete")) hooks = hooks.filter((r) => r !== row);
    else {
      for (const field of sql.slice(sql.indexOf(" set ") + 5, sql.indexOf(" where ")).split(", ")) {
        const match = field.match(/"(\w+)" = \$(\d+)/);
        if (match) row[match[1]] = params[Number(match[2]) - 1];
      }
    }
    return { rows: sql.includes(" returning ") ? [projected(sql, row)] : [] };
  }
  expect(sql).toMatch(/^select /);
  const org = equal(sql, params, "organization_id");
  const id = equal(sql, params, "id", false);
  return {
    rows: hooks
      .filter((r) => r.organization_id === org && (id === undefined || r.id === id))
      .map((row) => projected(sql, row)),
  };
}
const request = (body?: unknown) =>
  new NextRequest("http://localhost/api/webhooks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (webhookId = "hook-a") => ({ params: Promise.resolve({ webhookId }) });
beforeEach(() => {
  vi.clearAllMocks();
  hooks = [
    {
      id: "hook-a",
      organization_id: "org-a",
      secret: ownSecret,
      name: "Own Endpoint",
      url: input.url,
      events: input.events,
      is_active: true,
      created_at: "2026-11-22 00:00:00",
    },
    {
      id: "hook-b",
      organization_id: "org-b",
      secret: foreignSecret,
      name: "Private Endpoint",
      url: "https://foreign.example/hooks",
      events: input.events,
      is_active: true,
      created_at: "2026-11-22 00:00:00",
    },
  ];
  mocks.execute.mockImplementation(execute);
  mocks.context.mockImplementation(async (id: string) => ({
    organizationId: id === "actor-b" ? "org-b" : "org-a",
    roleKey: "owner",
    canManageSettings: true,
  }));
  mocks.session.mockResolvedValue({ user: { id: "actor-a" } });
  mocks.audit.mockResolvedValue(undefined);
  mocks.fetch.mockResolvedValue({ status: 200 });
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("webhook credential policy", () => {
  it.each(["owner", "admin"])(
    "returns metadata only to %s, including after creation",
    async (roleKey) => {
      mocks.context.mockResolvedValue({
        organizationId: "org-a",
        roleKey,
        canManageSettings: true,
      });
      const rows = await listWebhooksForUser("actor-a");
      expect(rows).toHaveLength(1);
      expect(rows[0]).not.toHaveProperty("secret");
      expect(mocks.execute.mock.calls[0][0]).not.toContain('"secret"');
      const response = await GET();
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const metadata = await response.json();
      expect(metadata.webhooks[0]).not.toHaveProperty("secret");
      expect(JSON.stringify(metadata)).not.toMatch(/SENTINEL|org-b|Private Endpoint/);
      const created = await POST(request(input));
      expect(created.status).toBe(201);
      expect(created.headers.get("Cache-Control")).toBe("private, no-store");
      const body = await created.json();
      expect(body).toHaveProperty("id");
      expect(body).not.toHaveProperty("secret");
      const row = hooks.find((r) => r.id === body.id)!;
      expect(row.secret).toMatch(/^wh_[a-f0-9]{64}$/);
      expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain(String(row.secret));
      expect(
        mocks.execute.mock.calls.find(([q]) => q.startsWith("insert"))![0].split(" returning ")[1],
      ).not.toContain('"secret"');
    },
  );
  it.each(["manager", "member", "client", "unknown", null])(
    "denies %s before list/reveal/create/update/delete/test entity SQL, even with overrides",
    async (roleKey) => {
      mocks.context.mockResolvedValue({
        organizationId: "org-a",
        roleKey,
        canManageSettings: true,
        memberPermissionOverrides: { webhooks: { visible: true, canEdit: true } },
      });
      await expect(listWebhooksForUser("actor-a")).rejects.toMatchObject({ status: 403 });
      await expect(revealWebhookSecretForUser("actor-a", "hook-a")).rejects.toMatchObject({
        status: 403,
      });
      await expect(createWebhookForUser("actor-a", input)).rejects.toMatchObject({ status: 403 });
      await expect(
        updateWebhookForUser("actor-a", "hook-a", { name: "Changed" }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(deleteWebhookForUser("actor-a", "hook-a")).rejects.toMatchObject({
        status: 403,
      });
      for (const response of [
        await GET(),
        await POST(request(input)),
        await secretRoute.POST(request(), params()),
        await PATCH(request({ isActive: false }), params()),
        await DELETE(request(), params()),
        await testPost(request(), params()),
      ])
        expect(response.status).toBe(403);
      expect(mocks.execute).not.toHaveBeenCalled();
      expect(mocks.audit).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    },
  );
  it.each([
    null,
    { organizationId: "org-a", roleKey: "admin", canManageSettings: false },
    { organizationId: "org-a", roleKey: "owner", canManageSettings: "true" },
  ])("fails closed for missing or malformed authority %#", async (context) => {
    mocks.context.mockResolvedValue(context);
    expect((await GET()).status).toBe(403);
    expect((await secretRoute.POST(request(), params())).status).toBe(403);
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("requires session authentication on list/create/reveal and ignores body credentials", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(request(input))).status).toBe(401);
    const response = await secretRoute.POST(
      request({ userId: "actor-a", organizationId: "org-a", roleKey: "owner" }),
      params(),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.context).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("reveals only through explicit POST, with safe awaited audit and no-store response", async () => {
    expect(secretRoute).not.toHaveProperty("GET");
    const response = await secretRoute.POST(
      request({ organizationId: "org-b", userId: "actor-b" }),
      params(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ secret: ownSecret });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.audit).toHaveBeenCalledExactlyOnceWith({
      organizationId: "org-a",
      actorUserId: "actor-a",
      action: "webhook.secret_revealed",
      entityType: "webhook",
      entityId: "hook-a",
    });
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain(ownSecret);
  });
  it.each(["hook-b", "missing"])(
    "rejects %s identically without secret, audit or outbound request",
    async (id) => {
      const before = structuredClone(hooks);
      const response = await secretRoute.POST(request(), params(id));
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: "Webhook is unavailable in this workspace.",
        code: "WEBHOOK_NOT_FOUND",
      });
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(hooks).toEqual(before);
      expect(mocks.audit).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    },
  );
  it("uses the selected tenant in the other direction too", async () => {
    mocks.session.mockResolvedValue({ user: { id: "actor-b" } });
    expect((await secretRoute.POST(request(), params())).status).toBe(404);
    const response = await secretRoute.POST(request(), params("hook-b"));
    expect(await response.json()).toEqual({ secret: foreignSecret });
  });
  it("does not return a secret before its audit finishes", async () => {
    let complete!: () => void;
    mocks.audit.mockReturnValue(
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
    );
    let settled = false;
    const result = revealWebhookSecretForUser("actor-a", "hook-a").then((value) => {
      settled = true;
      return value;
    });
    await vi.waitFor(() => expect(mocks.audit).toHaveBeenCalled());
    expect(settled).toBe(false);
    complete();
    expect(await result).toEqual({ secret: ownSecret });
  });
  it.each(["audit", "query"])(
    "withholds the credential and sanitizes %s failure diagnostics",
    async (stage) => {
      const logs = vi.spyOn(console, "error").mockImplementation(() => {});
      if (stage === "audit") mocks.audit.mockRejectedValue(new Error(ownSecret));
      else mocks.execute.mockRejectedValue(new Error(ownSecret));
      const response = await secretRoute.POST(request(), params());
      expect(response.status).toBe(500);
      expect(await response.text()).not.toContain(ownSecret);
      expect(JSON.stringify(logs.mock.calls)).not.toContain(ownSecret);
    },
  );
  it("sanitizes create database errors containing inserted secrets", async () => {
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.execute.mockRejectedValue(new Error(ownSecret));
    const response = await POST(request(input));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain(ownSecret);
    expect(JSON.stringify(logs.mock.calls)).not.toContain(ownSecret);
  });
  it("does not allow generic updates to replace the signing key, tenant or creator", async () => {
    const data = Object.assign(
      { name: "Renamed" },
      { secret: "attacker", organizationId: "org-b", createdByUserId: "attacker" },
    );
    const before = structuredClone(hooks);
    await expect(updateWebhookForUser("actor-a", "hook-a", data)).rejects.toMatchObject({
      name: "ZodError",
    });
    expect((await PATCH(request(data), params())).status).toBe(422);
    expect(hooks).toEqual(before);
    expect(hooks[0]).toMatchObject({
      secret: ownSecret,
      organization_id: "org-a",
    });
    expect(JSON.stringify(mocks.execute.mock.calls)).not.toContain("attacker");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it.each(["hook-b", "missing"])("keeps update/delete/test scoped for %s", async (id) => {
    const before = structuredClone(hooks);
    expect((await PATCH(request({ isActive: false }), params(id))).status).toBe(404);
    expect((await DELETE(request(), params(id))).status).toBe(404);
    expect((await testPost(request(), params(id))).status).toBe(404);
    expect(hooks).toEqual(before);
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("keeps signing credentials server-side for legitimate test and event delivery", async () => {
    const response = await testPost(request(), params());
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain(ownSecret);
    await dispatchWebhookEvent("org-a", "task.created", { taskId: "task-a" });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    for (const [url, options] of mocks.fetch.mock.calls) {
      expect(url).toBe(input.url);
      expect(options.headers["X-ClientFlow-Signature"]).toBe(
        `sha256=${createHmac("sha256", ownSecret).update(options.body).digest("hex")}`,
      );
      expect(options.body).not.toContain(ownSecret);
    }
  });
});
