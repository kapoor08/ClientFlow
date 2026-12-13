import "server-only";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getServerSession } from "@/server/auth/session";
import { AdminShell } from "@/components/layout/admin/AdminShell";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";

// Admin console is never indexable.
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession({ action: "platform-admin" });

  if (!session?.user || !session.user.isPlatformAdmin) {
    redirect("/dashboard");
  }

  return (
    <AuthenticatedQueryProvider
      identity={{ userId: session.user.id, sessionId: session.session.id }}
    >
      <AdminShell user={session.user}>{children}</AdminShell>
    </AuthenticatedQueryProvider>
  );
}
