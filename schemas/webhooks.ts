import { z } from "zod";

export const WEBHOOK_EVENTS = [
  "project.created",
  "project.updated",
  "project.deleted",
  "task.created",
  "task.updated",
  "task.completed",
  "client.created",
  "client.updated",
  "invoice.paid",
  "invoice.refunded",
  "team.member_added",
  "team.member_removed",
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const MAX_WEBHOOK_NAME_LENGTH = 200;
export const MAX_WEBHOOK_URL_LENGTH = 2048;

const fields = {
  name: z
    .string({ error: "Webhook name must be text." })
    .max(MAX_WEBHOOK_NAME_LENGTH, "Webhook name must be 200 characters or fewer.")
    .trim()
    .min(1, "Webhook name is required."),
  // Destination eligibility and DNS checks remain authoritative in CF-020's server policy.
  url: z
    .string({ error: "Webhook URL must be text." })
    .max(MAX_WEBHOOK_URL_LENGTH, "Webhook URL must be 2048 characters or fewer.")
    .trim()
    .min(1, "Webhook URL is required.")
    .url("Webhook URL must be an absolute URL."),
  events: z
    .array(z.enum(WEBHOOK_EVENTS, { error: "Select a supported webhook event." }), {
      error: "Webhook events must be an array of supported event names.",
    })
    .min(1, "Select at least one webhook event.")
    .max(WEBHOOK_EVENTS.length, `Select no more than ${WEBHOOK_EVENTS.length} webhook events.`)
    .refine(
      (events) => new Set(events).size === events.length,
      "Select each webhook event only once.",
    ),
};

export const createWebhookSchema = z.strictObject(fields, {
  error: "Only name, url and events may be supplied when creating a webhook.",
});
export const updateWebhookSchema = z
  .strictObject(
    {
      name: fields.name.optional(),
      url: fields.url.optional(),
      events: fields.events.optional(),
      isActive: z.boolean({ error: "Webhook isActive must be true or false." }).optional(),
    },
    { error: "Only name, url, events and isActive may be updated." },
  )
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    "Supply at least one webhook field to update.",
  );

export type CreateWebhookInput = z.infer<typeof createWebhookSchema>;
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>;
