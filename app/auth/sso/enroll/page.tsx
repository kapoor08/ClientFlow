import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { SsoIdentitySection } from "@/components/security/SsoIdentitySection";

export const dynamic = "force-dynamic";
export default async function SsoEnrollmentPage() {
  const current = await getServerSession({ action: "authentication" });
  if (!current?.user) redirect("/auth/sign-in?redirectTo=/auth/sso/enroll");
  return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="mb-3 text-xl font-semibold">Verify your workspace SSO identity</h1>
      <p className="text-muted-foreground mb-4 text-sm">
        This page only allows provider enrollment and verification. Workspace data remains protected
        until your current session completes the workspace&apos;s SSO flow.
      </p>
      <SsoIdentitySection />
    </main>
  );
}
