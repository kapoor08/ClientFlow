import { PageHeader } from "@/components/ui/page-header";
import { OrganizationsTable } from "@/components/admin/organizations";
import type { AdminOrgRow } from "@/server/admin/organizations";
import type { PaginationMeta } from "@/utils/pagination";
import type { AdminPlanOption } from "@/server/admin/plan-choices";

type Props = {
  data: AdminOrgRow[];
  pagination: PaginationMeta;
  planFilterOptions: AdminPlanOption[];
};

export default function AdminOrganizationsPage({ data, pagination, planFilterOptions }: Props) {
  return (
    <div>
      <PageHeader
        title="Organizations"
        description={`${pagination.total} workspace${pagination.total === 1 ? "" : "s"} on the platform`}
      />
      <OrganizationsTable
        data={data}
        pagination={pagination}
        planFilterOptions={planFilterOptions}
      />
    </div>
  );
}
