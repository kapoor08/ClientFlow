// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ssoConfigSchema, parseStoredSsoConfig, hasUnsupportedSsoProtocol } from "@/schemas/sso";
import { updateSsoConfigSchema } from "@/schemas/api-misc";
import {
  assertOrganizationSso,
  getSsoPolicyKey,
  SsoRequiredError,
} from "@/server/security/sso-policy";

const config = {
  enabled: true,
  providerType: "oidc",
  discoveryUrl: "https://idp.example/discovery",
  clientId: "client",
  clientSecret: "secret",
};
describe("CF-008: shared OIDC configuration contract", () => {
  it("accepts the actual OIDC flow and defaults omitted protocol to OIDC", () => {
    expect(ssoConfigSchema.parse(config)).toEqual(config);
    expect(ssoConfigSchema.parse({ ...config, providerType: undefined })).toEqual(config);
  });
  it.each(["providerType", "provider"])("rejects unsupported protocols through %s", (key) => {
    for (const value of ["saml", "wsfed", "google", "azure", "okta"]) {
      const parsed = updateSsoConfigSchema.safeParse({ ssoConfig: { ...config, [key]: value } });
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(parsed.error.issues[0].message).toContain("Only OpenID Connect");
    }
  });
  it.each(["entityId", "metadataXml", "issuerUrl", "callbackUrl"])(
    "rejects unsupported or client-overridden field %s",
    (key) => {
      expect(ssoConfigSchema.safeParse({ ...config, [key]: "untrusted" }).success).toBe(false);
    },
  );
  it("normalizes the earlier OIDC API key without persisting duplicate protocol fields", () => {
    expect(ssoConfigSchema.parse({ ...config, provider: "oidc" })).toEqual(config);
  });
  it.each(["google", "azure", "okta"])(
    "reads legacy %s as OIDC without modifying stored input",
    (providerType) => {
      const stored = { ...config, providerType, entityId: "unused-legacy-field" };
      expect(parseStoredSsoConfig(stored)).toMatchObject({ success: true, data: config });
      expect(stored.providerType).toBe(providerType);
      expect(
        parseStoredSsoConfig({ ...config, providerType: undefined, provider: providerType }),
      ).toMatchObject({ success: true, data: config });
    },
  );
  it.each([
    { providerType: "saml" },
    { provider: "saml" },
    { providerType: "oidc", provider: "saml" },
    { providerType: null },
    { providerType: "unknown" },
  ])("never relabels an unsupported saved protocol %j as OIDC", (flags) => {
    const stored = { ...config, ...flags };
    expect(hasUnsupportedSsoProtocol(stored)).toBe(true);
    expect(parseStoredSsoConfig(stored).success).toBe(false);
  });
  it("permits clearing/disabling settings without complete credentials, while rejecting SAML even when disabled", () => {
    expect(updateSsoConfigSchema.safeParse({ ssoConfig: null }).success).toBe(true);
    expect(ssoConfigSchema.safeParse({ enabled: false }).success).toBe(true);
    expect(ssoConfigSchema.safeParse({ enabled: false, providerType: "saml" }).success).toBe(false);
  });
  it("invalidates prior SSO provenance if the saved protocol becomes unsupported", () => {
    const context = { organizationId: "org-a", organizationSlug: "agency", ssoConfig: config };
    const session = {
      user: { id: "member" },
      session: { ssoOrganizationId: "org-a", ssoProviderKey: getSsoPolicyKey(config) },
    };
    expect(() => assertOrganizationSso(context, "member", session)).not.toThrow();
    expect(() =>
      assertOrganizationSso(
        { ...context, ssoConfig: { ...config, providerType: "saml" } },
        "member",
        session,
      ),
    ).toThrow(SsoRequiredError);
    expect(() =>
      assertOrganizationSso(
        { ...context, ssoConfig: { ...config, provider: "saml" } },
        "member",
        session,
      ),
    ).toThrow(SsoRequiredError);
  });
});
