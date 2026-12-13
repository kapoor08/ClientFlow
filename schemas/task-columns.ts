import { z } from "zod";

/** Keep older API spellings readable while storing the board's canonical type. */
export const taskColumnTypeSchema = z
  .enum(["todo", "in_progress", "testing_qa", "completed", "in_review", "done", "none"])
  .transform((value) =>
    value === "in_review" ? "testing_qa" : value === "done" ? "completed" : value,
  );
