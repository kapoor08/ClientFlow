import { redirect } from "next/navigation";
import { getSessionAccess } from "@/server/auth/session";
import { SessionAccessError } from "@/server/auth/session-policy";
import { hasPlatformMfaProof } from "@/server/auth/platform-mfa";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";
import { AdminShell } from "@/components/layout/admin/AdminShell";
import AccountSecurity from "./security";

export const metadata = { title: "Account security", robots: { index: false, follow: false } };
export default async function Page() {
  let access;
  try {
    access = await getSessionAccess({ action: "platform-security", disableCookieCache: true });
  } catch (error) {
    if (error instanceof SessionAccessError) redirect(error.redirectTo);
    throw error;
  }
  if (!access) redirect("/auth/sign-in");
  const current = access.session;
  return (
    <AuthenticatedQueryProvider
      allowSessionRotation
      identity={{ userId: current.user.id, sessionId: current.session.id }}
    >
      <AdminShell user={current.user}>
        <AccountSecurity
          name={current.user.name}
          email={current.user.email}
          enabled={current.user.twoFactorEnabled === true}
          verified={await hasPlatformMfaProof(current)}
        />
      </AdminShell>
    </AuthenticatedQueryProvider>
  );
}
