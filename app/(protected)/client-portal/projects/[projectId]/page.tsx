import { readModuleForPage } from "@/server/auth/page-access";
import { notFound, redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getPortalProjectDetailForUser } from "@/server/client-portal";
import { ChevronLeft, Clock, FileText, CheckSquare, ExternalLink } from "lucide-react";
import Link from "next/link";
import { formatBytes } from "@/utils/file";
import { PROJECT_STATUS_LABELS, PROJECT_STATUS_STYLES } from "@/core/projects/entity";
import { TASK_STATUS_LABELS, STATUS_BADGE as TASK_STATUS_STYLES } from "@/core/tasks/entity";

// Union of project + task statuses (this page renders both), plus legacy "active" alias
const STATUS_STYLES: Record<string, string> = {
  ...PROJECT_STATUS_STYLES,
  ...TASK_STATUS_STYLES,
  active: "bg-info/10 text-info",
};

const STATUS_LABELS: Record<string, string> = {
  ...PROJECT_STATUS_LABELS,
  ...TASK_STATUS_LABELS,
  active: "Active",
};

export default async function ClientPortalProjectDetailPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;

  const session = await getServerSession({ feature: "client-portal" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  if (!ctx || ctx.roleKey !== "client") redirect("/dashboard");

  const detail = await readModuleForPage(() =>
    getPortalProjectDetailForUser(session.user.id, projectId),
  );
  if (!detail) notFound();

  const { project, tasks, files } = detail;
  const openTasks = tasks.filter((t) => !["done", "completed"].includes(t.status));
  const doneTasks = tasks.filter((t) => ["done", "completed"].includes(t.status));

  return (
    <div>
      {/* Back */}
      <Link
        href="/client-portal/projects"
        className="text-muted-foreground hover:text-foreground mb-5 inline-flex items-center gap-1.5 text-sm transition-colors"
      >
        <ChevronLeft size={14} />
        Back to Projects
      </Link>

      {/* Header */}
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-foreground text-2xl font-semibold">{project.name}</h1>
          {project.description && (
            <p className="text-muted-foreground mt-1.5 max-w-2xl text-sm">{project.description}</p>
          )}
        </div>
        <span
          className={`rounded-pill mt-1 inline-flex shrink-0 items-center px-3 py-1 text-sm font-medium ${STATUS_STYLES[project.status] ?? "bg-secondary text-muted-foreground"}`}
        >
          {STATUS_LABELS[project.status] ?? project.status}
        </span>
      </div>

      {/* Meta */}
      <div className="text-muted-foreground mb-8 flex flex-wrap gap-4 text-sm">
        {project.dueDate && (
          <div className="flex items-center gap-1.5">
            <Clock size={14} />
            <span>
              Due{" "}
              {new Date(project.dueDate).toLocaleDateString("en-US", {
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </span>
          </div>
        )}
        {project.clientName && (
          <div className="text-muted-foreground flex items-center gap-1.5">
            <span className="text-foreground font-medium">{project.clientName}</span>
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Tasks */}
        {detail.visibility.tasks && (
          <div className="lg:col-span-3">
            <div className="mb-4 flex items-center gap-2">
              <CheckSquare size={16} className="text-muted-foreground" />
              <h2 className="font-display text-foreground text-base font-semibold">Tasks</h2>
              <span className="text-muted-foreground ml-auto text-xs">
                {openTasks.length} open · {doneTasks.length} done
              </span>
            </div>

            <div className="rounded-card border-border bg-card shadow-cf-1 overflow-hidden border">
              {tasks.length === 0 ? (
                <p className="text-muted-foreground px-5 py-10 text-center text-sm">
                  No tasks yet.
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-border bg-secondary/50 border-b">
                      <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                        Task
                      </th>
                      <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                        Status
                      </th>
                      <th className="text-muted-foreground hidden px-4 py-3 text-left text-xs font-semibold md:table-cell">
                        Due
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {tasks.map((task) => (
                      <tr
                        key={task.id}
                        className="border-border hover:bg-secondary/30 border-b last:border-0"
                      >
                        <td className="text-foreground px-4 py-3 font-medium">{task.title}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-pill inline-flex items-center px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[task.status] ?? "bg-secondary text-muted-foreground"}`}
                          >
                            {STATUS_LABELS[task.status] ?? task.status}
                          </span>
                        </td>
                        <td className="hidden px-4 py-3 md:table-cell">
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
              )}
            </div>
          </div>
        )}

        {/* Files */}
        {detail.visibility.files && (
          <div className="lg:col-span-2">
            <div className="mb-4 flex items-center gap-2">
              <FileText size={16} className="text-muted-foreground" />
              <h2 className="font-display text-foreground text-base font-semibold">Files</h2>
              <span className="text-muted-foreground ml-auto text-xs">{files.length}</span>
            </div>

            <div className="rounded-card border-border bg-card shadow-cf-1 overflow-hidden border">
              {files.length === 0 ? (
                <p className="text-muted-foreground px-5 py-10 text-center text-sm">
                  No files yet.
                </p>
              ) : (
                <div className="divide-border divide-y">
                  {files.map((file) => (
                    <div
                      key={file.id}
                      className="hover:bg-secondary/30 flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-foreground truncate text-sm font-medium">
                          {file.fileName}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {formatBytes(file.sizeBytes)}
                          {file.sizeBytes ? " · " : ""}
                          {new Date(file.createdAt).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                          })}
                        </p>
                      </div>
                      <a
                        href={file.storageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-muted-foreground hover:text-primary shrink-0 transition-colors"
                      >
                        <ExternalLink size={14} />
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
