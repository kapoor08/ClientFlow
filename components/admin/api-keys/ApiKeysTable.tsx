"use client";

import { RelativeTime, useAdminNow } from "@/components/admin/shared/RelativeTime";

import { useTransition } from "react";
import { parseAsString, useQueryStates } from "nuqs";
import { DataTable, FiltersPopover, type ColumnDef } from "@/components/data-table";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { ApiKeyActions } from "./ApiKeyActions";
import { ADMIN_API_KEY_STATUS_COLORS } from "@/constants/admin/colors";
import type { AdminApiKeyRow } from "@/server/admin/api-keys";
import type { PaginationMeta } from "@/utils/pagination";

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "revoked", label: "Revoked" },
  { value: "expired", label: "Expired" },
];

function getKeyStatus(row: AdminApiKeyRow, now: number | null): string {
  if (row.revokedAt) return "revoked";
  if (row.expiresAt && now === null) return "checking";
  if (row.expiresAt && now !== null && new Date(row.expiresAt).getTime() <= now) return "expired";
  return "active";
}

const columns = (now: number | null): ColumnDef<AdminApiKeyRow>[] => [
  {
    key: "actions",
    header: "Actions",
    headerClassName: "w-12",
    cell: (k) => (
      <div className="flex items-center">
        <ApiKeyActions
          keyId={k.id}
          keyName={k.name}
          keyPrefix={k.keyPrefix}
          orgName={k.orgName}
          isActive={getKeyStatus(k, now) === "active"}
        />
      </div>
    ),
  },
  {
    key: "name",
    header: "Key",
    cell: (k) => (
      <>
        <p className="text-foreground text-sm font-medium">{k.name}</p>
        <p className="text-muted-foreground font-mono text-[10px]">{k.keyPrefix}…</p>
      </>
    ),
  },
  {
    key: "orgName",
    header: "Organization",
    hideOnMobile: true,
    cell: (k) => <span className="text-muted-foreground text-sm">{k.orgName}</span>,
  },
  {
    key: "status",
    header: "Status",
    cell: (k) => (
      <StatusBadge status={getKeyStatus(k, now)} colorMap={ADMIN_API_KEY_STATUS_COLORS} />
    ),
  },
  {
    key: "creatorName",
    header: "Created By",
    hideOnTablet: true,
    cell: (k) => <span className="text-muted-foreground text-xs">{k.creatorName ?? "-"}</span>,
  },
  {
    key: "lastUsedAt",
    header: "Last Used",
    hideOnMobile: true,
    cell: (k) => (
      <span className="text-muted-foreground text-xs whitespace-nowrap">
        {k.lastUsedAt ? <RelativeTime value={k.lastUsedAt} /> : "Never"}
      </span>
    ),
  },
  {
    key: "createdAt",
    header: "Created",
    hideOnTablet: true,
    cell: (k) => (
      <span className="text-muted-foreground text-xs whitespace-nowrap">
        {<RelativeTime value={k.createdAt} />}
      </span>
    ),
  },
];

type Props = {
  data: AdminApiKeyRow[];
  pagination: PaginationMeta;
};

export function ApiKeysTable({ data, pagination }: Props) {
  const now = useAdminNow();
  const [, startTransition] = useTransition();

  const [{ status }, setFilters] = useQueryStates(
    {
      status: parseAsString.withDefault(""),
      page: parseAsString.withDefault(""),
    },
    { shallow: false, startTransition, clearOnDefault: true },
  );

  return (
    <DataTable
      data={data}
      columns={columns(now)}
      getRowKey={(row) => row.id}
      searchPlaceholder="Search by key name or organization…"
      searchExtra={
        <FiltersPopover
          filters={[
            {
              key: "status",
              label: "Status",
              options: STATUS_OPTIONS,
              value: status,
              onChange: (v) => setFilters({ status: v || null, page: null }),
            },
          ]}
        />
      }
      pagination={pagination}
      emptyTitle="No API keys found."
      emptyDescription="Try adjusting your search or filters."
    />
  );
}
