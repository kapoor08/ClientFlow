export type WebhookItem = {
  id: string;
  name: string;
  url: string;
  events: string[];
  isActive: boolean;
  lastTriggeredAt: string | null;
  createdAt: string;
};

export type WebhookListResponse = {
  webhooks: WebhookItem[];
};

export type { CreateWebhookInput, UpdateWebhookInput } from "@/schemas/webhooks";
