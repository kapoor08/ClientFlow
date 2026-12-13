import { z } from "zod";
import { PROJECT_STATUS_VALUES, PROJECT_PRIORITY_VALUES } from "@/constants/project";
import { TASK_STATUS_VALUES, TASK_PRIORITY_VALUES } from "@/constants/task";
import { taskAssigneesSchema } from "@/schemas/task-assignees";
import { mutationIdSchema, taskTagsSchema, taskDescriptionSchema } from "@/schemas/task-mutations";

const text = (limit?: number) => {
  const value = limit === undefined ? z.string().trim() : z.string().trim().max(limit);
  return value.nullish().transform((value) => value || null);
};
export const createClientCommandSchema = z.strictObject({
  name: z.string().trim().min(1, "Client name is required.").max(255),
  company: text(255),
  contactName: text(255),
  contactEmail: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.union([z.email(), z.literal("")]))
    .nullish()
    .transform((value) => value || null),
  contactPhone: text(64),
  status: z.enum(["active", "inactive", "archived"]).default("active"),
  notes: text(),
});
export const createProjectCommandSchema = z.strictObject({
  name: z.string().trim().min(1, "Project name is required.").max(255),
  clientId: mutationIdSchema,
  description: text(5000),
  status: z.enum(PROJECT_STATUS_VALUES).default("planning"),
  priority: z
    .enum(PROJECT_PRIORITY_VALUES)
    .nullish()
    .transform((value) => value ?? null),
  startDate: z
    .date()
    .nullish()
    .transform((value) => value ?? null),
  dueDate: z
    .date()
    .nullish()
    .transform((value) => value ?? null),
  budgetType: z
    .enum(["fixed", "hourly", "milestone", "retainer"])
    .nullish()
    .transform((value) => value ?? null),
  budgetCents: z
    .number()
    .int()
    .min(0)
    .max(2147483647)
    .nullish()
    .transform((value) => value ?? null),
});
export const createTaskCommandSchema = z.strictObject({
  title: z.string().trim().min(1, "Task title is required.").max(500),
  projectId: mutationIdSchema,
  description: taskDescriptionSchema.nullish().transform((value) => value?.trim() || null),
  status: z.enum(TASK_STATUS_VALUES).default("todo"),
  priority: z
    .enum(TASK_PRIORITY_VALUES)
    .nullish()
    .transform((value) => value ?? null),
  assigneeUserId: mutationIdSchema.nullish(),
  assigneeUserIds: taskAssigneesSchema.shape.userIds.optional(),
  dueDate: z
    .date()
    .nullish()
    .transform((value) => value ?? null),
  estimateMinutes: z
    .number()
    .int()
    .min(0)
    .max(2147483647)
    .nullish()
    .transform((value) => value ?? null),
  columnId: mutationIdSchema.nullish(),
  parentTaskId: mutationIdSchema.nullish(),
  tags: taskTagsSchema.default([]),
});
export type CreateClientCommandInput = z.input<typeof createClientCommandSchema>;
export type CreateProjectCommandInput = z.input<typeof createProjectCommandSchema>;
export type CreateTaskCommandInput = z.input<typeof createTaskCommandSchema>;

/** Lossless decimal conversion at the workspace adapter; commands use integer cents. */
export function projectBudgetCents(value: string): number | null {
  const amount = value.trim();
  if (!amount) return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match || amount.length > 24)
    throw new z.ZodError([
      {
        code: "custom",
        path: ["budget"],
        message: "Use a nonnegative budget with at most two decimal places.",
      },
    ]);
  const cents = BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (cents > BigInt(2147483647))
    throw new z.ZodError([
      { code: "custom", path: ["budget"], message: "Project budget is too large." },
    ]);
  return Number(cents);
}
export function commandDate(value: unknown): Date | null {
  const text = z.string().nullish().parse(value);
  return text == null ? null : z.date().parse(new Date(text));
}
