import { inngest } from "@/server/queue/inngest-client";
import { cleanupOwnedUploads } from "@/server/files/cleanup";
export const uploadCleanupFn = inngest.createFunction(
  { id: "project-upload-cleanup", concurrency: { limit: 1 }, retries: 2 },
  { cron: "*/5 * * * *" },
  async ({ step }) => step.run("cleanup-expired-uploads", () => cleanupOwnedUploads()),
);
