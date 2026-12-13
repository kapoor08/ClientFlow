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
import { commitTenantMutation } from "@/server/outbox/commit";
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  DEFAULT_ROLE_PERMISSIONS,
  type ModulePermissions,
  type MemberPermissionOverrides,
  type RolePermissionsConfig,
} from "@/config/role-permissions";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  rows: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  audit: vi.fn(),
  webhook: vi.fn(),
  notify: vi.fn(),
  cap: vi.fn(),
  note: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/auth/session", () => ({
  getServerSession: async () => ({ user: { id: "actor" } }),
}));
vi.mock("@/server/security/ip-allowlist", () => ({
  assertIpAllowedForUser: vi.fn(),
  assertIpAllowedForOrg: vi.fn(),
  IpAllowlistError: class extends Error {},
}));
vi.mock("@/server/auth/api-key-auth", () => ({ validateApiKey: vi.fn() }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: mocks.webhook }));
vi.mock("@/server/notifications/data", () => ({
  dispatchNotification: mocks.notify,
  getOrgMemberUserIds: async () => ["actor"],
}));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  enforceClientCap: mocks.cap,
  enforceProjectCap: mocks.cap,
  PlanLimitError: class extends Error {},
}));
vi.mock("@/lib/analytics/server", () => ({
  captureServerEvent: vi.fn(),
  orgDistinctId: (id: string) => id,
}));
vi.mock("@/server/client-notes", () => ({
  createClientNote: mocks.note,
  updateClientNote: mocks.note,
  deleteClientNote: mocks.note,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/db/client", () => ({
  db: {
    select: (fields: Record<string, unknown>) => {
      const result = () => mocks.rows(fields);
      const query = {
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: async () => result(),
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
          Promise.resolve(result()).then(resolve, reject),
      };
      return query;
    },
    insert: () => ({ values: mocks.insert }),
    update: () => ({
      set: (values: unknown) => ({
        where: () => {
          const result = mocks.update(values);
          return Object.assign(Promise.resolve(result), {
            returning: async () => (await result) ?? [{ id: "record-a" }],
          });
        },
      }),
    }),
  },
}));

import { createClientForUser, updateClientForUser, deleteClientForUser } from "@/server/clients";
import {
  createProjectForUser,
  updateProjectForUser,
  deleteProjectForUser,
  restoreProjectForUser,
} from "@/server/projects";
import { ModulePermissionDeniedError } from "@/server/auth/module-action";
import { POST as createClient } from "@/app/api/clients/route";
import { PATCH as updateClient, DELETE as deleteClient } from "@/app/api/clients/[id]/route";
import { POST as createProject } from "@/app/api/projects/route";
import { PATCH as updateProject, DELETE as deleteProject } from "@/app/api/projects/[id]/route";
import { POST as restoreProject } from "@/app/api/projects/[id]/restore/route";
import {
  addClientNoteAction,
  editClientNoteAction,
  removeClientNoteAction,
} from "@/server/actions/client-notes";
import { getDefaultProjectFormValues } from "@/schemas/projects";

const clientInput = {
  name: "Client",
  company: "Company",
  contactName: "Contact",
  contactEmail: "",
  contactPhone: "",
  status: "active" as const,
  notes: "",
};
const projectInput = { ...getDefaultProjectFormValues(), name: "Project", clientId: "client-a" };
const operations = [
  {
    module: "clients",
    action: "create",
    domain: () => createClientForUser("actor", clientInput),
    route: createClient,
    method: "POST",
    body: clientInput,
    status: 201,
  },
  {
    module: "clients",
    action: "edit",
    domain: () => updateClientForUser("actor", "record-a", clientInput),
    route: updateClient,
    method: "PATCH",
    body: clientInput,
    status: 200,
  },
  {
    module: "clients",
    action: "delete",
    domain: () => deleteClientForUser("actor", "record-a"),
    route: deleteClient,
    method: "DELETE",
    body: undefined,
    status: 204,
  },
  {
    module: "projects",
    action: "create",
    domain: () => createProjectForUser("actor", projectInput),
    route: createProject,
    method: "POST",
    body: projectInput,
    status: 201,
  },
  {
    module: "projects",
    action: "edit",
    domain: () => updateProjectForUser("actor", "record-a", projectInput),
    route: updateProject,
    method: "PATCH",
    body: projectInput,
    status: 200,
  },
  {
    module: "projects",
    action: "delete",
    domain: () => deleteProjectForUser("actor", "record-a"),
    route: deleteProject,
    method: "DELETE",
    body: undefined,
    status: 204,
  },
  {
    module: "projects",
    action: "restore",
    domain: () => restoreProjectForUser("actor", "record-a"),
    route: restoreProject,
    method: "POST",
    body: undefined,
    status: 200,
  },
] as const;
const none: ModulePermissions = {
  visible: true,
  canCreate: false,
  canEdit: false,
  canDelete: false,
};
const bits = {
  create: "canCreate",
  edit: "canEdit",
  delete: "canDelete",
  restore: "canDelete",
} as const;
let saved: RolePermissionsConfig | null;
let role: string | null;
let overrides: MemberPermissionOverrides | null;

function usePermissions(permissions: ModulePermissions) {
  const configuredRole = role === "manager" ? "manager" : "member";
  saved = {
    ...DEFAULT_ROLE_PERMISSIONS,
    [configuredRole]: {
      ...DEFAULT_ROLE_PERMISSIONS[configuredRole],
      clients: permissions,
      projects: permissions,
    },
  };
}
function assertNoEffects() {
  for (const effect of [
    mocks.insert,
    mocks.update,
    mocks.audit,
    mocks.webhook,
    mocks.notify,
    mocks.cap,
    mocks.note,
  ])
    expect(effect).not.toHaveBeenCalled();
}
async function apiCall(operation: (typeof operations)[number]) {
  const path =
    operation.action === "create"
      ? `/api/${operation.module}`
      : `/api/${operation.module}/record-a${operation.action === "restore" ? "/restore" : ""}`;
  return operation.route(
    new NextRequest(`http://localhost:3000${path}`, {
      method: operation.method,
      ...(operation.body
        ? { body: JSON.stringify(operation.body), headers: { "Content-Type": "application/json" } }
        : {}),
    }),
    { params: Promise.resolve({ id: "record-a" }) },
  );
}

describe("CF-010: independent client/project action permissions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saved = null;
    role = "member";
    overrides = null;
    mocks.context.mockImplementation(async () => ({
      organizationId: "org-a",
      organizationName: "Agency",
      roleKey: role,
      memberPermissionOverrides: overrides,
    }));
    mocks.rows.mockImplementation((fields) =>
      "rolePermissionsConfig" in fields
        ? [{ rolePermissionsConfig: saved }]
        : "value" in fields
          ? [{ value: 0 }]
          : [
              {
                id: "record-a",
                name: "Existing",
                clientId: "client-a",
                status: "active",
                priority: "medium",
                company: "Company",
                deletedAt: new Date(),
              },
            ],
    );
    for (const effect of [
      mocks.insert,
      mocks.update,
      mocks.audit,
      mocks.webhook,
      mocks.notify,
      mocks.cap,
      mocks.note,
    ])
      effect.mockResolvedValue(undefined);
  });

  it.each(["update", "restore"])("CF-103 rejects a stale zero-row %s", async (operation) => {
    role = "owner";
    mocks.update.mockResolvedValueOnce([]);
    const action =
      operation === "update"
        ? updateProjectForUser("actor", "record-a", projectInput)
        : restoreProjectForUser("actor", "record-a");
    await expect(action).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  });
  it.each(["update", "restore"])(
    "CF-103 maps a transaction client conflict during %s",
    async (operation) => {
      role = "owner";
      mocks.update.mockRejectedValueOnce({
        cause: { code: "P0001", message: "CF103_PROJECT_CLIENT_UNAVAILABLE" },
      });
      const action =
        operation === "update"
          ? updateProjectForUser("actor", "record-a", projectInput)
          : restoreProjectForUser("actor", "record-a");
      await expect(action).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    },
  );
  for (const operation of operations) {
    it.each(["owner", "admin", "manager", "member", "client", "unknown", null])(
      `${operation.module}.${operation.action}: default role %s`,
      async (baseRole) => {
        role = baseRole;
        const expected =
          baseRole === "owner" ||
          baseRole === "admin" ||
          (baseRole === "manager" &&
            operation.action !== "delete" &&
            operation.action !== "restore");
        if (expected) {
          await operation.domain();
          expect(commitTenantMutation).toHaveBeenCalledOnce();
        } else {
          await expect(operation.domain()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
          assertNoEffects();
        }
      },
    );
    it.each(
      ["manager", "member"].flatMap((role) =>
        Array.from({ length: 8 }, (_, mask) => ({ role, mask })),
      ),
    )(
      `${operation.module}.${operation.action}: configured $role permission mask $mask`,
      async ({ role: configuredRole, mask }) => {
        role = configuredRole;
        const permissions = {
          ...none,
          canCreate: !!(mask & 1),
          canEdit: !!(mask & 2),
          canDelete: !!(mask & 4),
        };
        usePermissions(permissions);
        if (permissions[bits[operation.action]]) {
          await operation.domain();
          expect(commitTenantMutation).toHaveBeenCalledOnce();
        } else {
          await expect(operation.domain()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
          assertNoEffects();
        }
      },
    );
    it.each(["manager", "member"])(
      `${operation.module}.${operation.action}: applies %s member grant and denial`,
      async (overriddenRole) => {
        role = overriddenRole;
        usePermissions(none);
        overrides = { [operation.module]: { [bits[operation.action]]: true } };
        await operation.domain();
        expect(commitTenantMutation).toHaveBeenCalledOnce();
        vi.clearAllMocks();
        overrides = { [operation.module]: { [bits[operation.action]]: false } };
        usePermissions({ visible: true, canCreate: true, canEdit: true, canDelete: true });
        await expect(operation.domain()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
        assertNoEffects();
      },
    );
    it(`${operation.module}.${operation.action}: invisible modules deny mutations despite action grants`, async () => {
      usePermissions({ visible: false, canCreate: true, canEdit: true, canDelete: true });
      await expect(operation.domain()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
      assertNoEffects();
    });
    it(`${operation.module}.${operation.action}: a member visibility denial also denies mutation`, async () => {
      usePermissions({ visible: true, canCreate: true, canEdit: true, canDelete: true });
      overrides = { [operation.module]: { visible: false } };
      await expect(operation.domain()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
      assertNoEffects();
    });
    it.each(["true", 1, null])(
      `${operation.module}.${operation.action}: malformed action flags %s fail closed`,
      async (flag) => {
        usePermissions({ ...none, [bits[operation.action]]: flag } as unknown as ModulePermissions);
        await expect(operation.domain()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
        assertNoEffects();
      },
    );
    it(`${operation.module}.${operation.action}: direct API cannot borrow unrelated permissions`, async () => {
      usePermissions({
        ...none,
        canCreate: bits[operation.action] !== "canCreate",
        canEdit: bits[operation.action] !== "canEdit",
        canDelete: bits[operation.action] !== "canDelete",
      });
      const response = await apiCall(operation);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        code: "PERMISSION_DENIED",
        module: operation.module,
        action: operation.action,
      });
      assertNoEffects();
    });
    it(`${operation.module}.${operation.action}: direct API accepts only the matching member grant`, async () => {
      usePermissions(none);
      overrides = { [operation.module]: { [bits[operation.action]]: true } };
      expect((await apiCall(operation)).status).toBe(operation.status);
      expect(commitTenantMutation).toHaveBeenCalledOnce();
    });
  }
  it.each(["owner", "admin"])("preserves the non-configurable %s policy", async (baseRole) => {
    role = baseRole;
    overrides = { clients: { visible: false, canDelete: false } };
    await deleteClientForUser("actor", "record-a");
    expect(mocks.update).toHaveBeenCalledOnce();
  });
  it("does not grant unknown roles access through member overrides", async () => {
    role = "unknown";
    overrides = { projects: { visible: true, canDelete: true } };
    await expect(deleteProjectForUser("actor", "record-a")).rejects.toBeInstanceOf(
      ModulePermissionDeniedError,
    );
    assertNoEffects();
  });
  it("does not turn portal client overrides into whole-workspace mutation authority", async () => {
    role = "client";
    const full = { visible: true, canCreate: true, canEdit: true, canDelete: true };
    saved = { ...DEFAULT_ROLE_PERMISSIONS, client: { clients: full, projects: full } };
    overrides = { clients: full, projects: full };
    for (const operation of operations)
      await expect(operation.domain()).rejects.toBeInstanceOf(ModulePermissionDeniedError);
    assertNoEffects();
  });
  it.each([addClientNoteAction, editClientNoteAction, removeClientNoteAction])(
    "client-note actions require edit authority",
    async (action) => {
      usePermissions({ ...none, canCreate: true, canDelete: true });
      await expect(
        (action as (...args: string[]) => Promise<void>)("note-a", "client-a", "note", "content"),
      ).rejects.toBeInstanceOf(ModulePermissionDeniedError);
      assertNoEffects();
    },
  );
  it.each([
    () => addClientNoteAction("client-a", "note", "content"),
    () => editClientNoteAction("note-a", "client-a", "note", "content"),
    () => removeClientNoteAction("note-a", "client-a"),
  ])("permits client-note changes with edit-only authority", async (action) => {
    usePermissions({ ...none, canEdit: true });
    await action();
    expect(mocks.note).toHaveBeenCalledOnce();
  });
});
