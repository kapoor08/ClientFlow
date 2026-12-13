import { paginationForPage } from "@/schemas/pagination";
import { omitDeniedModuleRead } from "@/server/auth/module-action";
import { ListPageLayout } from "@/components/layout/templates/ListPageLayout";
import { FilesTable } from "@/components/tables/FilesTable";
import { getServerSession } from "@/server/auth/session";
import { listAllFilesForUser } from "@/server/files";
import { listProjectsForUser } from "@/server/projects";
import { filesSearchParamsCache } from "@/core/files/searchParams";

type FilesPageProps = {
  searchParams: Promise<Record<string, string | string[]>>;
};

export default async function FilesPage({ searchParams }: FilesPageProps) {
  const session = await getServerSession({ feature: "files" });
  const {
    q,
    page: requestedPage,
    pageSize: requestedPageSize,
    sort,
    order,
    dateFrom,
    dateTo,
    projectId,
  } = filesSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const [{ access, files, pagination }, { projects }] = await Promise.all([
    listAllFilesForUser(session!.user.id, {
      query: q,
      page,
      pageSize,
      sort,
      order: sort ? (order === "asc" ? "asc" : "desc") : "desc",
      dateFrom: dateFrom ? new Date(dateFrom) : undefined,
      dateTo: dateTo ? new Date(dateTo) : undefined,
      projectId: projectId || undefined,
    }),
    omitDeniedModuleRead(() => listProjectsForUser(session!.user.id, { pageSize: 200 }), {
      projects: [],
    }),
  ]);

  if (!access) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-muted-foreground">No active organization found.</p>
      </div>
    );
  }

  // Serialize Dates to ISO strings for client component
  const initialFiles = files.map((f) => ({
    ...f,
    createdAt: f.createdAt instanceof Date ? f.createdAt.toISOString() : f.createdAt,
  }));

  return (
    <ListPageLayout
      title="Files"
      description={`${pagination.total} file${pagination.total === 1 ? "" : "s"} across all projects`}
    >
      <FilesTable
        initialFiles={initialFiles}
        pagination={pagination}
        canDelete={access.canDelete}
        projects={projects.map((p) => ({ id: p.id, name: p.name }))}
      />
    </ListPageLayout>
  );
}
