import type { PaginationMeta } from "./pagination";
export type ClientStatus = "active" | "inactive" | "archived";

/** Wire/RSC contract: timestamps are ISO strings; null counts mean not authorized. */
export type ClientSummaryDto = {
  id: string;
  name: string;
  company: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  status: ClientStatus;
  createdAt: string;
  updatedAt: string;
};
export type ClientListItemDto = ClientSummaryDto & { projectCount: number | null };
export type ClientDetailDto = ClientListItemDto & { notes: string | null };
/** Authorized client activity; internal tenant fields stay server-side. */
export type ClientNoteDto = {
  id: string;
  clientId: string;
  type: string;
  content: string;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
};
export type ClientLinkedProjectDto = {
  id: string;
  name: string;
  status: string;
  dueDate: string | null;
  updatedAt: string;
};
export type ClientAccessDto = {
  visible: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canReadProjects: boolean;
  organizationId: string;
  organizationName: string;
  roleKey: string | null;
};
export type ClientListResponse = {
  clients: ClientListItemDto[];
  pagination: PaginationMeta;
  access: ClientAccessDto | null;
};
export type ClientDetailResponse = {
  client: ClientDetailDto;
  linkedProjects: ClientLinkedProjectDto[];
};
export type ClientMutationResponse = { clientId: string };
export type ListClientsParams = {
  q?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  order?: "asc" | "desc";
};
