import "server-only";

import { createRemoteJWKSet, jwtVerify, customFetch } from "jose";
import { z } from "zod";
import { parsePublicHttpsUrl, safeOutboundRequest } from "./outbound-http";

const CLOCK_TOLERANCE_SECONDS = 30;
const MAX_TOKEN_AGE_SECONDS = 600;
const claimsSchema = z.object({
  iss: z.string().min(1),
  sub: z
    .string()
    .min(1)
    .max(255)
    .refine((value) => value.trim().length > 0),
  aud: z.union([z.string().min(1), z.array(z.string().min(1)).nonempty()]),
  exp: z.number().finite().positive(),
  iat: z.number().finite().nonnegative(),
  nonce: z.string().min(1),
  azp: z.string().min(1).optional(),
  email: z.string().email(),
  email_verified: z.literal(true),
  name: z.string().optional(),
  given_name: z.string().optional(),
  family_name: z.string().optional(),
});

function httpsUrl(value: string, label: string): URL {
  const url = parsePublicHttpsUrl(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error(`Invalid OIDC ${label} URL.`);
  }
  return url;
}

/**
 * Verify before reading identity claims. No decode-only or UserInfo fallback.
 * RS256 is the OIDC registration default; other algorithms require an explicit
 * supported registration policy, not negotiation from an untrusted JWT header.
 * https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation
 */
export async function verifyIdToken(
  idToken: string,
  jwksUri: string | undefined,
  expectedNonce: string,
  expectedClientId: string,
  expectedIssuer: string,
) {
  if (!jwksUri || !expectedNonce || !expectedClientId || !expectedIssuer) {
    throw new Error("OIDC verification requires JWKS, issuer, client ID and nonce.");
  }
  if (httpsUrl(expectedIssuer, "issuer").search) throw new Error("Invalid OIDC issuer URL.");
  const keys = createRemoteJWKSet(httpsUrl(jwksUri, "JWKS"), {
    timeoutDuration: 5_000,
    [customFetch]: async (url, options) =>
      safeOutboundRequest(url, {
        method: "GET",
        headers: Object.fromEntries(new Headers(options.headers)),
        timeoutMs: 5_000,
      }),
  });
  const { payload } = await jwtVerify(idToken, keys, {
    algorithms: ["RS256"],
    issuer: expectedIssuer,
    audience: expectedClientId,
    requiredClaims: ["iss", "sub", "aud", "exp", "iat", "nonce", "email", "email_verified"],
    maxTokenAge: MAX_TOKEN_AGE_SECONDS,
    clockTolerance: CLOCK_TOLERANCE_SECONDS,
  });
  const claims = claimsSchema.parse(payload);
  if (claims.nonce !== expectedNonce) throw new Error("ID token nonce mismatch.");
  if (claims.exp <= claims.iat) throw new Error("Invalid ID token lifetime.");
  if (Array.isArray(claims.aud) && claims.aud.length > 1 && !claims.azp) {
    throw new Error("Multi-audience ID token requires an authorized party.");
  }
  if (claims.azp !== undefined && claims.azp !== expectedClientId) {
    throw new Error("ID token authorized party mismatch.");
  }
  // Return only validated identity fields; do not expose the original token/claims.
  return {
    sub: claims.sub,
    email: claims.email,
    email_verified: claims.email_verified,
    ...(claims.name !== undefined ? { name: claims.name } : {}),
    ...(claims.given_name !== undefined ? { given_name: claims.given_name } : {}),
    ...(claims.family_name !== undefined ? { family_name: claims.family_name } : {}),
  };
}
