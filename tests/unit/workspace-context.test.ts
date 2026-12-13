// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ cookie: vi.fn(), query: vi.fn(), session: vi.fn() }));
vi.mock("@/server/auth/active-org", () => ({ getActiveOrgIdFromCookie: mocks.cookie }));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: vi.fn() }));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.query,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
import {
  withWorkspaceRequest,
  withWorkspaceAction,
  runWithWorkspaceActor,
  getWorkspaceScope,
} from "@/server/auth/workspace-scope";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
type Row = Record<string, unknown>;
let rows: Row[];
function project(sql: string, row: Row) {
  return sql
    .slice(7, sql.indexOf(" from "))
    .split(", ")
    .map((column) => row[[...column.matchAll(/"(\w+)"/g)].at(-1)![1]] ?? null);
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.cookie.mockResolvedValue("org-a");
  mocks.session.mockResolvedValue(null);
  rows = ["a", "b"].map((id) => ({
    userId: "actor",
    organizationId: `org-${id}`,
    id: `org-${id}`,
    name: `Org ${id}`,
    slug: id,
    key: "owner",
    status: "active",
    is_active: true,
    deleted_at: null,
    membershipActive: true,
    sso_config: null,
  }));
  mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes('from "user"')) return { rows: [[false, null, null]] };
    expect(sql).toContain('from "organization_memberships"');
    const match = sql.match(/"organizations"\."id" = \$(\d+)/);
    const target = match ? params[Number(match[1]) - 1] : undefined;
    return {
      rows: rows
        .filter(
          (row) =>
            row.userId === params[0] &&
            row.membershipActive &&
            row.is_active &&
            row.status === "active" &&
            row.deleted_at === null &&
            (!target || row.id === target),
        )
        .map((row) => project(sql, row)),
    };
  });
});
const request = (org?: string, method = "POST") =>
  new NextRequest("http://localhost/api/clients", {
    method,
    headers: org === undefined ? {} : { "X-ClientFlow-Workspace": org },
  });
const operation = withWorkspaceRequest(async (_request: Request) => {
  void _request;
  return getOrganizationSettingsContextForUser("actor");
});
describe("CF-051 explicit request workspace", () => {
  it("binds native GET streams with a query hint and forbids query hints as mutation bindings", async () => {
    mocks.cookie.mockResolvedValue("org-b");
    await expect(
      operation(new NextRequest("http://localhost/api/notifications/stream?_workspace=org-a")),
    ).rejects.toMatchObject({ code: "WORKSPACE_CHANGED" });
    await expect(
      operation(
        new NextRequest("http://localhost/api/clients?_workspace=org-b", { method: "POST" }),
      ),
    ).rejects.toMatchObject({ code: "WORKSPACE_CONTEXT_REQUIRED" });
  });
  it("reuses one actor/tenant snapshot and membership query throughout an operation", async () => {
    const handler = withWorkspaceRequest(async (_request: Request) => {
      void _request;
      const first = await getOrganizationSettingsContextForUser("actor");
      mocks.cookie.mockResolvedValue("org-b");
      const second = await getOrganizationSettingsContextForUser("actor");
      expect(second).toBe(first);
      return second;
    });
    expect(await handler(request("org-a"))).toMatchObject({ organizationId: "org-a" });
    expect(mocks.query).toHaveBeenCalledOnce();
    expect(mocks.cookie).toHaveBeenCalledOnce();
    expect(getWorkspaceScope()).toBeUndefined();
  });
  it("rejects an old tab after a valid cookie switch before domain work", async () => {
    mocks.cookie.mockResolvedValue("org-b");
    await expect(operation(request("org-a"))).rejects.toMatchObject({
      status: 409,
      code: "WORKSPACE_CHANGED",
    });
    expect(mocks.query).toHaveBeenCalledOnce();
  });
  it("permits the rendered fallback workspace when the cookie no longer identifies a membership", async () => {
    mocks.cookie.mockResolvedValue("revoked-workspace");
    expect(await operation(request("org-b"))).toMatchObject({ organizationId: "org-b" });
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });
  it.each([undefined, "", "org a", "org-a,org-b", "x".repeat(257)])(
    "rejects absent/malformed mutation binding %#",
    async (value) => {
      await expect(operation(request(value))).rejects.toMatchObject({
        status: 409,
        code: "WORKSPACE_CONTEXT_REQUIRED",
      });
      expect(mocks.query).not.toHaveBeenCalled();
    },
  );
  it.each(["revoked", "inactive", "deleted", "disabled"])(
    "does not fall back to org B for an unavailable org A: %s",
    async (reason) => {
      if (reason === "revoked") rows[0].membershipActive = false;
      if (reason === "inactive") rows[0].status = "suspended";
      if (reason === "deleted") rows[0].deleted_at = new Date();
      if (reason === "disabled") rows[0].is_active = false;
      await expect(operation(request("org-a"))).rejects.toMatchObject({ status: 403 });
      const call = mocks.query.mock.calls[0];
      expect(call[0]).toContain('"organizations"."id" =');
      expect(call[1]).toContain("org-a");
    },
  );
  it("checks fresh membership on each new request", async () => {
    await operation(request("org-a"));
    rows[0].membershipActive = false;
    await expect(operation(request("org-a"))).rejects.toMatchObject({ status: 403 });
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });
  it("supports explicit member selection when no cookie exists", async () => {
    mocks.cookie.mockResolvedValue(null);
    expect(await operation(request("org-b"))).toMatchObject({ organizationId: "org-b" });
  });
  it("retains unbound read/bootstrap selection but binds reads with a document header", async () => {
    expect(await operation(request(undefined, "GET"))).toMatchObject({ organizationId: "org-a" });
    mocks.cookie.mockResolvedValue("org-b");
    await expect(operation(request("org-a", "GET"))).rejects.toMatchObject({ status: 409 });
  });
  it("isolates concurrent requests and forbids changing the actor inside one scope", async () => {
    mocks.cookie.mockResolvedValue(null);
    const results = await Promise.all([operation(request("org-a")), operation(request("org-b"))]);
    expect(results.map((row) => row?.organizationId)).toEqual(["org-a", "org-b"]);
    await expect(
      withWorkspaceRequest(async (_request: Request) => {
        void _request;
        await getOrganizationSettingsContextForUser("actor");
        return getOrganizationSettingsContextForUser("another-actor");
      })(request("org-a")),
    ).rejects.toMatchObject({ status: 403 });
    expect(getWorkspaceScope()).toBeUndefined();
  });
  it("enforces the same binding for Server Actions", async () => {
    mocks.cookie.mockResolvedValue("org-b");
    await expect(
      withWorkspaceAction("org-a", () => getOrganizationSettingsContextForUser("actor")),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      withWorkspaceAction(undefined, () => getOrganizationSettingsContextForUser("actor")),
    ).rejects.toMatchObject({ status: 409 });
  });
});
describe("CF-051 explicit server actor composition", () => {
  it("selects an explicit member tenant without cookies or request headers", async () => {
    mocks.cookie.mockRejectedValue(new Error("No request context"));
    const result = await runWithWorkspaceActor(
      { userId: "actor", organizationId: "org-b" },
      async (actor) => {
        expect(Object.isFrozen(actor)).toBe(true);
        expect(await getOrganizationSettingsContextForUser(actor.userId)).toBe(actor.organization);
        return actor.organizationId;
      },
    );
    expect(result).toBe("org-b");
    expect(mocks.cookie).not.toHaveBeenCalled();
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });
  it("rejects explicit nonmembers instead of accepting arbitrary organization IDs", async () => {
    await expect(
      runWithWorkspaceActor(
        { userId: "actor", organizationId: "foreign" },
        async () => "forbidden",
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(mocks.cookie).not.toHaveBeenCalled();
  });
  it("rejects suspended accounts before invoking a command", async () => {
    mocks.query.mockResolvedValue({ rows: [[true, null, null]] });
    const command = vi.fn();
    await expect(
      runWithWorkspaceActor({ userId: "actor", organizationId: "org-a" }, command),
    ).rejects.toMatchObject({ status: 403 });
    expect(command).not.toHaveBeenCalled();
  });
  it("does not infer a browser SSO attestation for a background actor", async () => {
    rows[0].sso_config = {
      enabled: true,
      clientId: "client",
      discoveryUrl: "https://idp.example/discovery",
    };
    await expect(
      runWithWorkspaceActor({ userId: "actor", organizationId: "org-a" }, async () => "forbidden"),
    ).rejects.toMatchObject({ code: "SSO_REQUIRED" });
    expect(mocks.session).not.toHaveBeenCalled();
  });
});
