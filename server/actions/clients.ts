"use server";
import { withWorkspaceAction } from "@/server/auth/workspace-scope";

import { boundedPaginationOptions } from "@/schemas/pagination";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@/config/pagination";
import { getServerSession } from "@/server/auth/session";
import { listClientsForUser } from "@/server/clients";
import type { ClientListItemDto } from "@/shared/contracts/clients";
import { toClientListItemDto } from "@/server/clients/transport";

export async function loadMoreClientsAction(
  params: {
    page: number;
    pageSize: number;
    q?: string;
    sort?: string;
    order?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
  },
  workspaceOrganizationId?: string,
): Promise<ClientListItemDto[]> {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const session = await getServerSession({ feature: "clients" });
    if (!session) return [];
    params = boundedPaginationOptions(params, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

    const result = await listClientsForUser(session.user.id, {
      query: params.q,
      page: params.page,
      pageSize: params.pageSize,
      sort: params.sort,
      order: params.order === "asc" ? "asc" : "desc",
      status: params.status || undefined,
      dateFrom: params.dateFrom ? new Date(params.dateFrom) : undefined,
      dateTo: params.dateTo ? new Date(params.dateTo) : undefined,
    });

    return result.clients.map(toClientListItemDto);
  });
}
