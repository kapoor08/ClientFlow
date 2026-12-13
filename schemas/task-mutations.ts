import { z } from "zod";
import {
  MAX_COMMENT_BYTES,
  MAX_TASK_TAGS,
  MAX_TASK_TAG_BYTES,
  MAX_MUTATION_ID_LENGTH,
  MAX_COLUMN_REORDER_IDS,
} from "@/config/mutation-limits";

const encoder = new TextEncoder();
export function utf8Text(maximum: number, message: string) {
  return z
    .string()
    .refine(
      (value) => value.length <= maximum && encoder.encode(value).byteLength <= maximum,
      message,
    );
}
export const mutationIdSchema = z
  .string()
  .min(1)
  .max(MAX_MUTATION_ID_LENGTH)
  .refine((value) => value.trim() === value);
export const commentBodySchema = utf8Text(
  MAX_COMMENT_BYTES,
  `Comment body must be ${MAX_COMMENT_BYTES} UTF-8 bytes or fewer.`,
).refine((value) => value.trim().length > 0, "Comment body is required.");
export const taskCommentSchema = z.object({ body: commentBodySchema });
export const taskTagsSchema = z
  .array(
    utf8Text(
      MAX_TASK_TAG_BYTES,
      `Each task tag must be ${MAX_TASK_TAG_BYTES} UTF-8 bytes or fewer.`,
    ),
  )
  .max(MAX_TASK_TAGS, `A task may have at most ${MAX_TASK_TAGS} tags.`);
export const taskDescriptionSchema = z
  .string()
  .max(5000, "Task description must be 5000 characters or fewer.");
export const columnReorderSchema = z
  .object({
    orderedIds: z
      .array(mutationIdSchema)
      .max(MAX_COLUMN_REORDER_IDS, `Reorder at most ${MAX_COLUMN_REORDER_IDS} columns at once.`)
      .refine((ids) => new Set(ids).size === ids.length, "Column IDs must be unique."),
  })
  .strict();
