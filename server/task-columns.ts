import { dbForTenant } from "@/server/db/tenant-db";
import { DomainError } from "@/server/domain-errors";
import "server-only";

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { columnReorderSchema } from "@/schemas/task-mutations";
import { taskBoardColumns, tasks } from "@/db/schema";

import { getAuthorizedTaskContext } from "@/server/auth/task-access";
import { assertModuleAction } from "@/server/auth/module-action";

export type BoardColumnRecord = {
  id: string;
  name: string;
  color: string;
  columnType: string | null;
  description: string | null;
  position: number;
};

export const DEFAULT_COLUMNS: Omit<BoardColumnRecord, "id">[] = [
  { name: "To Do", color: "#3b82f6", columnType: "todo", description: null, position: 0 },
  {
    name: "In Progress",
    color: "#f59e0b",
    columnType: "in_progress",
    description: null,
    position: 1,
  },
  {
    name: "Testing / QA",
    color: "#8b5cf6",
    columnType: "testing_qa",
    description: null,
    position: 2,
  },
  { name: "Completed", color: "#10b981", columnType: "completed", description: null, position: 3 },
];

export async function listBoardColumnsForUser(userId: string): Promise<BoardColumnRecord[] | null> {
  const context = await getAuthorizedTaskContext(userId, "read");
  if (!context) return null;

  const tenantDb = dbForTenant(context.organizationId);
  const rows = await tenantDb
    .select({
      id: taskBoardColumns.id,
      name: taskBoardColumns.name,
      color: taskBoardColumns.color,
      columnType: taskBoardColumns.columnType,
      description: taskBoardColumns.description,
      position: taskBoardColumns.position,
    })
    .from(taskBoardColumns)
    .where(eq(taskBoardColumns.organizationId, context.organizationId))
    .orderBy(asc(taskBoardColumns.position));

  return rows;
}

export async function ensureDefaultColumns(userId: string): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "create");
  if (!context) throw DomainError.forbidden("No active organization found.");
  const organizationId = context.organizationId;
  // Fetch existing column types for this org
  const tenantDb = dbForTenant(context.organizationId);
  const existing = await tenantDb
    .select({ columnType: taskBoardColumns.columnType })
    .from(taskBoardColumns)
    .where(eq(taskBoardColumns.organizationId, organizationId));

  const existingTypes = new Set(existing.map((r) => r.columnType).filter(Boolean));

  const missing = DEFAULT_COLUMNS.filter(
    (col) => col.columnType && !existingTypes.has(col.columnType),
  );

  if (missing.length === 0) return;

  await tenantDb.insert(taskBoardColumns).values(
    missing.map((col) => ({
      id: crypto.randomUUID(),
      organizationId,
      name: col.name,
      color: col.color,
      columnType: col.columnType,
      description: col.description,
      position: col.position,
    })),
  );
}

/**
 * Removes duplicate columns (same columnType), keeping the one with the
 * lowest position. This is an explicit maintenance mutation, not a page-load read.
 */
export async function deduplicateColumns(userId: string): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "delete");
  if (!context) throw DomainError.forbidden("No active organization found.");
  assertModuleAction(context.taskPermissions, "tasks", "edit");
  const organizationId = context.organizationId;
  const tenantDb = dbForTenant(context.organizationId);
  const rows = await tenantDb
    .select({
      id: taskBoardColumns.id,
      columnType: taskBoardColumns.columnType,
      position: taskBoardColumns.position,
    })
    .from(taskBoardColumns)
    .where(eq(taskBoardColumns.organizationId, organizationId))
    .orderBy(asc(taskBoardColumns.position));

  // Group by columnType, keep the first (lowest position) of each typed column
  const seen = new Map<string, string>(); // columnType → keep id
  const toDelete: string[] = [];

  for (const row of rows) {
    if (!row.columnType) continue;
    if (seen.has(row.columnType)) {
      toDelete.push(row.id);
    } else {
      seen.set(row.columnType, row.id);
    }
  }

  if (toDelete.length === 0) return;

  // Reassign tasks from duplicate columns to the kept column
  for (const dupId of toDelete) {
    const keepType = rows.find((r) => r.id === dupId)?.columnType;
    const keepId = keepType ? seen.get(keepType) : undefined;
    if (keepId) {
      await tenantDb
        .update(tasks)
        .set({ columnId: keepId, updatedAt: new Date() })
        .where(and(eq(tasks.columnId, dupId), eq(tasks.organizationId, organizationId)));
    }
  }

  await tenantDb
    .delete(taskBoardColumns)
    .where(
      and(
        inArray(taskBoardColumns.id, toDelete),
        eq(taskBoardColumns.organizationId, organizationId),
      ),
    );
}

export async function createBoardColumnForUser(
  userId: string,
  input: {
    name: string;
    color: string;
    columnType?: string | null;
    description?: string | null;
  },
): Promise<{ columnId: string }> {
  const context = await getAuthorizedTaskContext(userId, "create");
  if (!context) throw DomainError.forbidden("No active organization found.");

  const tenantDb = dbForTenant(context.organizationId);
  const [maxPositionResult] = await tenantDb
    .select({ maxPosition: taskBoardColumns.position })
    .from(taskBoardColumns)
    .where(eq(taskBoardColumns.organizationId, context.organizationId))
    .orderBy(asc(taskBoardColumns.position));

  const existingColumns = await tenantDb
    .select({ position: taskBoardColumns.position })
    .from(taskBoardColumns)
    .where(eq(taskBoardColumns.organizationId, context.organizationId))
    .orderBy(asc(taskBoardColumns.position));

  const nextPosition =
    existingColumns.length > 0 ? Math.max(...existingColumns.map((c) => c.position)) + 1 : 0;

  void maxPositionResult;

  const columnId = crypto.randomUUID();

  await tenantDb.insert(taskBoardColumns).values({
    id: columnId,
    organizationId: context.organizationId,
    name: input.name.trim(),
    color: input.color,
    columnType: input.columnType ?? null,
    description: input.description?.trim() ?? null,
    position: nextPosition,
  });

  return { columnId };
}

export async function updateBoardColumnForUser(
  userId: string,
  columnId: string,
  input: {
    name?: string;
    color?: string;
    columnType?: string | null;
    description?: string | null;
  },
): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "edit");
  if (!context) throw DomainError.forbidden("No active organization found.");

  const tenantDb = dbForTenant(context.organizationId);
  const [existing] = await tenantDb
    .select({ id: taskBoardColumns.id })
    .from(taskBoardColumns)
    .where(
      and(
        eq(taskBoardColumns.id, columnId),
        eq(taskBoardColumns.organizationId, context.organizationId),
      ),
    )
    .limit(1);

  if (!existing) throw DomainError.notFound("Column not found.");

  const updates: Partial<typeof taskBoardColumns.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (input.name !== undefined) updates.name = input.name.trim();
  if (input.color !== undefined) updates.color = input.color;
  if (input.columnType !== undefined) updates.columnType = input.columnType;
  if (input.description !== undefined) updates.description = input.description?.trim() ?? null;

  await tenantDb
    .update(taskBoardColumns)
    .set(updates)
    .where(
      and(
        eq(taskBoardColumns.id, columnId),
        eq(taskBoardColumns.organizationId, context.organizationId),
      ),
    );
}

export async function deleteBoardColumnForUser(userId: string, columnId: string): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "delete");
  if (!context) throw DomainError.forbidden("No active organization found.");

  const tenantDb = dbForTenant(context.organizationId);
  const [existing] = await tenantDb
    .select({ id: taskBoardColumns.id })
    .from(taskBoardColumns)
    .where(
      and(
        eq(taskBoardColumns.id, columnId),
        eq(taskBoardColumns.organizationId, context.organizationId),
      ),
    )
    .limit(1);

  if (!existing) throw DomainError.notFound("Column not found.");

  // Move tasks in this column to null
  await tenantDb
    .update(tasks)
    .set({ columnId: null, updatedAt: new Date() })
    .where(and(eq(tasks.columnId, columnId), eq(tasks.organizationId, context.organizationId)));

  await tenantDb
    .delete(taskBoardColumns)
    .where(
      and(
        eq(taskBoardColumns.id, columnId),
        eq(taskBoardColumns.organizationId, context.organizationId),
      ),
    );
}

export async function reorderBoardColumnsForUser(
  userId: string,
  orderedIds: string[],
): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "edit");
  if (!context) throw DomainError.forbidden("No active organization found.");

  columnReorderSchema.parse({ orderedIds });
  if (orderedIds.length === 0) return;

  // Verify all columns belong to this org
  const tenantDb = dbForTenant(context.organizationId);
  const existing = await tenantDb
    .select({ id: taskBoardColumns.id })
    .from(taskBoardColumns)
    .where(
      and(
        inArray(taskBoardColumns.id, orderedIds),
        eq(taskBoardColumns.organizationId, context.organizationId),
      ),
    );

  const existingIds = new Set(existing.map((c) => c.id));

  if (!existingIds.size) return;
  const cases = orderedIds.map((id, index) => sql`when ${id} then ${index}::integer`);
  await tenantDb
    .update(taskBoardColumns)
    .set({
      position: sql`case ${taskBoardColumns.id} ${sql.join(cases, sql` `)} else ${taskBoardColumns.position} end`,
      updatedAt: new Date(),
    })
    .where(
      and(
        inArray(taskBoardColumns.id, [...existingIds]),
        eq(taskBoardColumns.organizationId, context.organizationId),
      ),
    );
}
