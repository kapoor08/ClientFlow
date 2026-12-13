// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { NextRequest } from "next/server";
import { UploadIntentError } from "@/server/files/errors";
const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  execute: vi.fn(),
  resource: vi.fn(),
  upload: vi.fn(),
  auth: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.execute,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/third-party/cloudinary", () => ({
  cloudinary: { api: { resource: mocks.resource }, uploader: { upload_stream: mocks.upload } },
}));
vi.mock("@/server/api/helpers", async (original) => ({
  ...(await original<object>()),
  requireAuth: mocks.auth,
}));
import { getAuthorizedFilesAccess, getFilesReadScope } from "@/server/files/access";
import {
  getFilesModuleAccessForUser,
  listAllFilesForUser,
  listFilesForProject,
  getSignedUploadParams,
  saveFileForUser,
  deleteFileForUser,
} from "@/server/files";
import { GET } from "@/app/api/files/route";
import { DELETE } from "@/app/api/files/[id]/route";
import { uploadProjectContent } from "@/server/files/content";
const context = (
  roleKey: string | null = "member",
  overrides: Record<string, object> | null = null,
) => ({
  organizationId: "org",
  roleKey,
  rolePermissionsConfig: null,
  memberPermissionOverrides: overrides,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.context.mockResolvedValue(context());
  mocks.auth.mockResolvedValue({ userId: "actor" });
  mocks.execute.mockImplementation(async (statement: string) => ({
    rows: statement.startsWith("select count(") ? [[0]] : [],
  }));
});
describe("CF-100 action and scope enforcement", () => {
  it.each([null, "unknown", "OWNER"])(
    "denies unknown role %s even with forged file grants",
    async (role) => {
      mocks.context.mockResolvedValue(
        context(role, { files: { visible: true, canCreate: true, canDelete: true } }),
      );
      for (const action of ["read", "create", "delete"] as const)
        await expect(getAuthorizedFilesAccess("actor", action)).rejects.toMatchObject({
          status: 403,
        });
      expect(mocks.execute).not.toHaveBeenCalled();
    },
  );
  it.each(["owner", "admin"])("grants administrative actions to %s", async (role) => {
    mocks.context.mockResolvedValue(context(role));
    expect(await getFilesModuleAccessForUser("actor")).toMatchObject({
      visible: true,
      canCreate: true,
      canDelete: true,
      canWrite: true,
    });
    await expect(getAuthorizedFilesAccess("actor", "delete")).resolves.toMatchObject({
      canDelete: true,
    });
  });
  it.each(["manager", "member"])("separates default create/delete for %s", async (role) => {
    mocks.context.mockResolvedValue(context(role));
    expect(await getFilesModuleAccessForUser("actor")).toMatchObject({
      canCreate: true,
      canDelete: false,
    });
    await expect(getAuthorizedFilesAccess("actor", "delete")).rejects.toMatchObject({
      status: 403,
    });
  });
  it.each(
    Array.from({ length: 8 }, (_, n) => ({
      visible: !!(n & 1),
      canCreate: !!(n & 2),
      canDelete: !!(n & 4),
    })),
  )("honors independent member bits %j", async (permissions) => {
    mocks.context.mockResolvedValue(context("member", { files: permissions }));
    for (const [action, expected] of [
      ["read", permissions.visible],
      ["create", permissions.visible && permissions.canCreate],
      ["delete", permissions.visible && permissions.canDelete],
    ] as const) {
      if (expected) await expect(getAuthorizedFilesAccess("actor", action)).resolves.not.toBeNull();
      else
        await expect(getAuthorizedFilesAccess("actor", action)).rejects.toMatchObject({
          status: 403,
        });
    }
  });
  it("requires workspace project visibility and hides client projections independently", async () => {
    mocks.context.mockResolvedValue(context("member", { projects: { visible: false } }));
    await expect(getFilesModuleAccessForUser("actor")).rejects.toMatchObject({
      moduleKey: "projects",
    });
    mocks.context.mockResolvedValue(context("member", { clients: { visible: false } }));
    expect(await getFilesModuleAccessForUser("actor")).toMatchObject({ canReadClients: false });
  });
  it("allows portal-file reads but never portal writes, even with forged write flags", async () => {
    mocks.context.mockResolvedValue(
      context("client", {
        "portal-files": { visible: true, canCreate: true, canDelete: true },
        "portal-projects": { visible: false },
      }),
    );
    const access = await getFilesModuleAccessForUser("actor");
    expect(access).toMatchObject({
      canCreate: false,
      canDelete: false,
      canReadProjects: false,
      canReadClients: false,
    });
    const query = new PgDialect().sqlToQuery(await getFilesReadScope("actor", access!));
    expect(query.sql).toContain("file_access_user.email_verified = true");
    expect(query.sql).toContain("file_access_project.deleted_at is null");
    expect(query.sql).toContain("file_access_link.deleted_at is null) = 1");
    expect(query.params).toEqual(["org", "actor", "org"]);
    for (const action of ["create", "delete"] as const)
      await expect(getAuthorizedFilesAccess("actor", action)).rejects.toMatchObject({
        status: 403,
      });
  });
  it("denies hidden reads through HTTP before returning any files", async () => {
    mocks.context.mockResolvedValue(context("member", { files: { visible: false } }));
    expect((await GET(new NextRequest("http://localhost/api/files"))).status).toBe(403);
    expect(
      (await GET(new NextRequest("http://localhost/api/files?projectId=foreign"))).status,
    ).toBe(403);
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("denies create, content and deletion before provider work or mutation", async () => {
    mocks.context.mockResolvedValue(
      context("member", { files: { visible: true, canCreate: false, canDelete: false } }),
    );
    await expect(getSignedUploadParams("actor", "project")).rejects.toMatchObject({ status: 403 });
    await expect(
      saveFileForUser("actor", {} as Parameters<typeof saveFileForUser>[1]),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      uploadProjectContent(
        "actor",
        "intent",
        new Request("http://localhost", { method: "POST", body: "fixture" }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (
        await DELETE(new NextRequest("http://localhost/api/files/file"), {
          params: Promise.resolve({ id: "file" }),
        })
      ).status,
    ).toBe(403);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.resource).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("rejects an unavailable or archived project before reservation or deletion verification", async () => {
    mocks.context.mockResolvedValue(context("owner"));
    await expect(getSignedUploadParams("actor", "missing")).rejects.toBeInstanceOf(
      UploadIntentError,
    );
    await expect(deleteFileForUser("actor", "missing")).rejects.toMatchObject({ status: 404 });
    expect(mocks.resource).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("preserves empty results when no workspace exists", async () => {
    mocks.context.mockResolvedValue(null);
    expect(await listAllFilesForUser("actor")).toMatchObject({ access: null, files: [] });
    expect(await listFilesForProject("actor", "project")).toEqual({ access: null, files: [] });
  });
  it("scopes staff rows/counts to active tenant projects and refuses context drift", async () => {
    mocks.context.mockResolvedValue(context("owner"));
    const access = await getFilesModuleAccessForUser("actor");
    const result = await listAllFilesForUser("actor", { query: "report" });
    expect(result.pagination.total).toBe(0);
    expect(result.files).toEqual([]);
    for (const [statement] of mocks.execute.mock.calls)
      expect(statement).toContain("file_access_project.deleted_at is null");
    mocks.context.mockResolvedValue(null);
    expect(new PgDialect().sqlToQuery(await getFilesReadScope("actor", access!)).sql).toBe("false");
    mocks.context.mockResolvedValue({ ...context("owner"), organizationId: "another-org" });
    expect(new PgDialect().sqlToQuery(await getFilesReadScope("actor", access!)).sql).toBe("false");
  });
});
