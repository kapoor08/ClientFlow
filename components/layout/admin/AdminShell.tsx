"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import { LogOut, ChevronLeft, ChevronRight, Menu, X } from "lucide-react";
import { signOutUser } from "@/core/auth/repository";
import { toast } from "sonner";
import { getUserInitials } from "@/core/auth";
import { cn } from "@/utils/cn";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ADMIN_NAV_ITEMS } from "@/constants/admin/navigation";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from "@/components/ui/sheet";

function AdminNavigation({
  pathname,
  id,
  collapsed = false,
  onNavigate,
  label = "Platform administration",
}: {
  pathname: string;
  id: string;
  collapsed?: boolean;
  onNavigate?: () => void;
  label?: string;
}) {
  return (
    <TooltipProvider delayDuration={200}>
      <nav id={id} aria-label={label} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-3">
        {ADMIN_NAV_ITEMS.map(({ label, href, icon: Icon, exact }) => {
          const active = exact ? pathname === href : pathname.startsWith(href);
          const link = (
            <Link
              href={href}
              onClick={onNavigate}
              aria-label={label}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                collapsed && "justify-center",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
              )}
            >
              <Icon size={18} aria-hidden="true" className="shrink-0" />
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
  );
}

type Props = {
  user: { name: string; email: string };
  children: ReactNode;
};

export function AdminShell({ user, children }: Props) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigationId = useId();
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Route changes from history or programmatic navigation dismiss the external navigation drawer.
    setMobileOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!mobileOpen) return;
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setMobileOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [mobileOpen]);

  async function handleSignOut() {
    try {
      await signOutUser();
    } catch {
      toast.error("Unable to sign out. Please try again.");
    }
  }

  return (
    <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
      <div className="bg-background flex min-h-screen w-full min-w-0">
        {/* Sidebar */}
        <aside
          className={cn(
            "border-sidebar-border bg-sidebar sticky top-0 hidden h-dvh shrink-0 flex-col border-r transition-all md:flex",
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
          <AdminNavigation pathname={pathname} id={navigationId} collapsed={collapsed} />

          {/* Collapse toggle */}
          <button
            type="button"
            aria-label={collapsed ? "Expand admin sidebar" : "Collapse admin sidebar"}
            aria-expanded={!collapsed}
            aria-controls={navigationId}
            onClick={() => setCollapsed(!collapsed)}
            className="border-sidebar-border text-muted-foreground hover:bg-sidebar-accent/50 flex h-10 cursor-pointer items-center justify-center border-t"
          >
            {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </button>
        </aside>

        {/* Main */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top header */}
          <header className="border-border bg-card/80 sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between gap-2 border-b px-3 backdrop-blur-lg sm:px-6 md:justify-end">
            <SheetTrigger asChild>
              <button
                type="button"
                aria-label="Open admin navigation"
                className="hover:bg-secondary flex h-10 w-10 shrink-0 items-center justify-center rounded-lg md:hidden"
              >
                <Menu size={20} aria-hidden="true" />
              </button>
            </SheetTrigger>
            <div className="text-foreground flex min-w-0 items-center gap-3 rounded-lg px-2 py-1 text-sm font-medium">
              <div className="bg-primary text-primary-foreground flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold">
                {getUserInitials(user.name, user.email)}
              </div>
              <div className="hidden max-w-48 min-w-0 text-left sm:block md:max-w-none">
                <p className="truncate leading-none">{user.name}</p>
                <p className="text-muted-foreground mt-1 truncate text-xs">{user.email}</p>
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

          <main className="min-w-0 flex-1 p-4 sm:p-6">{children}</main>
        </div>
      </div>
      <SheetContent
        side="left"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          if (window.matchMedia?.("(min-width: 768px)").matches) {
            event.preventDefault();
            document
              .getElementById(navigationId)
              ?.querySelector<HTMLElement>('[aria-current="page"]')
              ?.focus();
          }
        }}
        className="bg-sidebar text-sidebar-foreground gap-0 p-0 pb-[env(safe-area-inset-bottom)] data-[side=left]:h-dvh data-[side=left]:w-[min(20rem,85vw)]"
      >
        <SheetHeader className="border-sidebar-border relative shrink-0 border-b pr-14">
          <SheetTitle>Admin navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Navigate the ClientFlow administration area.
          </SheetDescription>
          <SheetClose asChild>
            <button
              type="button"
              aria-label="Close admin navigation"
              className="hover:bg-sidebar-accent/50 absolute top-2 right-2 flex h-10 w-10 items-center justify-center rounded-lg"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </SheetClose>
        </SheetHeader>
        <AdminNavigation
          pathname={pathname}
          id={`${navigationId}-mobile`}
          label="Mobile platform administration"
          onNavigate={() => setMobileOpen(false)}
        />
      </SheetContent>
    </Sheet>
  );
}
