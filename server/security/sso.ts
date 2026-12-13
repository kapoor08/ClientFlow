import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import { organizationSettings, organizations } from "@/db/schema";
import {
  parseStoredSsoConfig,
  hasUnsupportedSsoProtocol,
  UnsupportedSsoProtocolError,
} from "@/schemas/sso";
export type { SsoConfig } from "@/schemas/sso";
import type { SsoConfig } from "@/schemas/sso";
import { safeOutboundRequest, parsePublicHttpsUrl, resolvePublicHttpsUrl } from "./outbound-http";

export { verifyIdToken } from "@/server/security/oidc-token";

// ─── Types ─────────────────────────────────────────────────────────────────────

type OidcDiscovery = {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri?: string;
  issuer: string;
};

type OidcTokenResponse = {
  access_token: string;
  id_token?: string;
  token_type: string;
  expires_in?: number;
};

export type SsoOrgContext = {
  organizationId: string;
  organizationSlug: string;
  config: SsoConfig;
};

// ─── Org lookup ────────────────────────────────────────────────────────────────

// Slugs are user-selected workspace identifiers, never inferred from member emails.
export const ssoOrganizationSlugSchema = z.string().trim().min(1).max(128);

/**
 * Looks up SSO config by org slug (used by the initiate endpoint).
 */
export async function getSsoContextBySlug(slug: string): Promise<SsoOrgContext | null> {
  const selected = ssoOrganizationSlugSchema.safeParse(slug);
  if (!selected.success) return null;
  const [row] = await db
    .select({
      organizationId: organizations.id,
      organizationSlug: organizations.slug,
      ssoConfig: organizationSettings.ssoConfig,
    })
    .from(organizations)
    .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(
      and(
        eq(organizations.slug, selected.data),
        eq(organizations.isActive, true),
        eq(organizations.status, "active"),
        isNull(organizations.deletedAt),
        sql`${organizationSettings.ssoConfig}->'enabled' = 'true'::jsonb`,
      ),
    )
    .limit(1);

  if (!row) return null;

  if (hasUnsupportedSsoProtocol(row.ssoConfig)) throw new UnsupportedSsoProtocolError();
  const cfg = parseStoredSsoConfig(row.ssoConfig);
  if (!cfg.success || !cfg.data.enabled) return null;

  return {
    organizationId: row.organizationId,
    organizationSlug: row.organizationSlug,
    config: cfg.data,
  };
}

// ─── OIDC Discovery ────────────────────────────────────────────────────────────

const discoveryCache = new Map<string, { data: OidcDiscovery; expiresAt: number }>();

export async function discoverOidcEndpoints(discoveryUrl: string): Promise<OidcDiscovery> {
  const cached = discoveryCache.get(discoveryUrl);
  if (cached && cached.expiresAt > Date.now()) {
    await validateDiscoveryDestinations(cached.data);
    return cached.data;
  }

  const res = await safeOutboundRequest(discoveryUrl, { timeoutMs: 8_000 });

  if (!res.ok) {
    throw new Error(`OIDC discovery failed: ${res.status} ${res.statusText}`);
  }

  const data = (await res.json()) as OidcDiscovery;

  if (!data.authorization_endpoint || !data.token_endpoint) {
    throw new Error("OIDC discovery document is missing required endpoints.");
  }

  await validateDiscoveryDestinations(data);

  discoveryCache.set(discoveryUrl, {
    data,
    expiresAt: Date.now() + 3600_000, // 1 hour cache
  });

  return data;
}

async function validateDiscoveryDestinations(data: OidcDiscovery) {
  await Promise.all(
    [
      data.authorization_endpoint,
      data.token_endpoint,
      data.issuer,
      data.jwks_uri,
      data.userinfo_endpoint,
    ]
      .filter((value): value is string => value !== undefined)
      .map((value) => resolvePublicHttpsUrl(value)),
  );
}

// ─── Authorization URL ─────────────────────────────────────────────────────────

export function buildOidcAuthorizationUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  loginHint?: string;
}): string {
  const url = parsePublicHttpsUrl(params.authorizationEndpoint);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", params.state);
  url.searchParams.set("nonce", params.nonce);
  if (params.loginHint) {
    url.searchParams.set("login_hint", params.loginHint);
  }
  return url.toString();
}

// ─── Token exchange ─────────────────────────────────────────────────────────────

export async function exchangeCodeForTokens(params: {
  tokenEndpoint: string;
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<OidcTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  });

  const res = await safeOutboundRequest(params.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    timeoutMs: 10_000,
  });

  if (!res.ok) {
    throw new Error(`Token exchange failed: HTTP ${res.status}`);
  }

  return res.json() as Promise<OidcTokenResponse>;
}
