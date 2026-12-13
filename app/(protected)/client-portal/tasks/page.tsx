import { readModuleForPage } from "@/server/auth/page-access";
import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getPortalTasksForUser } from "@/server/client-portal";
import { CheckSquare, Clock } from "lucide-react";
import {
  TASK_STATUS_LABELS,
  STATUS_BADGE,
  PRIORITY_BADGE as PRIORITY_STYLES,
} from "@/core/tasks/entity";
import { EmptyState } from "@/components/shared";

// Portal-specific override: legacy "completed" key (canonical uses "done")
const STATUS_STYLES: Record<string, string> = { ...STATUS_BADGE, completed: STATUS_BADGE.done };
const STATUS_LABELS: Record<string, string> = { ...TASK_STATUS_LABELS, completed: "Done" };

export default async function ClientPortalTasksPage() {
  const session = await getServerSession({ feature: "client-portal" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  if (!ctx || ctx.roleKey !== "client") redirect("/dashboard");

  const tasks = await readModuleForPage(() => getPortalTasksForUser(session.user.id));
  if (!tasks) redirect("/dashboard");

  const openTasks = tasks.filter((t) => !["done", "completed"].includes(t.status));
  const doneTasks = tasks.filter((t) => ["done", "completed"].includes(t.status));

  return (
    <div>
      <div className="mb-6">
        <h1 className="font-display text-foreground text-2xl font-semibold">Tasks</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {openTasks.length} open · {doneTasks.length} completed
        </p>
      </div>

      {tasks.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="No tasks yet"
          description="Tasks across your projects will appear here."
        />
      ) : (
        <div className="rounded-card border-border bg-card shadow-cf-1 overflow-hidden border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-border bg-secondary/50 border-b">
                <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                  Task
                </th>
                <th className="text-muted-foreground hidden px-4 py-3 text-left text-xs font-semibold sm:table-cell">
                  Project
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                  Status
                </th>
                <th className="text-muted-foreground hidden px-4 py-3 text-left text-xs font-semibold md:table-cell">
                  Priority
                </th>
                <th className="text-muted-foreground hidden px-4 py-3 text-left text-xs font-semibold lg:table-cell">
                  Due
                </th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr
                  key={task.id}
                  className="border-border hover:bg-secondary/30 border-b transition-colors last:border-0"
                >
                  <td className="text-foreground px-4 py-3 font-medium">{task.title}</td>
                  <td className="text-muted-foreground hidden px-4 py-3 sm:table-cell">
                    {task.projectName ?? "-"}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-pill inline-flex items-center px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[task.status] ?? "bg-secondary text-muted-foreground"}`}
                    >
                      {STATUS_LABELS[task.status] ?? task.status}
                    </span>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    {task.priority ? (
                      <span
                        className={`rounded-pill inline-flex items-center px-2 py-0.5 text-xs font-medium capitalize ${PRIORITY_STYLES[task.priority] ?? ""}`}
                      >
                        {task.priority}
                      </span>
                    ) : (
                      <span className="text-muted-foreground text-xs">-</span>
                    )}
                  </td>
                  <td className="hidden px-4 py-3 lg:table-cell">
                    {task.dueDate ? (
                      <span className="text-muted-foreground flex items-center gap-1 text-xs">
                        <Clock size={11} />
                        {new Date(task.dueDate).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                        })}
                      </span>
                    ) : (
                      <span className="text-muted-foreground text-xs">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
