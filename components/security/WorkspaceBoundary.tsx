"use client";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { getDocumentWorkspaceId } from "@/core/infrastructure/workspace-fetch";

export function WorkspaceBoundary({
  organizationId,
  children,
}: {
  organizationId: string;
  children: ReactNode;
}) {
  const previous = getDocumentWorkspaceId();
  const changed = previous !== undefined && previous !== organizationId;
  useEffect(() => {
    if (changed) window.location.reload();
  }, [changed]);
  // Never render a new tenant inside the previous document's forms/query cache.
  return changed ? <p role="status">Reloading workspace…</p> : children;
}
