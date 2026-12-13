// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  membership: vi.fn(),
  check: vi.fn(),
  cookie: vi.fn(),
}));
vi.mock("@/server/api/helpers", () => ({
  requireAuth: mocks.auth,
  apiErrorResponse: () => new Response("Forbidden", { status: 403 }),
}));
vi.mock("@/server/auth/active-org", () => ({ setActiveOrgCookie: mocks.cookie }));
vi.mock("@/server/security/ip-allowlist", () => ({ assertIpAllowedForOrg: mocks.check }));
vi.mock("@/server/db/client", () => {
  const chain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: mocks.membership,
  };
  return { db: { select: () => chain } };
});
import { POST } from "@/app/api/org/switch/route";
import { GET as retiredIpCheck } from "@/app/api/auth/ip-check/route";
const request = () =>
  new Request("http://localhost:3000/api/org/switch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ organizationId: "target-org" }),
  });
describe("workspace IP boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.check.mockReset();
    mocks.cookie.mockReset();
    mocks.auth.mockResolvedValue({ userId: "member" });
    mocks.membership.mockResolvedValue([{ id: "membership" }]);
  });
  it("checks the target workspace before setting the active cookie", async () => {
    expect((await POST(request())).status).toBe(200);
    expect(mocks.check).toHaveBeenCalledWith("target-org");
    expect(mocks.cookie).toHaveBeenCalledWith("target-org");
    expect(mocks.check.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.cookie.mock.invocationCallOrder[0],
    );
  });
  it("does not switch to a workspace that blocks the caller's IP", async () => {
    mocks.check.mockRejectedValue(new Error("IP denied"));
    expect((await POST(request())).status).toBe(403);
    expect(mocks.cookie).not.toHaveBeenCalled();
  });
  it("does not evaluate a workspace policy for a non-member", async () => {
    mocks.membership.mockResolvedValue([]);
    expect((await POST(request())).status).toBe(403);
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.cookie).not.toHaveBeenCalled();
  });
  it("retires email-based IP probing without accessing authentication or workspace data", async () => {
    const response = retiredIpCheck();
    expect(response.status).toBe(410);
    expect(await response.json()).not.toHaveProperty("blocked");
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.membership).not.toHaveBeenCalled();
  });
});
