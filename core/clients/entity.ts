// Compatibility entry point: transport ownership lives in shared/contracts.
export type {
  ClientListItemDto as ClientListItem,
  ClientListResponse,
  ClientMutationResponse,
  ClientStatus,
  ListClientsParams,
} from "@/shared/contracts/clients";
import type { ClientFormValues } from "@/schemas/clients";
export type { ClientFormValues };
export type CreateClientData = ClientFormValues;
export type UpdateClientData = ClientFormValues;
