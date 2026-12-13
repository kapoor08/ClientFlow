import { reportDiagnostic } from "@/server/observability/diagnostics";
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import {
  getSsoContextBySlug,
  discoverOidcEndpoints,
  buildOidcAuthorizationUrl,
} from "@/server/security/sso";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationContextForSsoEnrollment } from "@/server/organization-settings";
import { SSO_FLOW_COOKIE, SSO_FLOW_SECONDS, signSsoFlow } from "@/server/security/sso-flow";
import { SSO_CALLBACK_PATH, UnsupportedSsoProtocolError } from "@/schemas/sso";

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
const REDIRECT_URI = new URL(SSO_CALLBACK_PATH, BASE_URL).toString();

/**
 * GET /api/auth/sso/initiate?org=my-org-slug&email=user@company.com
 * Email is an optional provider login hint, never a workspace selector.
 *
 * Looks up SSO config for the org, builds the OIDC authorization URL,
 * stores state + nonce in short-lived cookies, and redirects to the IdP.
 */
async function initiate(
  request: NextRequest,
  linkSession?: NonNullable<Awaited<ReturnType<typeof getServerSession>>>,
) {
  const { searchParams } = request.nextUrl;
  const email = searchParams.get("email");
  const orgSlug = searchParams.get("org");

  try {
    // Resolve SSO context
    let ctx = null;
    if (linkSession) {
      const organization = await getOrganizationContextForSsoEnrollment(linkSession.user.id);
      ctx = organization ? await getSsoContextBySlug(organization.organizationSlug) : null;
    } else if (orgSlug) {
      ctx = await getSsoContextBySlug(orgSlug);
    }

    if (!ctx) {
      const url = new URL("/auth/sso", BASE_URL);
      url.searchParams.set(
        "error",
        !linkSession && !orgSlug ? "organization_required" : "sso_not_configured",
      );
      if (email) url.searchParams.set("email", email);
      if (orgSlug) url.searchParams.set("org", orgSlug);
      return NextResponse.redirect(url, 303);
    }

    // Discover OIDC endpoints
    const discovery = await discoverOidcEndpoints(ctx.config.discoveryUrl);
    if (!discovery.issuer || !discovery.jwks_uri)
      throw new Error("Verifiable OIDC identity required.");

    // Generate state and nonce
    const state = randomBytes(24).toString("hex");
    const nonce = randomBytes(24).toString("hex");

    // Build redirect URL
    const authUrl = buildOidcAuthorizationUrl({
      authorizationEndpoint: discovery.authorization_endpoint,
      clientId: ctx.config.clientId,
      redirectUri: REDIRECT_URI,
      state,
      nonce,
      loginHint: email ?? undefined,
    });

    // Store state, nonce, and org in secure cookies (expires in 10 minutes)
    const response = NextResponse.redirect(authUrl, 303);
    const cookieOpts = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      maxAge: 600, // 10 minutes
      path: "/",
    };

    const signedFlow = await signSsoFlow({
      state,
      nonce,
      organizationId: ctx.organizationId,
      organizationSlug: ctx.organizationSlug,
      issuer: discovery.issuer,
      discoveryUrl: ctx.config.discoveryUrl,
      clientId: ctx.config.clientId,
      ...(linkSession
        ? {
            intent: "link" as const,
            userId: linkSession.user.id,
            sessionId: linkSession.session.id,
          }
        : { intent: "login" as const }),
    });
    response.cookies.set(SSO_FLOW_COOKIE, signedFlow, { ...cookieOpts, maxAge: SSO_FLOW_SECONDS });
    response.headers.set("Cache-Control", "no-store");

    return response;
  } catch (err) {
    if (!(err instanceof UnsupportedSsoProtocolError))
      reportDiagnostic(
        "error",
        "application.app.api.auth.sso.initiate.route",
        "[SSO initiate]",
        err,
      );
    const url = new URL("/auth/sso", BASE_URL);
    url.searchParams.set(
      "error",
      err instanceof UnsupportedSsoProtocolError ? "unsupported_protocol" : "sso_discovery_failed",
    );
    return NextResponse.redirect(url, 303);
  }
}

export async function GET(request: NextRequest) {
  return initiate(request);
}

/** Linking requires deliberate same-origin POST and a recently established existing session. */
export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== new URL(BASE_URL).origin) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  const current = await getServerSession({ action: "authentication", disableCookieCache: true });
  if (!current?.user || !current.user.emailVerified) {
    return NextResponse.redirect(new URL("/auth/sign-in", BASE_URL), 303);
  }
  const age = Date.now() - new Date(current.session.createdAt).getTime();
  if (!Number.isFinite(age) || age < 0 || age > 5 * 60_000) {
    return NextResponse.redirect(new URL("/auth/sso?error=recent_sign_in_required", BASE_URL), 303);
  }
  return initiate(request, current);
}
