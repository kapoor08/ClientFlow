import { NextRequest, NextResponse } from "next/server";
import { safeRequestId } from "@/server/observability/diagnostics";
import { authRatelimit, apiRatelimit, v1IpRatelimit } from "@/server/rate-limit";
import { isV1ApiPath } from "@/config/rate-limit-policy";
import { rateLimitHeaders } from "@/server/rate-limit-headers";
import { RateLimitUnavailableError } from "@/server/rate-limit-resilience";
import { deploymentSecurityHeaders } from "@/config/security-headers";

/**
 * BetterAuth sets "better-auth.session_token" in development (HTTP).
 * In production (HTTPS / NODE_ENV=production) it automatically prepends
 * "__Secure-" to satisfy the Secure cookie prefix requirements.
 * We check both so the middleware works in all environments.
 */
const SESSION_COOKIES = [
  "__Secure-better-auth.session_token", // production (Vercel / any HTTPS)
  "better-auth.session_token", // development (localhost HTTP)
];

/**
 * Route prefixes that require an authenticated session.
 */
const PROTECTED_PREFIXES = [
  "/dashboard",
  "/projects",
  "/clients",
  "/tasks",
  "/files",
  "/billing",
  "/invoices",
  "/settings",
  "/teams",
  "/analytics",
  "/notifications",
  "/invitations",
  "/org-security",
  "/developer",
  "/activity-logs",
  "/client-portal",
  "/onboarding",
];

/**
 * Paths that are always public (never redirect to sign-in).
 */
const PUBLIC_PREFIXES = ["/auth/", "/api/auth/", "/_next/", "/favicon", "/logo"];

/**
 * Production hostname for the status page. The status subdomain is *also*
 * served from the main app codebase via internal rewrite to `/status/*`;
 * users only ever see `status.client-flow.in/...` in the URL bar.
 *
 * In dev, `status.localhost:3000` works the same way - modern browsers
 * (Chrome 65+, Firefox 84+, Safari 14+) resolve `*.localhost` to loopback
 * automatically per RFC 6761, so no /etc/hosts edit is required.
 */
const PRODUCTION_STATUS_HOST = "status.client-flow.in";

function isStatusHost(host: string): boolean {
  return host.toLowerCase().startsWith("status.");
}

/**
 * Auth API routes that get the stricter rate limit.
 */
const AUTH_API_PREFIXES = [
  "/api/auth/sign-in",
  "/api/auth/sign-up",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/send-verification-email",
  "/api/auth/verify-email",
];

function getClientIp(request: NextRequest): string {
  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

/**
 * Accept a UUID correlation ID, otherwise
 * mint a fresh one. The ID is forwarded onto the request so server components
 * can read it via `headers().get("x-request-id")` and is echoed back on the
 * response so clients can quote it when reporting bugs.
 */
function ensureRequestId(request: NextRequest): { id: string; headers: Headers } {
  const incoming = request.headers.get("x-request-id");
  const id = safeRequestId(incoming) ?? crypto.randomUUID();
  const headers = new Headers(request.headers);
  headers.set("x-request-id", id);
  // Forward the request pathname so server components / layouts can gate on
  // it (e.g. plan-based route access). `headers().get('x-pathname')` then
  // returns the URL the user requested, regardless of Next's internal
  // rewrites.
  headers.set("x-pathname", request.nextUrl.pathname);
  return { id, headers };
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const host = request.headers.get("host") ?? "";
  const ip = getClientIp(request);
  const { id: requestId, headers: forwardedHeaders } = ensureRequestId(request);
  // Incoming policy/nonce headers are untrusted, including RSC/prefetch requests.
  forwardedHeaders.delete("x-nonce");
  forwardedHeaders.delete("content-security-policy");
  forwardedHeaders.delete("content-security-policy-report-only");
  const securityHeaders =
    process.env.NODE_ENV === "production"
      ? deploymentSecurityHeaders(
          {
            NODE_ENV: process.env.NODE_ENV,
            CSP_REPORT_ONLY: process.env.CSP_REPORT_ONLY,
            NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
            NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
            NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
          },
          btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))),
        )
      : [];
  const policy = securityHeaders.find((header) => header.key.startsWith("Content-Security-Policy"));
  if (policy) {
    const nonce = policy.value.match(/'nonce-([^']+)'/)![1];
    forwardedHeaders.set("x-nonce", nonce);
    // Next's renderer reads the enforcing REQUEST header even in report-only
    // response mode, so streaming hydration receives the same trusted nonce.
    forwardedHeaders.set("content-security-policy", policy.value);
  }

  const withRequestId = (res: NextResponse) => {
    res.headers.set("x-request-id", requestId);
    if (policy) {
      res.headers.set(policy.key, policy.value);
      // Never serve a document with a nonce reused from an HTML/CDN cache.
      if (
        !pathname.startsWith("/api/") &&
        !pathname.startsWith("/_next/") &&
        (request.headers.get("accept")?.includes("text/html") ||
          request.headers.get("rsc") === "1" ||
          !/\.[a-z0-9]{2,8}$/i.test(pathname))
      ) {
        res.headers.set("Cache-Control", "private, no-store");
        res.headers.set("CDN-Cache-Control", "no-store");
        res.headers.set("Vercel-CDN-Cache-Control", "no-store");
      }
    }
    return res;
  };
  const passThrough = () =>
    withRequestId(NextResponse.next({ request: { headers: forwardedHeaders } }));

  // ── Status subdomain routing ──────────────────────────────────────────────
  // Requests to `status.<host>` are rewritten internally to `/status/...`.
  // The user-visible URL stays on the subdomain. Pages and route handlers
  // therefore live under `app/status/`, not at the root.
  if (isStatusHost(host)) {
    // Avoid double-rewriting if Next has already routed internally.
    if (!pathname.startsWith("/status")) {
      const rewriteUrl = request.nextUrl.clone();
      rewriteUrl.pathname = pathname === "/" ? "/status" : `/status${pathname}`;
      return withRequestId(
        NextResponse.rewrite(rewriteUrl, { request: { headers: forwardedHeaders } }),
      );
    }
    return passThrough();
  }

  // Main host hitting `/status/*` in production - send the user to the
  // canonical subdomain. In dev, allow the path-based variant so localhost
  // testing without a subdomain still works.
  if (process.env.NODE_ENV === "production" && pathname.startsWith("/status")) {
    const targetPath = pathname.replace(/^\/status/, "") || "/";
    const target = new URL(
      `https://${PRODUCTION_STATUS_HOST}${targetPath}${request.nextUrl.search}`,
    );
    return withRequestId(NextResponse.redirect(target, 308));
  }

  // v1 has its own aggregate IP ceiling; auth and other APIs retain their buckets.
  // /api/health is intentionally included - uptime probes at 60s cadence from
  // a single IP stay well under the 120/60s bucket, and any runaway caller
  // shouldn't bypass the limit just because the endpoint is cheap.
  if (pathname.startsWith("/api/")) {
    const v1 = isV1ApiPath(pathname);
    const limiter = v1
      ? v1IpRatelimit
      : AUTH_API_PREFIXES.some((p) => pathname.startsWith(p))
        ? authRatelimit
        : apiRatelimit;
    let result;
    try {
      result = await limiter.limit(ip);
    } catch (error) {
      if (!(error instanceof RateLimitUnavailableError)) throw error;
      return withRequestId(
        NextResponse.json(
          { error: error.message },
          { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } },
        ),
      );
    }
    const { success } = result;
    const withQuota = (response: NextResponse) => {
      for (const [key, value] of Object.entries(rateLimitHeaders(result, "ip", !success)))
        response.headers.set(key, value);
      if (v1) {
        response.headers.set("X-RateLimit-IP-Limit", String(result.limit));
        response.headers.set("X-RateLimit-IP-Remaining", String(Math.max(0, result.remaining)));
        response.headers.set("X-RateLimit-IP-Reset", String(result.reset));
      }
      if (v1 || !success) response.headers.set("Cache-Control", "private, no-store");
      return response;
    };
    if (!success) {
      return withQuota(
        withRequestId(
          new NextResponse(
            JSON.stringify({ error: "Too many requests. Please try again later." }),
            {
              status: 429,
              headers: {
                "Content-Type": "application/json",
              },
            },
          ),
        ),
      );
    }
    return withQuota(passThrough());
  }

  // Always allow public paths
  if (PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) {
    return passThrough();
  }

  // Check if this is a protected route
  const isProtected = PROTECTED_PREFIXES.some((p) => pathname.startsWith(p));
  if (!isProtected) return passThrough();

  // Check for a session cookie (works for both dev and production cookie names)
  const sessionToken = SESSION_COOKIES.some((name) => request.cookies.get(name)?.value);

  if (!sessionToken) {
    // No session - redirect to sign-in, preserving the intended destination
    const signInUrl = new URL("/auth/sign-in", request.url);
    signInUrl.searchParams.set("redirectTo", pathname);
    return withRequestId(NextResponse.redirect(signInUrl));
  }

  // Session exists - allow through.
  // Deep SSO enforcement (checking if the org requires SSO for this specific
  // user) is handled at the application layer in server components, since
  // middleware runs on the Edge Runtime without access to the database.
  return passThrough();
}

export const config = {
  matcher: [
    /*
     * Cover document paths (including dotted slugs), RSC and prefetches.
     * Skip immutable Next assets and the known favicon/logo files. API routes
     * remain included for their existing limiter; do not skip auth endpoints.
     */
    "/((?!_next/static|_next/image|favicon\\.ico$|logo\\.png$).*)",
  ],
};
