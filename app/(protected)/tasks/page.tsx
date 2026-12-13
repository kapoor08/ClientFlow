import type { Metadata } from "next";
import { getServerSession } from "@/server/auth/session";
import { listTasksForUser } from "@/server/tasks";
import { listBoardColumnsForUser, ensureDefaultColumns } from "@/server/task-columns";
import { getTaskModuleAccessForUser } from "@/server/auth/task-access";
import { readModuleForPage } from "@/server/auth/page-access";
import TasksPage from ".";
import type { TaskListResponse } from "@/core/tasks/entity";
import type { BoardColumnsResponse } from "@/core/task-columns/entity";

export const metadata: Metadata = {
  title: "Tasks",
};

export default async function Page() {
  const session = await getServerSession({ feature: "tasks" });
  const userId = session!.user.id;

  const access = await readModuleForPage(() => getTaskModuleAccessForUser(userId));
  if (access?.canCreate) await readModuleForPage(() => ensureDefaultColumns(userId));

  const [result, columnsRaw] = await Promise.all([
    readModuleForPage(() => listTasksForUser(userId, { pageSize: 200 })),
    readModuleForPage(() => listBoardColumnsForUser(userId)),
  ]);

  const initialData: TaskListResponse | undefined = result
    ? {
        access: result.access,
        tasks: result.tasks.map((t) => ({
          ...t,
          dueDate: t.dueDate ? t.dueDate.toISOString() : null,
          createdAt: t.createdAt.toISOString(),
          estimateSetAt: t.estimateSetAt ? t.estimateSetAt.toISOString() : null,
          columnId: t.columnId ?? null,
          refNumber: t.refNumber ?? null,
          tags: t.tags ?? [],
        })),
        pagination: result.pagination,
      }
    : undefined;

  const initialColumns: BoardColumnsResponse = {
    columns: columnsRaw ?? [],
  };

  return (
    <TasksPage initialData={initialData} initialColumns={initialColumns} currentUserId={userId} />
  );
}
