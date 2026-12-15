import { headers } from "next/headers";
import { auth, type Session } from "@/server/auth/auth";
import { APIError } from "better-auth/api";
import {
  evaluateSessionPolicy,
  SessionAccessError,
  type SessionPolicyOptions,
} from "./session-policy";

export async function getSessionAccess(
  options: SessionPolicyOptions & { disableCookieCache?: boolean } = {},
) {
  const requestHeaders = await headers();
  let session: Session | null;
  try {
    session = (await auth.api.getSession({
      headers: requestHeaders,
      ...(options?.disableCookieCache ? { query: { disableCookieCache: true } } : {}),
    })) as Session | null;
  } catch (error) {
    if (
      error instanceof APIError &&
      ["ACCOUNT_UNAVAILABLE", "ACCOUNT_ACCESS_UNAVAILABLE"].includes(error.body?.code ?? "")
    )
      throw new SessionAccessError(
        error.body!.code!,
        error.statusCode,
        "/auth/sign-in?reason=account_unavailable",
        error.body?.message ?? "Account access is unavailable.",
      );
    throw error;
  }
  return session?.user ? evaluateSessionPolicy(session, requestHeaders, options) : null;
}

export async function getServerSession(
  options: SessionPolicyOptions & { disableCookieCache?: boolean } = {},
): Promise<Session | null> {
  try {
    return (await getSessionAccess(options))?.session ?? null;
  } catch (error) {
    if (error instanceof SessionAccessError && error.code === "PLATFORM_MFA_REQUIRED") throw error;
    if (
      error instanceof SessionAccessError &&
      (options.action === "authentication" || options.action === "platform-admin")
    )
      return null;
    throw error;
  }
}
