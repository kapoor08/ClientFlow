import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
const effects = vi.hoisted(() => ({
  audit: vi.fn(),
  webhook: vi.fn(),
  clientCap: vi.fn(),
  projectCap: vi.fn(),
  taskCap: vi.fn(),
  taskUsage: vi.fn(),
}));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/api/v1", () => ({
  requireV1Auth: async (request: Request) => ({
    organizationId: request.headers.get("x-fixture-org") || "org-a",
    keyId: "fixture-key",
  }),
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: effects.audit }));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: effects.webhook }));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  enforceClientCap: effects.clientCap,
  enforceProjectCap: effects.projectCap,
  enforceTaskCreationLimit: effects.taskCap,
  PlanLimitError: class extends Error {},
}));
import { db, setup, reset, cleanup, raw, table, withDatabaseTimezone } from "./transaction-harness";
import { organizations } from "@/db/schemas/access";
import { clients, projects, tasks } from "@/db/schemas/work";
import { domainEvents } from "@/db/schemas/domain-events";
import { auditLogs } from "@/db/schemas/platform";
import { apiIdempotencyKeys as keys } from "@/db/schemas/billing";
import {
  claimIdempotencyKey as claimOperationKey,
  commitIdempotentMutation,
  releaseIdempotencyClaim,
} from "@/server/api/idempotency";
import {
  createIdempotencyFingerprint,
  V1_CREATE_OPERATIONS,
} from "@/server/api/idempotency-fingerprint";
const fingerprint = (body: string) =>
  createIdempotencyFingerprint(V1_CREATE_OPERATIONS.clients, body);
const claimIdempotencyKey = (organizationId: string, key: string, rawBody: string) =>
  claimOperationKey(organizationId, key, fingerprint(rawBody));
import { POST as clientPost } from "@/app/api/v1/clients/route";
import { POST as projectPost } from "@/app/api/v1/projects/route";
import { POST as taskPost } from "@/app/api/v1/tasks/route";
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  await reset();
  for (const effect of Object.values(effects)) effect.mockResolvedValue(undefined);
  await db.batch([
    db.insert(organizations).values(
      ["a", "b"].map((suffix) => ({
        id: `org-${suffix}`,
        name: "Fixture org",
        slug: `org-${suffix}`,
      })),
    ),
    db.insert(clients).values(
      ["a", "b"].map((suffix) => ({
        id: `base-client-${suffix}`,
        organizationId: `org-${suffix}`,
        name: "Base client",
        status: "active",
      })),
    ),
    db.insert(projects).values(
      ["a", "b"].map((suffix) => ({
        id: `base-project-${suffix}`,
        organizationId: `org-${suffix}`,
        clientId: `base-client-${suffix}`,
        name: "Base project",
        status: "in_progress",
      })),
    ),
  ]);
  await db.delete(domainEvents);
  await db.delete(auditLogs);
});

describe("UTC lease clocks (CF-106)", () => {
  async function remaining() {
    const [row] = await raw(`select
      extract(epoch from (expires_at-(clock_timestamp() at time zone 'UTC')))::float8 as ttl,
      extract(epoch from (created_at-(clock_timestamp() at time zone 'UTC')))::float8 as age
      from ${table("api_idempotency_keys")}`);
    return row;
  }
  it("keeps five-minute claims and 24-hour replay windows despite application clock skew", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1);
    const result = await claimIdempotencyKey("org-a", "utc-ttl", JSON.stringify("body"));
    if (result.kind !== "claimed") throw new Error("Expected claim");
    const pending = await remaining();
    expect(pending.ttl).toBeGreaterThan(270);
    expect(pending.ttl).toBeLessThanOrEqual(300);
    expect(pending.age).toBeGreaterThan(-30);
    expect(pending.age).toBeLessThanOrEqual(0);
    await commitIdempotentMutation(
      result.claim,
      db
        .insert(clients)
        .values({ id: "utc-client", organizationId: "org-a", name: "UTC", status: "active" }),
      { status: 201, body: { clientId: "utc-client" } },
    );
    expect((await remaining()).ttl).toBeGreaterThan(86370);
    expect((await remaining()).ttl).toBeLessThanOrEqual(86400);
  });
  it("shares pending ownership and cached results across pooled session timezones", async () => {
    const result = await withDatabaseTimezone("UTC", () =>
      claimIdempotencyKey("org-a", "cross-zone", JSON.stringify("body")),
    );
    if (result.kind !== "claimed") throw new Error("Expected claim");
    await expect(
      withDatabaseTimezone("America/Los_Angeles", () =>
        claimIdempotencyKey("org-a", "cross-zone", JSON.stringify("body")),
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_IN_PROGRESS" });
    await withDatabaseTimezone("America/Los_Angeles", () =>
      commitIdempotentMutation(
        result.claim,
        db.insert(clients).values({
          id: "cross-zone-client",
          organizationId: "org-a",
          name: "UTC",
          status: "active",
        }),
        { status: 201, body: { clientId: "cross-zone-client" } },
      ),
    );
    expect(
      await withDatabaseTimezone("Asia/Kolkata", () =>
        claimIdempotencyKey("org-a", "cross-zone", JSON.stringify("body")),
      ),
    ).toEqual({ kind: "cached", status: 201, body: { clientId: "cross-zone-client" } });
    expect(await createdIds(clients)).toEqual(["cross-zone-client"]);
  });
  it("rejects an expired owner's commit before any business write", async () => {
    const result = await claimIdempotencyKey("org-a", "expired-utc", JSON.stringify("body"));
    if (result.kind !== "claimed") throw new Error("Expected claim");
    await raw(
      `update ${table("api_idempotency_keys")} set expires_at=(clock_timestamp() at time zone 'UTC')-interval '1 second'`,
    );
    await expect(
      commitIdempotentMutation(
        result.claim,
        db.insert(clients).values({
          id: "expired-client",
          organizationId: "org-a",
          name: "Expired",
          status: "active",
        }),
        { status: 201, body: { clientId: "expired-client" } },
      ),
    ).rejects.toThrow();
    expect(await createdIds(clients)).toEqual([]);
    expect((await db.select().from(keys))[0].responseCode).toBeNull();
  });
});
function request(
  resource: string,
  body: unknown,
  key: string | null = "create-one",
  org = "org-a",
) {
  return new NextRequest(`https://app.example/api/v1/${resource}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-fixture-org": org,
      ...(key === null ? {} : { "Idempotency-Key": key }),
    },
    body: JSON.stringify(body),
  });
}
const resources = [
  {
    name: "clients",
    post: clientPost,
    body: { name: "New client" },
    source: clients,
    field: "clientId",
    cap: effects.clientCap,
  },
  {
    name: "projects",
    post: projectPost,
    body: { name: "New project", clientId: "base-client-a" },
    source: projects,
    field: "projectId",
    cap: effects.projectCap,
  },
  {
    name: "tasks",
    post: taskPost,
    body: { title: "New task", projectId: "base-project-a" },
    source: tasks,
    field: "taskId",
    cap: effects.taskCap,
  },
] as const;
async function createdIds(source: typeof clients | typeof projects | typeof tasks) {
  return (await db.select({ id: source.id }).from(source))
    .map((row) => row.id)
    .filter((id) => !id.startsWith("base-"));
}
const expire = () =>
  raw(
    `update ${table("api_idempotency_keys")} set expires_at = (clock_timestamp() at time zone 'UTC') - interval '1 second'`,
  );
describe("CF-025 real PostgreSQL idempotency claims and atomic mutation completion", () => {
  it("CF-026: identical valid JSON cannot replay another create endpoint's response", async () => {
    const shared = {
      name: "Shared",
      title: "Shared task",
      clientId: "base-client-a",
      projectId: "base-project-a",
    };
    const first = await clientPost(request("clients", shared, "cross-operation"));
    expect(first.status).toBe(201);
    const clientResponse = await first.json();
    for (const [name, post] of [
      ["projects", projectPost],
      ["tasks", taskPost],
    ] as const) {
      const conflict = await post(request(name, shared, "cross-operation"));
      expect(conflict.status).toBe(409);
      expect(conflict.headers.get("idempotency-replayed")).toBeNull();
      expect(await conflict.json()).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    }
    expect(effects.projectCap).not.toHaveBeenCalled();
    expect(effects.taskCap).not.toHaveBeenCalled();
    expect((await db.select().from(keys))[0].responseBody).toEqual(clientResponse);
    expect(await createdIds(projects)).toHaveLength(0);
    expect(await createdIds(tasks)).toHaveLength(0);
  });
  it("CF-026: simultaneous cross-operation requests cannot claim the same organization/key", async () => {
    const shared = {
      name: "Shared",
      title: "Shared task",
      clientId: "base-client-a",
      projectId: "base-project-a",
    };
    const responses = await Promise.all(
      resources.map((resource) => resource.post(request(resource.name, shared, "cross-race"))),
    );
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 409)).toHaveLength(2);
    const counts = await Promise.all(
      resources.map(async (resource) => (await createdIds(resource.source)).length),
    );
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect(await db.select().from(auditLogs)).toHaveLength(1);
    expect(await db.select().from(domainEvents)).toHaveLength(1);
    expect(effects.audit).not.toHaveBeenCalled();
  });
  it("CF-026: equivalent serialized JSON replays the same canonical operation", async () => {
    const firstRaw = '{"name":"Canonical","metadata":{"z":1,"a":[{"x":"value","y":true}]}}';
    const secondRaw =
      ' {"metadata":{"a":[{"y":true,"x":"value"}],"z":1.0},"name":"\\u0043anonical"} ';
    const rawRequest = (body: string) =>
      new NextRequest("https://app.example/api/v1/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "canonical" },
        body,
      });
    const first = await clientPost(rawRequest(firstRaw));
    const second = await clientPost(rawRequest(secondRaw));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotency-replayed")).toBe("true");
    expect(await second.json()).toEqual(await first.json());
    expect(await createdIds(clients)).toHaveLength(1);
    expect(effects.clientCap).toHaveBeenCalledOnce();
  });
  it("CF-026: a live pending canonical operation still conflicts with other methods and API versions", async () => {
    const body = '{"name":"One"}';
    const own = await claimOperationKey(
      "org-a",
      "operation-scope",
      createIdempotencyFingerprint(V1_CREATE_OPERATIONS.clients, body),
    );
    expect(own.kind).toBe("claimed");
    for (const other of [
      { ...V1_CREATE_OPERATIONS.clients, method: "PUT" as const },
      { ...V1_CREATE_OPERATIONS.clients, apiVersion: "v2", path: "/api/v2/clients" },
    ])
      await expect(
        claimOperationKey("org-a", "operation-scope", createIdempotencyFingerprint(other, body)),
      ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
  });
  it.each([null, 201])(
    "CF-026: never replays or replaces an unexpired body-only legacy row with status %s",
    async (responseCode) => {
      const body = JSON.stringify({ name: "Legacy" });
      await db.insert(keys).values({
        id: "legacy",
        organizationId: "org-a",
        key: "legacy",
        requestHash: createHash("sha256").update(body).digest("hex"),
        responseCode,
        responseBody: responseCode ? { clientId: "old-result" } : null,
        expiresAt: new Date(Date.now() + 3600000),
      });
      const response = await clientPost(request("clients", { name: "Legacy" }, "legacy"));
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "IDEMPOTENCY_LEGACY_CONFLICT" });
      expect(effects.clientCap).not.toHaveBeenCalled();
      expect(await createdIds(clients)).toHaveLength(0);
      expect((await db.select().from(keys))[0].id).toBe("legacy");
    },
  );
  it("CF-026: an expired legacy record can start a new operation under the existing TTL contract", async () => {
    await db.insert(keys).values({
      id: "expired-legacy",
      organizationId: "org-a",
      key: "legacy-expired",
      requestHash: "a".repeat(64),
      responseCode: 201,
      responseBody: { clientId: "old" },
      expiresAt: new Date(Date.now() - 1000),
    });
    expect((await clientPost(request("clients", { name: "New" }, "legacy-expired"))).status).toBe(
      201,
    );
    expect((await db.select().from(keys))[0].requestHash).toMatch(/^op1:/);
    expect(await createdIds(clients)).toHaveLength(1);
  });
  for (const resource of resources) {
    it(`${resource.name}: concurrent requests produce one entity and a consistent replay`, async () => {
      const responses = await Promise.all(
        Array.from({ length: 8 }, () => resource.post(request(resource.name, resource.body))),
      );
      for (const response of responses) expect([201, 409]).toContain(response.status);
      const replay = await resource.post(request(resource.name, resource.body));
      expect(replay.status).toBe(201);
      expect(replay.headers.get("idempotency-replayed")).toBe("true");
      const expected = await replay.json();
      for (const response of responses) {
        if (response.status === 201) expect(await response.json()).toEqual(expected);
        else expect(response.headers.get("retry-after")).toBe("3");
      }
      expect(await createdIds(resource.source)).toEqual([expected[resource.field]]);
      expect(resource.cap).toHaveBeenCalledOnce();
      expect(await db.select().from(auditLogs)).toHaveLength(1);
      expect(await db.select().from(domainEvents)).toHaveLength(1);
      expect(effects.audit).not.toHaveBeenCalled();
      expect(effects.webhook).not.toHaveBeenCalled();
      expect(effects.taskUsage).not.toHaveBeenCalled();
    });
    it(`${resource.name}: loss of the commit acknowledgement replays the committed response without another entity`, async () => {
      const original = db.batch.bind(db);
      vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
        await original(queries);
        throw new Error("simulated lost HTTP acknowledgement after PostgreSQL commit");
      });
      const first = await resource.post(request(resource.name, resource.body));
      expect(first.status).toBe(503);
      expect(await first.json()).toMatchObject({ code: "IDEMPOTENCY_UNAVAILABLE" });
      const second = await resource.post(request(resource.name, resource.body));
      expect(second.status).toBe(201);
      expect(second.headers.get("idempotency-replayed")).toBe("true");
      expect(await createdIds(resource.source)).toEqual([(await second.json())[resource.field]]);
      expect(resource.cap).toHaveBeenCalledOnce();
      expect(effects.audit).not.toHaveBeenCalled();
      expect(effects.webhook).not.toHaveBeenCalled();
      expect(effects.taskUsage).not.toHaveBeenCalled();
    });
    it(`${resource.name}: a response-persistence failure rolls back the entity, and an expired claim can retry safely`, async () => {
      await raw(
        `alter table ${table("api_idempotency_keys")} add constraint cf024_reject check (response_code is null)`,
      );
      expect((await resource.post(request(resource.name, resource.body))).status).toBe(503);
      expect(await createdIds(resource.source)).toHaveLength(0);
      expect((await db.select().from(keys))[0].responseCode).toBeNull();
      expect(effects.audit).not.toHaveBeenCalled();
      expect(effects.taskUsage).not.toHaveBeenCalled();
      await raw(`alter table ${table("api_idempotency_keys")} drop constraint cf024_reject`);
      expect((await resource.post(request(resource.name, resource.body))).status).toBe(409);
      await expire();
      expect((await resource.post(request(resource.name, resource.body))).status).toBe(201);
      expect(await createdIds(resource.source)).toHaveLength(1);
    });
  }
  it("a crash after claiming prevents another worker from running preparation until lease expiry", async () => {
    const body = JSON.stringify({ name: "New client" });
    expect((await claimIdempotencyKey("org-a", "create-one", body)).kind).toBe("claimed");
    const blocked = await clientPost(request("clients", { name: "New client" }));
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ code: "IDEMPOTENCY_IN_PROGRESS" });
    expect(effects.clientCap).not.toHaveBeenCalled();
    await expire();
    expect((await clientPost(request("clients", { name: "New client" }))).status).toBe(201);
    expect(await createdIds(clients)).toHaveLength(1);
  });
  it("fences a worker whose expired lease was replaced, including its attempted release", async () => {
    const old = await claimIdempotencyKey("org-a", "lease", JSON.stringify("body"));
    if (old.kind !== "claimed") throw new Error("Expected claim");
    await expire();
    const current = await claimIdempotencyKey("org-a", "lease", JSON.stringify("body"));
    if (current.kind !== "claimed") throw new Error("Expected new claim");
    expect(current.claim.id).not.toBe(old.claim.id);
    await releaseIdempotencyClaim(old.claim);
    await expect(
      commitIdempotentMutation(
        old.claim,
        db
          .insert(clients)
          .values({ id: "stale", organizationId: "org-a", name: "Stale", status: "active" }),
        { status: 201, body: { clientId: "stale" } },
      ),
    ).rejects.toThrow();
    expect(await createdIds(clients)).toHaveLength(0);
    await commitIdempotentMutation(
      current.claim,
      db
        .insert(clients)
        .values({ id: "winner", organizationId: "org-a", name: "Winner", status: "active" }),
      { status: 201, body: { clientId: "winner" } },
    );
    await expect(
      commitIdempotentMutation(
        old.claim,
        db
          .insert(clients)
          .values({ id: "stale-again", organizationId: "org-a", name: "Stale", status: "active" }),
        { status: 201, body: { clientId: "stale" } },
      ),
    ).rejects.toThrow();
    expect(await createdIds(clients)).toEqual(["winner"]);
    expect(await claimIdempotencyKey("org-a", "lease", JSON.stringify("body"))).toEqual({
      kind: "cached",
      status: 201,
      body: { clientId: "winner" },
    });
  });
  it("rejects changed payloads without overwriting a pending or completed generation", async () => {
    const first = await claimIdempotencyKey("org-a", "lease", JSON.stringify("original"));
    if (first.kind !== "claimed") throw new Error("Expected claim");
    await expect(
      claimIdempotencyKey("org-a", "lease", JSON.stringify("changed")),
    ).rejects.toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });
    await commitIdempotentMutation(
      first.claim,
      db
        .insert(clients)
        .values({ id: "one", organizationId: "org-a", name: "One", status: "active" }),
      { status: 201, body: { clientId: "one" } },
    );
    await expect(
      claimIdempotencyKey("org-a", "lease", JSON.stringify("changed")),
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(await createdIds(clients)).toEqual(["one"]);
  });
  it("allows a corrected request after a pre-write tenant validation failure", async () => {
    const invalid = await projectPost(
      request("projects", { name: "Project", clientId: "base-client-b" }),
    );
    expect(invalid.status).toBe(404);
    expect(await db.select().from(keys)).toHaveLength(0);
    expect(
      (await projectPost(request("projects", { name: "Project", clientId: "base-client-a" })))
        .status,
    ).toBe(201);
    expect(await createdIds(projects)).toHaveLength(1);
  });
  it("isolates the same key and body by authenticated organization", async () => {
    for (const org of ["org-a", "org-b"])
      expect(
        (await clientPost(request("clients", { name: "New client" }, "same-key", org))).status,
      ).toBe(201);
    expect(await createdIds(clients)).toHaveLength(2);
    expect(await db.select().from(keys)).toHaveLength(2);
  });
  it("fails closed before business work when reservation persistence fails", async () => {
    await raw(
      `alter table ${table("api_idempotency_keys")} add constraint cf024_reject check (key <> 'fail-storage')`,
    );
    expect(
      (await clientPost(request("clients", { name: "New client" }, "fail-storage"))).status,
    ).toBe(503);
    expect(effects.clientCap).not.toHaveBeenCalled();
    expect(await createdIds(clients)).toHaveLength(0);
  });
  it("does not assume an interrupted legacy row with no expiry is safe to reclaim", async () => {
    await claimIdempotencyKey("org-a", "create-one", JSON.stringify({ name: "New client" }));
    await db.update(keys).set({ expiresAt: null });
    expect((await clientPost(request("clients", { name: "New client" }))).status).toBe(409);
    expect(await createdIds(clients)).toHaveLength(0);
  });
  it("permits deliberate reuse only after the completed replay window expires", async () => {
    const first = await clientPost(request("clients", { name: "New client" }));
    const originalId = (await first.json()).clientId;
    await expire();
    const second = await clientPost(request("clients", { name: "New client" }));
    expect(second.status).toBe(201);
    expect((await second.json()).clientId).not.toBe(originalId);
    expect(await createdIds(clients)).toHaveLength(2);
  });
});
