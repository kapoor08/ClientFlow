"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import landingStyles from "@/components/homepage/Landing.module.css";
import typography from "./PublicTypography.module.css";
import PublicFooter from "./PublicFooter";

export default function PublicShell({
  children,
  header,
}: {
  children: ReactNode;
  header: ReactNode;
}) {
  const home = usePathname() === "/";
  return (
    <div
      className={`flex min-h-screen flex-col ${typography.publicPages} ${home ? landingStyles.shell : ""}`}
    >
      {header}
      <main className={`flex-1 ${home ? "" : typography.editorial}`}>{children}</main>
      <PublicFooter home={home} />
    </div>
  );
}
