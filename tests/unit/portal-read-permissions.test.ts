// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ROLE_PERMISSIONS,
  type MemberPermissionOverrides,
} from "@/config/role-permissions";
const mocks = vi.hoisted(() => ({ context: vi.fn(), execute: vi.fn() }));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { db: drizzle((sql, params, method) => mocks.execute(sql, params, method)) };
});
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
import {
  getPortalHomeForUser,
  getPortalProjectsForUser,
  getPortalProjectDetailForUser,
  getPortalTasksForUser,
  getPortalFilesForUser,
  getPortalInvoicesForUser,
} from "@/server/client-portal";
const date = "2026-11-19T00:00:00.000Z";
let role: string;
let overrides: MemberPermissionOverrides | null;
let linked: boolean;
let defaultVisible: boolean;
function execute(sql: string, params: unknown[]) {
  expect(sql).not.toMatch(/^(insert|update|delete)/i);
  if (sql.includes('from "user"'))
    return { rows: [[params.includes("actor-b") ? "b@example.com" : "a@example.com"]] };
  if (sql.includes('from "clients"')) {
    expect(params).toContain("org-a");
    if (sql.includes('"contact_email"'))
      return { rows: linked ? [[params.includes("b@example.com") ? "client-b" : "client-a"]] : [] };
    return { rows: [["Own client"]] };
  }
  expect(params).toContain("org-a");
  const clientId = params.includes("client-b")
    ? "client-b"
    : params.includes("client-a")
      ? "client-a"
      : params.includes("project-b")
        ? "client-b"
        : params.includes("actor-b")
          ? "client-b"
          : "client-a";
  const suffix = clientId === "client-b" ? "b" : "a";
  if (
    sql.includes('from "projects"') &&
    !sql.includes('from "project_files"') &&
    !sql.includes('from "tasks"')
  ) {
    // List, detail, recent projects and counters all retain the client link and tenant filter.
    expect(params).toContain(clientId);
    expect(sql).toContain('"client_id"');
    if (params.includes(suffix === "a" ? "project-b" : "project-a")) return { rows: [] };
    if (sql.startsWith("select count(")) return { rows: [[1]] };
    return {
      rows: [
        [
          `project-${suffix}`,
          `Project ${suffix}`,
          "Description",
          "planning",
          "medium",
          null,
          null,
          "Own client",
        ],
      ],
    };
  }
  if (sql.includes('from "tasks"')) {
    expect(sql).toContain('"tasks"."organization_id"');
    if (!params.some((param) => param === "project-a" || param === "project-b"))
      expect(params).toContain(clientId);
    if (sql.startsWith("select count(")) return { rows: [[1]] };
    return {
      rows: [
        [
          `task-${suffix}`,
          "Task",
          "todo",
          "medium",
          null,
          sql.includes("NULL") ? null : `Project ${suffix}`,
        ],
      ],
    };
  }
  if (sql.includes('from "project_files"')) {
    expect(sql).toContain('"project_files"."organization_id"');
    if (!params.some((param) => param === "project-a" || param === "project-b"))
      expect(params).toContain(clientId);
    if (sql.startsWith("select count(")) return { rows: [[1]] };
    return {
      rows: [
        [
          `file-${suffix}`,
          "File",
          "text/plain",
          10,
          `https://storage.example/${suffix}`,
          sql.includes("NULL") ? null : `Project ${suffix}`,
          date,
        ],
      ],
    };
  }
  if (sql.includes('from "invoices"')) {
    expect(sql).toContain("invoice_reader_client");
    expect(sql).toContain("email_verified = true");
    expect(params).toContain(clientId === "client-b" ? "actor-b" : "actor-a");
    if (!linked) return { rows: [] };
    return {
      rows: [
        [`invoice-${suffix}`, "open", 100, 0, "USD", "https://invoice.example", null, null, date],
      ],
    };
  }
  throw new Error(`Unexpected query: ${sql}`);
}
const reads = [
  { module: "portal-projects", read: (actor = "actor-a") => getPortalProjectsForUser(actor) },
  {
    module: "portal-projects",
    read: (actor = "actor-a") =>
      getPortalProjectDetailForUser(actor, actor === "actor-b" ? "project-b" : "project-a"),
  },
  { module: "portal-tasks", read: (actor = "actor-a") => getPortalTasksForUser(actor) },
  { module: "portal-files", read: (actor = "actor-a") => getPortalFilesForUser(actor) },
  { module: "portal-invoices", read: (actor = "actor-a") => getPortalInvoicesForUser(actor) },
] as const;

describe("CF-011: independent, client-scoped portal visibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    role = "client";
    overrides = null;
    linked = true;
    defaultVisible = true;
    mocks.context.mockImplementation(async () => ({
      organizationId: "org-a",
      organizationName: "Agency",
      roleKey: role,
      rolePermissionsConfig: {
        ...DEFAULT_ROLE_PERMISSIONS,
        client: Object.fromEntries(
          ["portal-projects", "portal-tasks", "portal-files", "portal-invoices"].map((key) => [
            key,
            { visible: defaultVisible, canCreate: false, canEdit: false, canDelete: false },
          ]),
        ),
      },
      memberPermissionOverrides: overrides,
    }));
    mocks.execute.mockImplementation(execute);
  });
  for (const { module, read } of reads) {
    it(`${module} denies hidden role policy before reading user/client/project data`, async () => {
      defaultVisible = false;
      await expect(read()).rejects.toMatchObject({ action: "read", moduleKey: module });
      expect(mocks.execute).not.toHaveBeenCalled();
    });
    it(`${module} honors a member denial over a role grant`, async () => {
      overrides = { [module]: { visible: false } };
      await expect(read()).rejects.toMatchObject({ action: "read", moduleKey: module });
      expect(mocks.execute).not.toHaveBeenCalled();
    });
    it(`${module} honors a personal grant without enabling workspace modules`, async () => {
      defaultVisible = false;
      overrides = { [module]: { visible: true } };
      expect(await read()).not.toBeNull();
      expect(mocks.execute).toHaveBeenCalled();
    });
    it(`${module} keeps two clients in the same organization separate`, async () => {
      const first = JSON.stringify(await read("actor-a"));
      const second = JSON.stringify(await read("actor-b"));
      expect(first).toContain("-a");
      expect(second).toContain("-b");
      for (const kind of ["project", "task", "file", "invoice"]) {
        expect(first).not.toContain(`"${kind}-b"`);
        expect(second).not.toContain(`"${kind}-a"`);
      }
    });
    it(`${module} never falls back to organization-wide data for an unlinked client`, async () => {
      linked = false;
      const result = await read();
      expect(result === null || (Array.isArray(result) && result.length === 0)).toBe(true);
      expect(
        mocks.execute.mock.calls.every(
          ([sql]) =>
            sql.includes('from "user"') ||
            sql.includes('from "clients"') ||
            (module === "portal-invoices" && sql.includes("invoice_reader_client")),
        ),
      ).toBe(true);
    });
    it.each(["owner", "admin", "manager", "member", "unknown"])(
      `${module} does not reuse the portal path for role %s`,
      async (currentRole) => {
        role = currentRole;
        await expect(read()).resolves.toBeNull();
        expect(mocks.execute).not.toHaveBeenCalled();
      },
    );
  }
  it("cannot fetch another client's project detail by guessing its ID", async () => {
    expect(await getPortalProjectDetailForUser("actor-a", "project-b")).toBeNull();
    expect(
      mocks.execute.mock.calls.some(
        ([sql]) => sql.includes('from "tasks"') || sql.includes('from "project_files"'),
      ),
    ).toBe(false);
  });
  it("does not query hidden tabs inside an otherwise visible portal project", async () => {
    overrides = { "portal-tasks": { visible: false }, "portal-files": { visible: false } };
    const result = await getPortalProjectDetailForUser("actor-a", "project-a");
    expect(result).toMatchObject({
      tasks: [],
      files: [],
      visibility: { tasks: false, files: false },
    });
    expect(
      mocks.execute.mock.calls.some(
        ([sql]) => sql.includes('from "tasks"') || sql.includes('from "project_files"'),
      ),
    ).toBe(false);
  });
  it("omits all hidden module counts and recent records on the portal home", async () => {
    defaultVisible = false;
    expect(await getPortalHomeForUser("actor-a")).toMatchObject({
      totalProjects: 0,
      activeProjects: 0,
      openTasks: 0,
      overdueTasks: 0,
      totalFiles: 0,
      recentProjects: [],
      visibility: { projects: false, tasks: false, files: false },
    });
    expect(
      mocks.execute.mock.calls.every(
        ([sql]) => sql.includes('from "user"') || sql.includes('from "clients"'),
      ),
    ).toBe(true);
  });
  it("keeps permitted task/file reads while masking hidden project names", async () => {
    overrides = { "portal-projects": { visible: false } };
    expect((await getPortalTasksForUser("actor-a"))![0].projectName).toBeNull();
    expect((await getPortalFilesForUser("actor-a"))![0].projectName).toBeNull();
    for (const [sql] of mocks.execute.mock.calls.filter(
      ([sql]) => sql.includes('from "tasks"') || sql.includes('from "project_files"'),
    ))
      expect(sql).toContain("NULL");
  });
});
