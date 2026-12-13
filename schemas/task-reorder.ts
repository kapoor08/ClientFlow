import { z } from "zod";
import { MAX_TASK_REORDER_IDS } from "@/config/mutation-limits";
import { mutationIdSchema as id } from "./task-mutations";

const ids = z
  .array(id)
  .min(1)
  .max(MAX_TASK_REORDER_IDS, `Reorder at most ${MAX_TASK_REORDER_IDS} tasks at once.`)
  .refine((value) => new Set(value).size === value.length, "Task IDs must be unique.");
export const taskReorderSchema = z
  .object({
    columnId: id,
    orderedIds: ids,
    expectedIds: ids,
  })
  .strict()
  .refine(({ orderedIds, expectedIds }) => {
    const ordered = new Set(orderedIds);
    return (
      orderedIds.length === expectedIds.length && expectedIds.every((value) => ordered.has(value))
    );
  }, "The expected and new order must contain the same tasks.");
