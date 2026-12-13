// SQL triggers are exercised in the PostgreSQL suite; these fakes test authorization and input handling.
vi.mock("@/server/outbox/commit", async () => {
  const { db } = await import("@/server/db/client");
  return {
    commitDomainMutation: vi.fn(
      async (_actor: unknown, query: PromiseLike<unknown>) => (await db.batch([query as never]))[0],
    ),
    commitDomainBatch: vi.fn(async (_actor: unknown, queries: never) => await db.batch(queries)),
    commitTenantMutation: vi.fn(
      async (_organization: unknown, _actor: unknown, query: PromiseLike<unknown>) =>
        (await db.batch([query as never]))[0],
    ),
    commitTenantBatch: vi.fn(
      async (_organization: unknown, _actor: unknown, queries: never) => await db.batch(queries),
    ),
  };
});
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  DEFAULT_ROLE_PERMISSIONS,
  type ModulePermissions,
  type MemberPermissionOverrides,
} from "@/config/role-permissions";
const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  query: vi.fn(),
  write: vi.fn(),
  effect: vi.fn(),
  cap: vi.fn(),
  session: vi.fn(),
  destroy: vi.fn(),
  sign: vi.fn(),
  batch: vi.fn(),
  execute: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", () => {
  function query(kind: string, table?: unknown, fields?: Record<string, unknown>) {
    let condition: unknown;
    const chain = {
      from(value: unknown) {
        table = value;
        return chain;
      },
      leftJoin() {
        return chain;
      },
      innerJoin() {
        return chain;
      },
      where(value: unknown) {
        condition = value;
        return chain;
      },
      orderBy() {
        return chain;
      },
      limit() {
        return chain;
      },
      offset() {
        return chain;
      },
      groupBy() {
        return chain;
      },
      returning(value: Record<string, unknown>) {
        fields = value;
        return chain;
      },
      set(value: unknown) {
        mocks.write(kind, table, value);
        return chain;
      },
      values(value: unknown) {
        mocks.write(kind, table, value);
        return Promise.resolve();
      },
      then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
        return Promise.resolve()
          .then(() => mocks.query(kind, table, fields, condition))
          .then(resolve, reject);
      },
    };
    return chain;
  }
  return {
    db: {
      select: (fields: Record<string, unknown>) => query("select", undefined, fields),
      insert: (table: unknown) => query("insert", table),
      update: (table: unknown) => query("update", table),
      delete: (table: unknown) => query("delete", table),
      batch: mocks.batch,
      execute: mocks.execute,
    },
  };
});
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/security/ip-allowlist", () => ({
  assertIpAllowedForUser: vi.fn(),
  assertIpAllowedForOrg: vi.fn(),
  IpAllowlistError: class extends Error {},
}));
vi.mock("@/server/auth/api-key-auth", () => ({ validateApiKey: vi.fn() }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.effect }));
vi.mock("@/server/notifications/data", () => ({ dispatchNotification: mocks.effect }));
vi.mock("@/server/email/triggers", () => ({
  onTaskAssigned: mocks.effect,
  onTaskStatusChanged: mocks.effect,
  onTaskCommentAdded: mocks.effect,
  onTaskMentioned: mocks.effect,
}));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: mocks.effect }));
vi.mock("@/server/integrations/broadcasts", () => ({ broadcastTaskActivity: mocks.effect }));
vi.mock("@/server/subscription/plan-enforcement", async (importOriginal) => ({
  enforceTaskCreationLimit: mocks.cap,
  enforceCommentLimit: mocks.cap,
  PlanLimitError: (await importOriginal<typeof import("@/server/subscription/plan-enforcement")>())
    .PlanLimitError,
}));
vi.mock("@/server/third-party/cloudinary", () => ({
  cloudinary: {
    uploader: { destroy: mocks.destroy },
    utils: { api_sign_request: mocks.sign, private_download_url: mocks.sign },
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
// This suite isolates action policy; receipt/provider binding has independent unit/DB regressions.
vi.mock("@/server/task-attachments/uploads", () => ({
  reserveTaskUpload: vi.fn(async () => ({
    uploadIntentId: "10000000-0000-4000-8000-000000000001",
  })),
  verifiedTaskUpload: vi.fn(async () => ({
    intent: { storageKey: "owned-key" },
    asset: {
      storageUrl: "https://res.cloudinary.com/test/raw/upload/v1/owned-key",
      resourceType: "raw",
      mimeType: "text/plain",
      sizeBytes: 1,
    },
  })),
  verifiedTaskAttachmentTarget: vi.fn(async () => ({
    storageKey: "owned-key",
    resourceType: "raw",
  })),
}));
import {
  listTasksForUser,
  createTaskForUser,
  updateTaskForUser,
  deleteTaskForUser,
  moveTaskColumnForUser,
  reorderTasksInColumnForUser,
} from "@/server/tasks";
import { getTaskDetailForUser } from "@/server/task-detail";
import {
  createTaskComment,
  updateTaskComment,
  deleteTaskComment,
  listTaskComments,
  listTaskActivity,
} from "@/server/task-comments";
import {
  listSubtasksForTask,
  createSubtaskForUser,
  toggleSubtaskStatusForUser,
  deleteSubtaskForUser,
} from "@/server/task-subtasks";
import { updateTaskAssigneesForUser } from "@/server/task-assignees";
import {
  listTaskAttachments,
  saveTaskAttachment,
  deleteTaskAttachment,
  getSignedUploadParamsForTask,
} from "@/server/task-attachments";
import {
  listBoardColumnsForUser,
  createBoardColumnForUser,
  updateBoardColumnForUser,
  deleteBoardColumnForUser,
  reorderBoardColumnsForUser,
  ensureDefaultColumns,
  deduplicateColumns,
} from "@/server/task-columns";
import { ModulePermissionDeniedError, type ModuleAction } from "@/server/auth/module-action";
import { GET as listApi, POST as createApi } from "@/app/api/tasks/route";
import {
  GET as detailApi,
  PATCH as updateApi,
  DELETE as deleteApi,
} from "@/app/api/tasks/[id]/route";
import { PATCH as assigneesApi } from "@/app/api/tasks/[id]/assignees/route";
import { POST as commentApi } from "@/app/api/tasks/[id]/comments/route";
import { POST as subtaskApi } from "@/app/api/tasks/[id]/subtasks/route";
import { PATCH as reorderApi } from "@/app/api/tasks/reorder/route";
import { PlanLimitError } from "@/server/subscription/plan-enforcement";
import { POST as signApi } from "@/app/api/tasks/[id]/attachments/sign/route";
import { POST as attachmentApi } from "@/app/api/tasks/[id]/attachments/route";
import { GET as proxyApi } from "@/app/api/tasks/attachments/proxy/route";
import { taskFormSchema } from "@/schemas/tasks";
import { TaskReferenceError } from "@/server/tasks/errors";
const input = taskFormSchema.parse({ title: "Task A", projectId: "project-a" });
const attachment = {
  uploadIntentId: "10000000-0000-4000-8000-000000000001",
  fileName: "a.txt",
};
const all: ModulePermissions = { visible: true, canCreate: true, canEdit: true, canDelete: true };
let role: string | null;
let policy: ModulePermissions;
let projectsVisible: boolean;
let overrides: MemberPermissionOverrides | null;
let missing: boolean;
let useDefaults: boolean;
const dialect = new PgDialect();
function execute(
  kind: string,
  table: Parameters<typeof getTableName>[0],
  fields: Record<string, unknown> | undefined,
  condition: Parameters<PgDialect["sqlToQuery"]>[0],
) {
  const name = getTableName(table);
  if (condition) {
    const compiled = dialect.sqlToQuery(condition);
    // Task and column authorization lookups must retain the actor's organization.
    if ((name === "tasks" || name === "task_board_columns") && kind === "select")
      expect(compiled.params).toContain("org-a");
  }
  if (kind !== "select")
    return ["update", "delete"].includes(kind) && fields?.id ? [{ id: "task-a" }] : [];
  if (missing && (name === "tasks" || name === "projects" || name === "task_board_columns"))
    return [];
  if (name === "user") return [];
  const row: Record<string, unknown> = {
    id: name === "projects" ? "project-a" : name === "task_board_columns" ? "column-a" : "task-a",
    organizationId: "org-a",
    taskId: "task-a",
    projectId: "project-a",
    parentTaskId: "parent-a",
    title: "Task A",
    name: "Name",
    projectName: "Project A",
    status: "todo",
    priority: null,
    assigneeUserId: null,
    assigneeName: null,
    authorUserId: "actor",
    body: "<p>Comment</p>",
    dueDate: null,
    description: "",
    estimateMinutes: null,
    tags: [],
    assignees: [],
    columnId: "column-a",
    columnType: "todo",
    position: 0,
    commentCount: 0,
    attachmentCount: 0,
    total: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...attachment,
    storageProvider: "cloudinary",
    storageKey: "owned-key",
    resourceType: "raw",
    uploadedByUserId: "actor",
  };
  return [Object.fromEntries(Object.keys(fields ?? {}).map((key) => [key, row[key] ?? null]))];
}
const operations: { name: string; action: ModuleAction; run: () => Promise<unknown> }[] = [
  { name: "list tasks", action: "read", run: () => listTasksForUser("actor") },
  { name: "task detail", action: "read", run: () => getTaskDetailForUser("actor", "task-a") },
  { name: "create task", action: "create", run: () => createTaskForUser("actor", input) },
  { name: "update task", action: "edit", run: () => updateTaskForUser("actor", "task-a", input) },
  { name: "delete task", action: "delete", run: () => deleteTaskForUser("actor", "task-a") },
  {
    name: "move task",
    action: "edit",
    run: () => moveTaskColumnForUser("actor", "task-a", "column-a"),
  },
  {
    name: "reorder tasks",
    action: "edit",
    run: () => reorderTasksInColumnForUser("actor", "column-a", ["task-a"], ["task-a"]),
  },
  {
    name: "assignees",
    action: "edit",
    run: () => updateTaskAssigneesForUser("actor", "task-a", []),
  },
  { name: "read comments", action: "read", run: () => listTaskComments("actor", "task-a") },
  { name: "read activity", action: "read", run: () => listTaskActivity("actor", "task-a") },
  {
    name: "add comment",
    action: "edit",
    run: () => createTaskComment("actor", "task-a", "<p>Comment</p>"),
  },
  {
    name: "edit comment",
    action: "edit",
    run: () => updateTaskComment("actor", "task-a", "comment-a", "<p>Edit</p>"),
  },
  {
    name: "delete comment",
    action: "delete",
    run: () => deleteTaskComment("actor", "task-a", "comment-a"),
  },
  { name: "read subtasks", action: "read", run: () => listSubtasksForTask("actor", "task-a") },
  {
    name: "create subtask",
    action: "create",
    run: () => createSubtaskForUser("actor", "parent-a", "Child"),
  },
  {
    name: "toggle subtask",
    action: "edit",
    run: () => toggleSubtaskStatusForUser("actor", "task-a", "parent-a"),
  },
  {
    name: "delete subtask",
    action: "delete",
    run: () => deleteSubtaskForUser("actor", "task-a", "parent-a"),
  },
  { name: "list attachments", action: "read", run: () => listTaskAttachments("actor", "task-a") },
  {
    name: "save attachment",
    action: "edit",
    run: () => saveTaskAttachment("actor", "task-a", attachment),
  },
  {
    name: "delete attachment",
    action: "delete",
    run: () => deleteTaskAttachment("actor", "attachment-a", "task-a"),
  },
  {
    name: "sign upload",
    action: "edit",
    run: () =>
      getSignedUploadParamsForTask("actor", "task-a", {
        fileName: "a.txt",
        mimeType: "text/plain",
        sizeBytes: 1,
      }),
  },
  { name: "list columns", action: "read", run: () => listBoardColumnsForUser("actor") },
  {
    name: "create column",
    action: "create",
    run: () => createBoardColumnForUser("actor", { name: "New", color: "#ffffff" }),
  },
  {
    name: "edit column",
    action: "edit",
    run: () => updateBoardColumnForUser("actor", "column-a", { name: "Updated" }),
  },
  {
    name: "delete column",
    action: "delete",
    run: () => deleteBoardColumnForUser("actor", "column-a"),
  },
  {
    name: "reorder columns",
    action: "edit",
    run: () => reorderBoardColumnsForUser("actor", ["column-a"]),
  },
  { name: "seed columns", action: "create", run: () => ensureDefaultColumns("actor") },
];
function noEffects() {
  expect(mocks.execute).not.toHaveBeenCalled();
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.cap).not.toHaveBeenCalled();
  expect(mocks.effect).not.toHaveBeenCalled();
  expect(mocks.sign).not.toHaveBeenCalled();
  expect(mocks.destroy).not.toHaveBeenCalled();
}
describe("CF-012 task action authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    role = "member";
    policy = { ...all };
    projectsVisible = true;
    overrides = null;
    missing = false;
    useDefaults = false;
    mocks.context.mockImplementation(async () => ({
      organizationId: "org-a",
      roleKey: role,
      rolePermissionsConfig: useDefaults
        ? null
        : {
            ...DEFAULT_ROLE_PERMISSIONS,
            manager: {
              ...DEFAULT_ROLE_PERMISSIONS.manager,
              tasks: policy,
              projects: { ...all, visible: projectsVisible },
            },
            member: {
              ...DEFAULT_ROLE_PERMISSIONS.member,
              tasks: policy,
              projects: { ...all, visible: projectsVisible },
            },
          },
      memberPermissionOverrides: overrides,
    }));
    mocks.session.mockResolvedValue({ user: { id: "actor" } });
    mocks.query.mockImplementation(execute);
    mocks.effect.mockResolvedValue(undefined);
    mocks.cap.mockResolvedValue(null);
    mocks.destroy.mockResolvedValue({});
    mocks.sign.mockReturnValue("signature");
    mocks.batch.mockImplementation((queries: PromiseLike<unknown>[]) => Promise.all(queries));
  });
  it.each(["storageKey", "storageUrl", "mimeType", "sizeBytes", "resourceType", "organizationId"])(
    "CF-104 rejects forged %s at the service and API boundaries",
    async (field) => {
      const value = { ...attachment, [field]: "forged" };
      await expect(saveTaskAttachment("actor", "task-a", value)).rejects.toThrow();
      const response = await attachmentApi(
        new NextRequest("http://localhost/api/tasks/task-a/attachments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(value),
        }),
        { params: Promise.resolve({ id: "task-a" }) },
      );
      expect(response.status).toBe(422);
      expect(mocks.write).not.toHaveBeenCalled();
      expect(mocks.destroy).not.toHaveBeenCalled();
    },
  );
  for (const operation of operations) {
    it.each(["owner", "admin", "manager", "member"])(
      `${operation.name} follows the default %s policy`,
      async (value) => {
        role = value;
        useDefaults = true;
        if (value === "member" && operation.action === "delete") {
          await expect(operation.run()).rejects.toMatchObject({ action: "delete" });
          noEffects();
        } else await operation.run();
      },
    );
    it(`${operation.name} rejects malformed visibility flags`, async () => {
      policy.visible = "true" as unknown as boolean;
      await expect(operation.run()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
      noEffects();
    });
    if (operation.action !== "read")
      it(`${operation.name} honors a personal action denial over role grants`, async () => {
        const key =
          operation.action === "create"
            ? "canCreate"
            : operation.action === "edit"
              ? "canEdit"
              : "canDelete";
        overrides = { tasks: { [key]: false } };
        await expect(operation.run()).rejects.toMatchObject({ action: operation.action });
        noEffects();
      });
    it.each(["owner", "admin", "manager", "member"])(
      `${operation.name} permits an authorized %s`,
      async (value) => {
        role = value;
        await operation.run();
        expect(
          mocks.query.mock.calls.length +
            mocks.write.mock.calls.length +
            mocks.execute.mock.calls.length,
        ).toBeGreaterThan(0);
      },
    );
    it.each(["client", "unknown", null])(
      `${operation.name} rejects role %s even with stray overrides`,
      async (value) => {
        role = value;
        overrides = { tasks: all, projects: all };
        await expect(operation.run()).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
        noEffects();
      },
    );
    it(`${operation.name} rejects hidden projects before data access`, async () => {
      projectsVisible = false;
      await expect(operation.run()).rejects.toMatchObject({
        moduleKey: "projects",
        action: "read",
      });
      noEffects();
    });
    it(`${operation.name} respects a personal visibility denial`, async () => {
      overrides = { tasks: { visible: false } };
      await expect(operation.run()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
      noEffects();
    });
    for (let mask = 0; mask < 8; mask++)
      it(`${operation.name} checks independent action flags ${mask}`, async () => {
        policy = {
          visible: true,
          canCreate: !!(mask & 1),
          canEdit: !!(mask & 2),
          canDelete: !!(mask & 4),
        };
        const key =
          operation.action === "read"
            ? "visible"
            : operation.action === "create"
              ? "canCreate"
              : operation.action === "edit"
                ? "canEdit"
                : "canDelete";
        if (policy[key]) await operation.run();
        else {
          await expect(operation.run()).rejects.toMatchObject({
            moduleKey: "tasks",
            action: operation.action,
          });
          noEffects();
        }
      });
    it(`${operation.name} accepts a personal action grant over role denial`, async () => {
      policy = { ...all, canCreate: false, canEdit: false, canDelete: false };
      overrides = { tasks: all };
      await operation.run();
    });
    it(`${operation.name} rejects invisible modules despite write flags`, async () => {
      policy = { ...all, visible: false };
      await expect(operation.run()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
      noEffects();
    });
  }
  it("deduplication requires both delete and edit capabilities", async () => {
    policy.canEdit = false;
    await expect(deduplicateColumns("actor")).rejects.toMatchObject({ action: "edit" });
    noEffects();
  });
  const params = { params: Promise.resolve({ id: "task-a" }) };
  const req = (body: unknown = {}) =>
    new NextRequest("http://localhost/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const apis = [
    () => listApi(new NextRequest("http://localhost/api/tasks")),
    () => detailApi(req(), params),
    () => createApi(req(input)),
    () => updateApi(req(input), params),
    () => deleteApi(req(), params),
    () => assigneesApi(req({ userIds: [] }), params),
    () => commentApi(req({ body: "<p>Hello</p>" }), params),
    () => subtaskApi(req({ title: "Child" }), params),
    () =>
      reorderApi(req({ columnId: "column-a", orderedIds: ["task-a"], expectedIds: ["task-a"] })),
    () => signApi(req({ fileName: "a.txt", mimeType: "text/plain", sizeBytes: 1 }), params),
    () => proxyApi(new NextRequest("http://localhost/api/tasks/attachments/proxy?id=attachment-a")),
  ];
  for (const [i, call] of apis.entries())
    it(`direct API ${i} returns structured 403 without any side effects`, async () => {
      policy.visible = false;
      const response = await call();
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "PERMISSION_DENIED", module: "tasks" });
      noEffects();
    });
  it("direct create API succeeds with create-only access", async () => {
    policy = { visible: true, canCreate: true, canEdit: false, canDelete: false };
    expect((await createApi(req(input))).status).toBe(201);
    expect(mocks.write).toHaveBeenCalled();
  });
  it("direct delete API succeeds with delete-only access", async () => {
    policy = { visible: true, canCreate: false, canEdit: false, canDelete: true };
    expect((await deleteApi(req(), params)).status).toBe(204);
  });
  it("does not mutate an absent or inaccessible task", async () => {
    missing = true;
    await expect(deleteTaskForUser("actor", "task-other")).rejects.toThrow("Task not found");
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.effect).not.toHaveBeenCalled();
  });

  // A second tenant has real, valid IDs. Evaluate the compiled relationship predicates
  // against these rows so a missing organization/project/status filter fails the test.
  function relationshipFixture(children = false) {
    const records: Record<string, Record<string, unknown>[]> = {
      projects: [
        { id: "project-a", organizationId: "org-a" },
        { id: "project-a2", organizationId: "org-a" },
        { id: "project-b", organizationId: "org-b" },
        { id: "project-deleted", organizationId: "org-a", deletedAt: new Date() },
      ],
      task_board_columns: [
        { id: "column-a", organizationId: "org-a" },
        { id: "column-b", organizationId: "org-b" },
      ],
      tasks: [
        { id: "task-a", organizationId: "org-a", projectId: "project-a", parentTaskId: null },
        { id: "parent-a", organizationId: "org-a", projectId: "project-a", parentTaskId: null },
        { id: "parent-other-project", organizationId: "org-a", projectId: "project-a2" },
        { id: "parent-b", organizationId: "org-b", projectId: "project-b" },
        {
          id: "parent-deleted",
          organizationId: "org-a",
          projectId: "project-a",
          deletedAt: new Date(),
        },
        ...(children
          ? [
              {
                id: "child-a",
                organizationId: "org-a",
                projectId: "project-a",
                parentTaskId: "task-a",
                deletedAt: new Date(),
              },
            ]
          : []),
      ],
      organization_memberships: [
        { userId: "member-a", organizationId: "org-a", status: "active", name: "Member A" },
        { userId: "member-b", organizationId: "org-b", status: "active" },
        { userId: "inactive", organizationId: "org-a", status: "inactive" },
        { userId: "invited", organizationId: "org-a", status: "invited" },
        { userId: "suspended", organizationId: "org-a", status: "active", isSuspended: true },
        {
          userId: "deleted-user",
          organizationId: "org-a",
          status: "active",
          deletedAt: new Date(),
        },
      ],
    };
    mocks.query.mockImplementation((kind, table, fields, condition) => {
      if (kind !== "select") return [];
      const name = getTableName(table);
      const compiled = condition ? dialect.sqlToQuery(condition) : { sql: "", params: [] };
      if (name === "organization_memberships") {
        expect(compiled.sql).toContain('"organization_memberships"."status"');
        expect(compiled.sql).toContain('"user"."is_suspended"');
        expect(compiled.sql).toContain('"user"."deleted_at" is null');
      }
      const keys: Record<string, string> = {
        id: "id",
        organizationId: "organization_id",
        projectId: "project_id",
        parentTaskId: "parent_task_id",
        status: "status",
      };
      return (records[name] ?? [])
        .filter((row) => {
          for (const [key, column] of Object.entries(keys)) {
            const match = compiled.sql.match(new RegExp(`"${name}"\\."${column}" = \\$(\\d+)`));
            if (match && row[key] !== compiled.params[Number(match[1]) - 1]) return false;
          }
          if (compiled.sql.includes(`"${name}"."deleted_at" is null`) && row.deletedAt)
            return false;
          if (compiled.sql.includes(`"${name}"."parent_task_id" is not null`) && !row.parentTaskId)
            return false;
          if (
            name === "organization_memberships" &&
            (!compiled.params.includes(row.userId) || row.isSuspended || row.deletedAt)
          )
            return false;
          return true;
        })
        .map((row) =>
          Object.fromEntries(
            Object.keys(fields).map((key) => [
              key,
              key in row
                ? row[key]
                : key === "title"
                  ? "Task A"
                  : key === "status"
                    ? "todo"
                    : key === "tags"
                      ? []
                      : null,
            ]),
          ),
        );
    });
  }
  function noChanges() {
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.cap).not.toHaveBeenCalled();
    expect(mocks.effect).not.toHaveBeenCalled();
    expect(mocks.batch).not.toHaveBeenCalled();
  }
  const invalidReferences = [
    { projectId: "project-b" },
    { projectId: "project-deleted" },
    { projectId: "missing" },
    { columnId: "column-b" },
    { columnId: "missing" },
    { columnId: "" },
    { assigneeUserId: "member-b" },
    { assigneeUserId: "inactive" },
    { assigneeUserId: "invited" },
    { assigneeUserId: "suspended" },
    { assigneeUserId: "deleted-user" },
    { assigneeUserId: "missing" },
  ];
  for (const change of invalidReferences)
    it.each(["create", "update"])(
      `CF-013 rejects ${JSON.stringify(change)} on %s before changes`,
      async (operation) => {
        relationshipFixture();
        const data = { ...input, ...change };
        await expect(
          operation === "create"
            ? createTaskForUser("actor", data)
            : updateTaskForUser("actor", "task-a", data),
        ).rejects.toBeInstanceOf(TaskReferenceError);
        noChanges();
      },
    );
  it.each(["parent-b", "parent-other-project", "parent-deleted", "missing"])(
    "CF-013 rejects incompatible parent %s",
    async (parentTaskId) => {
      relationshipFixture();
      await expect(createTaskForUser("actor", { ...input, parentTaskId })).rejects.toMatchObject({
        field: "parentTaskId",
      });
      noChanges();
    },
  );
  it("CF-013 permits a parent and column from the same workspace/project with an active assignee", async () => {
    relationshipFixture();
    await createTaskForUser("actor", {
      ...input,
      columnId: "column-a",
      parentTaskId: "parent-a",
      assigneeUserId: "member-a",
      reporterUserId: "foreign-reporter",
    });
    expect(mocks.write).toHaveBeenCalledWith(
      "insert",
      expect.anything(),
      expect.objectContaining({
        parentTaskId: "parent-a",
        assigneeUserId: "member-a",
        reporterUserId: "actor",
      }),
    );
  });
  it.each(["parent-a", "task-a"])(
    "CF-013 rejects reparenting/cycles through update: %s",
    async (parentTaskId) => {
      relationshipFixture();
      await expect(
        updateTaskForUser("actor", "task-a", { ...input, parentTaskId }),
      ).rejects.toMatchObject({ field: "parentTaskId" });
      noChanges();
    },
  );
  it("CF-013 rejects a project move with any children, including archived children", async () => {
    relationshipFixture(true);
    await expect(
      updateTaskForUser("actor", "task-a", { ...input, projectId: "project-a2" }),
    ).rejects.toMatchObject({ field: "projectId" });
    noChanges();
  });
  it("CF-013 permits a childless task to move within its workspace", async () => {
    relationshipFixture();
    await updateTaskForUser("actor", "task-a", { ...input, projectId: "project-a2" });
    expect(mocks.write).toHaveBeenCalledWith(
      "update",
      expect.anything(),
      expect.objectContaining({ projectId: "project-a2" }),
    );
  });
  it("CF-016 refuses to move a task away from its logged-time project", async () => {
    relationshipFixture();
    const query = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((kind, table, fields, condition) => {
      if (kind === "select" && getTableName(table) === "time_entries") {
        const params = dialect.sqlToQuery(condition).params;
        expect(params).toContain("org-a");
        expect(params).toContain("task-a");
        return [{ id: "logged-time" }];
      }
      return query(kind, table, fields, condition);
    });
    await expect(
      updateTaskForUser("actor", "task-a", { ...input, projectId: "project-a2" }),
    ).rejects.toMatchObject({ field: "projectId" });
    noChanges();
  });
  it.each(["member-b", "inactive", "invited", "suspended", "deleted-user", "missing"])(
    "CF-013 rejects an entire mixed assignment replacement containing %s",
    async (invalid) => {
      relationshipFixture();
      await expect(
        updateTaskAssigneesForUser("actor", "task-a", ["member-a", invalid]),
      ).rejects.toMatchObject({ field: "assigneeUserId" });
      noChanges();
    },
  );
  it.each([{ ids: [] }, { ids: ["member-a", "member-a"] }])(
    "CF-036 clears or deduplicates assignments in one atomic database call: %j",
    async ({ ids }) => {
      relationshipFixture();
      await updateTaskAssigneesForUser("actor", "task-a", ids);
      expect(mocks.execute).toHaveBeenCalledTimes(1);
      const statement = dialect.sqlToQuery(mocks.execute.mock.calls[0][0]);
      expect(statement.sql).toContain("clientflow_replace_task_assignees");
      expect(statement.params).toEqual([
        "org-a",
        "task-a",
        "actor",
        JSON.stringify([...new Set(ids)]),
      ]);
      expect(mocks.write).not.toHaveBeenCalled();
      expect(mocks.batch).toHaveBeenCalledOnce();
    },
  );
  it("CF-013 API responds with a non-disclosing 422 for a foreign reference", async () => {
    relationshipFixture();
    const response = await createApi(req({ ...input, projectId: "project-b" }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "INVALID_TASK_REFERENCE",
      field: "projectId",
    });
    noChanges();
  });
  it.each([
    {},
    { userIds: null },
    { userIds: [""] },
    { userIds: [" member-a"] },
    { userIds: ["x".repeat(257)] },
    { userIds: Array(501).fill("member-a") },
    { userIds: [], assigneeUserId: "member-a" },
  ])("CF-036 rejects malformed replacement bodies without executing a write: %j", async (body) => {
    relationshipFixture();
    const response = await assigneesApi(req(body), params);
    expect(response.status).toBe(422);
    expect(mocks.execute).not.toHaveBeenCalled();
    noChanges();
  });
  it("CF-036 rejects malformed JSON as 400", async () => {
    const response = await assigneesApi(
      new NextRequest("http://localhost/api/tasks/task-a/assignees", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each([
    { message: "CF036_TASK_NOT_FOUND", status: 404 },
    { message: "CF036_INVALID_ASSIGNEES", status: 422 },
  ])("CF-036 maps an execution-time $message to $status", async ({ message, status }) => {
    relationshipFixture();
    mocks.execute.mockRejectedValueOnce({ cause: { code: "P0001", message } });
    const response = await assigneesApi(req({ userIds: ["member-a"] }), params);
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain("CF036_");
  });
  it("CF-036 preserves unknown database failures rather than misclassifying them", async () => {
    relationshipFixture();
    const failure = { code: "23505", message: "CF036_INVALID_ASSIGNEES" };
    mocks.execute.mockRejectedValueOnce(failure);
    await expect(updateTaskAssigneesForUser("actor", "task-a", ["member-a"])).rejects.toBe(failure);
  });
  it.each([
    {},
    null,
    { title: null },
    { title: 42 },
    { title: [] },
    { title: "   " },
    { title: "x".repeat(501) },
    { title: "Child", organizationId: "org-b" },
  ])(
    "CF-038 rejects malformed subtask input without checking or charging quota: %j",
    async (body) => {
      const response = await subtaskApi(req(body), params);
      expect(response.status).toBe(422);
      noChanges();
    },
  );
  it("CF-038 reports malformed JSON as 400", async () => {
    const response = await subtaskApi(
      new NextRequest("http://localhost/api/tasks/task-a/subtasks", { method: "POST", body: "{" }),
      params,
    );
    expect(response.status).toBe(400);
    noChanges();
  });
  it("CF-038 applies the shared preflight and submits a trimmed child for atomic SQL capture", async () => {
    await createSubtaskForUser("actor", "parent-a", "  Child  ");
    expect(mocks.cap).toHaveBeenCalledExactlyOnceWith("org-a");
    expect(mocks.batch).toHaveBeenCalledTimes(1);
    expect(mocks.batch.mock.calls[0][0]).toHaveLength(1);
    expect(mocks.write).toHaveBeenCalledWith(
      "insert",
      expect.anything(),
      expect.objectContaining({
        parentTaskId: "parent-a",
        title: "Child",
        organizationId: "org-a",
      }),
    );
  });
  it("CF-038 rejects an invalid direct service title before quota or writes", async () => {
    await expect(createSubtaskForUser("actor", "parent-a", " ")).rejects.toMatchObject({
      status: 422,
      field: "title",
    });
    noChanges();
  });
  it("CF-038 does not check quota for an unavailable parent", async () => {
    missing = true;
    const response = await subtaskApi(req({ title: "Child" }), params);
    expect(response.status).toBe(404);
    noChanges();
  });
  it("CF-038 maps a preflight quota denial to structured 402 without building writes", async () => {
    mocks.cap.mockRejectedValueOnce(
      new PlanLimitError("Monthly limit", {
        featureKey: "tasks_created",
        limit: 20,
        current: 20,
        upgradeUrl: "/billing",
      }),
    );
    const response = await subtaskApi(req({ title: "Child" }), params);
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({
      upgrade: true,
      featureKey: "tasks_created",
      limit: 20,
      current: 20,
      upgradeUrl: "/billing",
    });
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.batch).not.toHaveBeenCalled();
  });
  it("CF-038 maps a raced database admission denial to the same structured 402", async () => {
    mocks.batch.mockRejectedValueOnce({
      code: "P0001",
      message: "CF031_QUOTA_EXCEEDED",
      detail: JSON.stringify({ featureKey: "tasks_created", limit: 20, current: 20 }),
    });
    const response = await subtaskApi(req({ title: "Child" }), params);
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({
      upgrade: true,
      featureKey: "tasks_created",
      limit: 20,
      current: 20,
    });
  });
  it.each([
    {},
    null,
    { columnId: "column-a", orderedIds: ["task-a"] },
    { columnId: " ", orderedIds: ["task-a"], expectedIds: ["task-a"] },
    { columnId: "column-a", orderedIds: [], expectedIds: [] },
    { columnId: "column-a", orderedIds: ["task-a", 42], expectedIds: ["task-a"] },
    { columnId: "column-a", orderedIds: ["task-a", "task-a"], expectedIds: ["task-a", "task-a"] },
    { columnId: "column-a", orderedIds: ["task-a"], expectedIds: ["task-b"] },
    {
      columnId: "column-a",
      orderedIds: ["task-a"],
      expectedIds: ["task-a"],
      organizationId: "org-b",
    },
  ])("CF-039 rejects malformed reorder body without any write: %j", async (body) => {
    const response = await reorderApi(req(body));
    expect(response.status).toBe(422);
    noChanges();
  });
  it("CF-039 reports invalid JSON as 400", async () => {
    const response = await reorderApi(
      new Request("http://localhost/api/tasks/reorder", { method: "PATCH", body: "{" }),
    );
    expect(response.status).toBe(400);
    noChanges();
  });
  it("CF-039 submits every requested ID and baseline in a single tenant-scoped SQL statement", async () => {
    const response = await reorderApi(
      req({ columnId: "column-a", orderedIds: ["b", "a"], expectedIds: ["a", "b"] }),
    );
    expect(response.status).toBe(200);
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    const statement = dialect.sqlToQuery(mocks.execute.mock.calls[0][0]);
    expect(statement.sql).toContain("clientflow_reorder_tasks");
    expect(statement.params).toEqual([
      "org-a",
      "column-a",
      JSON.stringify(["b", "a"]),
      JSON.stringify(["a", "b"]),
    ]);
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it.each([
    { code: "P0001", message: "CF039_ORDER_CONFLICT" },
    { code: "40P01", message: "Database deadlock" },
    { code: "40001", message: "Database serialization failure" },
  ])("CF-039 maps $code/$message to sanitized 409", async (error) => {
    mocks.execute.mockRejectedValueOnce({ cause: error });
    const response = await reorderApi(
      req({ columnId: "column-a", orderedIds: ["task-a"], expectedIds: ["task-a"] }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "TASK_ORDER_CONFLICT" });
  });
});
