import "server-only";
import { cleanupProjectUploads } from "./uploads";
import { cleanupTaskUploads } from "@/server/task-attachments/uploads";
/** Separate leases/receipts, one maintained scheduler; both workers have bounded deadlines. */
export async function cleanupOwnedUploads() {
  const results = await Promise.all([cleanupProjectUploads(), cleanupTaskUploads()]);
  return { examined: results.reduce((total, result) => total + result.examined, 0) };
}
