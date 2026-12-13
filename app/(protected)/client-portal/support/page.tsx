import { redirect } from "next/navigation";
import Link from "next/link";
import { Plus } from "lucide-react";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { listSupportTicketsPage, countSupportTickets } from "@/server/support";
import { parseHistorySearchParams } from "@/schemas/history-pagination";
import { historyOrLatest } from "@/server/history-navigation";
import { HistoryLinks } from "@/components/shared/HistoryLinks";
import { TicketList } from "@/components/support";
import { Button } from "@/components/ui/button";

export default async function PortalSupportPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getServerSession({ feature: "client-portal" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  if (!ctx || ctx.roleKey !== "client") redirect("/dashboard");

  const query: Record<string, string | string[] | undefined> = await (searchParams ??
    Promise.resolve({}));
  const [page, total] = await Promise.all([
    historyOrLatest("/client-portal/support", () =>
      listSupportTicketsPage(ctx.organizationId, parseHistorySearchParams(query)),
    ),
    countSupportTickets(ctx.organizationId),
  ]);
  const tickets = page.items;

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="font-display text-foreground text-2xl font-semibold">Support</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {total} ticket{total !== 1 ? "s" : ""} · Newest tickets first
          </p>
        </div>
        <Button asChild className="gap-1.5">
          <Link href="/client-portal/support/new">
            <Plus size={14} />
            New ticket
          </Link>
        </Button>
      </div>

      <TicketList tickets={tickets} />
      <HistoryLinks
        href="/client-portal/support"
        pageInfo={page.pageInfo}
        isOlder={!!query.cursor}
        noun="tickets"
      />
    </div>
  );
}
