import { readModuleForPage } from "@/server/auth/page-access";
import { redirect } from "next/navigation";
import { FileText, ExternalLink } from "lucide-react";
import { EmptyState } from "@/components/shared";
import { getPortalFilesForUser } from "@/server/client-portal";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { formatDate } from "@/utils/date";
import { formatBytes, getSimpleFileIcon } from "@/utils/file";

export default async function ClientPortalFilesPage() {
  const session = await getServerSession({ feature: "client-portal" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  if (!ctx || ctx.roleKey !== "client") redirect("/dashboard");

  const files = await readModuleForPage(() => getPortalFilesForUser(session.user.id));
  if (!files) redirect("/dashboard");

  const grouped = files.reduce<Record<string, typeof files>>((acc, file) => {
    const key = file.projectName ?? "Other";
    if (!acc[key]) acc[key] = [];
    acc[key].push(file);
    return acc;
  }, {});

  return (
    <div>
      <div className="mb-6">
        <h1 className="font-display text-foreground text-2xl font-semibold">Files</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {files.length} file{files.length !== 1 ? "s" : ""} across all projects
        </p>
      </div>

      {files.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No files yet"
          description="Files shared with you will appear here."
        />
      ) : (
        <div className="space-y-6">
          {Object.entries(grouped).map(([projectName, projectFiles]) => (
            <div key={projectName}>
              <h2 className="text-muted-foreground mb-3 text-sm font-semibold tracking-wide uppercase">
                {projectName}
              </h2>
              <div className="rounded-card border-border bg-card shadow-cf-1 overflow-hidden border">
                <div className="divide-border divide-y">
                  {projectFiles.map((file) => {
                    const Icon = getSimpleFileIcon(file.mimeType, file.fileName);
                    return (
                      <div
                        key={file.id}
                        className="hover:bg-secondary/30 flex items-center gap-4 px-5 py-3.5 transition-colors"
                      >
                        <div className="bg-secondary flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
                          <Icon size={16} className="text-muted-foreground" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-foreground truncate text-sm font-medium">
                            {file.fileName}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            {formatBytes(file.sizeBytes)}
                            {file.sizeBytes ? " · " : ""}
                            {formatDate(file.createdAt)}
                          </p>
                        </div>
                        <a
                          href={file.storageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary flex shrink-0 items-center gap-1 text-xs hover:underline"
                        >
                          <ExternalLink size={13} />
                          Open
                        </a>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
