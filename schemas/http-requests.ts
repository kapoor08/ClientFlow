import { z } from "zod";
import { taskColumnTypeSchema } from "./task-columns";

const nonEmptyString = z.string().trim().min(1);
export const planRequestSchema = z.object({
  planCode: nonEmptyString,
  cycle: z.enum(["month", "year"]).optional(),
});
export const apiKeyRequestSchema = z.object({
  name: nonEmptyString,
  expiresInDays: z
    .number()
    .int()
    .positive()
    .refine(
      (days) => Number.isFinite(new Date(Date.now() + days * 86400000).getTime()),
      "Expiration is outside the supported date range.",
    )
    .optional(),
});
export const securityPolicyRequestSchema = z.object({
  sessionTimeoutHours: z.number().int().positive().max(2147483647).nullable().optional(),
  ipAllowlist: z.array(z.string()).nullable().optional(),
});
export const notificationPreferenceRequestSchema = z.object({
  eventKey: nonEmptyString,
  inAppEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
});
export const bulkNotificationPreferenceRequestSchema = notificationPreferenceRequestSchema.omit({
  eventKey: true,
});
export const pushSubscriptionRequestSchema = z.object({
  endpoint: nonEmptyString,
  p256dh: nonEmptyString,
  auth: nonEmptyString,
});
export const pushEndpointRequestSchema = pushSubscriptionRequestSchema.pick({ endpoint: true });
export const organizationSwitchRequestSchema = z.object({ organizationId: nonEmptyString });
export const taskColumnUpdateRequestSchema = z.object({
  name: nonEmptyString.max(60).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  columnType: taskColumnTypeSchema.nullable().optional(),
  description: z.string().max(500).nullable().optional(),
});
export const adminOrganizationActionRequestSchema = z.object({
  action: z.enum(["suspend", "restore"]),
  reason: z.string().optional(),
});
export const adminFeatureFlagRequestSchema = z.object({
  key: nonEmptyString,
  enabled: z.boolean(),
  description: z.string().nullable().optional(),
});
export const gstRequestSchema = z.object({
  gstin: z.string().nullable().optional(),
  gstStateCode: z.string().nullable().optional(),
  gstLegalName: z.string().nullable().optional(),
});
export const brandingRequestSchema = z.object({
  logoUrl: z.string().nullable().optional(),
  brandColor: z.string().nullable().optional(),
});
