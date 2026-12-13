// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { z } from "zod";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
const mocks = vi.hoisted(() => ({ session: vi.fn(), mutate: vi.fn(), admin: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/clients", () => ({
  createClientForUser: mocks.mutate,
  listClientsForUser: vi.fn(),
}));
vi.mock("@/server/files", () => ({
  saveFileForUser: mocks.mutate,
  listFilesForProject: vi.fn(),
  listAllFilesForUser: vi.fn(),
}));
vi.mock("@/server/api-keys", () => ({
  createApiKeyForUser: mocks.mutate,
  listApiKeysForUser: vi.fn(),
}));
vi.mock("@/server/auth/permissions", () => ({
  getRolePermissionsForOrg: vi.fn(),
  updateRolePermissionsForUser: mocks.mutate,
}));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({
    organizationId: "org",
    canManageSettings: true,
  }),
}));
vi.mock("@/server/admin/organizations", () => ({
  suspendOrganization: mocks.admin,
  restoreOrganization: mocks.admin,
  deleteOrganization: mocks.admin,
}));
import { apiErrorResponse, ApiError } from "@/server/api/helpers";
import { DomainError } from "@/server/domain-errors";
import { readJsonBody } from "@/server/api/request";
import { POST as clientPost } from "@/app/api/clients/route";
import { POST as filePost } from "@/app/api/files/route";
import { POST as keyPost } from "@/app/api/api-keys/route";
import { PATCH as rolePatch } from "@/app/api/role-permissions/route";
import { PATCH as adminPatch } from "@/app/api/admin/organizations/[id]/route";
const valid = {
  name: "Client",
  status: "active",
  company: "Company",
  contactName: "Contact",
  contactEmail: "",
  contactPhone: "",
  notes: "",
};
const request = (body: string, method = "POST") =>
  new NextRequest("http://localhost/api/test", {
    method,
    headers: { "content-type": "application/json" },
    body,
  });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "actor", isPlatformAdmin: true } });
  mocks.mutate.mockResolvedValue({ clientId: "created" });
});
afterEach(() => vi.restoreAllMocks());
describe("CF-047 HTTP input/error boundary", () => {
  it.each(["", "{", '{"name":}', '{"name":"a"} trailing'])(
    "classifies malformed JSON %j as 400 without logging or mutation",
    async (body) => {
      const logging = vi.spyOn(console, "error").mockImplementation(() => {});
      const response = await clientPost(request(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "INVALID_JSON" });
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(logging).not.toHaveBeenCalled();
    },
  );
  it.each([null, [], true, 42, "value"])(
    "rejects a valid non-object JSON envelope %j as 422",
    async (body) => {
      expect((await clientPost(request(JSON.stringify(body)))).status).toBe(422);
      expect(mocks.mutate).not.toHaveBeenCalled();
    },
  );
  it.each([clientPost, filePost, keyPost, rolePatch])(
    "uses the parser across feature handlers",
    async (handler) => {
      expect((await handler(request("{"))).status).toBe(400);
      expect(mocks.mutate).not.toHaveBeenCalled();
    },
  );
  it("maps authenticated admin parsing failures without calling the admin mutation", async () => {
    expect(
      (await adminPatch(request("{", "PATCH"), { params: Promise.resolve({ id: "org" }) })).status,
    ).toBe(400);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it("keeps session and admin authentication ahead of input parsing", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await clientPost(request("{"))).status).toBe(401);
    expect(
      (await adminPatch(request("{", "PATCH"), { params: Promise.resolve({ id: "org" }) })).status,
    ).toBe(403);
  });
  it.each([
    { name: 123 },
    { name: " " },
    { name: "Key", expiresInDays: "30" },
    { name: "Key", expiresInDays: 1000000000000 },
  ])("rejects invalid key fields %j with 422 before the service", async (body) => {
    expect((await keyPost(request(JSON.stringify(body)))).status).toBe(422);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it.each([
    [DomainError.forbidden("Denied."), 403],
    [DomainError.notFound("Client not found."), 404],
    [DomainError.conflict("Changed."), 409],
    [DomainError.validation("Invalid client."), 422],
  ] as const)("maps a typed service failure through the real handler", async (error, status) => {
    const logging = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.mutate.mockRejectedValue(error);
    const response = await clientPost(request(JSON.stringify(valid)));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: error.message, code: error.code });
    expect(logging).not.toHaveBeenCalled();
  });
  it.each([
    new Error("SQL credential secret"),
    new SyntaxError("internal parser secret"),
    { status: 403, message: "forged status" },
  ])("keeps unexpected service failures opaque 500s", async (failure) => {
    const logging = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.mutate.mockRejectedValue(failure);
    const response = await clientPost(request(JSON.stringify(valid)));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "An unexpected error occurred." });
    expect(logging).toHaveBeenCalledOnce();
  });
  it("does not reclassify arbitrary request-reader programming failures as syntax errors", async () => {
    await expect(
      readJsonBody({
        json: async () => {
          throw new TypeError("Already consumed");
        },
      } as unknown as Request),
    ).rejects.toThrow(TypeError);
  });
  it("maps direct Zod validation without exposing the full error object", async () => {
    const parsed = z.object({ age: z.number() }).safeParse({ age: "bad" });
    if (parsed.success) throw new Error("Fixture invalid");
    const response = apiErrorResponse(parsed.error);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });
  it("preserves explicit API errors and successful response contracts", async () => {
    expect(
      apiErrorResponse(new ApiError("Retry", 503, "RETRY", 5)).headers.get("retry-after"),
    ).toBe("5");
    const response = await clientPost(request(JSON.stringify(valid)));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ clientId: "created" });
  });
  it("keeps first-party JSON reads behind the shared parser", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
      );
    const violations: string[] = [];
    for (const file of files("app/api").filter((f) => f.endsWith("/route.ts"))) {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "json" &&
          ["req", "request"].includes(node.expression.expression.getText(source))
        )
          violations.push(file);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(violations).toEqual([]);
  });
});
