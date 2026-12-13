import Link from "next/link";
import { readModuleForPage } from "@/server/auth/page-access";
import { Button } from "@/components/ui/button";
import { ListPageLayout } from "@/components/layout/templates/ListPageLayout";
import { getServerSession } from "@/server/auth/session";
import { getDashboardContextForUser } from "@/server/dashboard";
import {
  DashboardStats,
  RevenueTrendChart,
  RecentTasksList,
  RecentProjectsTable,
  RecentActivityList,
} from "@/components/dashboard";

const DashboardPage = async () => {
  const session = await getServerSession({ feature: "dashboard" });
  const data = await readModuleForPage(() => getDashboardContextForUser(session!.user.id));

  if (!data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-muted-foreground">No active organization found.</p>
      </div>
    );
  }

  const firstName = data.userName?.split(" ")[0] ?? "there";

  // Serialize Date objects to ISO strings for client components
  const dashboard = {
    visibility: data.visibility,
    canCreateProject: data.canCreateProject,
    userName: data.userName,
    kpis: data.kpis,
    revenueTrend: data.revenueTrend,
    tasksDueSoon: data.tasksDueSoon.map((t) => ({
      ...t,
      dueDate: t.dueDate instanceof Date ? t.dueDate.toISOString() : t.dueDate,
    })),
    recentProjects: data.recentProjects.map((p) => ({
      ...p,
      dueDate: p.dueDate instanceof Date ? p.dueDate.toISOString() : p.dueDate,
    })),
    recentActivity: data.recentActivity.map((a) => ({
      ...a,
      createdAt: a.createdAt instanceof Date ? a.createdAt.toISOString() : String(a.createdAt),
    })),
  };

  return (
    <ListPageLayout
      title="Dashboard"
      description={`Welcome back, ${firstName}. Here's what's happening.`}
      action={
        data.canCreateProject ? (
          <Button size="sm" asChild>
            <Link href="/projects/new">New Project</Link>
          </Button>
        ) : undefined
      }
    >
      <DashboardStats data={dashboard} />

      <div className="mt-8">
        <RevenueTrendChart data={data.revenueTrend} />
      </div>

      {data.visibility.tasks && <RecentTasksList tasksDueSoon={dashboard.tasksDueSoon} />}

      <div className="mt-8 grid gap-6 lg:grid-cols-5">
        {data.visibility.projects && (
          <RecentProjectsTable recentProjects={dashboard.recentProjects} />
        )}
        <RecentActivityList recentActivity={dashboard.recentActivity} />
      </div>
    </ListPageLayout>
  );
};

export default DashboardPage;
