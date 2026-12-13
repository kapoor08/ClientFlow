// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rows: vi.fn(),
  current: vi.fn(),
  cookie: vi.fn(),
  write: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.current }));
vi.mock("@/server/auth/active-org", () => ({ getActiveOrgIdFromCookie: mocks.cookie }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/security/ip-allowlist", () => ({
  assertIpAllowedForUser: vi.fn(),
  assertIpAllowedForOrg: vi.fn(),
  IpAllowlistError: class extends Error {},
}));
vi.mock("@/server/db/client", () => {
  const query = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: mocks.rows,
  };
  return {
    db: {
      select: vi.fn(() => query),
      insert: mocks.write,
      update: mocks.write,
      delete: mocks.write,
    },
  };
});

import {
  getOrganizationSettingsContextForUser,
  getOrganizationContextForSsoEnrollment,
  updateSsoConfigForUser,
} from "@/server/organization-settings";
import { getSsoPolicyKey, SsoRequiredError } from "@/server/security/sso-policy";
import { GET, PATCH } from "@/app/api/settings/sso/route";
import { NextRequest } from "next/server";
import { updateOrganizationSettingsAction } from "@/server/actions/settings";

const config = {
  enabled: true,
  clientId: "client-a",
  discoveryUrl: "https://idp.example/discovery",
};
const row = {
  organizationId: "org-a",
  organizationName: "Agency",
  organizationSlug: "agency",
  ssoConfig: config,
  roleKey: "owner",
};
const standard = {
  user: { id: "member" },
  session: { id: "ordinary-session", createdAt: new Date() },
};

describe("SSO enforcement at tenant/API/action boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows.mockResolvedValue([row]);
    mocks.current.mockResolvedValue(standard);
    mocks.cookie.mockResolvedValue("org-a");
    mocks.write.mockImplementation(() => {
      throw new Error("Denied request performed a mutation.");
    });
  });
  it.each(["owner", "admin", "manager", "member", "client"])(
    "denies an ordinary session even for role %s",
    async (roleKey) => {
      mocks.rows.mockResolvedValue([{ ...row, roleKey }]);
      await expect(getOrganizationSettingsContextForUser("member")).rejects.toBeInstanceOf(
        SsoRequiredError,
      );
      expect(mocks.write).not.toHaveBeenCalled();
    },
  );
  it("denies pre-existing sessions after SSO becomes enabled", async () => {
    mocks.rows.mockResolvedValueOnce([{ ...row, ssoConfig: { enabled: false } }]);
    await expect(getOrganizationSettingsContextForUser("member")).resolves.toMatchObject({
      organizationId: "org-a",
    });
    await expect(getOrganizationSettingsContextForUser("member")).rejects.toBeInstanceOf(
      SsoRequiredError,
    );
  });
  it("accepts matching server-issued session provenance", async () => {
    mocks.current.mockResolvedValue({
      ...standard,
      session: {
        ...standard.session,
        ssoOrganizationId: "org-a",
        ssoProviderKey: getSsoPolicyKey(config),
      },
    });
    await expect(getOrganizationSettingsContextForUser("member")).resolves.toMatchObject({
      organizationId: "org-a",
    });
  });
  it("does not apply one organization's SSO policy to another workspace", async () => {
    mocks.rows.mockResolvedValue([row, { ...row, organizationId: "org-b", ssoConfig: null }]);
    mocks.cookie.mockResolvedValue("org-b");
    await expect(getOrganizationSettingsContextForUser("member")).resolves.toMatchObject({
      organizationId: "org-b",
    });
  });
  it("returns a structured 403 for a direct API request", async () => {
    const response = await GET();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: "SSO_REQUIRED",
      signInUrl: expect.stringContaining("org=agency"),
    });
  });
  it("rejects a server action before its database write", async () => {
    const formData = new FormData();
    formData.set("_workspace", "org-a");
    const result = await updateOrganizationSettingsAction(
      { status: "idle", message: "" },
      formData,
    );
    expect(result.status).toBe("error");
    expect(result.message).toContain("SSO provider");
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it("permits the same authenticated user to load enrollment context without granting workspace access", async () => {
    await expect(getOrganizationContextForSsoEnrollment("member")).resolves.toMatchObject({
      organizationId: "org-a",
    });
    await expect(getOrganizationSettingsContextForUser("member")).rejects.toBeInstanceOf(
      SsoRequiredError,
    );
  });
  it("rejects enrollment context for someone other than the authenticated user", async () => {
    await expect(getOrganizationContextForSsoEnrollment("victim")).rejects.toThrow("Unauthorized");
    expect(mocks.rows).not.toHaveBeenCalled();
  });
  it.each(["providerType", "provider"])(
    "rejects a public settings write selecting SAML via %s before persistence",
    async (key) => {
      const response = await PATCH(
        new NextRequest("http://localhost:3000/api/settings/sso", {
          method: "PATCH",
          body: JSON.stringify({ ssoConfig: { ...config, clientSecret: "secret", [key]: "saml" } }),
        }),
      );
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        error: expect.stringContaining("Only OpenID Connect"),
      });
      expect(mocks.write).not.toHaveBeenCalled();
    },
  );
  it("also rejects SAML at the service boundary when route validation is bypassed", async () => {
    mocks.rows.mockResolvedValue([{ ...row, ssoConfig: null }]);
    await expect(
      updateSsoConfigForUser("member", { ...config, clientSecret: "secret", providerType: "saml" }),
    ).rejects.toThrow("Only OpenID Connect");
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it("persists only canonical OIDC settings and serves the matching callback URI", async () => {
    mocks.rows.mockResolvedValue([{ ...row, ssoConfig: null }]);
    const values = vi
      .fn()
      .mockReturnValue({ onConflictDoUpdate: vi.fn().mockResolvedValue(undefined) });
    mocks.write.mockReturnValue({ values });
    const response = await PATCH(
      new NextRequest("http://localhost:3000/api/settings/sso", {
        method: "PATCH",
        headers: { "X-ClientFlow-Workspace": "org-a" },
        body: JSON.stringify({
          ssoConfig: { ...config, clientSecret: "secret", provider: "oidc" },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        ssoConfig: { ...config, clientSecret: "secret", providerType: "oidc" },
      }),
    );
    const metadata = await GET();
    expect((await metadata.json()).callbackUrl).toBe("http://localhost:3000/api/auth/sso/callback");
  });
});
