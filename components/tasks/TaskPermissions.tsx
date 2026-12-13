"use client";
import { createContext, useContext } from "react";
import type { ModulePermissions } from "@/config/role-permissions";

export const NO_TASK_ACCESS: ModulePermissions = {
  visible: false,
  canCreate: false,
  canEdit: false,
  canDelete: false,
};
const TaskPermissions = createContext<ModulePermissions>(NO_TASK_ACCESS);
export const TaskPermissionsProvider = TaskPermissions.Provider;
export const useTaskPermissions = () => useContext(TaskPermissions);
