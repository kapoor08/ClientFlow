import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { hasUnsupportedSsoProtocol } from "@/schemas/sso";

export const ssoSessionScopeSchema = z.object({
  organizationId: z.string().min(1),
  clientId: z.string().min(1),
  discoveryUrl: z.string().url(),
});
export function getSsoPolicyKey(scope: { clientId: string; discoveryUrl: string }) {
  return createHash("sha256")
    .update(JSON.stringify([scope.clientId, scope.discoveryUrl]))
    .digest("hex");
}

export class SsoRequiredError extends Error {
  readonly status = 403;
  readonly code = "SSO_REQUIRED";
  readonly signInUrl: string;
  constructor(organizationSlug: string) {
    super("This workspace requires authentication through its SSO provider.");
    this.name = "SsoRequiredError";
    this.signInUrl = `/auth/sso?reason=sso_required&org=${encodeURIComponent(organizationSlug)}`;
  }
}

const authenticatedSessionSchema = z.object({
  user: z.object({ id: z.string() }),
  session: z.object({ ssoOrganizationId: z.string(), ssoProviderKey: z.string() }),
});

/** Evaluate against the current DB policy, never an email-domain hint or client-submitted method. */
export function assertOrganizationSso(
  context: {
    organizationId: string;
    organizationSlug: string;
    ssoConfig: Record<string, unknown> | null;
  },
  userId: string,
  session: unknown,
) {
  if (context.ssoConfig?.enabled !== true) return;
  const scope = ssoSessionScopeSchema.safeParse({
    ...context.ssoConfig,
    organizationId: context.organizationId,
  });
  const authenticated = authenticatedSessionSchema.safeParse(session);
  if (
    hasUnsupportedSsoProtocol(context.ssoConfig) ||
    !scope.success ||
    !authenticated.success ||
    authenticated.data.user.id !== userId ||
    authenticated.data.session.ssoOrganizationId !== context.organizationId ||
    authenticated.data.session.ssoProviderKey !== getSsoPolicyKey(scope.data)
  ) {
    throw new SsoRequiredError(context.organizationSlug);
  }
}
