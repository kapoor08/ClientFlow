import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getSupportTicket } from "@/server/support";
import { TicketThread } from "@/components/support";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { HistoryLinks } from "@/components/shared/HistoryLinks";
import { historyOrLatest } from "@/server/history-navigation";
import { parseHistorySearchParams } from "@/schemas/history-pagination";

const STATUS_STYLES: Record<string, string> = {
  open: "bg-info/10 text-info",
  in_progress: "bg-brand-100 text-primary",
  waiting_on_user: "bg-warning/10 text-warning",
  resolved: "bg-success/10 text-success",
  closed: "bg-secondary text-muted-foreground",
};

export default async function PortalTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;

  const session = await getServerSession({ feature: "client-portal" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  if (!ctx || ctx.roleKey !== "client") redirect("/dashboard");

  const query: Record<string, string | string[] | undefined> = await (searchParams ??
    Promise.resolve({}));
  const ticket = await historyOrLatest(`/client-portal/support/${id}`, () =>
    getSupportTicket(id, ctx.organizationId, parseHistorySearchParams(query)),
  );
  if (!ticket) notFound();

  const isClosed = ticket.status === "closed" || ticket.status === "resolved";

  return (
    <div className="max-w-2xl">
      <Link
        href="/client-portal/support"
        className="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1.5 text-sm transition-colors"
      >
        <ArrowLeft size={14} />
        Back to tickets
      </Link>

      <div className="mb-6">
        <div className="flex items-start gap-3">
          <h1 className="font-display text-foreground min-w-0 flex-1 text-xl font-semibold">
            {ticket.subject}
          </h1>
          <StatusBadge status={ticket.status.replace(/_/g, " ")} colorMap={STATUS_STYLES} />
        </div>
        <p className="text-muted-foreground mt-1 text-xs">
          Opened {formatDistanceToNow(new Date(ticket.createdAt), { addSuffix: true })} •{" "}
          {ticket.category.replace(/_/g, " ")} •{" "}
          <span className="capitalize">{ticket.priority}</span> priority
        </p>
      </div>

      {/* Original description */}
      <div className="border-border bg-card shadow-cf-1 mb-4 rounded-xl border p-5">
        <p className="text-muted-foreground mb-1 text-xs font-semibold">Original message</p>
        <p className="text-foreground text-sm whitespace-pre-wrap">{ticket.description}</p>
      </div>

      {/* Thread with SSE */}
      <HistoryLinks
        href={`/client-portal/support/${id}`}
        pageInfo={ticket.messagePageInfo}
        isOlder={!!query.cursor}
        noun="messages"
      />
      <TicketThread
        ticketId={ticket.id}
        initialMessages={ticket.messages}
        streamPosition={ticket.streamPosition}
        isClosed={isClosed}
        historyCursor={typeof query.cursor === "string" ? query.cursor : null}
      />
    </div>
  );
}
