"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { LogOut, ChevronLeft, ChevronRight } from "lucide-react";
import { signOutUser } from "@/core/auth/repository";
import { toast } from "sonner";
import { getUserInitials } from "@/core/auth";
import { cn } from "@/utils/cn";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ADMIN_NAV_ITEMS } from "@/constants/admin/navigation";

type Props = {
  user: { name: string; email: string };
  children: ReactNode;
};

export function AdminShell({ user, children }: Props) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  async function handleSignOut() {
    try {
      await signOutUser();
    } catch {
      toast.error("Unable to sign out. Please try again.");
    }
  }

  return (
    <div className="bg-background flex min-h-screen">
      {/* Sidebar */}
      <aside
        className={cn(
          "border-sidebar-border bg-sidebar sticky top-0 flex h-screen flex-col border-r transition-all",
          collapsed ? "w-16" : "w-60",
        )}
      >
        {/* Logo */}
        <div
          className={cn(
            "border-sidebar-border flex h-16 items-center justify-center border-b",
            !collapsed && "px-2",
          )}
        >
          <Link href="/admin" className="flex items-center overflow-hidden">
            {collapsed ? (
              <Image
                src="/logo-app.png"
                alt="ClientFlow"
                width={32}
                height={32}
                className="h-10 w-10 shrink-0 object-contain"
              />
            ) : (
              <Image
                src="/app-logo.png"
                alt="ClientFlow"
                width={120}
                height={30}
                className="h-auto w-auto"
                priority
              />
            )}
          </Link>
        </div>

        {/* Nav */}
        <TooltipProvider delayDuration={200}>
          <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
            {ADMIN_NAV_ITEMS.map(({ label, href, icon: Icon, exact }) => {
              const active = exact ? pathname === href : pathname.startsWith(href);
              const link = (
                <Link
                  href={href}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                    collapsed && "justify-center",
                    active
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
                  )}
                >
                  <Icon size={18} className="shrink-0" />
                  {!collapsed && <span>{label}</span>}
                </Link>
              );

              return collapsed ? (
                <Tooltip key={href}>
                  <TooltipTrigger asChild>{link}</TooltipTrigger>
                  <TooltipContent side="right">{label}</TooltipContent>
                </Tooltip>
              ) : (
                <div key={href}>{link}</div>
              );
            })}
          </nav>
        </TooltipProvider>

        {/* Collapse toggle */}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="border-sidebar-border text-muted-foreground hover:bg-sidebar-accent/50 flex h-10 cursor-pointer items-center justify-center border-t"
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top header */}
        <header className="border-border bg-card/80 sticky top-0 z-40 flex h-16 items-center justify-end border-b px-6 backdrop-blur-lg">
          <div className="text-foreground flex items-center gap-3 rounded-lg px-2 py-1 text-sm font-medium">
            <div className="bg-primary text-primary-foreground flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold">
              {getUserInitials(user.name, user.email)}
            </div>
            <div className="hidden text-left sm:block">
              <p className="leading-none">{user.name}</p>
              <p className="text-muted-foreground mt-1 text-xs">{user.email}</p>
            </div>
            <button
              onClick={() => void handleSignOut()}
              className="text-muted-foreground hover:bg-secondary hover:text-foreground ml-1 flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs transition-colors"
            >
              <LogOut size={14} />
              Sign out
            </button>
          </div>
        </header>

        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
