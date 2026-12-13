// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  dns: vi.fn(),
  request: vi.fn(),
  execute: vi.fn(),
  audit: vi.fn(),
  context: vi.fn(),
}));
vi.mock("node:dns/promises", () => ({ lookup: mocks.dns }));
vi.mock("node:https", () => ({ request: mocks.request }));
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
vi.mock("@/server/auth/session", () => ({
  getServerSession: async () => ({ user: { id: "actor" } }),
}));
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
import { createWebhookForUser, updateWebhookForUser } from "@/server/webhooks/data";
import { dispatchWebhookEvent } from "@/server/webhooks/dispatch";
import { replayWebhookDelivery } from "@/server/admin/webhook-deliveries";
import { POST } from "@/app/api/webhooks/route";
import { PATCH } from "@/app/api/webhooks/[webhookId]/route";
import { POST as testPost } from "@/app/api/webhooks/[webhookId]/test/route";
let url: string, status: number, redirect: string, rebindAfterFirst: boolean;
let writes: { table: string; data: Record<string, unknown> }[];
const params = { params: Promise.resolve({ webhookId: "hook-a" }) };
function request(body?: unknown) {
  return new NextRequest("http://localhost/api/webhooks", {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}
function execute(sql: string, values: unknown[]) {
  const insert = sql.match(/^insert into "(\w+)" \(([^)]+)\) values \(([^)]+)\)/);
  if (insert) {
    const columns = [...insert[2].matchAll(/"(\w+)"/g)].map((m) => m[1]);
    const data = Object.fromEntries(
      insert[3].split(", ").map((v, i) => {
        const match = v.match(/\$(\d+)/);
        return [columns[i], match ? values[Number(match[1]) - 1] : null];
      }),
    );
    writes.push({ table: insert[1], data });
    if (insert[1] === "outbound_webhooks")
      return {
        rows: [project(sql, { ...data, is_active: true, created_at: "2026-11-22 00:00:00" })],
      };
    return { rows: [] };
  }
  if (sql.startsWith('update "outbound_webhooks"')) {
    writes.push({ table: "webhook-update", data: {} });
    return { rows: [["Endpoint"]] };
  }
  expect(sql).toMatch(/^select /);
  if (sql.includes('from "outbound_webhook_deliveries"'))
    return {
      rows: [["delivery-a", "hook-a", "org-a", "task.created", { taskId: "task-a" }, "exhausted"]],
    };
  expect(sql).toContain('"outbound_webhooks"."organization_id" =');
  expect(values).toContain("org-a");
  return {
    rows: [
      project(sql, {
        id: "hook-a",
        name: "Endpoint",
        url,
        secret: "signing-secret",
        organization_id: "org-a",
      }),
    ],
  };
}
function project(sql: string, row: Record<string, unknown>) {
  const fields = sql.startsWith("select ")
    ? sql.slice(7, sql.indexOf(" from "))
    : sql.slice(sql.indexOf(" returning ") + 11);
  return fields.split(", ").map((field) => row[[...field.matchAll(/"(\w+)"/g)].at(-1)![1]] ?? null);
}
beforeEach(() => {
  vi.clearAllMocks();
  writes = [];
  url = "https://receiver.example/hooks";
  status = 200;
  redirect = "https://127.0.0.1/admin";
  rebindAfterFirst = false;
  mocks.context.mockResolvedValue({
    roleKey: "owner",
    canManageSettings: true,
    organizationId: "org-a",
  });
  mocks.audit.mockResolvedValue(undefined);
  mocks.execute.mockImplementation(execute);
  mocks.dns.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  mocks.request.mockImplementation((_options: unknown, callback: (res: unknown) => void) => {
    const req = Object.assign(new EventEmitter(), { end: vi.fn() });
    req.end.mockImplementation(() =>
      queueMicrotask(() => {
        if (rebindAfterFirst) mocks.dns.mockResolvedValue([{ address: "10.0.0.1", family: 4 }]);
        const res = Object.assign(new EventEmitter(), {
          statusCode: status,
          headers: { location: redirect },
          destroy: vi.fn(),
        });
        callback(res);
        res.emit("end");
      }),
    );
    return req;
  });
});
afterEach(() => vi.restoreAllMocks());
describe("write-time webhook destination enforcement", () => {
  it.each([
    { name: 42 },
    { name: " " },
    { name: "x".repeat(201) },
    { url: {} },
    { url: "not a URL" },
    { url: `https://receiver.example/${"x".repeat(2048)}` },
    { events: "task.created" },
    { events: [] },
    { events: [42] },
    { events: ["invoice.overdue"] },
    { events: ["task.created", "task.created"] },
    { events: Array(13).fill("task.created") },
    { secret: "attacker" },
    { organizationId: "foreign" },
    { createdByUserId: "foreign" },
  ])("rejects invalid mutation fields %# before DNS, SQL, delivery or audit", async (patch) => {
    const data = { name: "Endpoint", url, events: ["task.created"], ...patch };
    for (const response of [await POST(request(data)), await PATCH(request(patch), params)]) {
      expect(response.status).toBe(422);
      const body = await response.json();
      expect(body).toMatchObject({ code: "VALIDATION_FAILED" });
      expect(body.error).toEqual(expect.any(String));
    }
    await expect(createWebhookForUser("actor", data)).rejects.toMatchObject({ name: "ZodError" });
    await expect(updateWebhookForUser("actor", "hook-a", patch)).rejects.toMatchObject({
      name: "ZodError",
    });
    expect(writes).toEqual([]);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.dns).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it.each([{}, { isActive: "false" }, { isActive: 0 }, { isActive: null }])(
    "rejects empty/nonboolean patches %#",
    async (data) => {
      expect((await PATCH(request(data), params)).status).toBe(422);
      await expect(updateWebhookForUser("actor", "hook-a", data)).rejects.toMatchObject({
        name: "ZodError",
      });
      expect(mocks.execute).not.toHaveBeenCalled();
      expect(mocks.dns).not.toHaveBeenCalled();
      expect(mocks.audit).not.toHaveBeenCalled();
    },
  );
  it("keeps access denial ahead of invalid service fields", async () => {
    mocks.context.mockResolvedValue({
      roleKey: "member",
      canManageSettings: false,
      organizationId: "org-a",
    });
    await expect(createWebhookForUser("actor", { name: 42 })).rejects.toMatchObject({
      status: 403,
    });
    expect((await PATCH(request({ isActive: "false" }), params)).status).toBe(403);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.dns).not.toHaveBeenCalled();
  });
  it.each([
    "http://receiver.example/hooks",
    "https://127.0.0.1/hooks",
    "https://169.254.169.254/",
    "https://user:pass@receiver.example/hooks",
    "https://receiver.example:8443/hooks",
  ])("rejects create/update %s before mutation or audit", async (value) => {
    const response = await POST(
      request({ name: "Endpoint", url: value, events: ["task.created"] }),
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "UNSAFE_OUTBOUND_URL" });
    const updated = await PATCH(request({ url: value }), params);
    expect(updated.status).toBe(422);
    expect(writes).toEqual([]);
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("blocks an apparently public hostname that resolves privately on direct service calls", async () => {
    mocks.dns.mockResolvedValue([{ address: "192.168.0.1", family: 4 }]);
    await expect(
      createWebhookForUser("actor", { name: "Endpoint", url, events: ["task.created"] }),
    ).rejects.toMatchObject({ code: "UNSAFE_OUTBOUND_URL" });
    await expect(updateWebhookForUser("actor", "hook-a", { url })).rejects.toMatchObject({
      code: "UNSAFE_OUTBOUND_URL",
    });
    expect(writes).toEqual([]);
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("normalizes valid public destinations without delivering a request at save time", async () => {
    await createWebhookForUser("actor", {
      name: "Endpoint",
      url: "https://Receiver.Example.:443/hooks",
      events: ["task.created"],
    });
    expect(writes[0]).toMatchObject({
      table: "outbound_webhooks",
      data: { url: "https://receiver.example/hooks" },
    });
    expect(mocks.dns).toHaveBeenCalledOnce();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("checks authorization before resolving a supplied hostname", async () => {
    mocks.context.mockResolvedValue({
      roleKey: "member",
      canManageSettings: false,
      organizationId: "org-a",
    });
    expect((await POST(request({ name: "Endpoint", url, events: ["task.created"] }))).status).toBe(
      403,
    );
    expect(mocks.dns).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
describe("stored endpoint tests, dispatch, retries and replay", () => {
  it("revalidates legacy private URLs for tests and event dispatch before a socket", async () => {
    url = "https://127.0.0.1/admin";
    expect((await testPost(request(), params)).status).toBe(422);
    await dispatchWebhookEvent("org-a", "task.created", { taskId: "task-a" });
    expect(mocks.request).not.toHaveBeenCalled();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      table: "outbound_webhook_deliveries",
      data: {
        status: "permanent_fail",
        response_status: null,
        error: "Outbound destination blocked by network policy.",
      },
    });
  });
  it("records redirect rejection without following or retrying the signed POST", async () => {
    status = 307;
    await dispatchWebhookEvent("org-a", "task.created", { taskId: "task-a" });
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(writes[0]).toMatchObject({
      data: { status: "permanent_fail", response_status: 307, attempts: 1 },
    });
    expect(writes.some((w) => w.table === "webhook-update")).toBe(false);
  });
  it("revalidates DNS on retry and stops after a public host rebinds privately", async () => {
    status = 503;
    rebindAfterFirst = true;
    await dispatchWebhookEvent("org-a", "task.created", { taskId: "task-a" });
    expect(mocks.dns).toHaveBeenCalledTimes(2);
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(writes[0]).toMatchObject({ data: { status: "permanent_fail", attempts: 2 } });
  });
  it("sends replay through the guarded dispatcher rather than bypassing policy", async () => {
    url = "https://169.254.169.254/metadata";
    await replayWebhookDelivery("delivery-a", "platform-admin");
    expect(mocks.request).not.toHaveBeenCalled();
    expect(writes.find((w) => w.table === "outbound_webhook_deliveries")).toMatchObject({
      data: { replay_of_delivery_id: "delivery-a", status: "permanent_fail" },
    });
  });
  it("preserves public successful delivery and its completion timestamp", async () => {
    await dispatchWebhookEvent("org-a", "task.created", { taskId: "task-a" });
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(writes[0]).toMatchObject({ data: { status: "delivered", response_status: 200 } });
    expect(writes.some((w) => w.table === "webhook-update")).toBe(true);
  });
});
