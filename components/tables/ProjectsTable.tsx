"use client";
import { bindWorkspaceAction } from "@/core/infrastructure/workspace-fetch";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Building2, Calendar, FolderKanban, ArchiveRestore, Loader2 } from "lucide-react";
import { formatDate } from "@/utils/date";
import { parseAsString, useQueryState } from "nuqs";
import {
  DataTable,
  DateRangeFilter,
  FiltersPopover,
  RowActions,
  type ColumnDef,
} from "@/components/data-table";
import { TipButton, TooltipProvider } from "@/components/data-table/RowActions";
import { toast } from "sonner";
import { useDeleteProject } from "@/core/projects/useCase";
import { loadMoreProjectsAction as unbound_loadMoreProjectsAction } from "@/server/actions/projects";
import { PROJECT_STATUS_OPTIONS, PROJECT_PRIORITY_OPTIONS } from "@/schemas/projects";
import type { PaginationMeta } from "@/utils/pagination";
import type { ProjectListItem } from "@/server/projects";
import type { ProjectStatus, ProjectPriority } from "@/schemas/projects";
const loadMoreProjectsAction = bindWorkspaceAction(unbound_loadMoreProjectsAction);

// ─── Shared helpers ───────────────────────────────────────────────────────────

const statusStyles: Record<ProjectStatus, string> = {
  planning: "bg-neutral-200/70 text-neutral-700",
  in_progress: "bg-primary/10 text-primary",
  on_hold: "bg-warning/10 text-warning",
  completed: "bg-success/10 text-success",
  cancelled: "bg-neutral-200/70 text-neutral-500",
};

const statusIconBg: Record<ProjectStatus, string> = {
  planning: "bg-neutral-100 text-neutral-500",
  in_progress: "bg-primary/10 text-primary",
  on_hold: "bg-warning/10 text-warning",
  completed: "bg-success/10 text-success",
  cancelled: "bg-neutral-100 text-neutral-400",
};

const priorityStyles: Record<ProjectPriority, string> = {
  low: "bg-neutral-200/70 text-neutral-600",
  medium: "bg-info/10 text-info",
  high: "bg-warning/10 text-warning",
  urgent: "bg-danger/10 text-danger",
};

const priorityDot: Record<ProjectPriority, string> = {
  low: "bg-neutral-400",
  medium: "bg-info",
  high: "bg-warning",
  urgent: "bg-danger",
};

function StatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <span
      className={`rounded-pill inline-flex w-fit px-2 py-0.5 text-xs font-medium capitalize ${statusStyles[status]}`}
    >
      {status.replaceAll("_", " ")}
    </span>
  );
}

function PriorityBadge({ priority }: { priority: ProjectPriority | null }) {
  if (!priority) return <span className="text-muted-foreground text-xs">-</span>;
  return (
    <span
      className={`rounded-pill inline-flex w-fit items-center gap-1.5 px-2 py-0.5 text-xs font-medium capitalize ${priorityStyles[priority]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${priorityDot[priority]}`} />
      {priority}
    </span>
  );
}

// ─── Table columns ────────────────────────────────────────────────────────────

function buildColumns(
  canEdit: boolean,
  canDelete: boolean,
  archivedOnly: boolean,
  deletingId: string | null,
  restoringId: string | null,
  onDelete: (projectId: string) => void,
  onRestore: (projectId: string) => void,
): ColumnDef<ProjectListItem>[] {
  return [
    {
      key: "actions",
      header: "Actions",
      cell: (project) =>
        archivedOnly ? (
          canDelete ? (
            <TooltipProvider>
              <div className="flex items-center gap-0.5">
                <TipButton
                  label="Restore project"
                  onClick={() => onRestore(project.id)}
                  disabled={restoringId === project.id}
                  variant="success"
                >
                  {restoringId === project.id ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <ArchiveRestore size={14} />
                  )}
                </TipButton>
              </div>
            </TooltipProvider>
          ) : null
        ) : (
          <RowActions
            viewHref={`/projects/${project.id}`}
            editHref={canEdit ? `/projects/${project.id}/edit` : undefined}
            onDelete={canDelete ? () => onDelete(project.id) : undefined}
            isDeleting={deletingId === project.id}
            deleteLabel={project.name}
          />
        ),
    },
    {
      key: "name",
      header: "Project",
      sortable: true,
      cell: (project) => (
        <Link href={`/projects/${project.id}`} className="flex flex-col">
          <span className="text-foreground hover:text-primary font-medium">{project.name}</span>
          <span className="text-muted-foreground text-xs md:hidden">{project.clientName}</span>
        </Link>
      ),
    },
    {
      key: "clientName",
      header: "Client",
      sortable: false,
      hideOnTablet: true,
      cell: (project) => (
        <Link
          href={`/clients/${project.clientId}`}
          className="text-muted-foreground hover:text-primary text-sm"
          onClick={(e) => e.stopPropagation()}
        >
          {project.clientName}
        </Link>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      cell: (project) => <StatusBadge status={project.status} />,
    },
    {
      key: "priority",
      header: "Priority",
      sortable: true,
      hideOnMobile: true,
      cell: (project) => <PriorityBadge priority={project.priority} />,
    },
    {
      key: "startDate",
      header: "Start Date",
      sortable: false,
      hideOnTablet: true,
      cell: (project) => (
        <span className="text-muted-foreground text-xs">{formatDate(project.startDate)}</span>
      ),
    },
    {
      key: "dueDate",
      header: "Due Date",
      sortable: true,
      hideOnTablet: true,
      cell: (project) => (
        <span className="text-muted-foreground text-xs">{formatDate(project.dueDate)}</span>
      ),
    },
    {
      key: "updatedAt",
      header: "Updated",
      sortable: true,
      hideOnTablet: true,
      cell: (project) => (
        <span className="text-muted-foreground text-xs">{formatDate(project.updatedAt)}</span>
      ),
    },
  ];
}

// ─── Grid card ────────────────────────────────────────────────────────────────

function ProjectGridCard({ project }: { project: ProjectListItem }) {
  const isOverdue =
    project.dueDate &&
    project.status !== "completed" &&
    project.status !== "cancelled" &&
    new Date(project.dueDate) < new Date();

  return (
    <Link
      href={`/projects/${project.id}`}
      className="group rounded-card border-border bg-card shadow-cf-1 hover:border-primary/30 hover:shadow-cf-2 flex flex-col border transition-all"
    >
      {/* Header */}
      <div className="flex items-start gap-3 p-5 pb-4">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${statusIconBg[project.status]}`}
        >
          <FolderKanban size={15} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-foreground group-hover:text-primary truncate leading-tight font-semibold transition-colors">
            {project.name}
          </h3>
          <Link
            href={`/clients/${project.clientId}`}
            className="text-muted-foreground hover:text-primary mt-1 flex items-center gap-1 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <Building2 size={10} className="shrink-0" />
            <span className="truncate">{project.clientName}</span>
          </Link>
        </div>
        <StatusBadge status={project.status} />
      </div>

      {/* Meta: priority + start date + due date */}
      <div className="divide-border/60 border-border/60 mt-auto grid grid-cols-3 divide-x border-t">
        <div className="flex flex-col gap-1.5 px-4 py-3">
          <span className="text-muted-foreground/60 text-[10px] font-medium tracking-wide uppercase">
            Priority
          </span>
          <PriorityBadge priority={project.priority} />
        </div>
        <div className="flex flex-col gap-1.5 px-4 py-3">
          <span className="text-muted-foreground/60 text-[10px] font-medium tracking-wide uppercase">
            Start
          </span>
          <div className="text-muted-foreground flex items-center gap-1 text-xs font-medium">
            <Calendar size={11} className="shrink-0" />
            <span>{project.startDate ? formatDate(project.startDate) : "-"}</span>
          </div>
        </div>
        <div className="flex flex-col gap-1.5 px-4 py-3">
          <span className="text-muted-foreground/60 text-[10px] font-medium tracking-wide uppercase">
            Due
          </span>
          <div
            className={`flex items-center gap-1 text-xs font-medium ${
              isOverdue
                ? "text-danger"
                : project.dueDate
                  ? "text-foreground"
                  : "text-muted-foreground"
            }`}
          >
            <Calendar size={11} className="shrink-0" />
            <span>{project.dueDate ? formatDate(project.dueDate) : "-"}</span>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="rounded-b-card border-border/60 bg-muted/20 border-t px-5 py-2.5">
        <span className="text-muted-foreground text-[10px]">
          Updated {formatDate(project.updatedAt)}
        </span>
      </div>
    </Link>
  );
}

// ─── Export ───────────────────────────────────────────────────────────────────

type ProjectsTableProps = {
  projects: ProjectListItem[];
  pagination: PaginationMeta;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  archivedOnly?: boolean;
};

export function ProjectsTable({
  projects,
  pagination,
  canCreate,
  canEdit,
  canDelete,
  archivedOnly = false,
}: ProjectsTableProps) {
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const deleteProject = useDeleteProject();
  const searchParams = useSearchParams();
  const router = useRouter();

  const [, startTransition] = useTransition();
  const [status, setStatus] = useQueryState(
    "status",
    parseAsString
      .withDefault("")
      .withOptions({ shallow: false, startTransition, clearOnDefault: true }),
  );
  const [priority, setPriority] = useQueryState(
    "priority",
    parseAsString
      .withDefault("")
      .withOptions({ shallow: false, startTransition, clearOnDefault: true }),
  );

  const loadMore = useCallback(
    async (page: number, pageSize: number) => {
      return loadMoreProjectsAction({
        page,
        pageSize,
        q: searchParams.get("q") ?? "",
        sort: searchParams.get("sort") ?? "",
        order: searchParams.get("order") ?? "desc",
        status: searchParams.get("status") ?? "",
        priority: searchParams.get("priority") ?? "",
        dateFrom: searchParams.get("dateFrom") ?? "",
        dateTo: searchParams.get("dateTo") ?? "",
      });
    },
    [searchParams],
  );

  const handleDelete = async (projectId: string) => {
    setDeletingId(projectId);
    try {
      await deleteProject.mutateAsync({ projectId });
      toast.success("Project archived.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to archive project.");
    } finally {
      setDeletingId(null);
    }
  };

  const handleRestore = async (projectId: string) => {
    setRestoringId(projectId);
    try {
      const res = await workspaceFetch(`/api/projects/${projectId}/restore`, { method: "POST" });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error((json as { error?: string }).error ?? "Restore failed.");
      }
      toast.success("Project restored.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restore project.");
    } finally {
      setRestoringId(null);
    }
  };

  const columns = buildColumns(
    canEdit,
    canDelete,
    archivedOnly,
    deletingId,
    restoringId,
    handleDelete,
    handleRestore,
  );

  const searchExtra = (
    <>
      <DateRangeFilter />
      <FiltersPopover
        filters={[
          {
            key: "status",
            label: "Status",
            options: PROJECT_STATUS_OPTIONS.map((o) => ({
              value: o.value,
              label: o.label,
            })),
            value: status,
            onChange: (val) => setStatus(val || null),
          },
          {
            key: "priority",
            label: "Priority",
            options: PROJECT_PRIORITY_OPTIONS.map((o) => ({
              value: o.value,
              label: o.label,
            })),
            value: priority,
            onChange: (val) => setPriority(val || null),
          },
        ]}
      />
    </>
  );

  return (
    <DataTable
      data={projects}
      columns={columns}
      getRowKey={(p) => p.id}
      searchPlaceholder="Search projects…"
      searchExtra={searchExtra}
      pagination={pagination}
      gridCard={(project) => <ProjectGridCard project={project} />}
      gridCols={3}
      infiniteScroll
      loadMore={loadMore}
      emptyTitle="No projects found."
      emptyDescription="Try a different search term or create your first project."
      emptyAction={
        canCreate ? (
          <Link
            href="/projects/new"
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium"
          >
            Create Project
          </Link>
        ) : undefined
      }
    />
  );
}
