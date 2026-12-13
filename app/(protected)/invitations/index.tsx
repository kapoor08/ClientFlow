import { paginationForPage } from "@/schemas/pagination";
import { ListPageLayout } from "@/components/layout/templates/ListPageLayout";
import { InvitationsTable } from "@/components/tables/InvitationsTable";
import { SendInviteModal } from "@/components/invitations";
import { listInvitationsForOrg } from "@/server/invitations";
import { getServerSession } from "@/server/auth/session";
import { invitationsSearchParamsCache } from "@/core/invitations/searchParams";
import { redirect } from "next/navigation";

type InvitationsPageProps = {
  searchParams: Promise<Record<string, string | string[]>>;
};

const InvitationsPage = async ({ searchParams }: InvitationsPageProps) => {
  const session = await getServerSession({ feature: "teams" });
  const {
    q,
    status,
    sort,
    order,
    dateFrom,
    dateTo,
    page: requestedPage,
    pageSize: requestedPageSize,
  } = invitationsSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const result = await listInvitationsForOrg(session!.user.id, {
    query: q,
    status: status || undefined,
    sort: sort || undefined,
    order: sort ? (order === "asc" ? "asc" : "desc") : "desc",
    dateFrom: dateFrom ? new Date(dateFrom) : undefined,
    dateTo: dateTo ? new Date(dateTo) : undefined,
    page,
    pageSize,
  });

  if (!result.access) redirect("/unauthorized");

  // Serialize Dates to ISO strings for client component
  const initialInvitations = result.invitations.map((inv) => ({
    ...inv,
    expiresAt: inv.expiresAt instanceof Date ? inv.expiresAt.toISOString() : inv.expiresAt,
    acceptedAt: inv.acceptedAt instanceof Date ? inv.acceptedAt.toISOString() : inv.acceptedAt,
    revokedAt: inv.revokedAt instanceof Date ? inv.revokedAt.toISOString() : inv.revokedAt,
    createdAt: inv.createdAt instanceof Date ? inv.createdAt.toISOString() : inv.createdAt,
  }));

  return (
    <ListPageLayout
      title="Invitations"
      description={`Manage team invitations for ${result.access.organizationName}`}
      action={result.access.canWrite ? <SendInviteModal /> : undefined}
    >
      <InvitationsTable initialInvitations={initialInvitations} pagination={result.pagination} />
    </ListPageLayout>
  );
};

export default InvitationsPage;
