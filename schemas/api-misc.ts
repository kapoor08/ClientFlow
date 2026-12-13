import { z } from "zod";
import { taskColumnTypeSchema } from "./task-columns";
import { ssoConfigSchema } from "@/schemas/sso";
export { ssoConfigSchema } from "@/schemas/sso";

// ─── Role permissions (PATCH /api/role-permissions) ───────────────────────────

const modulePermissionsSchema = z.object({
  visible: z.boolean(),
  canCreate: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
});

export const rolePermissionsConfigSchema = z.object({
  manager: z.record(z.string(), modulePermissionsSchema),
  member: z.record(z.string(), modulePermissionsSchema),
  client: z.record(z.string(), modulePermissionsSchema),
});

export const updateRolePermissionsSchema = z.object({
  permissions: rolePermissionsConfigSchema,
});

// ─── Member permission overrides (PATCH /api/team/[memberId]/permissions) ─────

const partialModulePermissionsSchema = z.object({
  visible: z.boolean().optional(),
  canCreate: z.boolean().optional(),
  canEdit: z.boolean().optional(),
  canDelete: z.boolean().optional(),
});

export const memberPermissionOverridesSchema = z.record(z.string(), partialModulePermissionsSchema);

export const updateMemberPermissionsSchema = z.object({
  overrides: memberPermissionOverridesSchema.nullable(),
});

// ─── SSO config (PATCH /api/settings/sso) ─────────────────────────────────────
export const updateSsoConfigSchema = z.object({ ssoConfig: ssoConfigSchema.nullable() });

// ─── Task column (POST /api/task-columns) ─────────────────────────────────────

export const createTaskColumnSchema = z.object({
  name: z.string().trim().min(1, "Column name is required.").max(60),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a hex value like #3b82f6.")
    .optional(),
  columnType: taskColumnTypeSchema.nullable().optional(),
  description: z.string().max(500).nullable().optional(),
});
