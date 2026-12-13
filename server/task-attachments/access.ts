import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { tasks } from "@/db/schema";

import { getAuthorizedTaskContext, taskProjectScope } from "@/server/auth/task-access";
import type { ModuleAction } from "@/server/auth/module-action";

export async function verifyTaskAttachmentAccess(
  userId: string,
  taskId: string,
  action: ModuleAction,
) {
  const context = await getAuthorizedTaskContext(userId, action);
  if (!context) return null;
  const tenantDb = dbForTenant(context.organizationId);
  const [task] = await tenantDb
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.id, taskId),
        eq(tasks.organizationId, context.organizationId),
        taskProjectScope(context.organizationId),
        isNull(tasks.deletedAt),
      ),
    )
    .limit(1);
  return task ? { organizationId: context.organizationId } : null;
}
