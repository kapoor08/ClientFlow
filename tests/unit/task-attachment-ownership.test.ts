// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
const mock = vi.hoisted(() => ({
  access: vi.fn(),
  query: vi.fn(),
  resource: vi.fn(),
  destroy: vi.fn(),
  execute: vi.fn(),
  rate: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/server/task-attachments/access", () => ({ verifyTaskAttachmentAccess: mock.access }));
vi.mock("@/server/third-party/cloudinary", () => ({
  cloudinary: { api: { resource: mock.resource }, uploader: { destroy: mock.destroy } },
}));
vi.mock("@/server/rate-limit", () => ({ uploadRatelimit: { limit: mock.rate } }));
vi.mock("@/server/db/client", () => {
  const query = (kind: string) => {
    let where: unknown, values: unknown;
    const chain = {
      from: () => chain,
      limit: () => chain,
      where: (v: unknown) => {
        where = v;
        return chain;
      },
      set: (v: unknown) => {
        values = v;
        return chain;
      },
      values: (v: unknown) => {
        values = v;
        return chain;
      },
      returning: () => chain,
      then: (resolve: (v: unknown) => unknown, reject: (v: unknown) => unknown) =>
        Promise.resolve()
          .then(() => mock.query(kind, where, values))
          .then(resolve, reject),
    };
    return chain;
  };
  return {
    db: {
      select: () => query("select"),
      insert: () => query("insert"),
      update: () => query("update"),
      execute: mock.execute,
    },
  };
});
import {
  pendingTaskUpload,
  verifiedTaskUpload,
  verifiedTaskAttachmentTarget,
  cleanupTaskUploads,
  reserveTaskUpload,
  cancelTaskUpload,
} from "@/server/task-attachments/uploads";
import { finalizeTaskAttachmentSchema } from "@/schemas/task-attachments";
const id = "92bb42f7-f47e-4144-8daf-d8c16bd30893";
const key = `clientflow/org-a/tasks/task-a/${id}`;
const url = `https://res.cloudinary.com/fixture/image/upload/v1/${key}.png`;
const receipt = () => ({
  id,
  organizationId: "org-a",
  taskId: "task-a",
  userId: "user-a",
  storageKey: key,
  resourceType: "image",
  state: "pending",
  contentVerifiedAt: new Date(),
  verifiedUrl: url,
  verifiedMime: "image/png",
  verifiedBytes: 8,
});
const asset = () => ({
  public_id: key,
  resource_type: "image",
  type: "upload",
  version: 1,
  format: "png",
  bytes: 8,
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CLOUDINARY_CLOUD_NAME", "fixture");
  mock.access.mockResolvedValue({ organizationId: "org-a" });
  mock.rate.mockResolvedValue({ success: true });
  mock.resource.mockResolvedValue(asset());
  mock.destroy.mockResolvedValue({ result: "ok" });
});
describe("CF-104 task attachment ownership", () => {
  it.each([
    "storageKey",
    "storageUrl",
    "mimeType",
    "sizeBytes",
    "resourceType",
    "organizationId",
    "uploadedByUserId",
  ])("rejects caller-controlled %s in finalization", (field) => {
    expect(
      finalizeTaskAttachmentSchema.safeParse({
        uploadIntentId: id,
        fileName: "image.png",
        [field]: "forged",
      }).success,
    ).toBe(false);
  });
  it("scopes pending receipt lookup to actor, tenant, task, state and database expiry", async () => {
    mock.query.mockResolvedValue([receipt()]);
    await pendingTaskUpload("user-a", "task-a", id);
    const query = new PgDialect().sqlToQuery(mock.query.mock.calls[0][1]);
    expect(query.params).toEqual(
      expect.arrayContaining([id, "org-a", "task-a", "user-a", "pending"]),
    );
    expect(query.sql).toContain("expires_at");
    expect(query.sql).toContain("clock_timestamp()");
  });
  it("denies missing and unauthorized receipts before provider access", async () => {
    mock.query.mockResolvedValue([]);
    await expect(verifiedTaskUpload("foreign-user", "foreign-task", id)).rejects.toThrow();
    mock.access.mockResolvedValue(null);
    await expect(verifiedTaskUpload("user-a", "task-a", id)).rejects.toThrow();
    expect(mock.resource).not.toHaveBeenCalled();
  });
  it.each(["cleanup", "deleting", "cleaned", "committed"])(
    "denies non-pending %s without a bound attachment",
    async (state) => {
      mock.query.mockResolvedValueOnce([{ ...receipt(), state }]).mockResolvedValueOnce([]);
      await expect(verifiedTaskUpload("user-a", "task-a", id)).rejects.toThrow();
      expect(mock.resource).not.toHaveBeenCalled();
    },
  );
  it("denies missing content attestation", async () => {
    mock.query
      .mockResolvedValueOnce([{ ...receipt(), contentVerifiedAt: null }])
      .mockResolvedValueOnce([]);
    await expect(verifiedTaskUpload("user-a", "task-a", id)).rejects.toThrow();
    expect(mock.resource).not.toHaveBeenCalled();
  });
  it.each([
    { public_id: "foreign-key" },
    { resource_type: "raw" },
    { type: "authenticated" },
    { bytes: 9 },
    { bytes: 4194305 },
    { version: 2 },
    { version: 0 },
    { format: "jpg" },
  ])("rejects provider substitution %j", async (change) => {
    mock.query
      .mockResolvedValueOnce([receipt()])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([receipt()]);
    mock.resource.mockResolvedValue({ ...asset(), ...change });
    await expect(verifiedTaskUpload("user-a", "task-a", id)).rejects.toThrow();
  });
  it("uses canonical provider metadata and ignores provider-supplied URL", async () => {
    mock.query
      .mockResolvedValueOnce([receipt()])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([receipt()]);
    mock.resource.mockResolvedValue({ ...asset(), secure_url: "https://evil.example/" });
    expect((await verifiedTaskUpload("user-a", "task-a", id)).asset).toEqual({
      storageUrl: url,
      mimeType: "image/png",
      sizeBytes: 8,
      resourceType: "image",
    });
    expect(mock.resource).toHaveBeenCalledWith(
      key,
      expect.objectContaining({ resource_type: "image", type: "upload" }),
    );
  });
  it("returns a committed attachment id for retry without another provider request", async () => {
    mock.query
      .mockResolvedValueOnce([{ ...receipt(), state: "committed" }])
      .mockResolvedValueOnce([{ id: "attachment" }]);
    expect((await verifiedTaskUpload("user-a", "task-a", id)).existingId).toBe("attachment");
    expect(mock.resource).not.toHaveBeenCalled();
  });
  it.each([null, "foreign-key"])(
    "denies unbound/foreign destructive targets %s",
    async (intent) => {
      await expect(
        verifiedTaskAttachmentTarget({
          organizationId: "org-a",
          taskId: "task-a",
          uploadedByUserId: "user-a",
          storageProvider: "cloudinary",
          storageKey: key,
          resourceType: "image",
          uploadIntentId: intent,
        }),
      ).rejects.toThrow();
      expect(mock.destroy).not.toHaveBeenCalled();
    },
  );
  it("requires a committed matching receipt before returning a deletion target", async () => {
    mock.query.mockResolvedValue([]);
    await expect(
      verifiedTaskAttachmentTarget({
        organizationId: "org-a",
        taskId: "task-a",
        uploadedByUserId: "user-a",
        storageProvider: "cloudinary",
        storageKey: key,
        resourceType: "image",
        uploadIntentId: id,
      }),
    ).rejects.toThrow();
  });
  it("rate limits reservation before creating database evidence", async () => {
    mock.rate.mockResolvedValue({ success: false });
    await expect(
      reserveTaskUpload("user-a", "task-a", {
        fileName: "x.png",
        mimeType: "image/png",
        sizeBytes: 8,
      }),
    ).rejects.toMatchObject({ status: 429 });
    expect(mock.query).not.toHaveBeenCalled();
  });
  it("cancels only an actor-owned pending receipt", async () => {
    mock.query.mockResolvedValue([]);
    await cancelTaskUpload("user-a", "task-a", id);
    const q = new PgDialect().sqlToQuery(mock.query.mock.calls[0][1]);
    expect(q.params).toEqual(expect.arrayContaining([id, "org-a", "task-a", "user-a", "pending"]));
    expect(mock.destroy).not.toHaveBeenCalled();
  });
  it.each([true, false])(
    "cleans only exact leased namespace; final pass %s",
    async (final_pass) => {
      mock.execute.mockResolvedValue({
        rows: [
          {
            id,
            organization_id: "org-a",
            task_id: "task-a",
            storage_key: key,
            resource_type: "image",
            state: "cleanup",
            final_pass,
          },
        ],
      });
      mock.query.mockResolvedValue([]);
      await cleanupTaskUploads();
      expect(mock.destroy).toHaveBeenCalledWith(
        key,
        expect.objectContaining({
          resource_type: "image",
          type: "upload",
          invalidate: true,
          timeout: 30000,
        }),
      );
      expect(mock.query.mock.calls[0][2]).toMatchObject({
        state: final_pass ? "cleaned" : "cleanup",
        cleanupToken: null,
      });
      const q = new PgDialect().sqlToQuery(mock.query.mock.calls[0][1]);
      expect(q.sql).toContain("cleanup_token");
    },
  );
  it("retains failed provider cleanup for retry without exposing provider errors", async () => {
    mock.execute.mockResolvedValue({
      rows: [
        {
          id,
          organization_id: "org-a",
          task_id: "task-a",
          storage_key: key,
          resource_type: "image",
          state: "deleting",
          final_pass: true,
        },
      ],
    });
    mock.query.mockResolvedValue([]);
    mock.destroy.mockRejectedValue(new Error("provider secret"));
    await cleanupTaskUploads();
    expect(mock.query.mock.calls[0][2]).toMatchObject({
      lastError: "Provider cleanup requires retry.",
      cleanupToken: null,
    });
    expect(mock.query.mock.calls[0][2]).not.toHaveProperty("state");
  });
  it("never destroys a claimed key outside its exact receipt namespace", async () => {
    mock.execute.mockResolvedValue({
      rows: [
        {
          id,
          organization_id: "org-a",
          task_id: "task-a",
          storage_key: "foreign",
          resource_type: "image",
          state: "cleanup",
          final_pass: true,
        },
      ],
    });
    mock.query.mockResolvedValue([]);
    await cleanupTaskUploads();
    expect(mock.destroy).not.toHaveBeenCalled();
  });
});
