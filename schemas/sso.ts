import { z } from "zod";

export const SSO_CALLBACK_PATH = "/api/auth/sso/callback";
export const OIDC_ONLY_MESSAGE = "Only OpenID Connect (OIDC) is supported. SAML is not supported.";
const oidcProtocol = z.literal("oidc", { error: OIDC_ONLY_MESSAGE });

/** The canonical write contract. Vendor names are not independent protocols. */
export const ssoConfigSchema = z
  .object({
    providerType: oidcProtocol.default("oidc"),
    provider: oidcProtocol.optional(), // Earlier API clients used this key.
    enabled: z.boolean().default(false),
    discoveryUrl: z.string().max(500).default(""),
    clientId: z.string().max(500).default(""),
    clientSecret: z.string().max(2000).default(""),
  })
  .strict()
  .transform((config) => ({
    providerType: config.providerType,
    enabled: config.enabled,
    discoveryUrl: config.discoveryUrl,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
  }))
  .superRefine((config, ctx) => {
    if (!config.enabled) return;
    if (
      !z.string().url().safeParse(config.discoveryUrl).success ||
      !config.clientId.trim() ||
      !config.clientSecret.trim()
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Enabled OIDC requires a valid discovery URL, client ID and client secret.",
      });
    }
  });
export type SsoConfig = z.output<typeof ssoConfigSchema>;

const legacyOidcLabels = new Set(["oidc", "google", "azure", "okta"]);
export function hasUnsupportedSsoProtocol(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const config = value as Record<string, unknown>;
  return [config.providerType, config.provider].some(
    (protocol) =>
      protocol !== undefined && (typeof protocol !== "string" || !legacyOidcLabels.has(protocol)),
  );
}

/** Read-only normalization of labels used by the existing OIDC implementation. */
export function parseStoredSsoConfig(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    hasUnsupportedSsoProtocol(value)
  ) {
    return ssoConfigSchema.safeParse(value);
  }
  const config = value as Record<string, unknown>;
  return ssoConfigSchema.safeParse({
    providerType: "oidc",
    enabled: config.enabled,
    discoveryUrl: config.discoveryUrl,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
  });
}

export class UnsupportedSsoProtocolError extends Error {
  readonly code = "SSO_PROTOCOL_UNSUPPORTED";
  constructor() {
    super(OIDC_ONLY_MESSAGE);
    this.name = "UnsupportedSsoProtocolError";
  }
}
