import { z } from "zod";
import { taskFormSchema } from "./tasks";

export const createSubtaskSchema = z
  .object({
    title: taskFormSchema.shape.title.trim().min(1, "Subtask title is required."),
  })
  .strict();
