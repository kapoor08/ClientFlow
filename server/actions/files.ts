"use server";
import { withWorkspaceAction } from "@/server/auth/workspace-scope";

import { boundedPaginationOptions } from "@/schemas/pagination";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@/config/pagination";
import { getServerSession } from "@/server/auth/session";
import { listAllFilesForUser } from "@/server/files";
import type { OrgFileListItem } from "@/core/files/entity";

export async function loadMoreFilesAction(
  params: {
    page: number;
    pageSize: number;
    q?: string;
    sort?: string;
    order?: string;
    dateFrom?: string;
    dateTo?: string;
    projectId?: string;
  },
  workspaceOrganizationId?: string,
): Promise<OrgFileListItem[]> {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const session = await getServerSession({ feature: "files" });
    if (!session) return [];
    params = boundedPaginationOptions(params, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

    const result = await listAllFilesForUser(session.user.id, {
      query: params.q,
      page: params.page,
      pageSize: params.pageSize,
      sort: params.sort,
      order: params.order === "asc" ? "asc" : "desc",
      dateFrom: params.dateFrom ? new Date(params.dateFrom) : undefined,
      dateTo: params.dateTo ? new Date(params.dateTo) : undefined,
      projectId: params.projectId || undefined,
    });

    return result.files.map((f) => ({
      ...f,
      createdAt: f.createdAt instanceof Date ? f.createdAt.toISOString() : f.createdAt,
    })) as OrgFileListItem[];
  });
}
