import "server-only";

import { APIError, createAuthEndpoint, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { getSsoPolicyKey, ssoSessionScopeSchema } from "@/server/security/sso-policy";
import { ssoSessionSchema } from "@/server/auth/schema-options";

const accountFlagsSchema = z.object({
  isSuspended: z.boolean(),
  isPlatformAdmin: z.boolean(),
  twoFactorEnabled: z.boolean().nullable(),
});

/** Called only by the trusted SSO callback after identity/tenant validation. No HTTP route. */
export const ssoSessionPlugin = () => ({
  id: "sso-session",
  schema: ssoSessionSchema,
  endpoints: {
    completeSsoSignIn: createAuthEndpoint.serverOnly(
      { method: "POST", body: ssoSessionScopeSchema.extend({ userId: z.string().min(1) }) },
      async (ctx) => {
        const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
        const flags = accountFlagsSchema.safeParse(user);
        if (
          !user ||
          !user.emailVerified ||
          !flags.success ||
          flags.data.isSuspended ||
          flags.data.isPlatformAdmin
        ) {
          throw new APIError("UNAUTHORIZED", { message: "Account is not eligible for SSO." });
        }
        // Better Auth's two-factor hook only matches its password/phone sign-in paths.
        // Never mint an authenticated session while an app-level factor is required.
        if (flags.data.twoFactorEnabled) {
          throw new APIError("FORBIDDEN", {
            code: "SSO_MFA_REQUIRED",
            message: "Sign in with your password and two-factor authentication.",
          });
        }
        const dontRememberMe = !!(await ctx.getSignedCookie(
          ctx.context.authCookies.dontRememberToken.name,
          ctx.context.secret,
        ));
        const session = await ctx.context.internalAdapter.createSession(user.id, dontRememberMe, {
          ssoOrganizationId: ctx.body.organizationId,
          ssoProviderKey: getSsoPolicyKey(ctx.body),
        });
        if (!session)
          throw new APIError("UNAUTHORIZED", { message: "Session creation was denied." });
        try {
          await setSessionCookie(ctx, { session, user }, dontRememberMe);
        } catch (error) {
          await ctx.context.internalAdapter.deleteSession(session.token);
          throw error;
        }
        return ctx.json({ ok: true });
      },
    ),
    attestSsoSession: createAuthEndpoint.serverOnly(
      {
        method: "POST",
        body: ssoSessionScopeSchema.extend({
          userId: z.string().min(1),
          sessionId: z.string().min(1),
        }),
      },
      async (ctx) => {
        const current = await getAuthoritativeSessionFromCtx(ctx);
        const flags = accountFlagsSchema.safeParse(current?.user);
        if (
          !current ||
          current.user.id !== ctx.body.userId ||
          current.session.id !== ctx.body.sessionId ||
          !current.user.emailVerified ||
          !flags.success ||
          flags.data.isSuspended ||
          flags.data.isPlatformAdmin
        ) {
          throw new APIError("UNAUTHORIZED", {
            message: "Original authenticated session required.",
          });
        }
        // The existing session has already completed its app-level authentication/MFA.
        // A fresh, verified provider callback adds tenant-scoped SSO provenance without bypassing it.
        const session = await ctx.context.internalAdapter.updateSession(current.session.token, {
          ssoOrganizationId: ctx.body.organizationId,
          ssoProviderKey: getSsoPolicyKey(ctx.body),
        });
        if (!session) throw new APIError("UNAUTHORIZED", { message: "Session no longer exists." });
        await setSessionCookie(ctx, { session, user: current.user });
        return ctx.json({ ok: true });
      },
    ),
  },
});
