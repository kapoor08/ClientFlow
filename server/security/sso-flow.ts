import "server-only";

import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";

export const SSO_FLOW_COOKIE = "sso_flow";
export const SSO_FLOW_SECONDS = 600;
const audience = "clientflow:sso-flow";
const common = {
  state: z.string().min(1),
  nonce: z.string().min(1),
  organizationId: z.string().min(1),
  organizationSlug: z.string().min(1),
  issuer: z.string().url(),
  discoveryUrl: z.string().url(),
  clientId: z.string().min(1),
};
const flowSchema = z.discriminatedUnion("intent", [
  z.object({ ...common, intent: z.literal("login") }),
  z.object({
    ...common,
    intent: z.literal("link"),
    userId: z.string().min(1),
    sessionId: z.string().min(1),
  }),
]);
export type SsoFlow = z.infer<typeof flowSchema>;

function signingKey() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("SSO flow signing is not configured.");
  return new TextEncoder().encode(secret);
}

export async function signSsoFlow(flow: SsoFlow): Promise<string> {
  return new SignJWT(flowSchema.parse(flow))
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(`${SSO_FLOW_SECONDS}s`)
    .sign(signingKey());
}

export async function verifySsoFlow(token: string): Promise<SsoFlow> {
  const { payload } = await jwtVerify(token, signingKey(), {
    algorithms: ["HS256"],
    audience,
    requiredClaims: ["iat", "exp"],
  });
  return flowSchema.parse(payload);
}
