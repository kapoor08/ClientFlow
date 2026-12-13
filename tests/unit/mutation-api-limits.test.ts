// @vitest-environment node
import { beforeEach, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  key: vi.fn(),
  mutate: vi.fn(),
  idempotency: vi.fn(),
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/auth/api-key-request", () => ({ authenticateApiKeyRequest: mocks.key }));
vi.mock("@/server/tasks", () => ({
  createTaskForUser: mocks.mutate,
  updateTaskForUser: mocks.mutate,
  listTasksForUser: vi.fn(),
  deleteTaskForUser: vi.fn(),
  reorderTasksInColumnForUser: mocks.mutate,
}));
vi.mock("@/server/task-detail", () => ({ getTaskDetailForUser: vi.fn() }));
vi.mock("@/server/task-assignees", () => ({ updateTaskAssigneesForUser: mocks.mutate }));
vi.mock("@/server/task-comments", () => ({
  createTaskComment: mocks.mutate,
  updateTaskComment: mocks.mutate,
  deleteTaskComment: vi.fn(),
  listTaskComments: vi.fn(),
}));
vi.mock("@/server/task-columns", () => ({ reorderBoardColumnsForUser: mocks.mutate }));
vi.mock("@/server/api/v1-mutations", () => ({ createTaskV1: mocks.mutate }));
vi.mock("@/server/api/v1-with-idempotency", () => ({ withIdempotency: mocks.idempotency }));
import { POST as taskPost } from "@/app/api/tasks/route";
import { PATCH as taskPatch } from "@/app/api/tasks/[id]/route";
import { POST as commentPost } from "@/app/api/tasks/[id]/comments/route";
import { PATCH as commentPatch } from "@/app/api/tasks/[id]/comments/[commentId]/route";
import { PATCH as assigneePatch } from "@/app/api/tasks/[id]/assignees/route";
import { PATCH as reorderPatch } from "@/app/api/tasks/reorder/route";
import { PATCH as columnsPatch } from "@/app/api/task-columns/reorder/route";
import { POST as publicPost } from "@/app/api/v1/tasks/route";
import { ApiError } from "@/server/api/helpers";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
const params = { params: Promise.resolve({ id: "task", commentId: "comment" }) };
const handlers = [
  taskPost,
  taskPatch,
  commentPost,
  commentPatch,
  assigneePatch,
  reorderPatch,
  columnsPatch,
  publicPost,
];
function request(body: string, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/test", {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "actor" } });
  mocks.mutate.mockResolvedValue({ taskId: "created" });
  mocks.key.mockResolvedValue({ organizationId: "org", keyId: "key" });
});
describe("CF-050 task HTTP mutation bounds", () => {
  it.each([MAX_TASK_MUTATION_BYTES - 1, MAX_TASK_MUTATION_BYTES])(
    "accepts a valid JSON request of exactly %i bytes",
    async (size) => {
      const json = JSON.stringify({ title: "Task", projectId: "project" });
      const response = await taskPost(request(json + " ".repeat(size - json.length)));
      expect(response.status).toBe(201);
      expect(mocks.mutate).toHaveBeenCalledOnce();
    },
  );
  it.each([undefined, "1"])(
    "returns 413 before services/idempotency despite length=%s",
    async (length) => {
      for (const handler of handlers) {
        const response = await handler(
          request(
            "x".repeat(MAX_TASK_MUTATION_BYTES + 1),
            length ? { "content-length": length } : {},
          ),
          params,
        );
        expect(response.status).toBe(413);
        expect(await response.json()).toMatchObject({ code: "REQUEST_TOO_LARGE" });
      }
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(mocks.idempotency).not.toHaveBeenCalled();
    },
  );
  it("keeps authentication before header/body validation", async () => {
    mocks.session.mockResolvedValue(null);
    mocks.key.mockRejectedValue(new ApiError("Unauthorized", 401));
    for (const handler of handlers)
      expect(
        (
          await handler(
            request("{}", { "content-length": String(MAX_TASK_MUTATION_BYTES + 1) }),
            params,
          )
        ).status,
      ).toBe(401);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it.each([null, 42, {}, "a".repeat(65537), "😀".repeat(16385)])(
    "validates comment shape/bytes %# before services",
    async (body) => {
      for (const handler of [commentPost, commentPatch])
        expect((await handler(request(JSON.stringify({ body })), params)).status).toBe(422);
      expect(mocks.mutate).not.toHaveBeenCalled();
    },
  );
  it.each([
    { tags: Array(21).fill("tag") },
    { tags: ["😀".repeat(17)] },
    { description: "a".repeat(5001) },
  ])("rejects task mutation amplification %# on session and v1 endpoints", async (extra) => {
    for (const handler of [taskPost, taskPatch, publicPost])
      expect(
        (
          await handler(
            request(JSON.stringify({ title: "Task", projectId: "project", ...extra })),
            params,
          )
        ).status,
      ).toBe(422);
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.idempotency).not.toHaveBeenCalled();
  });
  it("bounds assignee/task/column batches before services", async () => {
    const taskIds = Array.from({ length: 1001 }, (_, i) => `task-${i}`);
    const cases = [
      [assigneePatch, { userIds: Array(501).fill("member") }],
      [reorderPatch, { columnId: "column", orderedIds: taskIds, expectedIds: taskIds }],
      [columnsPatch, { orderedIds: Array.from({ length: 101 }, (_, i) => `column-${i}`) }],
    ] as const;
    for (const [handler, body] of cases)
      expect((await handler(request(JSON.stringify(body)), params)).status).toBe(422);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});
