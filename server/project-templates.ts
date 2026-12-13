import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import { DomainError } from "@/server/domain-errors";
import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { projectTemplates, type ProjectTemplateTask } from "@/db/schema";

import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { writeAuditLog } from "@/server/security/audit";

export type { ProjectTemplateTask };

export type ProjectTemplateItem = {
  id: string;
  name: string;
  description: string | null;
  defaultStatus: string;
  defaultPriority: string | null;
  tasks: ProjectTemplateTask[];
  createdAt: Date;
  updatedAt: Date;
};

export async function listProjectTemplatesForUser(
  userId: string,
): Promise<ProjectTemplateItem[] | null> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) return null;

  const tenantDb = dbForTenant(ctx.organizationId);
  return tenantDb
    .select({
      id: projectTemplates.id,
      name: projectTemplates.name,
      description: projectTemplates.description,
      defaultStatus: projectTemplates.defaultStatus,
      defaultPriority: projectTemplates.defaultPriority,
      tasks: projectTemplates.tasks,
      createdAt: projectTemplates.createdAt,
      updatedAt: projectTemplates.updatedAt,
    })
    .from(projectTemplates)
    .where(eq(projectTemplates.organizationId, ctx.organizationId))
    .orderBy(desc(projectTemplates.createdAt));
}

export async function createProjectTemplateForUser(
  userId: string,
  data: {
    name: string;
    description?: string;
    defaultStatus?: string;
    defaultPriority?: string;
    tasks?: ProjectTemplateTask[];
  },
): Promise<ProjectTemplateItem> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings && ctx.roleKey !== "manager")
    throw DomainError.forbidden("You don't have permission to create templates.");

  const id = crypto.randomUUID();

  const tenantDb = dbForTenant(ctx.organizationId);
  const [row] = await tenantDb
    .insert(projectTemplates)
    .values({
      id,
      organizationId: ctx.organizationId,
      name: data.name.trim(),
      description: data.description?.trim() ?? null,
      defaultStatus: data.defaultStatus ?? "planning",
      defaultPriority: data.defaultPriority ?? null,
      tasks: data.tasks ?? [],
      createdByUserId: userId,
    })
    .returning();

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "project_template.created",
    entityType: "project_template",
    entityId: id,
    metadata: { name: row.name, taskCount: (data.tasks ?? []).length },
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.project.templates", error),
  );

  return { ...row, tasks: (row.tasks as ProjectTemplateTask[]) ?? [] };
}

export async function updateProjectTemplateForUser(
  userId: string,
  templateId: string,
  data: Partial<{
    name: string;
    description: string | null;
    defaultStatus: string;
    defaultPriority: string | null;
    tasks: ProjectTemplateTask[];
  }>,
): Promise<void> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings && ctx.roleKey !== "manager")
    throw DomainError.forbidden("You don't have permission to update templates.");

  const tenantDb = dbForTenant(ctx.organizationId);
  const [existing] = await tenantDb
    .select({ id: projectTemplates.id, name: projectTemplates.name })
    .from(projectTemplates)
    .where(
      and(
        eq(projectTemplates.id, templateId),
        eq(projectTemplates.organizationId, ctx.organizationId),
      ),
    )
    .limit(1);

  if (!existing) throw DomainError.notFound("Template not found.");

  await tenantDb
    .update(projectTemplates)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(projectTemplates.id, templateId));

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "project_template.updated",
    entityType: "project_template",
    entityId: templateId,
    metadata: { name: existing.name, changes: Object.keys(data) },
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.project.templates", error),
  );
}

export async function deleteProjectTemplateForUser(
  userId: string,
  templateId: string,
): Promise<void> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings && ctx.roleKey !== "manager")
    throw DomainError.forbidden("You don't have permission to delete templates.");

  const tenantDb = dbForTenant(ctx.organizationId);
  const [existing] = await tenantDb
    .select({ id: projectTemplates.id, name: projectTemplates.name })
    .from(projectTemplates)
    .where(
      and(
        eq(projectTemplates.id, templateId),
        eq(projectTemplates.organizationId, ctx.organizationId),
      ),
    )
    .limit(1);

  if (!existing) throw DomainError.notFound("Template not found.");

  await tenantDb.delete(projectTemplates).where(eq(projectTemplates.id, templateId));

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "project_template.deleted",
    entityType: "project_template",
    entityId: templateId,
    metadata: { name: existing.name },
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.project.templates", error),
  );
}
