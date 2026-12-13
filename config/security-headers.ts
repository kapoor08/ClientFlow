import { postHogEndpoints } from "./posthog";

type DeploymentEnvironment = {
  NODE_ENV?: string;
  CSP_REPORT_ONLY?: string;
  NEXT_PUBLIC_TURNSTILE_SITE_KEY?: string;
  NEXT_PUBLIC_POSTHOG_KEY?: string;
  NEXT_PUBLIC_POSTHOG_HOST?: string;
};

export function deploymentSecurityHeaders(env: DeploymentEnvironment, nonce?: string) {
  if (nonce !== undefined && !/^[A-Za-z0-9+/]{22,}={0,2}$/.test(nonce))
    throw new Error("Invalid CSP nonce.");
  const production = env.NODE_ENV === "production";
  const turnstile = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()
    ? ["https://challenges.cloudflare.com"]
    : [];
  const endpoints = env.NEXT_PUBLIC_POSTHOG_KEY?.trim()
    ? postHogEndpoints(env.NEXT_PUBLIC_POSTHOG_HOST, production)
    : null;
  const analytics = endpoints?.origins ?? [];
  const analyticsScripts =
    endpoints && !endpoints.assetHost.startsWith("/") ? [new URL(endpoints.assetHost).origin] : [];
  const directive = (name: string, ...sources: string[]) =>
    `${name} ${[...new Set(sources)].join(" ")}`;
  const csp = [
    "default-src 'self'",
    directive(
      "script-src",
      "'self'",
      ...(nonce ? [`'nonce-${nonce}'`] : []),
      "https://js.stripe.com",
      "https://va.vercel-scripts.com",
      "https://vercel.live",
      ...turnstile,
      ...analyticsScripts,
    ),
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    // CF-043 moved all upload bytes behind same-origin authenticated routes.
    directive("connect-src", "'self'", "https://api.stripe.com", ...analytics),
    directive(
      "frame-src",
      "'self'",
      "https://js.stripe.com",
      "https://hooks.stripe.com",
      ...turnstile,
    ),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
  return [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value:
        'camera=(), microphone=(), geolocation=(), interest-cohort=(), payment=(self "https://js.stripe.com")',
    },
    ...(production
      ? [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key:
              env.CSP_REPORT_ONLY === "1"
                ? "Content-Security-Policy-Report-Only"
                : "Content-Security-Policy",
            value: csp,
          },
        ]
      : []),
  ];
}
