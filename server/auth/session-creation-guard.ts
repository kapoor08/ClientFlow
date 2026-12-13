import "server-only";
import type { GenericEndpointContext } from "@better-auth/core";
import { APIError, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { isAccountEligible, loadAccountLifecycle } from "./account-eligibility";
import { createSessionIpGuard } from "./session-ip-guard";

type AccountLoader = typeof loadAccountLifecycle;

async function assertAccountAccess(
  userId: string,
  ctx: GenericEndpointContext | null,
  load: AccountLoader,
) {
  let account;
  try {
    account = await load(userId);
  } catch {
    throw new APIError("SERVICE_UNAVAILABLE", {
      code: "ACCOUNT_ACCESS_UNAVAILABLE",
      message: "Unable to verify account access. Please try again shortly.",
    });
  }
  if (isAccountEligible(account)) return;
  // This deployment stores sessions in PostgreSQL, without a secondary session cache.
  // Also invalidate other devices when an unavailable account is observed.
  if (ctx) {
    try {
      await ctx.context.internalAdapter.deleteUserSessions(userId);
    } catch {
      throw new APIError("SERVICE_UNAVAILABLE", {
        code: "ACCOUNT_ACCESS_UNAVAILABLE",
        message: "Unable to verify account access. Please try again shortly.",
      });
    }
  }
  throw new APIError("FORBIDDEN", {
    code: "ACCOUNT_UNAVAILABLE",
    message: "Account access is unavailable.",
  });
}

/** Every creation path (password, social, OTP, MFA, SSO and desktop) uses this hook. */
export function createSessionCreationGuard(
  load: AccountLoader = loadAccountLifecycle,
  ipGuard = createSessionIpGuard(),
) {
  return async (
    session: { userId: string; ssoOrganizationId?: unknown },
    ctx: GenericEndpointContext | null,
  ) => {
    await assertAccountAccess(session.userId, ctx, load);
    await ipGuard(session, ctx);
  };
}

/** Protect native Better Auth endpoints as well as application-owned routes. */
export function createAccountRequestGuard(load: AccountLoader = loadAccountLifecycle) {
  return async (ctx: GenericEndpointContext) => {
    if (ctx.path === "/sign-out") return;
    const current = await getAuthoritativeSessionFromCtx(ctx);
    if (current?.user) await assertAccountAccess(current.user.id, ctx, load);
    // Preserve the authoritative read for the endpoint too: a revoked cookie
    // must not fall back to signed cookie data after the server row disappeared.
    return { context: { query: { ...ctx.query, disableCookieCache: true } } };
  };
}
