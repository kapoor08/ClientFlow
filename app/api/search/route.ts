import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { omitDeniedModuleRead } from "@/server/auth/module-action";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { listClientsForUser } from "@/server/clients";
import { listProjectsForUser } from "@/server/projects";
import { listTasksForUser } from "@/server/tasks";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { resolveModulePermissionsForUser } from "@/server/auth/permissions";

export const GET = withWorkspaceRequest(async function GET(request: Request) {
  try {
    const { userId } = await requireAuth({ feature: "dashboard" });
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q")?.trim() ?? "";

    if (!q || q.length < 2) {
      return NextResponse.json({ clients: [], projects: [], tasks: [] });
    }

    const context = await getOrganizationSettingsContextForUser(userId);
    const tasksPermission = context
      ? await resolveModulePermissionsForUser({
          organizationId: context.organizationId,
          roleKey: context.roleKey,
          moduleKey: "tasks",
          memberOverrides: context.memberPermissionOverrides,
          roleConfig: context.rolePermissionsConfig,
        })
      : null;
    const projectsPermission = context
      ? await resolveModulePermissionsForUser({
          organizationId: context.organizationId,
          roleKey: context.roleKey,
          moduleKey: "projects",
          memberOverrides: context.memberPermissionOverrides,
          roleConfig: context.rolePermissionsConfig,
        })
      : null;
    const [clientsResult, projectsResult, tasksResult] = await Promise.all([
      omitDeniedModuleRead(() => listClientsForUser(userId, { query: q, pageSize: 5 }), {
        clients: [],
      }),
      omitDeniedModuleRead(() => listProjectsForUser(userId, { query: q, pageSize: 5 }), {
        projects: [],
      }),
      tasksPermission?.visible === true && projectsPermission?.visible === true
        ? omitDeniedModuleRead(() => listTasksForUser(userId, { q, pageSize: 5 }), { tasks: [] })
        : { tasks: [] },
    ]);

    return NextResponse.json({
      clients: (clientsResult?.clients ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        company: c.company,
      })),
      projects: (projectsResult?.projects ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        clientName: p.clientName,
        status: p.status,
      })),
      tasks: (tasksResult?.tasks ?? []).map((t) => ({
        id: t.id,
        title: t.title,
        projectName: projectsPermission?.visible === true ? t.projectName : null,
        status: t.status,
        refNumber: t.refNumber,
      })),
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
