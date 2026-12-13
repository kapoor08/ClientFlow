import "server-only";
import type {
  ClientListItem,
  ClientDetail,
  ClientLinkedProject,
  ClientModuleAccess,
} from "@/server/clients";
import type {
  ClientSummaryDto,
  ClientListItemDto,
  ClientDetailDto,
  ClientLinkedProjectDto,
  ClientListResponse,
  ClientDetailResponse,
  ClientNoteDto,
} from "@/shared/contracts/clients";
import type { ClientNoteRecord } from "@/server/client-notes";
import type { PaginationMeta } from "@/utils/pagination";

// Explicit projections prevent future persistence/service fields joining the wire by accident.
export function toClientNoteDto(record: ClientNoteRecord): ClientNoteDto {
  return {
    id: record.id,
    clientId: record.clientId,
    type: record.type,
    content: record.content,
    createdByUserId: record.createdByUserId,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
export function toClientSummaryDto(record: Omit<ClientListItem, "projectCount">): ClientSummaryDto {
  return {
    id: record.id,
    name: record.name,
    company: record.company,
    contactName: record.contactName,
    contactEmail: record.contactEmail,
    contactPhone: record.contactPhone,
    status: record.status,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
export function toClientListItemDto(record: ClientListItem): ClientListItemDto {
  return { ...toClientSummaryDto(record), projectCount: record.projectCount };
}
export function toClientDetailDto(record: ClientDetail): ClientDetailDto {
  return { ...toClientListItemDto(record), notes: record.notes };
}
export function toClientLinkedProjectDto(record: ClientLinkedProject): ClientLinkedProjectDto {
  return {
    id: record.id,
    name: record.name,
    status: record.status,
    dueDate: record.dueDate?.toISOString() ?? null,
    updatedAt: record.updatedAt.toISOString(),
  };
}
export function toClientListResponse(result: {
  clients: ClientListItem[];
  pagination: PaginationMeta;
  access: ClientModuleAccess | null;
}): ClientListResponse {
  const { access, pagination } = result;
  return {
    clients: result.clients.map(toClientListItemDto),
    pagination: {
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: pagination.total,
      pageCount: pagination.pageCount,
      hasNextPage: pagination.hasNextPage,
      hasPreviousPage: pagination.hasPreviousPage,
    },
    access: access
      ? {
          visible: access.visible,
          canCreate: access.canCreate,
          canEdit: access.canEdit,
          canDelete: access.canDelete,
          canReadProjects: access.canReadProjects,
          organizationId: access.organizationId,
          organizationName: access.organizationName,
          roleKey: access.roleKey,
        }
      : null,
  };
}
export function toClientDetailResponse(result: {
  client: ClientDetail;
  linkedProjects: ClientLinkedProject[];
}): ClientDetailResponse {
  return {
    client: toClientDetailDto(result.client),
    linkedProjects: result.linkedProjects.map(toClientLinkedProjectDto),
  };
}
