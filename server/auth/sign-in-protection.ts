import { reportDiagnostic } from "@/server/observability/diagnostics";
import "server-only";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { SIGN_IN_FAILURE_LIMIT, type SignInFailureStore } from "./sign-in-failures";
import { RateLimitUnavailableError } from "@/server/rate-limit-resilience";
import { z } from "zod";

type Options = {
  store: SignInFailureStore;
  challengeConfigured: boolean;
  verifyChallenge: (token: string | null) => Promise<{ ok: boolean }>;
};
function emailFrom(body: unknown): string | null {
  const email = (body as { email?: unknown } | undefined)?.email;
  if (typeof email !== "string") return null;
  if (email.length > 320)
    throw new APIError("BAD_REQUEST", { code: "INVALID_EMAIL", message: "Invalid email address." });
  return z.email().safeParse(email).success ? email.toLowerCase() : null;
}
export function createSignInProtection({ store, challengeConfigured, verifyChallenge }: Options) {
  // Track HTTP requests by identity; direct server calls use dispatch-local context.
  const admission = new WeakMap<object, { email: string; generation: string }>();
  const before = createAuthMiddleware(async (ctx) => {
    if (ctx.path !== "/sign-in/email") return;
    const email = emailFrom(ctx.body);
    if (!email) return;
    try {
      const state = await store.read(email);
      if (state.count >= SIGN_IN_FAILURE_LIMIT) {
        const verified = challengeConfigured
          ? await verifyChallenge(ctx.headers?.get("x-turnstile-token") ?? null)
          : { ok: false };
        if (!verified.ok)
          throw new APIError(
            "TOO_MANY_REQUESTS",
            {
              code: challengeConfigured
                ? "SIGN_IN_CHALLENGE_REQUIRED"
                : "SIGN_IN_RECOVERY_REQUIRED",
              message: challengeConfigured
                ? "Complete the bot challenge, or sign in with an email code."
                : "Use an email sign-in code, reset your password, or try again after the retry period.",
            },
            { "Retry-After": String(state.retryAfter), "Cache-Control": "no-store" },
          );
      }
      admission.set(ctx.request ?? ctx.context, { email, generation: state.generation });
    } catch (error) {
      if (error instanceof RateLimitUnavailableError)
        throw new APIError(
          "SERVICE_UNAVAILABLE",
          { message: error.message },
          { "Retry-After": "30", "Cache-Control": "no-store" },
        );
      throw error;
    }
  });
  const after = createAuthMiddleware(async (ctx) => {
    const key = ctx.request ?? ctx.context;
    const attempt = admission.get(key);
    admission.delete(key);
    if (ctx.path === "/sign-in/email" && attempt) {
      const result = ctx.context.returned;
      if (result instanceof APIError && result.body?.code === "INVALID_EMAIL_OR_PASSWORD") {
        try {
          await store.fail(attempt.email, attempt.generation);
        } catch {
          const body = {
            code: "SIGN_IN_PROTECTION_UNAVAILABLE",
            message: "Sign-in protection is temporarily unavailable. Please try again shortly.",
          };
          const headers = { "Retry-After": "30", "Cache-Control": "no-store" };
          // Better Auth 1.7 retains the endpoint's old status for after-hook APIErrors.
          // A Response preserves the intended HTTP 503; programmatic callers get APIError.
          if (ctx.request) return Response.json(body, { status: 503, headers });
          throw new APIError("SERVICE_UNAVAILABLE", body, headers);
        }
      } else if (!(result instanceof APIError) && ctx.context.newSession) {
        await recover(attempt.email, attempt.generation);
      }
    }
    if (
      ctx.path === "/sign-in/email-otp" &&
      !(ctx.context.returned instanceof APIError) &&
      ctx.context.newSession
    ) {
      await recover(ctx.context.newSession.user.email);
    }
  });
  async function recover(email: string, generation?: string) {
    try {
      await store.clear(email, generation);
    } catch {
      reportDiagnostic(
        "warn",
        "application.server.auth.sign.in.protection",
        JSON.stringify({ event: "auth.sign_in_recovery_counter_unavailable" }),
      );
    }
  }
  return { before, after, recover };
}
