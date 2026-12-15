import { z } from "zod";

/**
 * Discriminated union mirrors the `ProbeConfig` type in db/schemas/status.ts.
 * Validating server-side here means the form can submit only well-shaped
 * configs, even if a future UI bug constructs the wrong payload.
 */
const httpProbeSchema = z
  .object({
    kind: z.literal("http"),
    url: z.string().min(1, "Probe URL is required").max(500),
    method: z.enum(["GET", "POST"]),
    expectedStatus: z.number({ error: "Expected status is required" }).int().min(100).max(599),
    authHeader: z
      .string()
      .refine(
        (value): boolean => value === "" || value === "X-API-Key",
        "Only X-API-Key is supported.",
      )
      .optional(),
    authValueEnv: z
      .string()
      .refine(
        (value): boolean => value === "" || value === "STATUS_MONITORING_API_KEY",
        "Only STATUS_MONITORING_API_KEY is supported.",
      )
      .optional(),
    body: z.string().max(2000).optional().or(z.literal("")),
  })
  .superRefine((value, context) => {
    if (!!value.authHeader !== !!value.authValueEnv)
      context.addIssue({
        code: "custom",
        path: ["authValueEnv"],
        message: "Select both the monitoring credential and X-API-Key header, or leave both empty.",
      });
    if (value.authValueEnv && (value.method !== "GET" || !value.url.endsWith("/api/v1/clients")))
      context.addIssue({
        code: "custom",
        path: ["url"],
        message:
          "The monitoring credential is only supported on GET /api/v1/clients without a query string.",
      });
    if (value.method === "GET" && value.body)
      context.addIssue({
        code: "custom",
        path: ["body"],
        message: "GET probes cannot include a body.",
      });
  });

const stripeProbeSchema = z.object({
  kind: z.literal("stripe_balance"),
});

const signalProbeSchema = z.object({
  kind: z.literal("signal"),
  signalKey: z.string().min(1, "Signal key is required").max(80),
  staleAfterMin: z.number({ error: "Stale-after threshold is required" }).int().min(1).max(1440),
});

export const probeConfigSchema = z.discriminatedUnion("kind", [
  httpProbeSchema,
  stripeProbeSchema,
  signalProbeSchema,
]);

export const componentFormSchema = z.object({
  slug: z
    .string()
    .min(1, "Slug is required")
    .max(60)
    .regex(/^[a-z0-9-]+$/, "Lowercase letters, numbers, and hyphens only"),
  name: z.string().min(1, "Name is required").max(100),
  description: z.string().max(500).nullable().optional(),
  probeConfig: probeConfigSchema,
  autoOpenIncidentAfterMin: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? null : value),
    z.number().int().min(1).max(1440).nullable().optional(),
  ),
  displayOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
});

export type ComponentFormValues = z.infer<typeof componentFormSchema>;
