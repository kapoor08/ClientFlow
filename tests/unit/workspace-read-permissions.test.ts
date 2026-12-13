// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  DEFAULT_ROLE_PERMISSIONS,
  type RolePermissionsConfig,
  type MemberPermissionOverrides,
} from "@/config/role-permissions";
const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  execute: vi.fn(),
  session: vi.fn(),
  tasks: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { db: drizzle((sql, params, method) => mocks.execute(sql, params, method)) };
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
vi.mock("@/server/security/audit", () => ({ writeAuditLog: vi.fn() }));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: vi.fn() }));
vi.mock("@/server/notifications/data", () => ({
  dispatchNotification: vi.fn(),
  getOrgMemberUserIds: vi.fn(),
}));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  enforceClientCap: vi.fn(),
  enforceProjectCap: vi.fn(),
  PlanLimitError: class extends Error {},
}));
vi.mock("@/lib/analytics/server", () => ({ captureServerEvent: vi.fn(), orgDistinctId: vi.fn() }));
vi.mock("@/server/tasks", () => ({ listTasksForUser: mocks.tasks }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import {
  listClientsForUser,
  getClientDetailForUser,
  getClientForEditForUser,
} from "@/server/clients";
import {
  listProjectsForUser,
  getProjectDetailForUser,
  getProjectForEditForUser,
} from "@/server/projects";
import { loadMoreClientsAction } from "@/server/actions/clients";
import { loadMoreProjectsAction } from "@/server/actions/projects";
import { GET as clientsList } from "@/app/api/clients/route";
import { GET as clientDetail } from "@/app/api/clients/[id]/route";
import { GET as projectsList } from "@/app/api/projects/route";
import { GET as projectDetail } from "@/app/api/projects/[id]/route";
import { GET as search } from "@/app/api/search/route";
import { GET as dashboardApi } from "@/app/api/dashboard/route";
import { GET as analyticsApi } from "@/app/api/analytics/route";
import { getDashboardContextForUser } from "@/server/dashboard";
import { getAnalyticsSummaryForUser } from "@/server/analytics";
import { ModulePermissionDeniedError } from "@/server/auth/module-action";
const visible = { visible: true, canCreate: false, canEdit: false, canDelete: false };
// PostgreSQL timestamp-without-time-zone wire text; Drizzle adds UTC when decoding.
// An ISO value with an existing Z produces an invalid Date in this driver fixture.
const date = "2026-11-19 00:00:00";
let role: string | null;
let config: RolePermissionsConfig | null;
let overrides: MemberPermissionOverrides | null;
function setVisibility(clients: boolean, projects: boolean, tasks = false) {
  config = {
    ...DEFAULT_ROLE_PERMISSIONS,
    member: {
      ...DEFAULT_ROLE_PERMISSIONS.member,
      clients: { ...visible, visible: clients },
      projects: { ...visible, visible: projects },
      tasks: { ...visible, visible: tasks },
    },
    manager: {
      ...DEFAULT_ROLE_PERMISSIONS.manager,
      clients: { ...visible, visible: clients },
      projects: { ...visible, visible: projects },
    },
  };
}
function execute(sql: string, params: unknown[]) {
  expect(sql).not.toMatch(/^(insert|update|delete)/i);
  expect(sql).not.toContain('from "organization_settings"'); // Use the membership's policy snapshot.
  expect(params).toContain("org-a");
  const selected = sql.slice(0, sql.indexOf(' from "'));
  if (sql.includes('from "clients"')) {
    if (selected.includes("count(")) return { rows: [[1]] };
    if (selected.includes('"organization_id"'))
      return {
        rows: [
          [
            "client-a",
            "org-a",
            "Client A",
            "Company A",
            "Contact A",
            "private@example.com",
            null,
            "active",
            "Private notes",
            date,
            date,
          ],
        ],
      };
    return {
      rows: [
        [
          "client-a",
          "Client A",
          "Company A",
          "Contact A",
          "private@example.com",
          null,
          "active",
          date,
          date,
        ],
      ],
    };
  }
  if (sql.includes('from "projects"')) {
    if (sql.includes("group by")) return { rows: [["client-a", 1]] };
    if (selected.startsWith("select count(")) return { rows: [[1]] };
    if (selected.includes('"organization_id"'))
      return {
        rows: [
          [
            "project-a",
            "org-a",
            "Project A",
            "client-a",
            selected.includes("NULL") ? null : "Client A",
            "Description",
            "planning",
            "medium",
            null,
            null,
            null,
            null,
            0,
            date,
            date,
          ],
        ],
      };
    if (!selected.includes('"client_id"'))
      return { rows: [["project-a", "Project A", "planning", null, date]] };
    return {
      rows: [
        [
          "project-a",
          "Project A",
          "client-a",
          selected.includes("NULL") ? null : "Client A",
          "planning",
          "medium",
          null,
          null,
          date,
          date,
          0,
        ],
      ],
    };
  }
  throw new Error(`Unexpected query: ${sql}`);
}
const reads = [
  { module: "clients", read: () => listClientsForUser("actor") },
  { module: "clients", read: () => getClientDetailForUser("actor", "client-a") },
  { module: "clients", read: () => getClientForEditForUser("actor", "client-a") },
  { module: "clients", read: () => loadMoreClientsAction({ page: 2, pageSize: 10 }) },
  { module: "projects", read: () => listProjectsForUser("actor") },
  { module: "projects", read: () => listProjectsForUser("actor", { archivedOnly: true }) },
  { module: "projects", read: () => getProjectDetailForUser("actor", "project-a") },
  { module: "projects", read: () => getProjectForEditForUser("actor", "project-a") },
  { module: "projects", read: () => loadMoreProjectsAction({ page: 2, pageSize: 10 }) },
] as const;
const apis = [
  { module: "clients", call: () => clientsList(new NextRequest("http://localhost/api/clients")) },
  {
    module: "clients",
    call: () =>
      clientDetail(new NextRequest("http://localhost/api/clients/client-a"), {
        params: Promise.resolve({ id: "client-a" }),
      }),
  },
  {
    module: "projects",
    call: () => projectsList(new NextRequest("http://localhost/api/projects")),
  },
  {
    module: "projects",
    call: () =>
      projectDetail(new NextRequest("http://localhost/api/projects/project-a"), {
        params: Promise.resolve({ id: "project-a" }),
      }),
  },
] as const;

describe("CF-011: workspace visibility at the data/API/action boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    role = "member";
    config = null;
    overrides = null;
    mocks.context.mockImplementation(async () => ({
      organizationId: "org-a",
      organizationName: "Agency",
      roleKey: role,
      rolePermissionsConfig: config,
      memberPermissionOverrides: overrides,
    }));
    mocks.session.mockResolvedValue({ user: { id: "actor" } });
    mocks.execute.mockImplementation(execute);
    mocks.tasks.mockResolvedValue({ tasks: [] });
  });
  for (const { module, read } of reads) {
    it.each(["owner", "admin", "manager", "member", "client", "unknown", null])(
      `${module} read uses effective default role %s`,
      async (currentRole) => {
        role = currentRole;
        if (["owner", "admin", "manager", "member"].includes(currentRole!)) {
          await read();
          expect(mocks.execute).toHaveBeenCalled();
        } else {
          await expect(read()).rejects.toMatchObject({
            code: "PERMISSION_DENIED",
            action: "read",
            moduleKey: module,
          });
          expect(mocks.execute).not.toHaveBeenCalled();
        }
      },
    );
    it.each(["manager", "member"])(
      `${module} hides role-denied data from %s before entity SQL`,
      async (currentRole) => {
        role = currentRole;
        setVisibility(false, false);
        await expect(read()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
        expect(mocks.execute).not.toHaveBeenCalled();
      },
    );
    it(`${module} honors a member visibility denial despite role grants`, async () => {
      setVisibility(true, true);
      overrides = { [module]: { visible: false, canCreate: true, canEdit: true, canDelete: true } };
      await expect(read()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
      expect(mocks.execute).not.toHaveBeenCalled();
    });
    it(`${module} honors a read-only member visibility grant over role denial`, async () => {
      setVisibility(false, false);
      overrides = { [module]: { visible: true } };
      await read();
      expect(mocks.execute).toHaveBeenCalled();
    });
  }
  for (const api of apis) {
    it(`${api.module} direct API returns 403 and no records for a hidden member`, async () => {
      overrides = { [api.module]: { visible: false } };
      const response = await api.call();
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        code: "PERMISSION_DENIED",
        module: api.module,
        action: "read",
      });
      expect(mocks.execute).not.toHaveBeenCalled();
    });
    it(`${api.module} direct API cannot give portal clients workspace reads via stray grants`, async () => {
      role = "client";
      overrides = { clients: { visible: true }, projects: { visible: true } };
      expect((await api.call()).status).toBe(403);
      expect(mocks.execute).not.toHaveBeenCalled();
    });
    it(`${api.module} direct API returns records for an explicit visibility grant`, async () => {
      setVisibility(false, false);
      overrides = { [api.module]: { visible: true } };
      const response = await api.call();
      expect(response.status).toBe(200);
      expect(JSON.stringify(await response.json())).toContain(
        api.module === "clients" ? "client-a" : "project-a",
      );
    });
  }
  it("does not disclose hidden project lists/counts through a visible client", async () => {
    setVisibility(true, false);
    const detail = await getClientDetailForUser("actor", "client-a");
    expect(detail.linkedProjects).toEqual([]);
    expect(detail.client?.projectCount).toBeNull();
    const list = await listClientsForUser("actor");
    expect(list.clients[0].projectCount).toBeNull();
    expect(mocks.execute.mock.calls.some(([sql]) => sql.includes('from "projects"'))).toBe(false);
  });
  it("masks hidden client names and removes client-name matching from project searches", async () => {
    setVisibility(false, true);
    const detail = await getProjectDetailForUser("actor", "project-a");
    expect(detail.project?.clientName).toBe("Restricted client");
    const list = await listProjectsForUser("actor", { query: "private" });
    expect(list.projects[0].clientName).toBe("Restricted client");
    for (const [sql] of mocks.execute.mock.calls) {
      expect(sql).not.toMatch(/"clients"\."name" ilike/);
      expect(sql).toContain('"clients"."organization_id"');
    }
  });
  it("search omits denied modules while preserving allowed results", async () => {
    setVisibility(false, true, false);
    const response = await search(new Request("http://localhost/api/search?q=Project"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      clients: [],
      projects: [expect.objectContaining({ id: "project-a", clientName: "Restricted client" })],
      tasks: [],
    });
    expect(mocks.tasks).not.toHaveBeenCalled();
  });
  it("does not turn unexpected read failures into empty successful search results", async () => {
    setVisibility(true, true);
    mocks.execute.mockRejectedValue(new Error("Database unavailable"));
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await search(new Request("http://localhost/api/search?q=Project"))).status).toBe(500);
    } finally {
      output.mockRestore();
    }
  });
  it("search omits workspace tasks when project access is hidden", async () => {
    setVisibility(false, false, true);
    mocks.tasks.mockResolvedValue({
      tasks: [{ id: "task-a", title: "Task A", projectName: "Private project" }],
    });
    const response = await search(new Request("http://localhost/api/search?q=Task"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      clients: [],
      projects: [],
      tasks: [],
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each(["client", "unknown", null])(
    "dashboard rejects non-workspace role %s before SQL",
    async (value) => {
      role = value;
      overrides = { clients: { visible: true }, projects: { visible: true } };
      expect((await dashboardApi()).status).toBe(403);
      expect(mocks.execute).not.toHaveBeenCalled();
    },
  );
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    "dashboard reads only granted clients=%s / projects=%s",
    async (clientsVisible, projectsVisible) => {
      setVisibility(clientsVisible, projectsVisible, true);
      mocks.execute.mockImplementation(async () => ({ rows: [] }));
      const result = await getDashboardContextForUser("actor");
      expect(result?.visibility).toEqual({
        clients: clientsVisible,
        projects: projectsVisible,
        tasks: projectsVisible,
      });
      expect(result?.canCreateProject).toBe(false);
      const queries = mocks.execute.mock.calls.map(([sql]) => sql as string);
      expect(queries.some((sql) => sql.includes('from "clients"'))).toBe(clientsVisible);
      expect(queries.some((sql) => sql.includes('from "projects"'))).toBe(projectsVisible);
      const taskQuery = queries.find(
        (sql) => sql.includes('from "tasks"') && sql.includes("limit"),
      )!;
      if (!projectsVisible) expect(taskQuery).toBeUndefined();
      const projectQuery = queries.find(
        (sql) => sql.includes('from "projects"') && sql.includes("limit"),
      );
      if (projectsVisible && !clientsVisible)
        expect(projectQuery!.split(" from ")[0]).not.toContain('"clients"."name"');
      const activityParams = mocks.execute.mock.calls.find(([sql]) =>
        sql.includes('from "audit_logs"'),
      )![1];
      if (!clientsVisible) expect(activityParams).toContain("client");
      if (!projectsVisible) expect(activityParams).toContain("project");
    },
  );
  it.each(["analytics", "clients", "projects"] as const)(
    "analytics denies a hidden %s source before SQL",
    async (moduleKey) => {
      role = "manager";
      overrides = { [moduleKey]: { visible: false } };
      const response = await analyticsApi(new NextRequest("http://localhost/api/analytics"));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ module: moduleKey, action: "read" });
      expect(mocks.execute).not.toHaveBeenCalled();
    },
  );
  it("analytics accepts a personal grant and queries only after all source checks", async () => {
    overrides = { analytics: { visible: true } };
    mocks.execute.mockImplementation(async () => ({ rows: [] }));
    const result = await getAnalyticsSummaryForUser("actor");
    expect(result?.recentProjects).toEqual([]);
    expect(mocks.execute).toHaveBeenCalled();
  });
});
