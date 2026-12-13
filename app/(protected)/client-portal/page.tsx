import { readModuleForPage } from "@/server/auth/page-access";
import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getPortalHomeForUser } from "@/server/client-portal";
import { FolderKanban, CheckSquare, FileText, AlertCircle, ArrowRight, Clock } from "lucide-react";
import Link from "next/link";
import { PROJECT_STATUS_LABELS, PROJECT_STATUS_STYLES } from "@/core/projects/entity";

// Portal-specific override: legacy "active" key (canonical uses "in_progress")
const STATUS_STYLES: Record<string, string> = {
  ...PROJECT_STATUS_STYLES,
  active: "bg-info/10 text-info",
};
const STATUS_LABELS: Record<string, string> = { ...PROJECT_STATUS_LABELS, active: "Active" };

export default async function ClientPortalPage() {
  const session = await getServerSession({ feature: "client-portal" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  if (!ctx || ctx.roleKey !== "client") redirect("/dashboard");

  const summary = await readModuleForPage(() => getPortalHomeForUser(session.user.id));
  if (!summary) redirect("/dashboard");

  const stats = [
    {
      visible: summary.visibility.projects,
      label: "Total Projects",
      value: summary.totalProjects,
      icon: FolderKanban,
      href: "/client-portal/projects",
      sub: `${summary.activeProjects} active`,
    },
    {
      visible: summary.visibility.tasks,
      label: "Open Tasks",
      value: summary.openTasks,
      icon: CheckSquare,
      href: "/client-portal/tasks",
      sub: summary.overdueTasks > 0 ? `${summary.overdueTasks} overdue` : "All on track",
      warn: summary.overdueTasks > 0,
    },
    {
      visible: summary.visibility.files,
      label: "Files Shared",
      value: summary.totalFiles,
      icon: FileText,
      href: "/client-portal/files",
      sub: "Across all projects",
    },
  ].filter((stat) => stat.visible);

  return (
    <div>
      {/* Header */}
      <div className="mb-8">
        <h1 className="font-display text-foreground text-2xl font-semibold">
          Welcome{summary.clientName ? `, ${summary.clientName}` : ""}
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Your project overview with {summary.orgName}
        </p>
      </div>

      {/* Stats */}
      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        {stats.map((s) => (
          <Link
            key={s.label}
            href={s.href}
            className="group rounded-card border-border bg-card shadow-cf-1 hover:border-primary/50 border p-5 transition-colors"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-muted-foreground text-sm font-medium">{s.label}</span>
              <s.icon size={18} className="text-muted-foreground" />
            </div>
            <div className="font-display text-foreground text-3xl font-bold">{s.value}</div>
            <div className="mt-1.5 flex items-center justify-between">
              <span
                className={`text-xs ${s.warn ? "text-warning flex items-center gap-1 font-medium" : "text-muted-foreground"}`}
              >
                {s.warn && <AlertCircle size={11} />}
                {s.sub}
              </span>
              <ArrowRight
                size={14}
                className="text-muted-foreground/0 group-hover:text-muted-foreground transition-colors"
              />
            </div>
          </Link>
        ))}
      </div>

      {/* Recent Projects */}
      {summary.recentProjects.length > 0 && (
        <div>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-foreground text-lg font-semibold">Recent Projects</h2>
            <Link
              href="/client-portal/projects"
              className="text-primary flex items-center gap-1 text-sm hover:underline"
            >
              View all <ArrowRight size={13} />
            </Link>
          </div>

          <div className="rounded-card border-border bg-card shadow-cf-1 overflow-hidden border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-border bg-secondary/50 border-b">
                  <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                    Project
                  </th>
                  <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                    Status
                  </th>
                  <th className="text-muted-foreground hidden px-4 py-3 text-left text-xs font-semibold md:table-cell">
                    Due Date
                  </th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {summary.recentProjects.map((p) => (
                  <tr
                    key={p.id}
                    className="border-border hover:bg-secondary/30 border-b transition-colors last:border-0"
                  >
                    <td className="text-foreground px-4 py-3 font-medium">{p.name}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-pill inline-flex items-center px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[p.status] ?? "bg-secondary text-muted-foreground"}`}
                      >
                        {STATUS_LABELS[p.status] ?? p.status}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      {p.dueDate ? (
                        <span className="text-muted-foreground flex items-center gap-1 text-xs">
                          <Clock size={11} />
                          {new Date(p.dueDate).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </span>
                      ) : (
                        <span className="text-muted-foreground text-xs">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/client-portal/projects/${p.id}`}
                        className="text-primary text-xs hover:underline"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
