import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { authRoutes } from "@/core/auth";
import { getServerSession } from "@/server/auth/session";
import { headers } from "next/headers";

// Auth pages (sign-in, sign-up, reset, etc.) are not indexable.
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession({ action: "authentication" });

  if (session?.user) {
    // Authenticated non-SSO sessions must reach step-up/enrollment without a redirect loop.
    const pathname = (await headers()).get("x-pathname");
    if (pathname !== "/auth/sso" && pathname !== "/auth/sso/enroll") redirect(authRoutes.dashboard);
  }

  return children;
}
