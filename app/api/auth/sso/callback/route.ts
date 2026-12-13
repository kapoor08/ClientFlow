import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import {
  getSsoContextBySlug,
  discoverOidcEndpoints,
  exchangeCodeForTokens,
  verifyIdToken,
} from "@/server/security/sso";
import { SSO_FLOW_COOKIE, verifySsoFlow } from "@/server/security/sso-flow";
import { linkSsoIdentity, resolveSsoIdentity } from "@/server/security/sso-identity";
import { getServerSession } from "@/server/auth/session";
import { ACTIVE_ORG_COOKIE } from "@/server/auth/active-org";
import { writeAuditLog } from "@/server/security/audit";
import { SSO_CALLBACK_PATH, UnsupportedSsoProtocolError } from "@/schemas/sso";

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
const REDIRECT_URI = new URL(SSO_CALLBACK_PATH, BASE_URL).toString();

function clearFlow(response: NextResponse) {
  for (const cookie of [SSO_FLOW_COOKIE, "sso_state", "sso_nonce", "sso_org"])
    response.cookies.delete(cookie);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function ssoError(reason: string): NextResponse {
  const url = new URL("/auth/sso", BASE_URL);
  url.searchParams.set("error", reason);
  return clearFlow(NextResponse.redirect(url));
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const returnedState = request.nextUrl.searchParams.get("state");
  if (request.nextUrl.searchParams.has("error")) return ssoError("idp_error");
  if (!code || !returnedState) return ssoError("missing_params");

  try {
    const token = request.cookies.get(SSO_FLOW_COOKIE)?.value;
    if (!token) return ssoError("state_mismatch");
    const flow = await verifySsoFlow(token);
    if (flow.state !== returnedState) return ssoError("state_mismatch");
    const ctx = await getSsoContextBySlug(flow.organizationSlug);
    if (
      !ctx ||
      ctx.organizationId !== flow.organizationId ||
      ctx.config.clientId !== flow.clientId ||
      ctx.config.discoveryUrl !== flow.discoveryUrl
    ) {
      return ssoError("sso_not_configured");
    }
    const discovery = await discoverOidcEndpoints(ctx.config.discoveryUrl);
    if (discovery.issuer !== flow.issuer) return ssoError("identity_provider_changed");
    const linkingSession =
      flow.intent === "link"
        ? await getServerSession({ action: "authentication", disableCookieCache: true })
        : null;
    if (
      flow.intent === "link" &&
      (linkingSession?.user.id !== flow.userId || linkingSession?.session.id !== flow.sessionId)
    )
      return ssoError("link_session_expired");

    const tokens = await exchangeCodeForTokens({
      tokenEndpoint: discovery.token_endpoint,
      code,
      clientId: ctx.config.clientId,
      clientSecret: ctx.config.clientSecret,
      redirectUri: REDIRECT_URI,
    });
    // Identity binding must never rely on unsigned payloads or userinfo-only responses.
    if (!tokens.id_token || !discovery.jwks_uri) return ssoError("invalid_identity");
    const claims = await verifyIdToken(
      tokens.id_token,
      discovery.jwks_uri,
      flow.nonce,
      flow.clientId,
      flow.issuer,
    );
    const scope = {
      organizationId: flow.organizationId,
      issuer: flow.issuer,
      clientId: flow.clientId,
      discoveryUrl: flow.discoveryUrl,
    };
    if (flow.intent === "link") {
      const identityId = await linkSsoIdentity(scope, claims, flow.userId);
      await writeAuditLog({
        organizationId: flow.organizationId,
        actorUserId: flow.userId,
        action: "sso.identity_linked",
        entityType: "account",
        entityId: identityId,
      });
      const attestation = await auth.api.attestSsoSession({
        body: { userId: flow.userId, sessionId: flow.sessionId, ...scope },
        headers: request.headers,
        asResponse: true,
      });
      if (!attestation.ok) return ssoError("link_session_expired");
      const response = clearFlow(
        NextResponse.redirect(new URL("/org-security?sso=linked", BASE_URL)),
      );
      for (const cookie of attestation.headers.getSetCookie())
        response.headers.append("set-cookie", cookie);
      return response;
    }
    // Never look up or provision a global account by the provider's claimed email.
    const linkedUser = await resolveSsoIdentity(scope, claims);
    if (!linkedUser) return ssoError("identity_not_linked");

    const completion = await auth.api.completeSsoSignIn({
      body: { userId: linkedUser.id, ...scope },
      headers: request.headers,
      asResponse: true,
    });
    if (!completion.ok) {
      const error = await completion.json().catch(() => null);
      return ssoError(
        error?.code === "SSO_MFA_REQUIRED"
          ? "mfa_sign_in_required"
          : error?.code === "IP_NOT_ALLOWED"
            ? "ip_not_allowed"
            : "callback_failed",
      );
    }
    const response = NextResponse.redirect(new URL("/dashboard", BASE_URL));
    response.cookies.set(ACTIVE_ORG_COOKIE, flow.organizationId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    });
    clearFlow(response);
    // Append after NextResponse cookie mutations so no auth cookie/cache chunks are lost.
    for (const cookie of completion.headers.getSetCookie())
      response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    // Do not log tokens, provider responses or identity claims.
    return ssoError(
      error instanceof UnsupportedSsoProtocolError ? "unsupported_protocol" : "callback_failed",
    );
  }
}
