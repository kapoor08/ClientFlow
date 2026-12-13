// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  assertOrganizationSso,
  getSsoPolicyKey,
  SsoRequiredError,
} from "@/server/security/sso-policy";

const config = {
  enabled: true,
  clientId: "client-a",
  discoveryUrl: "https://idp.example/discovery",
};
const context = { organizationId: "org-a", organizationSlug: "agency", ssoConfig: config };
const verified = {
  user: { id: "member" },
  session: { ssoOrganizationId: "org-a", ssoProviderKey: getSsoPolicyKey(config) },
};

describe("tenant SSO session policy", () => {
  it.each([null, { enabled: false }])("allows non-SSO workspaces with config %j", (ssoConfig) => {
    expect(() => assertOrganizationSso({ ...context, ssoConfig }, "member", null)).not.toThrow();
  });
  it.each([
    null,
    { user: { id: "member" }, session: {} },
    { user: { id: "member" }, session: { ssoOrganizationId: null, ssoProviderKey: null } },
  ])("rejects unauthenticated, legacy or ordinary sign-in provenance %j", (session) => {
    expect(() => assertOrganizationSso(context, "member", session)).toThrow(SsoRequiredError);
  });
  it("accepts verified SSO for the current actor, tenant and provider", () => {
    expect(() => assertOrganizationSso(context, "member", verified)).not.toThrow();
  });
  it("does not let another actor reuse provenance", () => {
    expect(() => assertOrganizationSso(context, "other-member", verified)).toThrow(
      SsoRequiredError,
    );
  });
  it("does not let one tenant's SSO authorize another tenant", () => {
    expect(() =>
      assertOrganizationSso({ ...context, organizationId: "org-b" }, "member", verified),
    ).toThrow(SsoRequiredError);
  });
  it.each([{ clientId: "different" }, { discoveryUrl: "https://other.example/discovery" }])(
    "invalidates provenance after provider changes %j",
    (change) => {
      expect(() =>
        assertOrganizationSso(
          { ...context, ssoConfig: { ...config, ...change } },
          "member",
          verified,
        ),
      ).toThrow(SsoRequiredError);
    },
  );
  it("fails closed for an enabled but incomplete configuration", () => {
    expect(() =>
      assertOrganizationSso({ ...context, ssoConfig: { enabled: true } }, "member", verified),
    ).toThrow(SsoRequiredError);
  });
  it("includes a safe, explicit organization SSO destination in its denial", () => {
    try {
      assertOrganizationSso(context, "member", null);
    } catch (error) {
      expect(error).toBeInstanceOf(SsoRequiredError);
      const denial = error as SsoRequiredError;
      expect(denial.status).toBe(403);
      expect(denial.code).toBe("SSO_REQUIRED");
      expect(new URL(denial.signInUrl, "https://app.example").searchParams.get("org")).toBe(
        "agency",
      );
    }
  });
});
