// SQL triggers are exercised in the PostgreSQL suite; these fakes test authorization and input handling.
vi.mock("@/server/outbox/commit", async () => {
  const { db } = await import("@/server/db/client");
  return {
    commitDomainMutation: vi.fn(
      async (_actor: unknown, query: PromiseLike<unknown>) => await query,
    ),
    commitDomainBatch: vi.fn(async (_actor: unknown, queries: never) => await db.batch(queries)),
    commitTenantMutation: vi.fn(
      async (_organization: unknown, _actor: unknown, query: PromiseLike<unknown>) => await query,
    ),
    commitTenantBatch: vi.fn(
      async (_organization: unknown, _actor: unknown, queries: never) => await db.batch(queries),
    ),
  };
});
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  limit: vi.fn(),
  orderBy: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  context: vi.fn(),
  enforceLimit: vi.fn(),
}));

vi.mock("@/server/db/client", () => {
  const query = {
    from: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: mocks.limit,
    orderBy: mocks.orderBy,
  };
  return {
    db: {
      select: vi.fn(() => query),
      insert: vi.fn(() => ({ values: mocks.values })),
      update: vi.fn(() => ({ set: mocks.set })),
    },
  };
});
vi.mock("@/db/schema", () => ({ tasks: {}, taskComments: {}, taskAuditLogs: {}, projects: {} }));
vi.mock("@/db/auth-schema", () => ({ user: {} }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/notifications/data", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/email/triggers", () => ({
  onTaskCommentAdded: vi.fn(),
  onTaskMentioned: vi.fn(),
}));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  enforceCommentLimit: mocks.enforceLimit,
}));
vi.mock("@/server/integrations/broadcasts", () => ({
  broadcastTaskActivity: vi.fn().mockResolvedValue(undefined),
}));

import { createTaskComment, listTaskComments, updateTaskComment } from "@/server/task-comments";

const payload = '<p>Hello<img src=x onerror="alert(1)"></p><script>alert(1)</script>';

describe("task comment sanitization at the service boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.limit.mockReset();
    mocks.context.mockResolvedValue({ organizationId: "org-1", roleKey: "admin" });
    mocks.limit.mockResolvedValue([]);
    mocks.limit.mockResolvedValueOnce([{ id: "task-1", title: "Task" }]);
    mocks.values.mockResolvedValue(undefined);
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    mocks.enforceLimit.mockResolvedValue(null);
  });

  it("sanitizes a direct create before storing the comment", async () => {
    await createTaskComment("user-1", "task-1", payload);
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: "task-1",
        authorUserId: "user-1",
        body: "<p>Hello</p>",
      }),
    );
  });
  it.each([49, 50])("accepts %i distinct sanitized mentions", async (count) => {
    const body = Array.from(
      { length: count },
      (_, i) => `<span class="mention" data-id="user-${i}">@User</span>`,
    ).join("");
    await createTaskComment("user-1", "task-1", body);
    expect(mocks.values).toHaveBeenCalledOnce();
    expect((mocks.values.mock.calls[0][0].body.match(/data-id=/g) ?? []).length).toBe(count);
  });

  it.each([
    "a".repeat(65537),
    "😀".repeat(16385),
    '<a href="https://example.com">x</a>'.repeat(1000),
    Array.from(
      { length: 51 },
      (_, i) => `<span class="mention" data-id="user-${i}">@User</span>`,
    ).join(""),
  ])(
    "rejects raw/sanitized byte or mention amplification %# before SQL/quota/effects",
    async (body) => {
      await expect(createTaskComment("user-1", "task-1", body)).rejects.toMatchObject({
        name: expect.stringMatching(/ZodError|DomainError/),
      });
      await expect(updateTaskComment("user-1", "task-1", "comment-1", body)).rejects.toMatchObject({
        name: expect.stringMatching(/ZodError|DomainError/),
      });
      expect(mocks.context).not.toHaveBeenCalled();
      expect(mocks.values).not.toHaveBeenCalled();
      expect(mocks.set).not.toHaveBeenCalled();
      expect(mocks.enforceLimit).not.toHaveBeenCalled();
    },
  );

  it("sanitizes a direct update before storing the comment", async () => {
    mocks.limit.mockResolvedValueOnce([{ authorUserId: "user-1" }]);
    await updateTaskComment("user-1", "task-1", "comment-1", payload);
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ body: "<p>Hello</p>" }));
  });

  it("sanitizes legacy stored comments before returning them to the renderer/editor", async () => {
    mocks.orderBy.mockReturnValue({ limit: mocks.limit });
    mocks.limit.mockResolvedValueOnce([{ id: "legacy-comment", body: payload, authorName: "Ada" }]);
    await expect(listTaskComments("user-1", "task-1")).resolves.toEqual([
      { id: "legacy-comment", body: "<p>Hello</p>", authorName: "Ada" },
    ]);
  });
});
