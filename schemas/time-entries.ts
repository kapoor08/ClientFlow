import { z } from "zod";

const id = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0, "An ID is required.");
export const logTimeSchema = z.object({
  projectId: id,
  taskId: id.nullable().optional(),
  minutes: z.number().int().positive().max(2147483647),
  description: z.string().optional(),
  loggedAt: z.string().datetime({ offset: true }).optional(),
});
export type LogTimeInput = z.infer<typeof logTimeSchema>;
