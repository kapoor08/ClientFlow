"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Image from "next/image";
import { Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";
import { navLinks } from "@/config/navigation";
import styles from "@/components/homepage/Landing.module.css";

const PublicAccountActions = dynamic(() => import("./PublicAccountActions"));

export type PublicHeaderViewer = {
  name: string;
  email: string;
  roleLabel: string;
  dashboardHref: string;
};

type PublicHeaderProps = {
  viewer?: PublicHeaderViewer | null;
  home?: boolean;
};

const PublicHeader = ({ viewer = null, home: homeOverride }: PublicHeaderProps) => {
  const pathname = usePathname();
  const home = homeOverride ?? pathname === "/";
  const [mobileOpen, setMobileOpen] = useState(false);
  const NavigationLink = home ? "a" : Link;
  const links = home
    ? [
        { label: "Platform", href: "#platform" },
        { label: "How it works", href: "#workflow" },
        { label: "Pricing", href: "#pricing" },
        { label: "FAQs", href: "#faq" },
      ]
    : navLinks;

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
        <Link prefetch={false} href="/" className="flex items-center">
          {home ? (
            <Image
              src="/app-logo.png"
              alt="ClientFlow"
              width={640}
              height={147}
              sizes="(max-width: 700px) 130px, (max-width: 1100px) 127px, 145px"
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
                {...(home ? {} : { prefetch: false })}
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
          <PublicAccountActions viewer={viewer} home={home} />
        ) : (
          <div className={cn("hidden items-center gap-3", home ? "md:flex" : "lg:flex")}>
            <Link
              prefetch={false}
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
              <Link prefetch={false} href="/auth/sign-up">
                {home ? "Start free trial" : "Get Started"}
              </Link>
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
              {...(home ? {} : { prefetch: false })}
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
              <PublicAccountActions
                viewer={viewer}
                home={home}
                mobile
                onNavigate={() => setMobileOpen(false)}
              />
            ) : (
              <>
                <Button variant="ghost" size="sm" asChild>
                  <Link prefetch={false} href="/auth/sign-in" onClick={() => setMobileOpen(false)}>
                    Sign In
                  </Link>
                </Button>
                <Button size="lg" asChild className="rounded-full">
                  <Link prefetch={false} href="/auth/sign-up" onClick={() => setMobileOpen(false)}>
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
