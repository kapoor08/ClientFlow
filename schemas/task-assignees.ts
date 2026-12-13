import { z } from "zod";
import { MAX_TASK_ASSIGNEES } from "@/config/mutation-limits";
import { mutationIdSchema } from "./task-mutations";

// An omitted field must never clear a task.
export const taskAssigneesSchema = z
  .object({
    userIds: z
      .array(mutationIdSchema)
      .max(MAX_TASK_ASSIGNEES, `Select at most ${MAX_TASK_ASSIGNEES} assignees.`),
  })
  .strict();
