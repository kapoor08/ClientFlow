"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ChevronDown, LayoutDashboard, LogOut, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/utils/cn";
import { navLinks } from "@/config/navigation";
import { getUserInitials, useSignOut } from "@/core/auth";
import styles from "@/components/homepage/Landing.module.css";
import { toast } from "sonner";

type PublicHeaderViewer = {
  name: string;
  email: string;
  roleLabel: string;
  dashboardHref: string;
};

type PublicHeaderProps = {
  viewer?: PublicHeaderViewer | null;
  home?: boolean;
};

const PublicHeader = ({ viewer = null, home = false }: PublicHeaderProps) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const signOut = useSignOut();
  const NavigationLink = home ? "a" : Link;
  const links = home
    ? [
        { label: "Platform", href: "#platform" },
        { label: "How it works", href: "#workflow" },
        { label: "Pricing", href: "#pricing" },
        { label: "FAQs", href: "#faq" },
      ]
    : navLinks;

  async function handleSignOut() {
    try {
      await signOut.mutateAsync();
    } catch {
      toast.error("Unable to sign out. Please try again.");
    }
  }

  return (
    <header
      onKeyDown={(event) => {
        if (event.key === "Escape" && mobileOpen) {
          setMobileOpen(false);
          document.getElementById("public-menu-toggle")?.focus();
        }
      }}
      className={cn(
        home
          ? styles.header
          : "border-border/50 bg-background/95 sticky top-0 z-50 border-b backdrop-blur-lg transition-all duration-300",
      )}
    >
      <div
        className={home ? styles.headerInner : "container flex h-16 items-center justify-between"}
      >
        <Link href="/" className="flex items-center">
          {home ? (
            <Image
              src="/app-logo.png"
              alt="ClientFlow"
              width={640}
              height={147}
              className={styles.headerLogo}
              priority
            />
          ) : (
            <>
              <Image
                src="/app-logo.png"
                alt="ClientFlow"
                width={110}
                height={28}
                className="h-auto w-auto dark:hidden"
                priority
              />
              <Image
                src="/app-logo.png"
                alt="ClientFlow"
                width={130}
                height={28}
                className="hidden h-7 w-auto dark:block"
                priority
              />
            </>
          )}
        </Link>

        <nav className={cn("hidden items-center", home ? "md:flex" : "lg:flex")}>
          <div
            className={cn(
              home
                ? styles.headerNav
                : "border-border/50 bg-secondary/80 flex items-center gap-1 rounded-full border px-1 py-1",
            )}
          >
            {links.map((link) => (
              <NavigationLink
                key={link.href}
                href={link.href}
                className={cn(
                  home
                    ? styles.headerLink
                    : "text-muted-foreground hover:bg-background hover:text-foreground rounded-full px-4 py-1.5 text-sm font-medium transition-all",
                )}
              >
                {link.label}
              </NavigationLink>
            ))}
          </div>
        </nav>

        {viewer ? (
          <div className={cn("hidden items-center gap-3", home ? "md:flex" : "lg:flex")}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    "border-border/60 bg-secondary/60 hover:bg-secondary/80 flex cursor-pointer items-center gap-3 rounded-full border px-3 py-1.5 text-left transition-colors",
                    home && styles.accountMenu,
                  )}
                  aria-label="Open account menu"
                  suppressHydrationWarning
                >
                  <div className="bg-primary text-primary-foreground flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold">
                    {getUserInitials(viewer.name, viewer.email)}{" "}
                  </div>
                  <div className="min-w-0">
                    <p className="text-foreground truncate text-sm font-semibold">
                      {viewer.name}{" "}
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                        {viewer.roleLabel}
                      </Badge>
                    </p>
                    <div className="flex items-center gap-2">
                      <p className="text-muted-foreground max-w-40 truncate text-[11px]">
                        {viewer.email}
                      </p>
                    </div>
                  </div>
                  <ChevronDown size={16} className="text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-60"
                style={{ fontFamily: "var(--font-geist-sans), sans-serif" }}
              >
                <DropdownMenuItem
                  asChild
                  className="hover:bg-primary! focus:bg-primary! cursor-pointer hover:text-white! focus:text-white! hover:[&_svg]:text-white! focus:[&_svg]:text-white!"
                >
                  <Link href={viewer.dashboardHref}>
                    <LayoutDashboard size={16} />
                    Dashboard
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    void handleSignOut();
                  }}
                  disabled={signOut.isPending}
                  className="text-error hover:bg-danger! focus:bg-danger! cursor-pointer hover:text-white! focus:text-white! hover:[&_svg]:text-white! focus:[&_svg]:text-white!"
                >
                  <LogOut size={16} />
                  {signOut.isPending ? "Signing out..." : "Sign out"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : (
          <div className={cn("hidden items-center gap-3", home ? "md:flex" : "lg:flex")}>
            <Link
              href="/auth/sign-in"
              className={cn(
                home
                  ? styles.headerLink
                  : "text-muted-foreground hover:text-foreground text-sm font-medium transition-colors",
              )}
            >
              Sign In
            </Link>
            <Button
              size="sm"
              asChild
              className={cn("rounded-full px-5 text-sm font-semibold", home && styles.navCta)}
            >
              <Link href="/auth/sign-up">{home ? "Start free trial" : "Get Started"}</Link>
            </Button>
          </div>
        )}

        <button
          className={cn(
            "text-muted-foreground hover:bg-secondary cursor-pointer rounded-lg p-2 transition-colors",
            home ? "md:hidden" : "lg:hidden",
          )}
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
          aria-controls="public-mobile-menu"
          id="public-menu-toggle"
        >
          {mobileOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      <div
        id="public-mobile-menu"
        style={
          !home && mobileOpen ? { maxHeight: "calc(100dvh - 64px)", overflowY: "auto" } : undefined
        }
        inert={!mobileOpen}
        aria-hidden={!mobileOpen}
        className={cn(
          home
            ? `${styles.mobileMenu} overflow-hidden transition-[max-height,opacity] duration-300 md:hidden`
            : "border-border bg-background overflow-hidden border-t transition-[max-height,opacity] duration-300 lg:hidden",
          mobileOpen ? "max-h-105 opacity-100" : "pointer-events-none max-h-0 opacity-0",
        )}
      >
        <div className="container flex flex-col gap-1 py-3">
          {links.map((link) => (
            <NavigationLink
              key={link.href}
              href={link.href}
              className="text-muted-foreground hover:bg-secondary hover:text-foreground rounded-lg px-3 py-2.5 text-sm font-medium"
              onClick={() => setMobileOpen(false)}
            >
              {link.label}
            </NavigationLink>
          ))}
          <div className="border-border mt-3 flex flex-col gap-2 border-t pt-3">
            {viewer ? (
              <>
                <div className="border-border/70 bg-secondary/40 rounded-2xl border px-3 py-3">
                  <div className="flex items-center gap-3">
                    <div className="bg-primary text-primary-foreground flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold">
                      {getUserInitials(viewer.name, viewer.email)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-foreground truncate text-sm font-semibold">
                        {viewer.name}
                      </p>
                      <p className="text-muted-foreground truncate text-xs">{viewer.email}</p>
                    </div>
                    <Badge variant="outline" className="ml-auto">
                      {viewer.roleLabel}
                    </Badge>
                  </div>
                </div>
                <Button
                  size="sm"
                  asChild
                  className="hover:bg-primary/50! cursor-pointer rounded-full"
                >
                  <Link href={viewer.dashboardHref} onClick={() => setMobileOpen(false)}>
                    <LayoutDashboard size={14} className="mr-1.5" />
                    Dashboard
                  </Link>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="cursor-pointer gap-2"
                  onClick={() => void handleSignOut()}
                  disabled={signOut.isPending}
                >
                  <LogOut size={16} />
                  {signOut.isPending ? "Signing out..." : "Sign out"}
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/auth/sign-in" onClick={() => setMobileOpen(false)}>
                    Sign In
                  </Link>
                </Button>
                <Button size="lg" asChild className="rounded-full">
                  <Link href="/auth/sign-up" onClick={() => setMobileOpen(false)}>
                    Get Started
                  </Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};

export default PublicHeader;
