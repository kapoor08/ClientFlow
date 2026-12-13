"use client";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";
import {
  beginQueryTransition,
  queryTransitionSnapshot,
} from "@/core/infrastructure/query-transition";
import { navigateDocument, reloadDocument } from "@/core/infrastructure/document-navigation";

import { useState } from "react";
import { Building2, ChevronDown, Check, Loader2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export type OrgOption = {
  id: string;
  name: string;
  roleKey: string | null;
  logoUrl: string | null;
};

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  manager: "Manager",
  member: "Member",
  client: "Client",
};

function getHomeHref(roleKey: string | null) {
  return roleKey === "client" ? "/client-portal" : "/dashboard";
}

export function OrgSwitcher({ orgs, activeOrgId }: { orgs: OrgOption[]; activeOrgId: string }) {
  const [switching, setSwitching] = useState<string | null>(null);

  const activeOrg = orgs.find((o) => o.id === activeOrgId) ?? orgs[0];

  async function handleSwitch(org: OrgOption) {
    if (org.id === activeOrgId || switching || queryTransitionSnapshot().blocked) return;
    setSwitching(org.id);
    const transition = beginQueryTransition();
    try {
      const res = await workspaceFetch("/api/org/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: org.id }),
      });
      if (!res.ok) {
        if (res.status === 401) {
          reloadDocument();
          return;
        }
        transition.restore();
        const data = await res.json().catch(() => ({}));
        toast.error((data as { error?: string }).error ?? "Failed to switch organization.");
        return;
      }
      navigateDocument(getHomeHref(org.roleKey));
    } catch {
      toast.error("Failed to switch organization.");
      // The cookie might already have changed after an ambiguous network failure.
      reloadDocument();
    } finally {
      setSwitching(null);
    }
  }

  // Only render if user belongs to more than one org
  if (orgs.length <= 1) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 max-w-50 cursor-pointer gap-1.5 px-2 text-sm font-medium"
          disabled={!!switching}
        >
          {switching ? (
            <Loader2 size={14} className="text-muted-foreground animate-spin" />
          ) : (
            <Building2 size={14} className="text-muted-foreground shrink-0" />
          )}
          <span className="truncate">{activeOrg?.name}</span>
          <ChevronDown size={12} className="text-muted-foreground shrink-0" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
          Your workspaces
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {orgs.map((org) => {
          const isActive = org.id === activeOrgId;
          return (
            <DropdownMenuItem
              key={org.id}
              onClick={() => handleSwitch(org)}
              className="hover:bg-primary flex cursor-pointer items-center justify-between gap-3 py-2.5"
              disabled={isActive || !!switching}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm leading-none font-medium">{org.name}</p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {ROLE_LABELS[org.roleKey ?? ""] ?? "Member"}
                </p>
              </div>
              {isActive && <Check size={14} className="text-primary shrink-0" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
