import { OrgDetailTabs, ForceLogoutButton } from "@/components/admin/organizations";
import { StatusBadge } from "@/components/shared/StatusBadge";
import type { AdminOrganizationDetail as Detail } from "@/types/admin/organization-detail";

const STATUS_COLORS: Record<string, string> = {
  active: "bg-success/10 text-success",
  suspended: "bg-warning/10 text-warning",
  deleted: "bg-danger/10 text-danger",
};

export default function AdminOrgDetailPage({ detail }: { detail: Detail }) {
  return (
    <div>
      <div className="mb-6 flex flex-col items-start justify-between gap-4 sm:flex-row">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-foreground max-w-full min-w-0 text-2xl font-bold break-words">
              {detail.org.name}
            </h1>
            <StatusBadge status={detail.org.status} colorMap={STATUS_COLORS} />
          </div>
          <p className="text-muted-foreground mt-0.5 font-mono text-xs break-all">
            {detail.org.slug}
          </p>
          {detail.org.suspendedReason && (
            <p className="text-warning mt-2 text-xs">
              Suspended reason: {detail.org.suspendedReason}
            </p>
          )}
        </div>
        <ForceLogoutButton orgId={detail.org.id} orgName={detail.org.name} />
      </div>
      <OrgDetailTabs detail={detail} />
    </div>
  );
}
