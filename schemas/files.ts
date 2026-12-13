import { z } from "zod";

// Older clients may still include URL/MIME/size; Zod strips those fields.
// Only the intent and display name are accepted from finalization callers.
export const finalizeProjectFileSchema = z.object({
  uploadIntentId: z.uuid(),
  projectId: z.string().min(1).max(256),
  storageKey: z.string().min(1).max(1024),
  fileName: z.string().trim().min(1).max(255),
});
export type FinalizeProjectFileInput = z.infer<typeof finalizeProjectFileSchema>;
