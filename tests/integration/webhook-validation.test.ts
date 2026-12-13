import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
const mocks = vi.hoisted(() => ({ dns: vi.fn(), request: vi.fn(), audit: vi.fn(), role: "owner" }));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.dns }));
vi.mock("node:https", () => ({ request: mocks.request }));
vi.mock("@/server/auth/session", () => ({
  getServerSession: async () => ({ user: { id: "actor" } }),
}));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({
    organizationId: "own-org",
    roleKey: mocks.role,
    canManageSettings: true,
  }),
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
import { db, setup, reset, cleanup } from "./transaction-harness";
import { organizations, outboundWebhooks } from "@/db/schemas/access";
import { user } from "@/db/auth-schema";
import { createWebhookForUser, updateWebhookForUser } from "@/server/webhooks/data";
import { POST } from "@/app/api/webhooks/route";
import { PATCH } from "@/app/api/webhooks/[webhookId]/route";
import { WEBHOOK_EVENTS } from "@/schemas/webhooks";
const valid = { name: "Endpoint", url: "https://receiver.example/hooks", events: ["task.created"] };
const request = (body: unknown) =>
  new NextRequest("http://localhost/api/webhooks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const params = (webhookId = "own-hook") => ({ params: Promise.resolve({ webhookId }) });
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.role = "owner";
  mocks.dns.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  mocks.audit.mockResolvedValue(undefined);
  await reset();
  await db.batch([
    db.insert(organizations).values([
      { id: "own-org", name: "Own", slug: "own" },
      { id: "foreign-org", name: "Foreign", slug: "foreign" },
    ]),
    db.insert(user).values({ id: "actor", name: "Actor", email: "actor@fixture.invalid" }),
    db.insert(outboundWebhooks).values([
      {
        id: "own-hook",
        organizationId: "own-org",
        ...valid,
        secret: "own-fixture-secret",
        createdByUserId: "actor",
      },
      {
        id: "foreign-hook",
        organizationId: "foreign-org",
        ...valid,
        secret: "foreign-fixture-secret",
      },
    ]),
  ]);
});

describe("CF-049 webhook validation against PostgreSQL", () => {
  it.each([
    { name: 42 },
    { name: " " },
    { name: "x".repeat(201) },
    { url: {} },
    { url: `https://receiver.example/${"x".repeat(2048)}` },
    { events: ["invoice.overdue"] },
    { events: ["task.created", "task.created"] },
    { events: [] },
    { events: [true] },
    { organizationId: "foreign-org" },
  ])("rejects invalid create/patch %# with no persistence or side effects", async (patch) => {
    const before = await db.select().from(outboundWebhooks).orderBy(outboundWebhooks.id);
    const body = { ...valid, ...patch };
    expect((await POST(request(body))).status).toBe(422);
    expect((await PATCH(request(patch), params())).status).toBe(422);
    await expect(createWebhookForUser("actor", body)).rejects.toMatchObject({ name: "ZodError" });
    await expect(updateWebhookForUser("actor", "own-hook", patch)).rejects.toMatchObject({
      name: "ZodError",
    });
    expect(await db.select().from(outboundWebhooks).orderBy(outboundWebhooks.id)).toEqual(before);
    expect(mocks.dns).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("persists normalized create/update fields, false toggles and the complete event catalog", async () => {
    const response = await POST(
      request({
        ...valid,
        name: "  Receiver  ",
        url: " https://Receiver.Example.:443/hooks ",
        events: [...WEBHOOK_EVENTS],
      }),
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({
      name: "Receiver",
      url: valid.url,
      events: [...WEBHOOK_EVENTS],
      isActive: true,
    });
    expect(body).not.toHaveProperty("secret");
    expect(
      (
        await PATCH(
          request({
            name: "  Renamed  ",
            url: "https://receiver.example/new",
            events: ["invoice.paid"],
            isActive: false,
          }),
          params(body.id),
        )
      ).status,
    ).toBe(200);
    const [row] = await db.select().from(outboundWebhooks).where(eq(outboundWebhooks.id, body.id));
    expect(row).toMatchObject({
      name: "Renamed",
      url: "https://receiver.example/new",
      events: ["invoice.paid"],
      isActive: false,
      organizationId: "own-org",
      createdByUserId: "actor",
    });
    expect(row.secret).toMatch(/^wh_[a-f0-9]{64}$/);
    expect(mocks.audit).toHaveBeenCalledTimes(2);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it.each([{}, { isActive: "false" }, { isActive: null }])(
    "rejects empty or nonboolean patches %#",
    async (body) => {
      const [before] = await db
        .select()
        .from(outboundWebhooks)
        .where(eq(outboundWebhooks.id, "own-hook"));
      expect((await PATCH(request(body), params())).status).toBe(422);
      expect(
        (await db.select().from(outboundWebhooks).where(eq(outboundWebhooks.id, "own-hook")))[0],
      ).toEqual(before);
      expect(mocks.audit).not.toHaveBeenCalled();
    },
  );
  it("retains public-destination policy for otherwise valid schemas", async () => {
    const before = await db.select().from(outboundWebhooks).orderBy(outboundWebhooks.id);
    for (const url of [
      "http://receiver.example/hooks",
      "https://127.0.0.1/hooks",
      "https://receiver.example:8443/hooks",
    ]) {
      expect((await POST(request({ ...valid, url }))).status).toBe(422);
      const response = await PATCH(request({ url }), params());
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: "UNSAFE_OUTBOUND_URL" });
    }
    mocks.dns.mockResolvedValue([{ address: "10.0.0.1", family: 4 }]);
    expect((await POST(request(valid))).status).toBe(422);
    expect(await db.select().from(outboundWebhooks).orderBy(outboundWebhooks.id)).toEqual(before);
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("preserves missing/foreign 404s and access checks ahead of invalid fields", async () => {
    for (const id of ["foreign-hook", "missing"])
      expect((await PATCH(request({ isActive: false }), params(id))).status).toBe(404);
    mocks.role = "member";
    expect((await POST(request({ name: 42 }))).status).toBe(403);
    expect((await PATCH(request({ isActive: "false" }), params())).status).toBe(403);
    const [foreign] = await db
      .select()
      .from(outboundWebhooks)
      .where(eq(outboundWebhooks.id, "foreign-hook"));
    expect(foreign.isActive).toBe(true);
    expect(mocks.dns).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
