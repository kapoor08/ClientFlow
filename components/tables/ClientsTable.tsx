"use client";
import { bindWorkspaceAction } from "@/core/infrastructure/workspace-fetch";

import { useCallback, useState, useTransition } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FolderKanban, Mail, Phone, User } from "lucide-react";
import { formatDate } from "@/utils/date";
import { parseAsString, useQueryState } from "nuqs";
import {
  DataTable,
  DateRangeFilter,
  FiltersPopover,
  RowActions,
  type ColumnDef,
} from "@/components/data-table";
import { toast } from "sonner";
import { getUserInitials } from "@/core/auth";
import { useDeleteClient } from "@/core/clients/useCase";
import { CLIENT_STATUS_OPTIONS } from "@/schemas/clients";
import { loadMoreClientsAction as unbound_loadMoreClientsAction } from "@/server/actions/clients";
import type { PaginationMeta } from "@/utils/pagination";
import type { ClientListItemDto as ClientListItem } from "@/shared/contracts/clients";
const loadMoreClientsAction = bindWorkspaceAction(unbound_loadMoreClientsAction);

// ─── Shared helpers ───────────────────────────────────────────────────────────

const statusBadge: Record<ClientListItem["status"], string> = {
  active: "bg-success/10 text-success",
  inactive: "bg-neutral-300/50 text-neutral-700",
  archived: "bg-neutral-300/50 text-neutral-500",
};

function ClientAvatar({
  name,
  email,
  size = "sm",
}: {
  name: string;
  email: string | null;
  size?: "sm" | "md";
}) {
  return (
    <div
      className={`bg-brand-100 text-primary flex shrink-0 items-center justify-center rounded-full font-semibold ${
        size === "md" ? "h-10 w-10 text-sm" : "h-8 w-8 text-xs"
      }`}
    >
      {getUserInitials(name, email)}
    </div>
  );
}

// ─── Table columns ────────────────────────────────────────────────────────────

function buildColumns(
  canEdit: boolean,
  canDelete: boolean,
  deletingId: string | null,
  onDelete: (clientId: string) => void,
): ColumnDef<ClientListItem>[] {
  return [
    {
      key: "actions",
      header: "Actions",
      cell: (client) => (
        <RowActions
          viewHref={`/clients/${client.id}`}
          editHref={canEdit ? `/clients/${client.id}/edit` : undefined}
          onDelete={canDelete ? () => onDelete(client.id) : undefined}
          isDeleting={deletingId === client.id}
          deleteLabel={client.name}
        />
      ),
    },
    {
      key: "name",
      header: "Client",
      sortable: true,
      cell: (client) => (
        <Link href={`/clients/${client.id}`} className="flex items-center gap-3">
          <ClientAvatar name={client.name} email={client.contactEmail} />
          <div>
            <span className="text-foreground hover:text-primary font-medium">{client.name}</span>
            <span className="text-muted-foreground block text-xs md:hidden">
              {client.company || "No company"}
            </span>
          </div>
        </Link>
      ),
    },
    {
      key: "company",
      header: "Company",
      sortable: true,
      hideOnTablet: true,
      cell: (client) => <span className="text-muted-foreground">{client.company || "-"}</span>,
    },
    {
      key: "contact",
      header: "Contact",
      hideOnMobile: true,
      cell: (client) => (
        <div>
          <p className="text-sm">{client.contactName || "No primary contact"}</p>
          <p className="text-muted-foreground text-xs">
            {client.contactEmail || client.contactPhone || "-"}
          </p>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      cell: (client) => (
        <span
          className={`rounded-pill inline-flex px-2 py-0.5 text-xs font-medium capitalize ${statusBadge[client.status]}`}
        >
          {client.status}
        </span>
      ),
    },
    {
      key: "projectCount",
      header: "Projects",
      hideOnMobile: true,
      cell: (client) => (
        <div className="text-muted-foreground flex items-center gap-1.5">
          <FolderKanban size={13} />
          <span>{client.projectCount ?? "—"}</span>
        </div>
      ),
    },
    {
      key: "updatedAt",
      header: "Updated",
      sortable: true,
      hideOnTablet: true,
      cell: (client) => (
        <span className="text-muted-foreground text-xs">{formatDate(client.updatedAt)}</span>
      ),
    },
  ];
}

// ─── Grid card ────────────────────────────────────────────────────────────────

function ContactRow({
  icon: Icon,
  value,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  value: string | null | undefined;
}) {
  if (!value) return null;
  return (
    <div className="flex items-center gap-2.5">
      <div className="bg-secondary flex h-6 w-6 shrink-0 items-center justify-center rounded-md">
        <Icon size={11} className="text-muted-foreground" />
      </div>
      <span className="text-muted-foreground truncate text-xs">{value}</span>
    </div>
  );
}

function ClientGridCard({ client }: { client: ClientListItem }) {
  const hasContact = client.contactName || client.contactEmail || client.contactPhone;

  return (
    <Link
      href={`/clients/${client.id}`}
      className="group rounded-card border-border bg-card shadow-cf-1 hover:border-primary/30 hover:shadow-cf-2 flex flex-col border transition-all"
    >
      {/* Header */}
      <div className="flex items-start gap-3 p-5 pb-4">
        <ClientAvatar name={client.name} email={client.contactEmail} size="md" />
        <div className="min-w-0 flex-1">
          <h3 className="text-foreground group-hover:text-primary truncate font-semibold transition-colors">
            {client.name}
          </h3>
          <p className="text-muted-foreground truncate text-xs">{client.company || "No company"}</p>
        </div>
        <span
          className={`rounded-pill shrink-0 px-2 py-0.5 text-xs font-medium capitalize ${statusBadge[client.status]}`}
        >
          {client.status}
        </span>
      </div>

      {/* Contact details */}
      {hasContact && (
        <div className="border-border/60 flex flex-col gap-2 border-t px-5 py-3.5">
          <ContactRow icon={User} value={client.contactName} />
          <ContactRow icon={Mail} value={client.contactEmail} />
          <ContactRow icon={Phone} value={client.contactPhone} />
        </div>
      )}

      {/* Footer */}
      <div
        className={`flex items-center justify-between px-5 py-3 ${hasContact ? "border-border/60 border-t" : "border-border/60 mt-auto border-t"}`}
      >
        <div className="text-muted-foreground flex items-center gap-1.5">
          <FolderKanban size={12} />
          <span className="text-xs">
            {client.projectCount === null
              ? "Projects hidden"
              : `${client.projectCount} ${client.projectCount === 1 ? "project" : "projects"}`}
          </span>
        </div>
        <span className="text-muted-foreground text-[10px]">
          Updated {formatDate(client.updatedAt)}
        </span>
      </div>
    </Link>
  );
}

// ─── Export ───────────────────────────────────────────────────────────────────

type ClientsTableProps = {
  clients: ClientListItem[];
  pagination: PaginationMeta;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

export function ClientsTable({
  clients,
  pagination,
  canCreate,
  canEdit,
  canDelete,
}: ClientsTableProps) {
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deleteClient = useDeleteClient();
  const searchParams = useSearchParams();

  const [, startTransition] = useTransition();
  const [status, setStatus] = useQueryState(
    "status",
    parseAsString
      .withDefault("")
      .withOptions({ shallow: false, startTransition, clearOnDefault: true }),
  );

  const handleDelete = async (clientId: string) => {
    setDeletingId(clientId);
    try {
      await deleteClient.mutateAsync({ clientId });
      toast.success("Client deleted.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete client.");
    } finally {
      setDeletingId(null);
    }
  };

  const loadMore = useCallback(
    async (page: number, pageSize: number) => {
      return loadMoreClientsAction({
        page,
        pageSize,
        q: searchParams.get("q") ?? "",
        sort: searchParams.get("sort") ?? "",
        order: searchParams.get("order") ?? "desc",
        status: searchParams.get("status") ?? "",
        dateFrom: searchParams.get("dateFrom") ?? "",
        dateTo: searchParams.get("dateTo") ?? "",
      });
    },
    [searchParams],
  );

  const columns = buildColumns(canEdit, canDelete, deletingId, handleDelete);

  const searchExtra = (
    <>
      <DateRangeFilter />
      <FiltersPopover
        filters={[
          {
            key: "status",
            label: "Status",
            options: CLIENT_STATUS_OPTIONS.map((o) => ({
              value: o.value,
              label: o.label,
            })),
            value: status,
            onChange: (val) => setStatus(val || null),
          },
        ]}
      />
    </>
  );

  return (
    <DataTable
      data={clients}
      columns={columns}
      getRowKey={(c) => c.id}
      searchPlaceholder="Search clients…"
      searchExtra={searchExtra}
      pagination={pagination}
      gridCard={(client) => <ClientGridCard client={client} />}
      gridCols={3}
      infiniteScroll
      loadMore={loadMore}
      emptyTitle="No clients found."
      emptyDescription="Try a different search term or create your first client."
      emptyAction={
        canCreate ? (
          <Link
            href="/clients/new"
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium"
          >
            Create Client
          </Link>
        ) : undefined
      }
    />
  );
}
