"use server";
import { withWorkspaceAction } from "@/server/auth/workspace-scope";

import { boundedPaginationOptions } from "@/schemas/pagination";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@/config/pagination";
import { getServerSession } from "@/server/auth/session";
import { listProjectsForUser } from "@/server/projects";
import type { ProjectListItem } from "@/server/projects";

export async function loadMoreProjectsAction(
  params: {
    page: number;
    pageSize: number;
    q?: string;
    sort?: string;
    order?: string;
    status?: string;
    priority?: string;
    dateFrom?: string;
    dateTo?: string;
  },
  workspaceOrganizationId?: string,
): Promise<ProjectListItem[]> {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const session = await getServerSession({ feature: "projects" });
    if (!session) return [];
    params = boundedPaginationOptions(params, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

    const result = await listProjectsForUser(session.user.id, {
      query: params.q,
      page: params.page,
      pageSize: params.pageSize,
      sort: params.sort,
      order: params.order === "asc" ? "asc" : "desc",
      status: params.status || undefined,
      priority: params.priority || undefined,
      dateFrom: params.dateFrom ? new Date(params.dateFrom) : undefined,
      dateTo: params.dateTo ? new Date(params.dateTo) : undefined,
    });

    return result.projects;
  });
}
