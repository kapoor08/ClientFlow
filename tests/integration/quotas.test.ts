import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
const external = vi.hoisted(() => ({
  sign: vi.fn(),
  resource: vi.fn(),
  destroy: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/third-party/cloudinary", () => ({
  cloudinary: {
    utils: { api_sign_request: external.sign },
    api: { resource: external.resource },
    uploader: { destroy: external.destroy },
  },
}));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({
    organizationId: "quota-org",
    roleKey: "owner",
  }),
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: async () => {} }));
vi.mock("@/server/auth/session", () => ({ getServerSession: async () => null }));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: async () => {} }));
vi.mock("@/server/email/triggers", () => ({
  onUserInvited: async () => {},
  onInviteRevoked: async () => {},
  onInviteAccepted: async () => {},
}));
vi.mock("@/server/notifications/data", () => ({
  getOrgMemberUserIds: async () => [],
  dispatchNotification: external.notify,
}));
import { db, setup, reset, cleanup, raw, table } from "./transaction-harness";
import {
  clients,
  projects,
  tasks,
  taskAuditLogs,
  taskComments,
  projectFiles,
  fileUploadIntents,
} from "@/db/schemas/work";
import {
  organizations,
  organizationMemberships,
  organizationInvitations,
  roles,
} from "@/db/schemas/access";
import { createHash } from "node:crypto";
import { acceptInvitationForUser } from "@/server/invitations";
import { withIdempotency } from "@/server/api/v1-with-idempotency";
import { createTaskV1 } from "@/server/api/v1-mutations";
import {
  createSubtaskForUser,
  deleteSubtaskForUser,
  toggleSubtaskStatusForUser,
} from "@/server/task-subtasks";
import { V1_CREATE_OPERATIONS } from "@/server/api/idempotency-fingerprint";
import * as enforcement from "@/server/subscription/plan-enforcement";
import { apiIdempotencyKeys } from "@/db/schemas/billing";
import { user } from "@/db/auth-schema";
import {
  usageCounters,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
} from "@/db/schemas/billing";
import { PLAN_LIMITS } from "@/config/plan-limits";
import { databaseQuotaError } from "@/server/subscription/quota-error";
import {
  reserveProjectUpload,
  cancelProjectUpload,
  cleanupProjectUploads,
} from "@/server/files/uploads";
import { saveFileForUser } from "@/server/files";
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.stubEnv("CLOUDINARY_API_SECRET", "quota-fixture-only");
  vi.stubEnv("CLOUDINARY_API_KEY", "fixture");
  vi.stubEnv("CLOUDINARY_CLOUD_NAME", "fixture");
  external.sign.mockReturnValue("fixture-signature");
  external.notify.mockResolvedValue(undefined);
  external.destroy.mockResolvedValue({ result: "ok" });
  external.resource.mockImplementation(async (key: string) => ({
    public_id: key,
    resource_type: "image",
    type: "upload",
    version: 123,
    secure_url: "https://res.cloudinary.com/fixture/image/upload/fixture.png",
    bytes: 123,
    format: "png",
  }));
  await reset();
  await db.batch([
    db.insert(organizations).values({ id: "quota-org", slug: "quota-org", name: "Quota" }),
    db.insert(user).values(
      Array.from({ length: 8 }, (_, i) => ({
        id: `u${i}`,
        name: `User ${i}`,
        email: `u${i}@quota.invalid`,
      })),
    ),
    db
      .insert(roles)
      .values({ id: "owner-role", scope: "organization", key: "owner", name: "Owner" }),
    db
      .insert(clients)
      .values({ id: "base-client", organizationId: "quota-org", name: "Base", status: "active" }),
    db.insert(projects).values({
      id: "base-project",
      organizationId: "quota-org",
      clientId: "base-client",
      name: "Base",
      status: "in_progress",
    }),
  ]);
});
afterAll(() => vi.unstubAllEnvs());
const client = (id: string) =>
  db.insert(clients).values({ id, organizationId: "quota-org", name: id, status: "active" });
const project = (id: string) =>
  db.insert(projects).values({
    id,
    organizationId: "quota-org",
    clientId: "base-client",
    name: id,
    status: "in_progress",
  });
const task = (id: string, projectId = "base-project") =>
  db.insert(tasks).values({
    id,
    organizationId: "quota-org",
    projectId,
    title: id,
    status: "todo",
    priority: "medium",
  });
const counter = async (feature: string, value: number) => {
  await db.insert(usageCounters).values({
    id: crypto.randomUUID(),
    organizationId: "quota-org",
    featureKey: feature,
    periodStart: sql`date_trunc('month',statement_timestamp() at time zone 'UTC')`,
    periodEnd: sql`date_trunc('month',statement_timestamp() at time zone 'UTC')+interval '1 month'`,
    usedValue: value,
  });
};
const used = async (feature: string) =>
  (await db.select().from(usageCounters).where(eq(usageCounters.featureKey, feature)))[0]
    ?.usedValue ?? 0;
const reserve = () =>
  reserveProjectUpload("quota-org", "base-project", "u0", "photo.png", "image/png");
const finish = async (intent: Awaited<ReturnType<typeof reserve>>) => {
  // Provider receipt fixtures represent a completed bounded-content upload.
  await db
    .update(fileUploadIntents)
    .set({ contentVerifiedAt: new Date() })
    .where(eq(fileUploadIntents.id, intent.uploadIntentId));
  return saveFileForUser("u0", {
    uploadIntentId: intent.uploadIntentId,
    projectId: "base-project",
    storageKey: intent.publicId,
    storageUrl: "https://ignored.invalid/forged",
    fileName: "Photo",
    mimeType: "text/forged",
    sizeBytes: 999,
  });
};
function quotas(results: PromiseSettledResult<unknown>[], admitted: number) {
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(admitted);
  for (const result of results)
    if (result.status === "rejected")
      expect(
        databaseQuotaError(result.reason),
        String(result.reason?.cause ?? result.reason),
      ).toMatchObject({ statusCode: 402 });
}
describe("CF-031 atomic database quota admission", () => {
  it("a project deleted after signing cannot receive new file metadata", async () => {
    const intent = await reserve();
    await db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, "base-project"));
    await expect(finish(intent)).rejects.toThrow();
    expect(await db.select().from(projectFiles)).toHaveLength(0);
    expect(await used("files_uploaded")).toBe(0);
    expect((await db.select().from(fileUploadIntents))[0].state).toBe("pending");
  });
  it("upload intents cannot be finalized by another user or with another storage key", async () => {
    const intent = await reserve();
    await expect(
      saveFileForUser("u1", {
        uploadIntentId: intent.uploadIntentId,
        projectId: "base-project",
        storageKey: intent.publicId,
        storageUrl: "https://ignored.invalid",
        fileName: "Other",
        mimeType: null,
        sizeBytes: 1,
      }),
    ).rejects.toThrow();
    await expect(
      saveFileForUser("u0", {
        uploadIntentId: intent.uploadIntentId,
        projectId: "base-project",
        storageKey: "unrelated/key",
        storageUrl: "https://ignored.invalid",
        fileName: "Other",
        mimeType: null,
        sizeBytes: 1,
      }),
    ).rejects.toThrow();
    expect(external.resource).not.toHaveBeenCalled();
    expect(await used("files_uploaded")).toBe(0);
  });
  it("keyed v1 quota rejection proves rollback, releases its claim and can retry after capacity is available", async () => {
    await counter("tasks_created", 20);
    vi.spyOn(enforcement, "enforceTaskCreationLimit").mockResolvedValue(null);
    const body = JSON.stringify({ title: "Keyed", projectId: "base-project" });
    const execute = () =>
      withIdempotency(
        new Request("https://app.example/api/v1/tasks", {
          method: "POST",
          headers: { "idempotency-key": "quota-key" },
        }),
        "quota-org",
        body,
        async (execution) => ({
          status: 201,
          body: await createTaskV1("quota-org", JSON.parse(body), execution),
        }),
        V1_CREATE_OPERATIONS.tasks,
      );
    await expect(execute()).rejects.toMatchObject({ statusCode: 402 });
    expect(await db.select().from(tasks)).toHaveLength(0);
    expect(await used("tasks_created")).toBe(20);
    expect(await db.select().from(apiIdempotencyKeys)).toHaveLength(0);
    await db
      .update(usageCounters)
      .set({ usedValue: 19 })
      .where(eq(usageCounters.featureKey, "tasks_created"));
    const response = await execute();
    expect(response.status).toBe(201);
    const replay = await execute();
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(await used("tasks_created")).toBe(20);
    expect(await db.select().from(tasks)).toHaveLength(1);
  });
  it("lost keyed commit acknowledgement never charges the successful task twice", async () => {
    const original = db.batch.bind(db);
    vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
      await original(queries);
      throw new Error("lost acknowledgement");
    });
    const body = JSON.stringify({ title: "Ambiguous", projectId: "base-project" });
    const execute = () =>
      withIdempotency(
        new Request("https://app.example/api/v1/tasks", {
          method: "POST",
          headers: { "idempotency-key": "lost-key" },
        }),
        "quota-org",
        body,
        async (execution) => ({
          status: 201,
          body: await createTaskV1("quota-org", JSON.parse(body), execution),
        }),
        V1_CREATE_OPERATIONS.tasks,
      );
    await expect(execute()).rejects.toMatchObject({ status: 503 });
    expect(await used("tasks_created")).toBe(1);
    expect((await execute()).headers.get("idempotency-replayed")).toBe("true");
    expect(await used("tasks_created")).toBe(1);
  });
  it("invitation acceptance and member admission roll back together on a later status failure", async () => {
    const token = "quota-invite-fixture";
    await db.insert(organizationInvitations).values({
      id: "invite",
      organizationId: "quota-org",
      email: "u0@quota.invalid",
      roleId: "owner-role",
      status: "pending",
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3600000),
    });
    await raw(
      `alter table ${table("organization_invitations")} add constraint cf031_invite_status check(status<>'accepted')`,
    );
    try {
      await expect(acceptInvitationForUser("u0", token)).rejects.toThrow(
        "Could not accept this invitation. Refresh and try again.",
      );
      expect(await db.select().from(organizationMemberships)).toHaveLength(0);
      expect((await db.select().from(organizationInvitations))[0].status).toBe("pending");
    } finally {
      await raw(
        `alter table ${table("organization_invitations")} drop constraint cf031_invite_status`,
      );
    }
    expect(await acceptInvitationForUser("u0", token)).toMatchObject({
      organizationId: "quota-org",
    });
    expect(await db.select().from(organizationMemberships)).toHaveLength(1);
  });
  it("raw upload identifiers preserve their extension and provider lookup uses the actual resource", async () => {
    const intent = await reserveProjectUpload(
      "quota-org",
      "base-project",
      "u0",
      "report.pdf",
      "application/pdf",
    );
    expect(intent.resourceType).toBe("raw");
    expect(intent.publicId.endsWith(".pdf")).toBe(true);
    external.resource.mockImplementation(
      async (key: string, options: { resource_type: string }) => {
        if (options.resource_type !== "raw") throw { http_code: 404 };
        return {
          public_id: key,
          resource_type: "raw",
          type: "upload",
          version: 123,
          secure_url: "https://res.cloudinary.com/fixture/raw/upload/report.pdf",
          bytes: 50,
        };
      },
    );
    await finish(intent);
    expect((await db.select().from(projectFiles))[0]).toMatchObject({
      mimeType: "application/octet-stream",
      sizeBytes: 50,
    });
  });
  it("database policy matches every configured plan limit", async () => {
    const names = {
      clients: "clients",
      projects: "projects",
      teamMembers: "team_members",
      filesPerProject: "files_per_project",
      tasksPerMonth: "tasks_created",
      commentsPerMonth: "comments_created",
      fileUploadsPerMonth: "files_uploaded",
    };
    for (const [code, limits] of Object.entries(PLAN_LIMITS))
      for (const [key, feature] of Object.entries(names)) {
        const [row] = (await raw(`select ${table("clientflow_quota_limit")}($1,$2) as cap`, [
          code,
          feature,
        ])) as { cap: number | null }[];
        expect(row.cap).toBe(limits[key as keyof typeof limits]);
      }
  });
  it("parallel clients compete for one remaining slot", async () => {
    for (const id of ["c1", "c2", "c3"]) await client(id);
    quotas(await Promise.allSettled(Array.from({ length: 8 }, (_, i) => client(`race-${i}`))), 1);
    expect(await db.select().from(clients)).toHaveLength(5);
  });
  it("parallel projects compete for one remaining slot", async () => {
    await project("p1");
    quotas(await Promise.allSettled(Array.from({ length: 8 }, (_, i) => project(`race-${i}`))), 1);
    expect(await db.select().from(projects)).toHaveLength(3);
  });
  it("restoring a project also requires an available active slot", async () => {
    await project("p1");
    await project("p2");
    await db.insert(projects).values({
      id: "archived",
      organizationId: "quota-org",
      clientId: "base-client",
      name: "Old",
      status: "in_progress",
      deletedAt: new Date(),
    });
    await expect(
      db.update(projects).set({ deletedAt: null }).where(eq(projects.id, "archived")),
    ).rejects.toSatisfy((error) => !!databaseQuotaError(error));
    await db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, "p1"));
    await db.update(projects).set({ deletedAt: null }).where(eq(projects.id, "archived"));
  });
  it("parallel membership activation cannot exceed the member cap", async () => {
    await db.insert(organizationMemberships).values({
      id: "m0",
      organizationId: "quota-org",
      userId: "u0",
      roleId: "owner-role",
      status: "active",
    });
    quotas(
      await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) =>
          db.insert(organizationMemberships).values({
            id: `m${i + 1}`,
            organizationId: "quota-org",
            userId: `u${i + 1}`,
            roleId: "owner-role",
            status: "active",
          }),
        ),
      ),
      1,
    );
    expect(await db.select().from(organizationMemberships)).toHaveLength(2);
  });
  it("tasks atomically consume only the last available monthly unit", async () => {
    await counter("tasks_created", 19);
    quotas(await Promise.allSettled(Array.from({ length: 8 }, (_, i) => task(`t${i}`))), 1);
    expect(await db.select().from(tasks)).toHaveLength(1);
    expect(await used("tasks_created")).toBe(20);
  });
  it("comments couple monthly consumption to the committed comment", async () => {
    await task("parent");
    await counter("comments_created", 29);
    quotas(
      await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) =>
          db.insert(taskComments).values({
            id: `comment-${i}`,
            organizationId: "quota-org",
            taskId: "parent",
            authorUserId: "u0",
            body: "Comment",
          }),
        ),
      ),
      1,
    );
    expect(await db.select().from(taskComments)).toHaveLength(1);
    expect(await used("comments_created")).toBe(30);
  });
  it("a late transaction failure rolls back entity and monthly usage together", async () => {
    await expect(
      db.batch([
        db.insert(tasks).values({
          id: "rollback",
          organizationId: "quota-org",
          projectId: "base-project",
          title: "Rollback",
          status: "todo",
        }),
        db.execute(sql`select 1/0`),
      ]),
    ).rejects.toThrow();
    expect(await db.select().from(tasks)).toHaveLength(0);
    expect(await used("tasks_created")).toBe(0);
    await task("next");
    expect(await used("tasks_created")).toBe(1);
  });
  it("foreign-key rejection does not consume usage", async () => {
    await expect(task("invalid", "missing-project")).rejects.toThrow();
    expect(await used("tasks_created")).toBe(0);
  });
  it("an ignored duplicate insert does not charge twice", async () => {
    await task("same");
    await db
      .insert(tasks)
      .values({
        id: "same",
        organizationId: "quota-org",
        projectId: "base-project",
        title: "Same",
        status: "todo",
      })
      .onConflictDoNothing();
    expect(await used("tasks_created")).toBe(1);
  });
  it("bulk inserts fail as a unit without retaining partial charges", async () => {
    await counter("tasks_created", 19);
    await expect(
      db.insert(tasks).values(
        ["a", "b"].map((id) => ({
          id,
          organizationId: "quota-org",
          projectId: "base-project",
          title: id,
          status: "todo",
        })),
      ),
    ).rejects.toThrow();
    expect(await db.select().from(tasks)).toHaveLength(0);
    expect(await used("tasks_created")).toBe(19);
  });
  it("unlimited plans still record usage in the domain commit", async () => {
    await db.batch([
      db.insert(plans).values({ id: "pro", code: "professional", name: "Pro" }),
      db
        .insert(subscriptions)
        .values({ id: "sub", organizationId: "quota-org", planId: "pro", status: "active" }),
      db
        .insert(organizationCurrentSubscriptions)
        .values({ id: "current", organizationId: "quota-org", subscriptionId: "sub" }),
    ]);
    await counter("tasks_created", 100);
    await task("unlimited");
    expect(await used("tasks_created")).toBe(101);
  });
  it("reserves a file slot before returning a bounded authenticated upload URL", async () => {
    const result = await reserve();
    expect(await db.select().from(fileUploadIntents)).toHaveLength(1);
    expect(await used("files_uploaded")).toBe(0);
    expect(external.sign).not.toHaveBeenCalled();
    expect(result.uploadUrl).toBe(`/api/files/uploads/${result.uploadIntentId}/content`);
    expect(result.maxBytes).toBe(4 * 1024 * 1024);
  });
  it("pending upload reservations cannot oversubscribe project capacity", async () => {
    quotas(await Promise.allSettled(Array.from({ length: 8 }, reserve)), 5);
    expect(await db.select().from(fileUploadIntents)).toHaveLength(5);
    expect(await used("files_uploaded")).toBe(0);
  });
  it("pending upload reservations include the monthly cap", async () => {
    await counter("files_uploaded", 9);
    quotas(await Promise.allSettled(Array.from({ length: 6 }, reserve)), 1);
    expect(await db.select().from(fileUploadIntents)).toHaveLength(1);
  });
  it("finalization trusts provider metadata and consumes its intent exactly once", async () => {
    const intent = await reserve();
    const first = await finish(intent);
    const again = await finish(intent);
    expect(again).toEqual(first);
    expect(await used("files_uploaded")).toBe(1);
    expect((await db.select().from(projectFiles))[0]).toMatchObject({
      sizeBytes: 123,
      mimeType: "image/png",
      storageUrl: `https://res.cloudinary.com/fixture/image/upload/v123/${intent.publicId}.png`,
    });
    expect((await db.select().from(fileUploadIntents))[0].state).toBe("committed");
  });
  it("cancel after an ambiguous successful response cannot queue a committed file for deletion", async () => {
    const intent = await reserve();
    await finish(intent);
    await cancelProjectUpload("quota-org", "u0", intent.uploadIntentId);
    expect((await db.select().from(fileUploadIntents))[0].state).toBe("committed");
    await cleanupProjectUploads();
    expect(external.destroy).not.toHaveBeenCalled();
  });
  it("abandoned and failed uploads release capacity and are retried by exact-key cleanup", async () => {
    const intent = await reserve();
    await cancelProjectUpload("quota-org", "u0", intent.uploadIntentId);
    external.destroy.mockRejectedValueOnce(new Error("provider unavailable"));
    await cleanupProjectUploads();
    expect((await db.select().from(fileUploadIntents))[0].lastError).toBeTruthy();
    await raw(`update ${table("file_upload_intents")} set cleanup_after=timestamp '2000-01-01'`);
    await cleanupProjectUploads();
    expect((await db.select().from(fileUploadIntents))[0].lastError).toBeNull();
    expect(external.destroy).toHaveBeenCalledWith(intent.publicId, expect.any(Object));
    expect(await used("files_uploaded")).toBe(0);
  });
  it("expired intents cannot finalize and do not reserve capacity forever", async () => {
    const intent = await reserve();
    await raw(`update ${table("file_upload_intents")} set expires_at=timestamp '2000-01-01'`);
    await expect(finish(intent)).rejects.toThrow();
    expect(await used("files_uploaded")).toBe(0);
    await cleanupProjectUploads();
    expect((await db.select().from(fileUploadIntents))[0].state).toBe("cleaned");
  });
  it("file metadata failure leaves the intent unconsumed and monthly usage untouched", async () => {
    const intent = await reserve();
    await raw(`alter table ${table("project_files")} add constraint cf024_reject check(false)`);
    await expect(finish(intent)).rejects.toThrow();
    expect(await used("files_uploaded")).toBe(0);
    expect((await db.select().from(fileUploadIntents))[0].state).toBe("pending");
  });
});

describe("CF-038 subtask quota parity", () => {
  const child = () => createSubtaskForUser("u0", "parent", "Child");
  const usageAt = async (value: number) => {
    await db
      .update(usageCounters)
      .set({ usedValue: value })
      .where(eq(usageCounters.featureKey, "tasks_created"));
  };
  it("charges parent and child once each and records the child audit", async () => {
    await task("parent");
    const { taskId } = await createSubtaskForUser("u0", "parent", "  Child  ");
    expect(await used("tasks_created")).toBe(2);
    expect((await db.select().from(tasks).where(eq(tasks.id, taskId)))[0]).toMatchObject({
      title: "Child",
      parentTaskId: "parent",
      organizationId: "quota-org",
      projectId: "base-project",
    });
    expect(
      await db.select().from(taskAuditLogs).where(eq(taskAuditLogs.action, "subtask.added")),
    ).toMatchObject([
      {
        taskId: "parent",
        action: "subtask.added",
        actorUserId: "u0",
        newValues: { title: "Child" },
      },
    ]);
  });
  it("blocks an exhausted child through the real shared preflight without a retained row or audit", async () => {
    await task("parent");
    await usageAt(20);
    await expect(child()).rejects.toMatchObject({
      statusCode: 402,
      meta: { featureKey: "tasks_created", limit: 20, current: 20 },
    });
    expect(await db.select().from(tasks)).toHaveLength(1);
    expect(
      await db.select().from(taskAuditLogs).where(eq(taskAuditLogs.action, "subtask.added")),
    ).toEqual([]);
    expect(await used("tasks_created")).toBe(20);
  });
  it("parent tasks and subtasks compete for one shared last unit even when preflight is stale", async () => {
    await task("parent");
    await usageAt(19);
    vi.spyOn(enforcement, "enforceTaskCreationLimit").mockResolvedValue(null);
    const results = await Promise.allSettled([
      ...Array.from({ length: 4 }, () => child()),
      ...Array.from({ length: 4 }, () =>
        createTaskV1("quota-org", { projectId: "base-project", title: "Main task" }),
      ),
    ]);
    quotas(results, 1);
    expect(await used("tasks_created")).toBe(20);
    expect(await db.select().from(tasks)).toHaveLength(2);
    const children = await db.select().from(tasks).where(eq(tasks.parentTaskId, "parent"));
    expect(
      await db.select().from(taskAuditLogs).where(eq(taskAuditLogs.action, "subtask.added")),
    ).toHaveLength(children.length);
  });
  it("rolls the subtask and its monthly charge back if the audit fails", async () => {
    await task("parent");
    await raw(
      `alter table ${table("task_audit_logs")} add constraint cf024_reject check(false) not valid`,
    );
    await expect(child()).rejects.toMatchObject({ code: "23514", constraint: "cf024_reject" });
    expect(await db.select().from(tasks)).toHaveLength(1);
    expect(
      await db.select().from(taskAuditLogs).where(eq(taskAuditLogs.action, "subtask.added")),
    ).toEqual([]);
    expect(await used("tasks_created")).toBe(1);
  });
  it("rolls back admission if the subtask insert fails", async () => {
    await task("parent");
    await raw(`alter table ${table("tasks")} add constraint cf024_reject check(false) not valid`);
    await expect(child()).rejects.toMatchObject({ code: "23514", constraint: "cf024_reject" });
    expect(await used("tasks_created")).toBe(1);
    expect(
      await db.select().from(taskAuditLogs).where(eq(taskAuditLogs.action, "subtask.added")),
    ).toEqual([]);
  });
  it("does not refund creation usage when a child is completed or deleted", async () => {
    await task("parent");
    const { taskId } = await child();
    await toggleSubtaskStatusForUser("u0", taskId, "parent");
    await deleteSubtaskForUser("u0", taskId, "parent");
    expect(await used("tasks_created")).toBe(2);
    expect((await db.select().from(tasks).where(eq(tasks.id, taskId)))[0].deletedAt).not.toBeNull();
  });
  it("does not consume quota for an archived or unavailable parent", async () => {
    await task("parent");
    await db.update(tasks).set({ deletedAt: new Date() }).where(eq(tasks.id, "parent"));
    await expect(child()).rejects.toMatchObject({ status: 404 });
    expect(await used("tasks_created")).toBe(1);
    expect(
      await db.select().from(taskAuditLogs).where(eq(taskAuditLogs.action, "subtask.added")),
    ).toEqual([]);
  });
  it("unlimited plans still meter subtasks without double counting", async () => {
    await db.batch([
      db.insert(plans).values({ id: "pro", code: "professional", name: "Pro" }),
      db
        .insert(subscriptions)
        .values({ id: "sub", organizationId: "quota-org", planId: "pro", status: "active" }),
      db
        .insert(organizationCurrentSubscriptions)
        .values({ id: "current", organizationId: "quota-org", subscriptionId: "sub" }),
    ]);
    await task("parent");
    await usageAt(100);
    await child();
    expect(await used("tasks_created")).toBe(101);
  });
  it("charges a new child in the current UTC month without changing earlier usage", async () => {
    await task("parent");
    await db
      .update(usageCounters)
      .set({
        periodStart: sql`date_trunc('month',statement_timestamp() at time zone 'UTC')-interval '1 month'`,
        periodEnd: sql`date_trunc('month',statement_timestamp() at time zone 'UTC')`,
        usedValue: 20,
      })
      .where(eq(usageCounters.featureKey, "tasks_created"));
    await child();
    const rows = await db
      .select()
      .from(usageCounters)
      .where(eq(usageCounters.featureKey, "tasks_created"))
      .orderBy(usageCounters.periodStart);
    expect(rows.map((r) => r.usedValue)).toEqual([20, 1]);
  });
});
