import type { HttpOptions } from "@/core/infrastructure/http";
import { http } from "@/core/infrastructure";
import type {
  CreateWebhookInput,
  UpdateWebhookInput,
  WebhookItem,
  WebhookListResponse,
} from "./entity";

export async function listWebhooks(
  request: Pick<HttpOptions, "signal"> = {},
): Promise<WebhookListResponse> {
  return http<WebhookListResponse>("/api/webhooks", request);
}

export async function createWebhook(data: CreateWebhookInput): Promise<WebhookItem> {
  return http<WebhookItem>("/api/webhooks", {
    method: "POST",
    body: data,
  });
}

export async function revealWebhookSecret(id: string): Promise<{ secret: string }> {
  return http<{ secret: string }>(`/api/webhooks/${encodeURIComponent(id)}/secret`, {
    method: "POST",
  });
}

export async function updateWebhook(id: string, data: UpdateWebhookInput): Promise<void> {
  return http<void>(`/api/webhooks/${id}`, {
    method: "PATCH",
    body: data,
  });
}

export async function deleteWebhook(id: string): Promise<void> {
  return http<void>(`/api/webhooks/${id}`, { method: "DELETE" });
}
