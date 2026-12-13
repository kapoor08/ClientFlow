import { z } from "zod";
export const taskAttachmentUploadSchema = z.strictObject({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().max(200).nullable(),
  sizeBytes: z.number().int().positive(),
});
export const finalizeTaskAttachmentSchema = z.strictObject({
  uploadIntentId: z.uuid(),
  fileName: z.string().trim().min(1).max(255),
});
export type TaskAttachmentUploadInput = z.infer<typeof taskAttachmentUploadSchema>;
