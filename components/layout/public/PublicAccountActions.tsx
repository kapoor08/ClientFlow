"use client";
import Link from "next/link";
import { ChevronDown, LayoutDashboard, LogOut } from "lucide-react";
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
import { getUserInitials, useSignOut } from "@/core/auth";
import { toast } from "sonner";
import styles from "@/components/homepage/Landing.module.css";
import type { PublicHeaderViewer } from "./PublicHeader";
export default function PublicAccountActions({
  viewer,
  home,
  mobile = false,
  onNavigate,
}: {
  viewer: PublicHeaderViewer;
  home: boolean;
  mobile?: boolean;
  onNavigate?: () => void;
}) {
  const signOut = useSignOut();
  async function handleSignOut() {
    try {
      await signOut.mutateAsync();
    } catch {
      toast.error("Unable to sign out. Please try again.");
    }
  }
  return mobile ? (
    <>
      <div className="border-border/70 bg-secondary/40 rounded-2xl border px-3 py-3">
        <div className="flex items-center gap-3">
          <div className="bg-primary text-primary-foreground flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold">
            {getUserInitials(viewer.name, viewer.email)}
          </div>
          <div className="min-w-0">
            <p className="text-foreground truncate text-sm font-semibold">{viewer.name}</p>
            <p className="text-muted-foreground truncate text-xs">{viewer.email}</p>
          </div>
          <Badge variant="outline" className="ml-auto">
            {viewer.roleLabel}
          </Badge>
        </div>
      </div>
      <Button size="sm" asChild className="hover:bg-primary/50! cursor-pointer rounded-full">
        <Link href={viewer.dashboardHref} onClick={() => onNavigate?.()}>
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
  );
}
