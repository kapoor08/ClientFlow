import { assertCronAuth, runCron } from "@/server/cron/guard";
import { cleanupOwnedUploads } from "@/server/files/cleanup";
export const maxDuration = 300;
export async function GET(request: Request) {
  const denied = assertCronAuth(request);
  if (denied) return denied;
  return runCron("upload-cleanup", () => cleanupOwnedUploads());
}
export const POST = GET;
