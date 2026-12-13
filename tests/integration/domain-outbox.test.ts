import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { Writable } from "node:stream";
import { eq, ne, sql, asc } from "drizzle-orm";
const effects = vi.hoisted(() => ({
  http: vi.fn(),
  email: vi.fn(),
  slack: vi.fn(),
  push: vi.fn(),
  resource: vi.fn(),
  destroy: vi.fn(),
  upload: vi.fn(),
  rate: vi.fn(),
}));
const uploadAccess = vi.hoisted(() => ({ admin: true, role: "owner" }));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/auth/session", () => ({ getServerSession: async () => ({ user: { id: "a" } }) }));
vi.mock("@/server/auth/api-key-request", () => ({
  authenticateApiKeyRequest: async () => ({ organizationId: "outbox-org", keyId: "fixture-key" }),
}));
vi.mock("@/server/third-party/cloudinary", async () => ({
  cloudinary: {
    utils: { api_sign_request: () => "fixture-signature" },
    api: { resource: effects.resource },
    uploader: {
      destroy: effects.destroy,
      upload_stream: (
        options: Record<string, unknown>,
        callback: (error: unknown, result?: unknown) => void,
      ) => {
        const chunks: Buffer[] = [];
        return new Writable({
          write(chunk, _encoding, done) {
            chunks.push(Buffer.from(chunk));
            done();
          },
          final(done) {
            Promise.resolve(effects.upload(options, Buffer.concat(chunks))).then(
              (result) => {
                callback(null, result);
                done();
              },
              (error) => {
                callback(error);
                done();
              },
            );
          },
        });
      },
    },
  },
}));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({
    organizationId: "outbox-org",
    organizationName: "Outbox",
    roleKey: uploadAccess.role,
    canManageSettings: uploadAccess.admin,
  }),
}));
vi.mock("@/server/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  uploadRatelimit: { limit: effects.rate },
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: async () => {} }));
vi.mock("@/server/security/outbound-http", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  safeOutboundRequest: effects.http,
}));
vi.mock("@/server/email/send", () => ({ sendEmailNow: effects.email }));
vi.mock("@/server/email/push", () => ({ sendPushToSubscription: effects.push }));
vi.mock("@/server/integrations/slack/client", () => ({ postToIncomingWebhook: effects.slack }));
import {
  db,
  setup,
  reset,
  cleanup,
  raw,
  table,
  reconcileDeletedFileReceipts,
  applyTaskAttachmentOwnershipMigration,
} from "./transaction-harness";
import {
  organizations,
  roles,
  organizationMemberships,
  outboundWebhooks,
} from "@/db/schemas/access";
import { clients, projects, taskAuditLogs } from "@/db/schemas/work";
import { domainEvents, domainDeliveries, domainEventHeads } from "@/db/schemas/domain-events";
import { orgIntegrations } from "@/db/schemas/integrations";
import { auditLogs, notifications, notificationPreferences } from "@/db/schemas/platform";
import { user } from "@/db/auth-schema";
import { createClientForUser, updateClientForUser } from "@/server/clients";
import { createTaskForUser, updateTaskForUser, reorderTasksInColumnForUser } from "@/server/tasks";
import { updateTaskAssigneesForUser } from "@/server/task-assignees";
import { createTaskComment, updateTaskComment } from "@/server/task-comments";
import { reorderBoardColumnsForUser } from "@/server/task-columns";
import { tasks as taskRows, taskBoardColumns } from "@/db/schemas/work";
import { MAX_COMMENT_BYTES, MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { POST as commentPost } from "@/app/api/tasks/[id]/comments/route";
import { PATCH as columnReorderPatch } from "@/app/api/task-columns/reorder/route";
import { POST as publicTaskPost } from "@/app/api/v1/tasks/route";
import { apiIdempotencyKeys } from "@/db/schemas/billing";
import { taskComments } from "@/db/schemas/work";
import { createSubtaskForUser, deleteSubtaskForUser } from "@/server/task-subtasks";
import { formatActivityMessage } from "@/core/task-detail/entity";
import { clientFormSchema } from "@/schemas/clients";
import { taskFormSchema } from "@/schemas/tasks";
import {
  drainDomainOutbox,
  claimDomainDelivery,
  finishDomainDelivery,
  failDomainDelivery,
  pruneDomainOutbox,
} from "@/server/outbox/worker";
import { dispatchDomainDelivery } from "@/server/outbox/dispatch";
import { withIdempotency } from "@/server/api/v1-with-idempotency";
import { createClientV1, createTaskV1 } from "@/server/api/v1-mutations";
import { V1_CREATE_OPERATIONS } from "@/server/api/idempotency-fingerprint";
import {
  reserveProjectUpload,
  cancelProjectUpload,
  cleanupProjectUploads,
} from "@/server/files/uploads";
import { saveFileForUser, deleteFileForUser } from "@/server/files";
import { projectFiles, fileUploadIntents } from "@/db/schemas/work";
import { usageCounters } from "@/db/schemas/billing";
import { POST as filePost } from "@/app/api/files/route";
import { POST as clientPost } from "@/app/api/clients/route";
import { GET as clientsGet } from "@/app/api/clients/route";
import { GET as tasksGet } from "@/app/api/tasks/route";
import { GET as filesGet } from "@/app/api/files/route";
import { GET as v1ClientsGet } from "@/app/api/v1/clients/route";
import { listClientsForUser } from "@/server/clients";
import { listActivityForUser, listActivityExportForUser } from "@/server/activity";
import { GET as activityExportGet } from "@/app/api/activity-logs/export/route";
import { PATCH as clientPatch } from "@/app/api/clients/[id]/route";
import { DELETE as fileDelete } from "@/app/api/files/[id]/route";
import { POST as taskPost } from "@/app/api/tasks/route";
import { POST as signPost } from "@/app/api/files/sign/route";
import { POST as contentPost } from "@/app/api/files/uploads/[id]/content/route";
import { POST as logoPost } from "@/app/api/files/branding-content/route";
import { POST as taskContentPost } from "@/app/api/tasks/[id]/attachments/content/route";
import {
  reserveTaskUpload,
  cancelTaskUpload,
  cleanupTaskUploads,
} from "@/server/task-attachments/uploads";
import { saveTaskAttachment, deleteTaskAttachment } from "@/server/task-attachments";
import { taskAttachmentUploadIntents, taskAttachments } from "@/db/schemas/work";
import { uploadProjectContent } from "@/server/files/content";
import { PROJECT_UPLOAD_MAX_BYTES, LOGO_UPLOAD_MAX_BYTES } from "@/config/upload-policy";
import { NextRequest } from "next/server";
const input = clientFormSchema.parse({
  name: "Committed client",
  status: "active",
  company: "Acme",
  contactName: "Alice",
  contactEmail: "",
  contactPhone: "",
  notes: "",
});
const create = () => createClientForUser("a", input);
const events = () => db.select().from(domainEvents).orderBy(asc(domainEvents.version));
const deliveries = () => db.select().from(domainDeliveries);
const only = async (kind: string) => {
  await db.delete(domainDeliveries).where(ne(domainDeliveries.kind, kind));
};
beforeAll(async () => {
  await setup();
  await applyTaskAttachmentOwnershipMigration();
});
afterAll(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  uploadAccess.admin = true;
  uploadAccess.role = "owner";
  effects.rate.mockResolvedValue({ success: true, reset: Date.now() + 60000 });
  effects.upload.mockImplementation(async (options: Record<string, unknown>, bytes: Buffer) => ({
    public_id: options.public_id,
    resource_type: options.resource_type,
    type: "upload",
    version: 123,
    bytes: bytes.length,
    format: options.resource_type === "image" ? "png" : undefined,
  }));
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
  vi.stubEnv("VAPID_PRIVATE_KEY", "");
  vi.stubEnv("CLOUDINARY_API_SECRET", "fixture-only");
  vi.stubEnv("CLOUDINARY_API_KEY", "fixture");
  vi.stubEnv("CLOUDINARY_CLOUD_NAME", "fixture");
  effects.resource.mockImplementation(async (key: string) => ({
    public_id: key,
    resource_type: "image",
    type: "upload",
    version: 123,
    secure_url: "https://res.cloudinary.com/fixture/image/upload/photo.png",
    bytes: 123,
    format: "png",
  }));
  effects.destroy.mockResolvedValue({ result: "ok" });
  effects.http.mockResolvedValue({ status: 200 });
  effects.email.mockResolvedValue({ delivered: true });
  effects.slack.mockResolvedValue({ ok: true, status: 200, body: "ok" });
  await reset();
  await db.batch([
    db.insert(organizations).values([
      { id: "outbox-org", name: "Outbox", slug: "outbox" },
      { id: "foreign-org", name: "Foreign", slug: "foreign" },
    ]),
    db
      .insert(user)
      .values(
        ["a", "b", "foreign"].map((id) => ({ id, name: id, email: `${id}@fixture.invalid` })),
      ),
    db.insert(roles).values({ id: "role", scope: "organization", key: "owner", name: "Owner" }),
    db.insert(organizationMemberships).values([
      { id: "ma", organizationId: "outbox-org", userId: "a", roleId: "role", status: "active" },
      { id: "mb", organizationId: "outbox-org", userId: "b", roleId: "role", status: "active" },
    ]),
    db
      .insert(clients)
      .values({ id: "base-client", organizationId: "outbox-org", name: "Base", status: "active" }),
    db.insert(projects).values({
      id: "project",
      organizationId: "outbox-org",
      clientId: "base-client",
      name: "Project",
      status: "in_progress",
    }),
    db.insert(outboundWebhooks).values({
      id: "hook",
      organizationId: "outbox-org",
      name: "Hook",
      url: "https://fixture.invalid/hook",
      secret: "fixture-secret",
      events: [
        "client.created",
        "client.updated",
        "task.created",
        "task.updated",
        "task.completed",
      ],
    }),
    db.insert(orgIntegrations).values({
      id: "slack",
      organizationId: "outbox-org",
      provider: "slack",
      enabled: true,
      config: { webhookUrl: "https://fixture.invalid/slack" },
    }),
  ]);
  await db.delete(domainEvents);
  await db.delete(auditLogs);
  await db.delete(taskAuditLogs);
});
afterAll(() => vi.unstubAllEnvs());

describe("CF-104 task attachment content and cleanup transactions", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1cAAAAASUVORK5CYII=",
    "base64",
  );
  const prepare = async (upload = true) => {
    const { taskId } = await createTaskForUser(
      "a",
      taskFormSchema.parse({ projectId: "project", title: "Receipt task" }),
    );
    const intent = await reserveTaskUpload("a", taskId, {
      fileName: "safe.png",
      mimeType: "image/png",
      sizeBytes: png.length,
    });
    const request = () =>
      new NextRequest("http://localhost/upload", {
        method: "POST",
        headers: {
          "content-type": "image/png",
          "x-file-name": "safe.png",
          "x-upload-intent": intent.uploadIntentId,
        },
        body: new Uint8Array(png),
      });
    if (upload)
      expect(
        (await taskContentPost(request(), { params: Promise.resolve({ id: taskId }) })).status,
      ).toBe(200);
    effects.resource.mockImplementation(async (key: string) => ({
      public_id: key,
      resource_type: "image",
      type: "upload",
      version: 123,
      format: "png",
      bytes: png.length,
    }));
    return {
      taskId,
      intent,
      request,
      input: { uploadIntentId: intent.uploadIntentId, fileName: "safe.png" },
    };
  };
  it("finalizes uploaded bytes once and queues provider deletion after metadata commit", async () => {
    const p = await prepare();
    const saved = await saveTaskAttachment("a", p.taskId, p.input);
    expect(await saveTaskAttachment("a", p.taskId, p.input)).toEqual(saved);
    expect(await db.select().from(taskAttachments)).toHaveLength(1);
    expect(effects.resource).toHaveBeenCalledTimes(1);
    await deleteTaskAttachment("a", saved.attachmentId, p.taskId);
    expect(effects.destroy).not.toHaveBeenCalled();
    expect((await db.select().from(taskAttachmentUploadIntents))[0].state).toBe("deleting");
    await cleanupTaskUploads();
    expect(effects.destroy).toHaveBeenCalledExactlyOnceWith(
      p.intent.publicId,
      expect.objectContaining({ resource_type: "image", type: "upload" }),
    );
  });
  it("rejects an unverified receipt before metadata insertion", async () => {
    const p = await prepare(false);
    await expect(saveTaskAttachment("a", p.taskId, p.input)).rejects.toThrow();
    expect(effects.resource).not.toHaveBeenCalled();
    expect(await db.select().from(taskAttachments)).toHaveLength(0);
  });
  it("rejects another uploader and recovers canceled uploaded bytes through the worker", async () => {
    const p = await prepare();
    await expect(saveTaskAttachment("b", p.taskId, p.input)).rejects.toThrow();
    expect(effects.resource).not.toHaveBeenCalled();
    await cancelTaskUpload("a", p.taskId, p.intent.uploadIntentId);
    await expect(saveTaskAttachment("a", p.taskId, p.input)).rejects.toThrow();
    await cleanupTaskUploads();
    expect(effects.destroy).toHaveBeenCalledTimes(1);
  });
  it("protects live references from cleanup and preserves committed receipts on cancellation", async () => {
    const p = await prepare();
    await saveTaskAttachment("a", p.taskId, p.input);
    await cancelTaskUpload("a", p.taskId, p.intent.uploadIntentId);
    expect(await cleanupTaskUploads()).toEqual({ examined: 0 });
    expect(effects.destroy).not.toHaveBeenCalled();
  });
  it("retains provider failures for retry and reclaims only after a successful final grace pass", async () => {
    const p = await prepare();
    await cancelTaskUpload("a", p.taskId, p.intent.uploadIntentId);
    effects.destroy.mockRejectedValueOnce(new Error("private"));
    await cleanupTaskUploads();
    let r = (await db.select().from(taskAttachmentUploadIntents))[0];
    expect(r.state).toBe("cleanup");
    expect(r.lastError).toBe("Provider cleanup requires retry.");
    await db
      .update(taskAttachmentUploadIntents)
      .set({ expiresAt: new Date(0), cleanupAfter: new Date(0) });
    await cleanupTaskUploads();
    r = (await db.select().from(taskAttachmentUploadIntents))[0];
    expect(r.state).toBe("cleaned");
    expect(r.lastError).toBeNull();
  });
  it("claims a due receipt once across concurrent workers", async () => {
    const p = await prepare();
    await cancelTaskUpload("a", p.taskId, p.intent.uploadIntentId);
    const results = await Promise.all([cleanupTaskUploads(), cleanupTaskUploads()]);
    expect(results.reduce((n, r) => n + r.examined, 0)).toBe(1);
    expect(effects.destroy).toHaveBeenCalledTimes(1);
  });
  it("denies canceled and missing capabilities before provider transport", async () => {
    const p = await prepare(false);
    await cancelTaskUpload("a", p.taskId, p.intent.uploadIntentId);
    expect(
      (await taskContentPost(p.request(), { params: Promise.resolve({ id: p.taskId }) })).status,
    ).toBe(409);
    const req = p.request();
    req.headers.delete("x-upload-intent");
    expect((await taskContentPost(req, { params: Promise.resolve({ id: p.taskId }) })).status).toBe(
      409,
    );
    expect(effects.upload).not.toHaveBeenCalled();
  });
});
describe("CF-050 bounded task mutations", () => {
  const seedTask = async () => {
    await db.insert(taskRows).values({
      id: "bounded-task",
      organizationId: "outbox-org",
      projectId: "project",
      title: "Bounded task",
      status: "todo",
    });
    await db.delete(domainEvents);
    await db.delete(taskAuditLogs);
  };
  it("accepts 50 distinct comment mentions without external delivery", async () => {
    await seedTask();
    const body = Array.from(
      { length: 50 },
      (_, i) => `<span class="mention" data-id="member-${i}">@Member</span>`,
    ).join("");
    const { commentId } = await createTaskComment("a", "bounded-task", body);
    const [comment] = await db.select().from(taskComments).where(eq(taskComments.id, commentId));
    expect([...comment.body.matchAll(/data-id=/g)]).toHaveLength(50);
    expect(effects.email).not.toHaveBeenCalled();
  });
  it.each([
    "a".repeat(MAX_COMMENT_BYTES + 1),
    "😀".repeat(MAX_COMMENT_BYTES / 4 + 1),
    '<a href="https://example.com">x</a>'.repeat(1000),
    Array.from(
      { length: 51 },
      (_, i) => `<span class="mention" data-id="member-${i}">@Member</span>`,
    ).join(""),
  ])("rejects comment amplification %# before data or outbox writes", async (body) => {
    await seedTask();
    await expect(createTaskComment("a", "bounded-task", body)).rejects.toBeInstanceOf(Error);
    await expect(
      updateTaskComment("a", "bounded-task", "missing-comment", body),
    ).rejects.toBeInstanceOf(Error);
    expect(await db.select().from(taskComments)).toEqual([]);
    expect(await events()).toEqual([]);
    expect(await deliveries()).toEqual([]);
    expect(effects.email).not.toHaveBeenCalled();
  });
  it.each([MAX_COMMENT_BYTES - 1, MAX_COMMENT_BYTES])(
    "persists exactly %i UTF-8 comment bytes and preserves the row after an oversized update",
    async (size) => {
      await seedTask();
      const body = "é".repeat(Math.floor(size / 2)) + (size % 2 ? "a" : "");
      const result = await createTaskComment("a", "bounded-task", body);
      const [before] = await db
        .select()
        .from(taskComments)
        .where(eq(taskComments.id, result.commentId));
      expect(Buffer.byteLength(before.body, "utf8")).toBe(size);
      const beforeEvents = await events();
      expect(beforeEvents.some((event) => event.eventType === "task.comment_added")).toBe(true);
      await expect(
        updateTaskComment("a", "bounded-task", result.commentId, body + "😀"),
      ).rejects.toBeInstanceOf(Error);
      expect(
        (await db.select().from(taskComments).where(eq(taskComments.id, result.commentId)))[0],
      ).toEqual(before);
      expect(await events()).toEqual(beforeEvents);
    },
  );
  it.each([
    { tags: Array(21).fill("tag") },
    { tags: ["😀".repeat(17)] },
    { description: "a".repeat(5001) },
  ])("rejects task field amplification %# on all command paths", async (extra) => {
    const input = { ...taskFormSchema.parse({ title: "Task", projectId: "project" }), ...extra };
    expect(
      (
        await taskPost(
          new NextRequest("http://localhost/api/tasks", {
            method: "POST",
            body: JSON.stringify(input),
          }),
        )
      ).status,
    ).toBe(422);
    await expect(createTaskForUser("a", input)).rejects.toMatchObject({ name: "ZodError" });
    await expect(updateTaskForUser("a", "missing", input)).rejects.toMatchObject({
      name: "ZodError",
    });
    await expect(
      createTaskV1("outbox-org", { title: "Task", projectId: "project", ...extra }),
    ).rejects.toMatchObject({ name: "ZodError" });
    expect(await db.select().from(taskRows)).toEqual([]);
    expect(await events()).toEqual([]);
    expect(await db.select().from(usageCounters)).toEqual([]);
  });
  it("persists the tag count/UTF-8 boundaries through session and public commands", async () => {
    const tags = Array.from({ length: 20 }, (_, i) => `${i}`.padStart(4, "0") + "😀".repeat(15));
    const result = await createTaskForUser(
      "a",
      taskFormSchema.parse({ title: "Task", projectId: "project", tags }),
    );
    expect(
      (await db.select().from(taskRows).where(eq(taskRows.id, result.taskId)))[0].tags,
    ).toEqual(tags);
    await createTaskV1("outbox-org", { title: "Public", projectId: "project", tags });
    expect(await db.select().from(taskRows)).toHaveLength(2);
  });
  it("rejects oversized assignee and task reorder batches before writes", async () => {
    await seedTask();
    const before = await db.select().from(taskRows);
    await expect(
      updateTaskAssigneesForUser("a", "bounded-task", Array(501).fill("b")),
    ).rejects.toBeInstanceOf(Error);
    const ids = Array.from({ length: 1001 }, (_, i) => `task-${i}`);
    await expect(reorderTasksInColumnForUser("a", "column", ids, ids)).rejects.toBeInstanceOf(
      Error,
    );
    expect(await db.select().from(taskRows)).toEqual(before);
    expect(await events()).toEqual([]);
    expect(await deliveries()).toEqual([]);
  });
  it("updates 100 columns in a single scoped statement and retains the foreign column", async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `column-${String(i).padStart(3, "0")}`);
    await db.insert(taskBoardColumns).values([
      ...ids.map((id, position) => ({
        id,
        organizationId: "outbox-org",
        name: id,
        color: "#000000",
        position,
      })),
      {
        id: "foreign-column",
        organizationId: "foreign-org",
        name: "Private",
        color: "#000000",
        position: 777,
      },
    ]);
    const updates = vi.spyOn(db, "update");
    try {
      await reorderBoardColumnsForUser("a", ids.toReversed());
      expect(updates).toHaveBeenCalledOnce();
    } finally {
      updates.mockRestore();
    }
    const rows = await db.select().from(taskBoardColumns).orderBy(asc(taskBoardColumns.position));
    expect(rows.slice(0, 100).map((row) => row.id)).toEqual(ids.toReversed());
    expect(rows.at(-1)).toMatchObject({ id: "foreign-column", position: 777 });
    const before = await db.select().from(taskBoardColumns).orderBy(taskBoardColumns.id);
    const tooMany = [...ids, "extra"];
    await expect(reorderBoardColumnsForUser("a", tooMany)).rejects.toMatchObject({
      name: "ZodError",
    });
    expect(
      (
        await columnReorderPatch(
          new Request("http://localhost/api/task-columns/reorder", {
            method: "PATCH",
            body: JSON.stringify({ orderedIds: tooMany }),
          }),
        )
      ).status,
    ).toBe(422);
    expect(await db.select().from(taskBoardColumns).orderBy(taskBoardColumns.id)).toEqual(before);
  });
  it("retains the foreign-ID ignore behavior without cross-tenant column writes", async () => {
    await db.insert(taskBoardColumns).values([
      {
        id: "own-column",
        organizationId: "outbox-org",
        name: "Own",
        color: "#000000",
        position: 5,
      },
      {
        id: "foreign-column",
        organizationId: "foreign-org",
        name: "Foreign",
        color: "#000000",
        position: 9,
      },
    ]);
    await reorderBoardColumnsForUser("a", ["foreign-column", "own-column"]);
    const rows = await db.select().from(taskBoardColumns).orderBy(taskBoardColumns.id);
    expect(rows.find((row) => row.id === "own-column")?.position).toBe(1);
    expect(rows.find((row) => row.id === "foreign-column")?.position).toBe(9);
  });
  it("rejects oversized JSON before task/comment writes or idempotency claims", async () => {
    const body = "x".repeat(MAX_TASK_MUTATION_BYTES + 1);
    for (const handler of [taskPost, publicTaskPost]) {
      const response = await handler(
        new NextRequest("http://localhost/api/tasks", {
          method: "POST",
          body,
          headers: { "content-length": "1", "idempotency-key": "bounded-key" },
        }),
      );
      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({ code: "REQUEST_TOO_LARGE" });
    }
    expect(
      (
        await commentPost(
          new NextRequest("http://localhost/api/tasks/comments", { method: "POST", body }),
          { params: Promise.resolve({ id: "missing" }) },
        )
      ).status,
    ).toBe(413);
    expect(await db.select().from(taskRows)).toEqual([]);
    expect(await db.select().from(taskComments)).toEqual([]);
    expect(await db.select().from(apiIdempotencyKeys)).toEqual([]);
    expect(await events()).toEqual([]);
    expect(await deliveries()).toEqual([]);
  });
});
describe("CF-048 bounded database pagination", () => {
  it("preserves the fixed activity CSV export window without opening the interactive limit", async () => {
    await db.insert(auditLogs).values([
      {
        id: "pagination-audit",
        organizationId: "outbox-org",
        actorUserId: "a",
        action: "fixture.event",
        entityType: "client",
        entityId: "base-client",
        metadata: { name: "Export fixture" },
      },
      {
        id: "pagination-audit-foreign",
        organizationId: "foreign-org",
        actorUserId: "foreign",
        action: "fixture.event",
        entityType: "client",
        metadata: { name: "Private foreign audit" },
      },
    ]);
    await expect(listActivityForUser("a", { pageSize: 5000 })).rejects.toMatchObject({
      name: "ZodError",
    });
    const result = await listActivityExportForUser("a");
    expect(result?.pagination.pageSize).toBe(5000);
    expect(result?.entries).toHaveLength(1);
    const response = await activityExportGet(
      new NextRequest("http://localhost/api/activity-logs/export"),
    );
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("Export fixture");
    expect(body).not.toContain("Private foreign audit");
  });
  const request = (query: string) => new NextRequest(`http://localhost/api/clients?${query}`);
  const seed = async () => {
    await db.insert(clients).values([
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `pagination-${i}`,
        organizationId: "outbox-org",
        name: `Client ${i}`,
        status: "active",
        createdAt: new Date(`2020-01-0${i + 1}T00:00:00Z`),
      })),
      {
        id: "pagination-foreign",
        organizationId: "foreign-org",
        name: "AAA foreign private",
        status: "active",
      },
    ]);
  };
  it.each([
    "page=-1",
    "page=1.5",
    "page=Infinity",
    "pageSize=201",
    "page=52&pageSize=200",
    "pageSize=10&pageSize=20",
  ])("rejects invalid internal pagination %s", async (query) => {
    for (const handler of [clientsGet, tasksGet, filesGet]) {
      const response = await handler(request(query));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
    }
    expect(await events()).toEqual([]);
  });
  it.each(["limit=1.5", "limit=Infinity", "offset=10001", "offset=Infinity"])(
    "rejects invalid v1 pagination %s",
    async (query) => {
      expect((await v1ClientsGet(request(query))).status).toBe(422);
    },
  );
  it("returns the actual second page with matching metadata and tenant scope", async () => {
    await seed();
    const response = await clientsGet(request("page=2&pageSize=2&sort=name&order=asc"));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.clients.map((row: { id: string }) => row.id)).toEqual([
      "pagination-1",
      "pagination-2",
    ]);
    expect(data.pagination).toMatchObject({
      page: 2,
      pageSize: 2,
      total: 4,
      pageCount: 2,
      hasNextPage: false,
      hasPreviousPage: true,
    });
    expect(JSON.stringify(data)).not.toContain("AAA foreign private");
  });
  it("returns an empty valid page without labeling it as an earlier page", async () => {
    const response = await clientsGet(request("page=2&pageSize=10"));
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.clients).toEqual([]);
    expect(data.pagination).toMatchObject({
      page: 2,
      pageSize: 10,
      total: 1,
      pageCount: 1,
      hasNextPage: false,
      hasPreviousPage: true,
    });
  });
  it("applies the validated v1 limit/offset to scoped SQL", async () => {
    await seed();
    const response = await v1ClientsGet(request("limit=2&offset=1"));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.limit).toBe(2);
    expect(data.offset).toBe(1);
    expect(data.data.map((row: { id: string }) => row.id)).toEqual([
      "pagination-2",
      "pagination-1",
    ]);
    expect(JSON.stringify(data)).not.toContain("AAA foreign private");
  });
  it("validates direct service calls and preserves bounded selector requests", async () => {
    for (const options of [{ page: Infinity }, { pageSize: 501 }, { page: 22, pageSize: 500 }])
      await expect(listClientsForUser("a", options)).rejects.toMatchObject({ name: "ZodError" });
    const data = await listClientsForUser("a", { pageSize: 500 });
    expect(data.clients).toHaveLength(1);
    expect(data.pagination.pageSize).toBe(500);
  });
});

describe("CF-047 real API error boundaries", () => {
  const request = (body: string, method = "POST") =>
    new NextRequest("http://localhost/api/clients", {
      method,
      headers: { "content-type": "application/json" },
      body,
    });
  it.each(["{", "", '{"name":}'])("rejects malformed JSON before persistence: %j", async (body) => {
    const response = await clientPost(request(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_JSON" });
    expect(await db.select().from(clients)).toHaveLength(1);
    expect(await events()).toEqual([]);
  });
  it.each([null, [], true, "bad", { ...input, name: 123 }])(
    "rejects invalid input with 422 and no writes: %j",
    async (body) => {
      const response = await clientPost(request(JSON.stringify(body)));
      expect(response.status).toBe(422);
      expect(await db.select().from(clients)).toHaveLength(1);
      expect(await events()).toEqual([]);
    },
  );
  it("keeps a domain permission denial at 403", async () => {
    uploadAccess.role = "client";
    const response = await clientPost(request(JSON.stringify(input)));
    expect(response.status).toBe(403);
    expect(await db.select().from(clients)).toHaveLength(1);
    expect(await events()).toEqual([]);
  });
  it.each(["missing-client", "foreign-client"])(
    "returns the same scoped 404 for %s",
    async (id) => {
      await db.insert(clients).values({
        id: "foreign-client",
        organizationId: "foreign-org",
        name: "Private foreign name",
        status: "active",
      });
      const before = await events();
      const response = await clientPatch(request(JSON.stringify(input), "PATCH"), {
        params: Promise.resolve({ id }),
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({
        error: "Client not found.",
        code: "NOT_FOUND",
      });
      expect(await events()).toEqual(before);
      expect(
        (await db.select().from(clients).where(eq(clients.id, "foreign-client")))[0].name,
      ).toBe("Private foreign name");
    },
  );
  it("maps a missing file in the actual deletion service to 404", async () => {
    const response = await fileDelete(
      new NextRequest("http://localhost/api/files/missing", { method: "DELETE" }),
      { params: Promise.resolve({ id: "missing" }) },
    );
    expect(response.status).toBe(404);
    expect(effects.destroy).not.toHaveBeenCalled();
  });
  it("rejects date-shaped objects before coercion can throw a 500", async () => {
    const response = await taskPost(
      request(
        JSON.stringify({
          title: "Task",
          projectId: "project",
          status: "todo",
          dueDate: { toString: 3, valueOf: 4 },
        }),
      ),
    );
    expect(response.status).toBe(422);
    expect(await events()).toEqual([]);
  });
  it("keeps unexpected database failures at an opaque 500 with full rollback", async () => {
    const logging = vi.spyOn(console, "error").mockImplementation(() => {});
    await raw(
      `create trigger cf047_reject before insert on ${table("clients")} for each row execute function ${table("reject_change")}()`,
    );
    try {
      const response = await clientPost(request(JSON.stringify(input)));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "An unexpected error occurred." });
      expect(await db.select().from(clients)).toHaveLength(1);
      expect(await events()).toEqual([]);
      expect(logging).toHaveBeenCalledOnce();
    } finally {
      await raw(`drop trigger cf047_reject on ${table("clients")}`);
      logging.mockRestore();
    }
  });
});

describe("CF-044 durable project storage lifecycle", () => {
  it("reconciles historical committed orphans idempotently while retaining live and unbound legacy receipts", async () => {
    const input = await prepare();
    const orphan = await reserveProjectUpload("outbox-org", "project", "a", "old.png", "image/png");
    const legacy = await reserveProjectUpload(
      "outbox-org",
      "project",
      "a",
      "legacy.png",
      "image/png",
    );
    await db
      .update(fileUploadIntents)
      .set({ state: "committed" })
      .where(eq(fileUploadIntents.id, orphan.uploadIntentId));
    await db
      .update(fileUploadIntents)
      .set({ state: "committed", resourceType: null })
      .where(eq(fileUploadIntents.id, legacy.uploadIntentId));
    await reconcileDeletedFileReceipts();
    await reconcileDeletedFileReceipts();
    const receipts = await db.select().from(fileUploadIntents);
    expect(receipts.find((i) => i.id === input.uploadIntentId)?.state).toBe("committed");
    expect(receipts.find((i) => i.id === legacy.uploadIntentId)?.state).toBe("committed");
    expect(receipts.find((i) => i.id === orphan.uploadIntentId)?.state).toBe("deleting");
    await cleanupProjectUploads();
    expect(effects.destroy).toHaveBeenCalledExactlyOnceWith(orphan.publicId, {
      resource_type: "image",
      type: "upload",
      invalidate: true,
      timeout: 30000,
    });
  });
  const prepare = async () => {
    const intent = await reserveProjectUpload(
      "outbox-org",
      "project",
      "a",
      "image.png",
      "image/png",
    );
    await db
      .update(fileUploadIntents)
      .set({ contentVerifiedAt: new Date() })
      .where(eq(fileUploadIntents.id, intent.uploadIntentId));
    const input = {
      uploadIntentId: intent.uploadIntentId,
      storageKey: intent.publicId,
      projectId: "project",
      fileName: "image.png",
    };
    const { fileId } = await saveFileForUser("a", input);
    return { ...input, fileId };
  };
  const receipt = async () => (await db.select().from(fileUploadIntents))[0];
  const due = async () => db.update(fileUploadIntents).set({ cleanupAfter: new Date(0) });
  it("commits metadata removal, deletion receipt and actor audit before contacting the provider", async () => {
    const input = await prepare();
    await deleteFileForUser("a", input.fileId);
    expect(effects.destroy).not.toHaveBeenCalled();
    expect(await db.select().from(projectFiles)).toEqual([]);
    expect(await receipt()).toMatchObject({ state: "deleting", storageKey: input.storageKey });
    expect(
      await db.select().from(auditLogs).where(eq(auditLogs.action, "file.deleted")),
    ).toMatchObject([{ actorUserId: "a", entityId: input.fileId }]);
    await expect(saveFileForUser("a", input)).rejects.toMatchObject({ name: "UploadIntentError" });
    await cleanupProjectUploads();
    expect(effects.destroy).toHaveBeenCalledTimes(1);
  });
  it.each(["receipt", "audit"])(
    "rolls back metadata and receipt if the %s write fails",
    async (boundary) => {
      const input = await prepare();
      const relation = boundary === "receipt" ? "file_upload_intents" : "audit_logs";
      const operation = boundary === "receipt" ? "update" : "insert";
      await raw(`create trigger cf044_failure before ${operation} on ${table(relation)}
      for each row execute function ${table("reject_change")}()`);
      try {
        await expect(deleteFileForUser("a", input.fileId)).rejects.toThrow();
        expect(await db.select().from(projectFiles)).toHaveLength(1);
        expect((await receipt()).state).toBe("committed");
        expect(
          await db.select().from(auditLogs).where(eq(auditLogs.action, "file.deleted")),
        ).toEqual([]);
        expect(effects.destroy).not.toHaveBeenCalled();
      } finally {
        await raw(`drop trigger cf044_failure on ${table(relation)}`);
      }
    },
  );
  it.each(["error", "timeout"])(
    "retries provider %s after committed removal without restoring broken metadata",
    async (failure) => {
      const input = await prepare();
      await deleteFileForUser("a", input.fileId);
      if (failure === "error") effects.destroy.mockResolvedValueOnce({ result: "error" });
      else effects.destroy.mockRejectedValueOnce(new Error("private provider credential"));
      await cleanupProjectUploads();
      expect(await receipt()).toMatchObject({
        state: "deleting",
        cleanupToken: null,
        lastError: "Provider cleanup requires retry.",
      });
      expect(await db.select().from(projectFiles)).toEqual([]);
      await due();
      effects.destroy.mockResolvedValue({ result: "not found" });
      await cleanupProjectUploads();
      expect(await receipt()).toMatchObject({ state: "deleting", lastError: null });
    },
  );
  it("repeats deletion after provider success but failed database acknowledgement", async () => {
    const input = await prepare();
    await deleteFileForUser("a", input.fileId);
    effects.destroy.mockImplementationOnce(async () => {
      await raw(`create trigger cf044_ack_failure before update on ${table("file_upload_intents")}
        for each row execute function ${table("reject_change")}()`);
      return { result: "ok" };
    });
    try {
      await expect(cleanupProjectUploads()).rejects.toThrow();
    } finally {
      await raw(`drop trigger cf044_ack_failure on ${table("file_upload_intents")}`);
    }
    expect((await receipt()).cleanupToken).toBeTruthy();
    await due();
    effects.destroy.mockResolvedValue({ result: "not found" });
    await cleanupProjectUploads();
    expect(effects.destroy).toHaveBeenCalledTimes(2);
    expect((await receipt()).cleanupToken).toBeNull();
  });
  it("reclaims an expired worker lease and prevents a stale worker from acknowledging its replacement", async () => {
    const input = await prepare();
    await deleteFileForUser("a", input.fileId);
    effects.destroy.mockImplementationOnce(async () => {
      await db
        .update(fileUploadIntents)
        .set({ cleanupToken: "replacement-lease", lastError: "replacement" });
      return { result: "ok" };
    });
    await cleanupProjectUploads();
    expect(await receipt()).toMatchObject({
      cleanupToken: "replacement-lease",
      lastError: "replacement",
    });
    await due();
    await cleanupProjectUploads();
    expect(await receipt()).toMatchObject({ cleanupToken: null, lastError: null });
  });
  it("does not let a stale worker overwrite a replacement lease on failure", async () => {
    const input = await prepare();
    await deleteFileForUser("a", input.fileId);
    effects.destroy.mockImplementationOnce(async () => {
      await db
        .update(fileUploadIntents)
        .set({ cleanupToken: "replacement-lease", lastError: "replacement" });
      throw new Error("old failure");
    });
    await cleanupProjectUploads();
    expect(await receipt()).toMatchObject({
      cleanupToken: "replacement-lease",
      lastError: "replacement",
    });
  });
  it("claims a deletion only once across concurrent workers", async () => {
    const input = await prepare();
    await deleteFileForUser("a", input.fileId);
    const results = await Promise.all([cleanupProjectUploads(), cleanupProjectUploads()]);
    expect(results.map((r) => r.examined).sort()).toEqual([0, 1]);
    expect(effects.destroy).toHaveBeenCalledTimes(1);
  });
  it("keeps retrying through the late-upload window then retires the receipt", async () => {
    const input = await prepare();
    await deleteFileForUser("a", input.fileId);
    await cleanupProjectUploads();
    expect((await receipt()).state).toBe("deleting");
    await db.update(fileUploadIntents).set({ expiresAt: new Date(0), cleanupAfter: new Date(0) });
    await cleanupProjectUploads();
    expect((await receipt()).state).toBe("cleaned");
    expect(await cleanupProjectUploads()).toEqual({ examined: 0 });
  });
  it("preserves a cleanup receipt after a project cascade", async () => {
    await prepare();
    await db.delete(projects).where(eq(projects.id, "project"));
    expect(await db.select().from(projectFiles)).toEqual([]);
    expect((await receipt()).state).toBe("deleting");
    await cleanupProjectUploads();
    expect(effects.destroy).toHaveBeenCalledTimes(1);
  });
  it("never cleans a receipt while live metadata still references its key", async () => {
    await prepare();
    await db.update(fileUploadIntents).set({ state: "deleting", cleanupAfter: new Date(0) });
    expect(await cleanupProjectUploads()).toEqual({ examined: 0 });
    expect(effects.destroy).not.toHaveBeenCalled();
  });
  it("reclaims an uploaded asset whose metadata transaction rolled back", async () => {
    const intent = await reserveProjectUpload(
      "outbox-org",
      "project",
      "a",
      "image.png",
      "image/png",
    );
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    // Exercise the real authenticated byte gate before injecting a database failure.
    await uploadProjectContent(
      "a",
      intent.uploadIntentId,
      new Request("http://localhost", {
        method: "POST",
        headers: { "content-type": "image/png", "x-file-name": "image.png" },
        body: bytes,
      }),
    );
    await raw(`create trigger cf044_metadata_failure before insert on ${table("project_files")}
      for each row execute function ${table("reject_change")}()`);
    try {
      await expect(
        saveFileForUser("a", {
          uploadIntentId: intent.uploadIntentId,
          storageKey: intent.publicId,
          projectId: "project",
          fileName: "image.png",
        }),
      ).rejects.toThrow();
    } finally {
      await raw(`drop trigger cf044_metadata_failure on ${table("project_files")}`);
    }
    expect((await receipt()).state).toBe("pending");
    expect(await db.select().from(projectFiles)).toEqual([]);
    await db.update(fileUploadIntents).set({ expiresAt: new Date(0), cleanupAfter: new Date(0) });
    await cleanupProjectUploads();
    expect((await receipt()).state).toBe("cleaned");
    expect(effects.destroy).toHaveBeenCalledTimes(3);
  });
});

describe("CF-043 bounded upload transport", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  const reserve = () =>
    reserveProjectUpload("outbox-org", "project", "a", "photo.png", "image/png", png.length);
  const request = (
    body: Uint8Array = png,
    mime = "image/png",
    extra: Record<string, string> = {},
  ) =>
    new Request("http://localhost/api/files/content", {
      method: "POST",
      headers: { "content-type": mime, "x-file-name": "photo.png", ...extra },
      body: body as BodyInit,
    });
  const content = (
    id: string,
    body: Uint8Array = png,
    mime = "image/png",
    extra: Record<string, string> = {},
  ) => contentPost(request(body, mime, extra), { params: Promise.resolve({ id }) });
  const sign = (body: unknown) =>
    signPost(
      new NextRequest("http://localhost/api/files/sign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  it("reserves quota before returning a short-lived authenticated URL without provider signing credentials", async () => {
    const response = await sign({
      projectId: "project",
      fileName: "photo.png",
      mimeType: "image/png",
      sizeBytes: png.length,
    });
    expect(response.status).toBe(200);
    const cap = await response.json();
    expect(cap.uploadUrl).toBe(`/api/files/uploads/${cap.uploadIntentId}/content`);
    expect(cap.maxBytes).toBe(PROJECT_UPLOAD_MAX_BYTES);
    for (const key of ["signature", "apiKey", "cloudName"]) expect(cap).not.toHaveProperty(key);
    const [intent] = await db.select().from(fileUploadIntents);
    expect(intent.uploadProtocol).toBe("bounded-v1");
    expect(intent.expiresAt.getTime() - intent.createdAt.getTime()).toBeCloseTo(15 * 60000, -1);
    expect(effects.upload).not.toHaveBeenCalled();
  });
  it.each(["missing", "foreign-project"])(
    "does not reserve or expose a provider capability for project %s",
    async (projectId) => {
      const response = await sign({ projectId, fileName: "photo.png", mimeType: "image/png" });
      expect(response.status).toBe(409);
      expect(await db.select().from(fileUploadIntents)).toEqual([]);
      expect(effects.upload).not.toHaveBeenCalled();
    },
  );
  it("denies the next reservation at project capacity before uploading", async () => {
    for (let i = 0; i < 5; i++) await reserve();
    const response = await sign({
      projectId: "project",
      fileName: "photo.png",
      mimeType: "image/png",
    });
    expect(response.status).toBe(402);
    expect(await db.select().from(fileUploadIntents)).toHaveLength(5);
    expect(effects.upload).not.toHaveBeenCalled();
  });
  it("rejects an oversized declared file before allocating capacity", async () => {
    expect(
      (
        await sign({
          projectId: "project",
          fileName: "photo.png",
          mimeType: "image/png",
          sizeBytes: PROJECT_UPLOAD_MAX_BYTES + 1,
        })
      ).status,
    ).toBe(413);
    expect(await db.select().from(fileUploadIntents)).toEqual([]);
  });
  it.each([
    { fileName: "x.svg", mimeType: "image/svg+xml" },
    { fileName: "x.exe", mimeType: "application/octet-stream" },
    { fileName: "x.png", mimeType: "application/pdf" },
  ])("rejects unsupported declared type $fileName before reservation", async (fields) => {
    expect((await sign({ projectId: "project", ...fields })).status).toBe(415);
    expect(await db.select().from(fileUploadIntents)).toEqual([]);
  });
  it.each([{}, { "content-length": "1" }] as Record<string, string>[])(
    "rejects an actual oversized body despite headers %j before provider upload",
    async (headers) => {
      const intent = await reserve();
      expect(
        (
          await content(
            intent.uploadIntentId,
            new Uint8Array(PROJECT_UPLOAD_MAX_BYTES + 1),
            "image/png",
            headers,
          )
        ).status,
      ).toBe(413);
      expect(effects.upload).not.toHaveBeenCalled();
      expect((await db.select().from(fileUploadIntents))[0].contentVerifiedAt).toBeNull();
    },
  );
  it("rejects a disguised SVG body even with an allowed PNG MIME and filename", async () => {
    const intent = await reserve();
    expect(
      (await content(intent.uploadIntentId, Buffer.from('<svg onload="evil()"/>'))).status,
    ).toBe(415);
    expect(effects.upload).not.toHaveBeenCalled();
  });
  it("requires the server content marker before finalization and commits after a bounded upload", async () => {
    const intent = await reserve();
    const input = {
      uploadIntentId: intent.uploadIntentId,
      projectId: "project",
      storageKey: intent.publicId,
      fileName: "Photo",
    };
    await expect(saveFileForUser("a", input)).rejects.toMatchObject({ name: "UploadIntentError" });
    expect(effects.resource).not.toHaveBeenCalled();
    const response = await content(intent.uploadIntentId);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ publicId: intent.publicId });
    expect((await db.select().from(fileUploadIntents))[0].contentVerifiedAt).toBeInstanceOf(Date);
    expect(effects.upload.mock.calls[0][0]).toMatchObject({
      public_id: intent.publicId,
      resource_type: "image",
      overwrite: false,
      type: "upload",
    });
    await expect(saveFileForUser("a", input)).resolves.toHaveProperty("fileId");
    expect(await db.select().from(projectFiles)).toHaveLength(1);
  });
  it.each(["expired", "cancelled", "legacy", "archived"])(
    "rejects %s reservations before provider upload",
    async (change) => {
      const intent = await reserve();
      if (change === "expired")
        await db.update(fileUploadIntents).set({ expiresAt: new Date("2000-01-01") });
      if (change === "cancelled")
        await cancelProjectUpload("outbox-org", "a", intent.uploadIntentId);
      if (change === "legacy") await db.update(fileUploadIntents).set({ uploadProtocol: null });
      if (change === "archived")
        await db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, "project"));
      expect((await content(intent.uploadIntentId)).status).toBe(409);
      expect(effects.upload).not.toHaveBeenCalled();
    },
  );
  it("rejects another uploader and a file-write denial before receiving provider content", async () => {
    const intent = await reserve();
    await expect(uploadProjectContent("b", intent.uploadIntentId, request())).rejects.toMatchObject(
      { name: "UploadIntentError" },
    );
    uploadAccess.role = "client";
    expect((await content(intent.uploadIntentId)).status).toBe(403);
    expect(effects.upload).not.toHaveBeenCalled();
  });
  it("preserves pending state and sanitizes provider failures without content certification", async () => {
    const intent = await reserve();
    effects.upload.mockRejectedValue(new Error("private provider response"));
    const response = await content(intent.uploadIntentId);
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private provider response");
    expect((await db.select().from(fileUploadIntents))[0].contentVerifiedAt).toBeNull();
  });
  it("throttles before reading or forwarding upload bytes", async () => {
    const intent = await reserve();
    effects.rate.mockResolvedValue({ success: false, reset: Date.now() + 60000 });
    expect((await content(intent.uploadIntentId)).status).toBe(429);
    expect(effects.upload).not.toHaveBeenCalled();
  });
  it("requires settings administrator access and a fixed branding scope", async () => {
    uploadAccess.admin = false;
    expect((await sign({ folder: "org-logos", resourceType: "image" })).status).toBe(403);
    expect((await logoPost(request())).status).toBe(403);
    uploadAccess.admin = true;
    expect((await sign({ folder: "../../other", resourceType: "image" })).status).toBe(422);
    expect(effects.upload).not.toHaveBeenCalled();
  });
  it("enforces the logo byte/type policy before upload and returns a server-derived URL for a valid image", async () => {
    expect((await logoPost(request(new Uint8Array(LOGO_UPLOAD_MAX_BYTES + 1)))).status).toBe(413);
    expect((await logoPost(request(Buffer.from("<svg/>")))).status).toBe(415);
    expect(effects.upload).not.toHaveBeenCalled();
    const response = await logoPost(request());
    expect(response.status).toBe(200);
    expect((await response.json()).logoUrl).toMatch(
      /^https:\/\/res\.cloudinary\.com\/fixture\/image\/upload\/v123\/clientflow\/outbox-org\/org-logos\//,
    );
  });
  it("applies the same byte gate and authorized task scope to attachment transport", async () => {
    const { taskId } = await createTaskForUser(
      "a",
      taskFormSchema.parse({ projectId: "project", title: "Upload task" }),
    );
    const params = { params: Promise.resolve({ id: taskId }) };
    const intent = await reserveTaskUpload("a", taskId, {
      fileName: "photo.png",
      mimeType: "image/png",
      sizeBytes: png.length,
    });
    const taskRequest = (bytes: Uint8Array = png) => {
      const req = request(bytes);
      req.headers.set("x-upload-intent", intent.uploadIntentId);
      return req;
    };
    expect((await taskContentPost(taskRequest(Buffer.from("<svg/>")), params)).status).toBe(415);
    expect(effects.upload).not.toHaveBeenCalled();
    const response = await taskContentPost(taskRequest(), params);
    expect(response.status).toBe(200);
    expect((await response.json()).publicId).toContain(`/tasks/${taskId}/`);
    expect(
      (await taskContentPost(taskRequest(), { params: Promise.resolve({ id: "foreign-task" }) }))
        .status,
    ).toBe(409);
  });
});

describe("CF-042 project asset ownership", () => {
  const prepare = async (
    mime = "image/png",
    owner = "a",
    projectId = "project",
    org = "outbox-org",
  ) => {
    const name =
      mime === "application/pdf"
        ? "upload.pdf"
        : mime === "video/mp4"
          ? "upload.mp4"
          : mime === "audio/mpeg"
            ? "upload.mp3"
            : mime === "image/jpeg"
              ? "upload.jpg"
              : "upload.png";
    const signed = await reserveProjectUpload(org, projectId, owner, name, mime);
    // These CF-042 receipt fixtures represent content accepted by the bounded
    // transport; CF-043 cases below exercise the actual byte endpoint.
    await db
      .update(fileUploadIntents)
      .set({ contentVerifiedAt: new Date() })
      .where(eq(fileUploadIntents.id, signed.uploadIntentId));
    return {
      uploadIntentId: signed.uploadIntentId,
      projectId,
      storageKey: signed.publicId,
      fileName: "Verified file",
    };
  };
  const post = (input: unknown) =>
    filePost(
      new NextRequest("http://localhost/api/files", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    );
  it("ignores arbitrary browser metadata and persists only the bound provider identity and metadata", async () => {
    const input = await prepare();
    const response = await post({
      ...input,
      storageUrl: "javascript:alert(1)",
      mimeType: { forged: true },
      sizeBytes: -50,
    });
    expect(response.status).toBe(201);
    expect((await db.select().from(projectFiles))[0]).toMatchObject({
      storageKey: input.storageKey,
      resourceType: "image",
      mimeType: "image/png",
      sizeBytes: 123,
      storageUrl: `https://res.cloudinary.com/fixture/image/upload/v123/${input.storageKey}.png`,
    });
    expect(effects.resource).toHaveBeenCalledExactlyOnceWith(input.storageKey, {
      resource_type: "image",
      type: "upload",
    });
  });
  it.each(["user", "project", "organization"])(
    "rejects an intent belonging to another %s before provider lookup",
    async (scope) => {
      if (scope === "organization")
        await db.batch([
          db.insert(clients).values({
            id: "foreign-client",
            organizationId: "foreign-org",
            name: "Foreign",
            status: "active",
          }),
          db.insert(projects).values({
            id: "foreign-project",
            organizationId: "foreign-org",
            clientId: "foreign-client",
            name: "Foreign",
            status: "in_progress",
          }),
          db.insert(organizationMemberships).values({
            id: "mf",
            organizationId: "foreign-org",
            userId: "foreign",
            roleId: "role",
            status: "active",
          }),
        ]);
      if (scope === "project")
        await db.insert(projects).values({
          id: "other-project",
          organizationId: "outbox-org",
          clientId: "base-client",
          name: "Other",
          status: "in_progress",
        });
      const input = await prepare(
        "image/png",
        scope === "user" ? "b" : scope === "organization" ? "foreign" : "a",
        scope === "project"
          ? "other-project"
          : scope === "organization"
            ? "foreign-project"
            : "project",
        scope === "organization" ? "foreign-org" : "outbox-org",
      );
      const response = await post({ ...input, projectId: "project" });
      expect(response.status).toBe(409);
      expect(effects.resource).not.toHaveBeenCalled();
      expect(await db.select().from(projectFiles)).toEqual([]);
    },
  );
  it("rejects a foreign key even if a malformed stored intent repeats that exact key", async () => {
    const input = await prepare();
    const foreignKey = input.storageKey.replace("outbox-org", "foreign-org");
    await db.update(fileUploadIntents).set({ storageKey: foreignKey });
    expect((await post({ ...input, storageKey: foreignKey })).status).toBe(409);
    expect(effects.resource).not.toHaveBeenCalled();
    expect(effects.destroy).not.toHaveBeenCalled();
  });
  it.each([
    { public_id: "other-asset" },
    { resource_type: "raw" },
    { type: "authenticated" },
    { version: 0 },
    { bytes: -1 },
    { bytes: 1.5 },
    { format: "../html" },
  ])(
    "fails closed on mismatching provider evidence %j without consuming the intent",
    async (change) => {
      const input = await prepare();
      effects.resource.mockResolvedValue({
        public_id: input.storageKey,
        resource_type: "image",
        type: "upload",
        version: 123,
        bytes: 123,
        format: "png",
        ...change,
      });
      const response = await post(input);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: "UPLOAD_VERIFICATION_UNAVAILABLE" });
      expect(await db.select().from(projectFiles)).toEqual([]);
      expect((await db.select().from(fileUploadIntents))[0].state).toBe("pending");
      expect(
        await db.select().from(usageCounters).where(eq(usageCounters.featureKey, "files_uploaded")),
      ).toEqual([]);
    },
  );
  it("does not probe another resource namespace when the reserved asset is missing or lookup is unavailable", async () => {
    const input = await prepare();
    effects.resource.mockRejectedValue({ http_code: 404 });
    expect((await post(input)).status).toBe(409);
    expect(effects.resource).toHaveBeenCalledTimes(1);
    effects.resource.mockRejectedValue({ http_code: 503, message: "private provider response" });
    const response = await post(input);
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private provider response");
    expect(await db.select().from(projectFiles)).toEqual([]);
  });
  it.each([
    { mime: "image/jpeg", resource: "image", format: "jpg", storedMime: "image/jpeg" },
    { mime: "video/mp4", resource: "video", format: "mp4", storedMime: "video/mp4" },
    { mime: "audio/mpeg", resource: "video", format: "mp3", storedMime: "audio/mpeg" },
    {
      mime: "application/pdf",
      resource: "raw",
      format: undefined,
      storedMime: "application/octet-stream",
    },
  ])(
    "deletes verified $mime using its reserved resource instead of the stored MIME",
    async ({ mime, resource, format, storedMime }) => {
      const input = await prepare(mime);
      effects.resource.mockResolvedValue({
        public_id: input.storageKey,
        resource_type: resource,
        type: "upload",
        version: 123,
        bytes: 5,
        format,
      });
      const { fileId } = await saveFileForUser("a", input);
      expect((await db.select().from(projectFiles))[0].mimeType).toBe(storedMime);
      await db.update(projectFiles).set({ mimeType: "text/forged" });
      await deleteFileForUser("a", fileId);
      expect(effects.destroy).not.toHaveBeenCalled();
      await cleanupProjectUploads();
      expect(effects.destroy).toHaveBeenCalledExactlyOnceWith(input.storageKey, {
        resource_type: resource,
        type: "upload",
        invalidate: true,
        timeout: 30000,
      });
      expect(await db.select().from(projectFiles)).toEqual([]);
    },
  );
  it.each(["foreign key", "missing intent", "missing resource"])(
    "blocks deletion with %s and retains metadata for review",
    async (change) => {
      const input = await prepare();
      const { fileId } = await saveFileForUser("a", input);
      await db
        .update(projectFiles)
        .set(
          change === "foreign key"
            ? { storageKey: input.storageKey.replace("outbox-org", "foreign-org") }
            : change === "missing intent"
              ? { uploadIntentId: null }
              : { resourceType: null },
        );
      await expect(deleteFileForUser("a", fileId)).rejects.toMatchObject({
        name: "UnverifiedFileAssetError",
      });
      expect(effects.destroy).not.toHaveBeenCalled();
      expect(await db.select().from(projectFiles)).toHaveLength(1);
    },
  );
  it("retains a durable deletion receipt when the provider fails to acknowledge deletion", async () => {
    const input = await prepare();
    const { fileId } = await saveFileForUser("a", input);
    effects.destroy.mockResolvedValue({ result: "error" });
    await deleteFileForUser("a", fileId);
    expect(await db.select().from(projectFiles)).toHaveLength(0);
    await cleanupProjectUploads();
    expect((await db.select().from(fileUploadIntents))[0]).toMatchObject({
      state: "deleting",
      lastError: "Provider cleanup requires retry.",
      cleanupToken: null,
    });
  });
  it("cleans only the reserved UUID key across namespaces after resource substitution is rejected", async () => {
    const input = await prepare();
    effects.resource.mockRejectedValue({ http_code: 404 });
    expect((await post(input)).status).toBe(409);
    await cancelProjectUpload("outbox-org", "a", input.uploadIntentId);
    await cleanupProjectUploads();
    expect(
      effects.destroy.mock.calls.map(([key, options]) => [key, options.resource_type]),
    ).toEqual([
      [input.storageKey, "image"],
      [input.storageKey, "video"],
      [input.storageKey, "raw"],
    ]);
  });
  it("will not use a forged abandoned-upload key during cleanup", async () => {
    const input = await prepare();
    await db.update(fileUploadIntents).set({ storageKey: "foreign/asset" });
    await cancelProjectUpload("outbox-org", "a", input.uploadIntentId);
    await cleanupProjectUploads();
    expect(effects.destroy).not.toHaveBeenCalled();
    expect((await db.select().from(fileUploadIntents))[0].lastError).toBe(
      "Provider cleanup requires retry.",
    );
  });
  it("requires new verification evidence for legacy pending intents instead of guessing their resource", async () => {
    const input = await prepare();
    await db.update(fileUploadIntents).set({ resourceType: null });
    expect((await post(input)).status).toBe(409);
    expect(effects.resource).not.toHaveBeenCalled();
  });
});

describe("CF-041 stable mutation results despite delivery failure", () => {
  const prepare = async () => {
    const signed = await reserveProjectUpload(
      "outbox-org",
      "project",
      "a",
      "photo.png",
      "image/png",
    );
    // Receipt/outbox fixtures start after bounded transport verification.
    await db
      .update(fileUploadIntents)
      .set({ contentVerifiedAt: new Date() })
      .where(eq(fileUploadIntents.id, signed.uploadIntentId));
    return {
      uploadIntentId: signed.uploadIntentId,
      projectId: "project",
      storageKey: signed.publicId,
      storageUrl: "https://ignored.invalid/forged",
      fileName: "Photo",
      mimeType: "image/png",
      sizeBytes: 999,
    };
  };
  const postFile = (input: unknown) =>
    filePost(
      new NextRequest("http://localhost/api/files", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    );
  const fileUsage = async () =>
    (await db.select().from(usageCounters).where(eq(usageCounters.featureKey, "files_uploaded")))[0]
      ?.usedValue ?? 0;
  it("returns HTTP success and the same file on retry while delivery is unavailable, then recovers", async () => {
    const input = await prepare();
    effects.email.mockRejectedValue(new Error("provider unavailable"));
    await raw(
      `alter table ${table("notifications")} add constraint cf024_reject check(false) not valid`,
    );
    const response = await postFile(input);
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(effects.email).not.toHaveBeenCalled();
    expect(await db.select().from(auditLogs)).toMatchObject([
      { actorUserId: "a", action: "file.uploaded", entityId: result.fileId },
    ]);
    const original = await deliveries();
    expect(original).toHaveLength(4);
    expect((await drainDomainOutbox(20)).failed).toBe(4);
    const retry = await postFile(input);
    expect(retry.status).toBe(201);
    expect(await retry.json()).toEqual(result);
    expect(await db.select().from(projectFiles)).toHaveLength(1);
    expect(await fileUsage()).toBe(1);
    expect((await db.select().from(fileUploadIntents))[0].state).toBe("committed");
    expect((await deliveries()).map((d) => d.id).sort()).toEqual(original.map((d) => d.id).sort());
    await raw(`alter table ${table("notifications")} drop constraint cf024_reject`);
    effects.email.mockResolvedValue({ delivered: true });
    await db
      .update(domainDeliveries)
      .set({ availableAt: sql`clock_timestamp()-interval '1 second'` });
    await drainDomainOutbox(20);
    expect((await deliveries()).every((d) => d.state === "delivered")).toBe(true);
    expect(await db.select().from(notifications)).toHaveLength(2);
  });
  it.each(["domain_deliveries", "audit_logs"])(
    "rolls back file, quota and intent if %s cannot commit, allowing safe retry",
    async (name) => {
      const input = await prepare();
      await raw(`alter table ${table(name)} add constraint cf024_reject check(false) not valid`);
      await expect(saveFileForUser("a", input)).rejects.toThrow();
      expect(await db.select().from(projectFiles)).toEqual([]);
      expect(await fileUsage()).toBe(0);
      expect((await db.select().from(fileUploadIntents))[0].state).toBe("pending");
      expect(await events()).toEqual([]);
      expect(await deliveries()).toEqual([]);
      await raw(`alter table ${table(name)} drop constraint cf024_reject`);
      await expect(saveFileForUser("a", input)).resolves.toHaveProperty("fileId");
      expect(await db.select().from(projectFiles)).toHaveLength(1);
      expect(await fileUsage()).toBe(1);
    },
  );
  it("recovers a lost commit acknowledgement without creating a second file or losing delivery intents", async () => {
    const input = await prepare();
    const batch = db.batch.bind(db);
    vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
      await batch(queries);
      throw new Error("Commit acknowledgement lost");
    });
    try {
      const result = await saveFileForUser("a", input);
      expect((await db.select().from(projectFiles))[0].id).toBe(result.fileId);
      expect(await saveFileForUser("a", input)).toEqual(result);
      expect(await fileUsage()).toBe(1);
      expect(await events()).toHaveLength(1);
      expect(await deliveries()).toHaveLength(4);
    } finally {
      vi.restoreAllMocks();
    }
  });
  it("concurrent HTTP finalization retries share one file, charge, audit and destination set", async () => {
    const input = await prepare();
    const responses = await Promise.all([postFile(input), postFile(input)]);
    expect(responses.map((r) => r.status)).toEqual([201, 201]);
    const bodies = await Promise.all(responses.map((r) => r.json()));
    expect(bodies[0]).toEqual(bodies[1]);
    expect(await db.select().from(projectFiles)).toHaveLength(1);
    expect(await fileUsage()).toBe(1);
    expect(await events()).toHaveLength(1);
    expect(await db.select().from(auditLogs)).toHaveLength(1);
    expect(await deliveries()).toHaveLength(4);
  });
  it.each(["deleted file", "archived project", "revoked member"])(
    "does not disclose queued uploads after %s",
    async (change) => {
      const input = await prepare();
      await saveFileForUser("a", input);
      if (change === "deleted file") await db.delete(projectFiles);
      if (change === "archived project")
        await db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, "project"));
      if (change === "revoked member")
        await db.update(organizationMemberships).set({ status: "suspended" });
      await db.delete(domainEvents).where(ne(domainEvents.entityType, "file"));
      await drainDomainOutbox(20);
      expect(effects.email).not.toHaveBeenCalled();
      expect(await db.select().from(notifications)).toEqual([]);
      expect((await deliveries()).every((d) => d.state === "skipped")).toBe(true);
    },
  );
  it("client create/update succeed without invoking unavailable delivery and preserve one created record", async () => {
    effects.email.mockRejectedValue(new Error("provider unavailable"));
    await raw(
      `alter table ${table("notifications")} add constraint cf024_reject check(false) not valid`,
    );
    const response = await clientPost(
      new NextRequest("http://localhost/api/clients", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    );
    expect(response.status).toBe(201);
    const { clientId } = await response.json();
    await expect(
      updateClientForUser("a", clientId, { ...input, name: "Updated" }),
    ).resolves.toMatchObject({ clientId });
    expect(effects.email).not.toHaveBeenCalled();
    await drainDomainOutbox(20);
    expect((await deliveries()).some((d) => d.state === "pending")).toBe(true);
    expect(await db.select().from(clients)).toHaveLength(2);
    expect((await db.select().from(clients).where(eq(clients.id, clientId)))[0].name).toBe(
      "Updated",
    );
  });
});

describe("CF-040 durable domain side effects", () => {
  it("preserves readable activity values from committed predecessor rows", async () => {
    const { taskId } = await createTaskForUser(
      "a",
      taskFormSchema.parse({ projectId: "project", title: "Parent", tags: ["old"] }),
    );
    await db.delete(taskAuditLogs);
    await updateTaskForUser(
      "a",
      taskId,
      taskFormSchema.parse({
        projectId: "project",
        title: "Parent",
        status: "in_progress",
        dueDate: new Date("2026-12-10T00:00:00Z"),
        tags: ["new"],
      }),
    );
    const entries = await db.select().from(taskAuditLogs);
    const message = (action: string) => {
      const row = entries.find((e) => e.action === action)!;
      return formatActivityMessage(
        action,
        row.oldValues as Record<string, unknown>,
        row.newValues as Record<string, unknown>,
      );
    };
    expect(message("status.changed")).toBe("changed status from To Do to In Progress");
    expect(message("tags.changed")).toBe("added #new and removed #old");
    expect(message("dueDate.changed")).toBe("set due date to Dec 10");
    const { taskId: child } = await createSubtaskForUser("a", taskId, "Child");
    await deleteSubtaskForUser("a", child, taskId);
    const [deleted] = await db
      .select()
      .from(taskAuditLogs)
      .where(eq(taskAuditLogs.action, "subtask.deleted"));
    expect(
      formatActivityMessage(
        deleted.action,
        deleted.oldValues as Record<string, unknown>,
        deleted.newValues as Record<string, unknown>,
      ),
    ).toBe('deleted subtask "Child"');
  });
  it("atomically captures comment activity and restricts mentions to eligible tenant members", async () => {
    const { taskId } = await createTaskForUser(
      "a",
      taskFormSchema.parse({ projectId: "project", title: "Discussion", assigneeUserId: "a" }),
    );
    await db.delete(domainEvents);
    await db.delete(taskAuditLogs);
    await createTaskComment(
      "a",
      taskId,
      '<p>Hello <span class="mention" data-id="b">@b</span> <span class="mention" data-id="foreign">@foreign</span><script>bad()</script></p>',
    );
    expect((await events()).map((e) => e.eventType)).toEqual([
      "task.comment_added",
      "task.mentioned",
    ]);
    expect(
      (await deliveries()).filter((d) => d.kind === "email").map((d) => d.destinationId),
    ).toEqual(["b"]);
    expect(await db.select().from(taskAuditLogs)).toMatchObject([
      { action: "comment.added", actorUserId: "a", taskId },
    ]);
    await drainDomainOutbox(20);
    expect(effects.email).toHaveBeenCalledTimes(1);
    expect(effects.email.mock.calls[0][0].html).not.toContain("<script>");
    expect((await db.select().from(notifications)).map((n) => n.userId)).toEqual(["b"]);
  });
  it("rolls back a comment and all its delivery intents when task activity insertion fails", async () => {
    const { taskId } = await createTaskForUser(
      "a",
      taskFormSchema.parse({ projectId: "project", title: "Discussion", assigneeUserId: "b" }),
    );
    await db.delete(domainEvents);
    await db.delete(taskAuditLogs);
    await db.delete(auditLogs);
    await raw(
      `alter table ${table("task_audit_logs")} add constraint cf024_reject check(false) not valid`,
    );
    await expect(createTaskComment("a", taskId, "<p>Must roll back</p>")).rejects.toThrow();
    expect(await db.select().from(taskComments)).toEqual([]);
    expect(await events()).toEqual([]);
    expect(await deliveries()).toEqual([]);
    expect(await db.select().from(auditLogs)).toEqual([]);
  });
  it("retains permanent webhook failures for review without retrying a rejected request", async () => {
    await create();
    await only("webhook");
    effects.http.mockResolvedValue({ status: 400 });
    await drainDomainOutbox(5);
    await drainDomainOutbox(5);
    expect(effects.http).toHaveBeenCalledTimes(1);
    expect((await deliveries())[0]).toMatchObject({
      state: "dead",
      attempts: 1,
      lastError: "Delivery requires operator review.",
    });
  });
  it("does not leak user actor context into a later system/API-key mutation", async () => {
    await create();
    await createClientV1("outbox-org", { name: "System", status: "active" });
    expect((await events()).find((e) => e.payload.name === "System")?.actorUserId).toBeNull();
    expect((await events()).find((e) => e.payload.name === "Committed client")?.actorUserId).toBe(
      "a",
    );
  });
  it("persists audit and delivery intents with the mutation without sending in the request", async () => {
    const { clientId } = await create();
    const [event] = await events();
    expect(event).toMatchObject({
      entityId: clientId,
      eventType: "client.created",
      actorUserId: "a",
    });
    expect(await db.select().from(auditLogs)).toMatchObject([
      { id: event.id, actorUserId: "a", action: "client.created" },
    ]);
    expect(await deliveries()).toHaveLength(5);
    expect(effects.http).not.toHaveBeenCalled();
    expect(effects.email).not.toHaveBeenCalled();
    // A later invocation needs no memory from the request that committed.
    await drainDomainOutbox(20);
    expect((await deliveries()).every((d) => d.state === "delivered")).toBe(true);
    expect(effects.http).toHaveBeenCalledTimes(1);
    expect(effects.email).toHaveBeenCalledTimes(2);
    expect(await db.select().from(notifications)).toHaveLength(2);
  });
  it.each(["domain_deliveries", "audit_logs"])(
    "rolls the domain row and event head back when %s fails",
    async (name) => {
      const beforeClients = await db.select().from(clients);
      const beforeHeads = await db.select().from(domainEventHeads);
      await raw(`alter table ${table(name)} add constraint cf024_reject check(false) not valid`);
      await expect(create()).rejects.toThrow();
      expect(await db.select().from(clients)).toEqual(beforeClients);
      expect(await events()).toEqual([]);
      expect(await deliveries()).toEqual([]);
      expect(await db.select().from(auditLogs)).toEqual([]);
      expect(await db.select().from(domainEventHeads)).toEqual(beforeHeads);
    },
  );
  it("reclaims an interrupted worker's lease and fences its old acknowledgement", async () => {
    await create();
    await only("webhook");
    const first = (await claimDomainDelivery())!;
    await db
      .update(domainDeliveries)
      .set({ leaseExpiresAt: sql`clock_timestamp()-interval '1 second'` })
      .where(eq(domainDeliveries.id, first.id));
    const second = (await claimDomainDelivery())!;
    expect(second.id).toBe(first.id);
    expect(second.claimToken).not.toBe(first.claimToken);
    expect(second.attempts).toBe(2);
    expect(await finishDomainDelivery(first, "delivered")).toBe(false);
    await dispatchDomainDelivery(second);
    expect(await finishDomainDelivery(second, "delivered")).toBe(true);
    expect((await deliveries())[0].state).toBe("delivered");
  });
  it("reuses the same delivery ID and signed payload after acceptance followed by a lost acknowledgement", async () => {
    await create();
    await only("webhook");
    const first = (await claimDomainDelivery())!;
    await dispatchDomainDelivery(first); // Simulate termination before the acknowledgement.
    await db
      .update(domainDeliveries)
      .set({ leaseExpiresAt: sql`clock_timestamp()-interval '1 second'` })
      .where(eq(domainDeliveries.id, first.id));
    await drainDomainOutbox(2);
    expect(effects.http).toHaveBeenCalledTimes(2);
    const [one, two] = effects.http.mock.calls.map((call) => call[1]);
    expect(two.body).toBe(one.body);
    expect(two.headers["X-ClientFlow-Delivery"]).toBe(first.id);
    expect(two.headers["X-ClientFlow-Signature"]).toBe(one.headers["X-ClientFlow-Signature"]);
  });
  it("stores deterministic local notifications once even after another worker invocation", async () => {
    await create();
    await only("notification");
    await drainDomainOutbox(10);
    await drainDomainOutbox(10);
    const jobs = await deliveries();
    const notices = await db.select().from(notifications);
    expect(notices).toHaveLength(2);
    expect(notices.map((n) => n.id).sort()).toEqual(jobs.map((j) => j.id).sort());
    expect(jobs.every((j) => j.state === "delivered")).toBe(true);
  });
  it("persists retry backoff and leaves other destinations independent", async () => {
    await create();
    effects.http.mockRejectedValue(new Error("secret provider response must not persist"));
    await drainDomainOutbox(20);
    const jobs = await deliveries();
    const hook = jobs.find((j) => j.kind === "webhook")!;
    expect(hook).toMatchObject({
      state: "pending",
      attempts: 1,
      lastError: "Delivery failed; retry scheduled.",
    });
    expect(hook.availableAt.getTime()).toBeGreaterThan(Date.now() - 1000);
    expect(jobs.filter((j) => j.kind !== "webhook").every((j) => j.state === "delivered")).toBe(
      true,
    );
  });
  it("stops retrying after its bounded budget and retains a reviewable dead row", async () => {
    await create();
    await only("webhook");
    await db.update(domainDeliveries).set({ attempts: 11 });
    effects.http.mockRejectedValue(new Error("unavailable"));
    await drainDomainOutbox(2);
    expect((await deliveries())[0]).toMatchObject({ state: "dead", attempts: 12 });
  });
  it("does not let two workers claim the same available delivery", async () => {
    await create();
    await only("webhook");
    const claims = await Promise.all([claimDomainDelivery(), claimDomainDelivery()]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });
  it("keeps per-entity destination ordering while an earlier event is retrying", async () => {
    await updateClientForUser("a", "base-client", input);
    await updateClientForUser("a", "base-client", { ...input, name: "Later" });
    await only("webhook");
    const first = (await claimDomainDelivery())!;
    await failDomainDelivery(first);
    expect(await claimDomainDelivery()).toBeUndefined();
    await db
      .update(domainDeliveries)
      .set({ availableAt: sql`clock_timestamp()-interval '1 second'` })
      .where(eq(domainDeliveries.id, first.id));
    await drainDomainOutbox(5);
    expect((await deliveries()).every((d) => d.state === "delivered")).toBe(true);
  });
  it("does not deliver queued personal alerts after membership revocation", async () => {
    await createTaskForUser(
      "a",
      taskFormSchema.parse({ projectId: "project", title: "Assigned", assigneeUserId: "b" }),
    );
    await db
      .update(organizationMemberships)
      .set({ status: "suspended" })
      .where(eq(organizationMemberships.userId, "b"));
    await drainDomainOutbox(20);
    expect(effects.email).not.toHaveBeenCalled();
    expect(
      (await deliveries())
        .filter((d) => ["email", "notification"].includes(d.kind))
        .every((d) => d.state === "skipped"),
    ).toBe(true);
  });
  it("observes late notification preferences and current destination ownership", async () => {
    await create();
    await db.insert(notificationPreferences).values({
      id: "pref",
      organizationId: "outbox-org",
      userId: "b",
      eventKey: "client_created",
      inAppEnabled: false,
      emailEnabled: false,
    });
    await db
      .update(outboundWebhooks)
      .set({ organizationId: "foreign-org" })
      .where(eq(outboundWebhooks.id, "hook"));
    await drainDomainOutbox(20);
    expect(effects.http).not.toHaveBeenCalled();
    expect(effects.email).toHaveBeenCalledTimes(1);
    expect(await db.select().from(notifications)).toMatchObject([{ userId: "a" }]);
  });
  it("schedules only newly assigned members, not promotions or reorders", async () => {
    const { taskId } = await createTaskForUser(
      "a",
      taskFormSchema.parse({ projectId: "project", title: "Task", assigneeUserId: "a" }),
    );
    await db.delete(domainEvents);
    await updateTaskAssigneesForUser("a", taskId, ["b", "a"]);
    expect((await events()).filter((e) => e.eventType === "task.assigned")).toHaveLength(1);
    await drainDomainOutbox(20);
    expect(effects.email).toHaveBeenCalledTimes(1);
    await updateTaskAssigneesForUser("a", taskId, ["a", "b"]);
    await drainDomainOutbox(20);
    expect(effects.email).toHaveBeenCalledTimes(1);
  });
  it("stores the event snapshot instead of reading a later task title for delivery", async () => {
    const { taskId } = await createTaskForUser(
      "a",
      taskFormSchema.parse({ projectId: "project", title: "Original", assigneeUserId: "b" }),
    );
    await updateTaskForUser(
      "a",
      taskId,
      taskFormSchema.parse({ projectId: "project", title: "Renamed" }),
    );
    await drainDomainOutbox(20);
    expect(effects.email.mock.calls[0][0].html).toContain("Original");
  });
  it("commits v1 replay and outbox intents together without recreating effects on replay", async () => {
    const body = JSON.stringify({ name: "API", status: "active" });
    const handler = vi.fn(async (execution) => ({
      status: 201,
      body: await createClientV1("outbox-org", { name: "API", status: "active" }, execution),
    }));
    const request = () =>
      new Request("http://localhost/api/v1/clients", {
        method: "POST",
        headers: { "idempotency-key": "outbox-key" },
        body,
      });
    expect(
      (await withIdempotency(request(), "outbox-org", body, handler, V1_CREATE_OPERATIONS.clients))
        .status,
    ).toBe(201);
    const first = await events();
    const jobs = await deliveries();
    const replay = await withIdempotency(
      request(),
      "outbox-org",
      body,
      handler,
      V1_CREATE_OPERATIONS.clients,
    );
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(await events()).toEqual(first);
    expect(await deliveries()).toEqual(jobs);
  });
  it("prevents a delivery from referencing another tenant's event", async () => {
    await create();
    const [event] = await events();
    await expect(
      db.insert(domainDeliveries).values({
        eventId: event.id,
        organizationId: "foreign-org",
        kind: "webhook",
        destinationId: "other-hook",
      }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
  });
  it("retains monotonically increasing aggregate versions after payload retention cleanup", async () => {
    await updateClientForUser("a", "base-client", input);
    const [event] = await events();
    await db.update(domainDeliveries).set({ state: "delivered", completedAt: new Date() });
    await db.update(domainEvents).set({ createdAt: sql`clock_timestamp()-interval '91 days'` });
    await pruneDomainOutbox();
    expect(await events()).toEqual([]);
    await updateClientForUser("a", "base-client", { ...input, name: "Next" });
    expect((await events())[0].version).toBeGreaterThan(event.version);
    expect(await db.select().from(auditLogs)).toHaveLength(2);
  });
});
