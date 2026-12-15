import "server-only";
import { APIError, createAuthMiddleware, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { hasPlatformMfaProof, recordPlatformMfaProof } from "./platform-mfa";
import type { Session } from "./auth";
import { authRatelimit } from "@/server/rate-limit";

export const platformMfaPlugin = () => ({
  id: "platform-mfa",
  hooks: {
    before: [
      {
        matcher: (ctx: { path?: string }) =>
          [
            "/two-factor/verify-totp",
            "/two-factor/verify-backup-code",
            "/two-factor/disable",
            "/two-factor/enable",
            "/two-factor/generate-backup-codes",
            "/two-factor/get-totp-uri",
          ].includes(ctx.path ?? ""),
        handler: createAuthMiddleware(async (ctx) => {
          const current = await getAuthoritativeSessionFromCtx(ctx);
          if (!current) return;
          const [account] = await db
            .select({ admin: user.isPlatformAdmin, enabled: user.twoFactorEnabled })
            .from(user)
            .where(eq(user.id, current.user.id))
            .limit(1);
          if (!account?.admin) return;
          if (["/two-factor/verify-totp", "/two-factor/verify-backup-code"].includes(ctx.path)) {
            let admitted;
            try {
              admitted = await authRatelimit.limit(`platform-mfa:${current.user.id}`);
            } catch {
              throw new APIError("SERVICE_UNAVAILABLE", {
                message: "MFA verification is temporarily unavailable. Try again shortly.",
              });
            }
            if (!admitted.success)
              throw new APIError("TOO_MANY_REQUESTS", {
                message: "Too many verification attempts. Try again shortly.",
              });
            return;
          }
          if (ctx.path === "/two-factor/disable")
            throw new APIError("FORBIDDEN", {
              code: "PLATFORM_MFA_REQUIRED",
              message:
                "Platform administrators must keep MFA enabled. Use backup codes to recover access.",
            });
          if (account.enabled && !(await hasPlatformMfaProof(current as Session)))
            throw new APIError("FORBIDDEN", {
              code: "PLATFORM_MFA_REQUIRED",
              message:
                "Verify your authenticator or a backup code before changing MFA credentials.",
            });
        }),
      },
    ],
    after: [
      {
        matcher: (ctx: { path?: string }) =>
          ["/two-factor/verify-totp", "/two-factor/verify-backup-code"].includes(ctx.path ?? ""),
        handler: createAuthMiddleware(async (ctx) => {
          const result = ctx.context.returned;
          if (
            !result ||
            result instanceof APIError ||
            typeof result !== "object" ||
            !("token" in result) ||
            typeof result.token !== "string"
          )
            return;
          // Never trust a token supplied in a request body or signed cookie cache.
          await recordPlatformMfaProof(ctx.context.newSession?.session.token ?? result.token);
        }),
      },
    ],
  },
});
