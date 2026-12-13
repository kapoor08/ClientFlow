import type { ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { SubscribeButton } from "@/components/status/SubscribeButton";
import { emergencyStatusUrl } from "@/config/emergency-status";

/**
 * Status page layout.
 *
 * Deliberately minimal - no app shell, no auth-aware nav, no client providers
 * beyond what the root layout already supplies. The status surface is fully
 * public and may be hit when the rest of the app is degraded, so we keep the
 * dependency footprint small.
 */

export const metadata: Metadata = {
  title: "Status",
  description: "Real-time status of ClientFlow services and historical uptime.",
};

export default function StatusLayout({ children }: { children: ReactNode }) {
  const independentUrl = emergencyStatusUrl(process.env.NEXT_PUBLIC_EMERGENCY_STATUS_URL, [
    process.env.NEXT_PUBLIC_APP_URL || "https://client-flow.in",
    process.env.NEXT_PUBLIC_STATUS_URL || "https://status.client-flow.in",
  ]);
  return (
    <div className="bg-background text-foreground min-h-screen">
      <header className="border-border border-b">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-6 py-5">
          <Link href="/" className="text-foreground text-lg font-semibold">
            ClientFlow Status
          </Link>
          <nav className="flex items-center gap-4">
            <Link
              href="/history"
              className="text-muted-foreground hover:text-foreground hidden text-sm transition-colors sm:inline"
            >
              History
            </Link>
            <Link
              href="https://www.client-flow.in"
              className="text-muted-foreground hover:text-foreground hidden text-sm transition-colors sm:inline"
            >
              Back to ClientFlow →
            </Link>
            <SubscribeButton />
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-6 py-10">{children}</main>
      <footer className="border-border mt-20 border-t">
        <div className="text-muted-foreground mx-auto max-w-4xl px-6 py-6 text-xs">
          This status page shares the application and database infrastructure. Its availability
          alone does not establish service health.
          {independentUrl && (
            <>
              {" "}
              Bookmark{" "}
              <a className="underline" href={independentUrl} rel="noreferrer">
                independent emergency updates
              </a>{" "}
              for application or database outages.
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
