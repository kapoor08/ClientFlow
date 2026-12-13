"use client";
import { useQuery } from "@tanstack/react-query";
import { http } from "@/core/infrastructure";
import type { ModulePermissions } from "@/config/role-permissions";
type Access = ModulePermissions & { canReadTasks: boolean; canDeleteOthers: boolean };
const none: Access = {
  visible: false,
  canCreate: false,
  canEdit: false,
  canDelete: false,
  canReadTasks: false,
  canDeleteOthers: false,
};
export function useTimeEntryAccess() {
  const { data } = useQuery({
    queryKey: ["time-entry-access"],
    queryFn: ({ signal }) => http<{ access: Access }>("/api/time-entries/access", { signal }),
    staleTime: 30000,
  });
  return data?.access ?? none;
}
