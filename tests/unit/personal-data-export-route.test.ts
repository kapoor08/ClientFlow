// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  build: vi.fn(),
  context: vi.fn(),
  audit: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("@/server/auth/workspace-scope", () => ({ withWorkspaceRequest: (fn: unknown) => fn }));
vi.mock("@/server/api/helpers", () => ({
  requireAuth: mocks.auth,
  apiErrorResponse: (error: unknown) =>
    Response.json(
      { error: "Export unavailable" },
      { status: (error as { status?: number }).status || 500 },
    ),
}));
vi.mock("@/server/gdpr/personal-export", () => ({ buildPersonalDataExport: mocks.build }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("@/server/observability/logger", () => ({ logger: { warn: mocks.warn } }));
import { GET } from "@/app/api/settings/my-data-export/route";
const payload = {
  exportInfo: {
    version: 2,
    userId: "subject",
    scope: { included: ["account.user"], excluded: ["credentials"] },
  },
  account: { user: { id: "subject" } },
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ userId: "subject" });
  mocks.build.mockResolvedValue(payload);
  mocks.context.mockResolvedValue({ organizationId: "org" });
  mocks.audit.mockResolvedValue(undefined);
});
describe("CF-074 personal export download boundary", () => {
  it("uses the authenticated subject, ignoring a different requested identity", async () => {
    const response = await GET(
      new Request("https://example.test/api/settings/my-data-export?userId=other"),
    );
    expect(mocks.auth).toHaveBeenCalledWith({ action: "data-rights" });
    expect(mocks.build).toHaveBeenCalledExactlyOnceWith("subject");
    expect(await response.json()).toEqual(payload);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="clientflow-personal-data-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(mocks.audit.mock.calls[0][0]).toMatchObject({
      actorUserId: "subject",
      metadata: { exportVersion: 2 },
    });
  });
  it("does not export or audit when authentication fails", async () => {
    mocks.auth.mockRejectedValue({ status: 401 });
    expect((await GET(new Request("https://example.test"))).status).toBe(401);
    expect(mocks.build).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("does not return a partial file or successful audit when inventory building fails", async () => {
    mocks.build.mockRejectedValue(new Error("database unavailable"));
    const response = await GET(new Request("https://example.test"));
    expect(response.status).toBe(500);
    expect(response.headers.get("Content-Disposition")).toBeNull();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("still returns the full file if best-effort audit delivery fails", async () => {
    mocks.audit.mockRejectedValue(new Error("audit unavailable"));
    const response = await GET(new Request("https://example.test"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(payload);
    expect(mocks.warn).toHaveBeenCalledOnce();
  });
  it("does not place an authenticated identity into the download header", async () => {
    mocks.auth.mockResolvedValue({ userId: 'subject"; unexpected=value' });
    const response = await GET(new Request("https://example.test"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).not.toContain("subject");
    expect(response.headers.get("Content-Disposition")).not.toContain("unexpected");
  });
});
