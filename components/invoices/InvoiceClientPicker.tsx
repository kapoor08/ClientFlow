"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { listClients } from "@/core/clients/repository";
import { clientKeys } from "@/core/clients/useCase";
import { HttpError } from "@/core/infrastructure";
import { useDebounce } from "@/hooks/use-debounce";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type InvoiceClientOption = { id: string; name: string };

export function InvoiceClientPicker({
  value,
  onChange,
  enabled,
  disabled = false,
}: {
  value: InvoiceClientOption | null;
  onChange: (client: InvoiceClientOption | null) => void;
  enabled: boolean;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const search = useDebounce(query.trim(), 250);
  const searching = search !== query.trim();
  const params = { q: search, page, pageSize: 20, sort: "name", order: "asc" as const };
  const clients = useQuery({
    queryKey: clientKeys.list(params),
    queryFn: ({ signal }) => listClients(params, { signal }),
    enabled: enabled && !searching,
    retry: false,
  });
  const rows =
    searching || clients.isError
      ? []
      : (clients.data?.clients ?? []).map(({ id, name }) => ({ id, name }));
  const options = value && !rows.some((client) => client.id === value.id) ? [value, ...rows] : rows;
  const busy = searching || clients.isFetching;
  const pagination = clients.data?.pagination;

  return (
    <div className="space-y-2">
      <Label htmlFor="inv-client-search">Search clients</Label>
      <Input
        id="inv-client-search"
        type="search"
        placeholder="Search by name or email"
        value={query}
        disabled={disabled}
        maxLength={200}
        onChange={(event) => {
          setQuery(event.target.value);
          setPage(1);
        }}
      />
      <Label htmlFor="inv-client">Client *</Label>
      <select
        id="inv-client"
        className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
        aria-describedby="inv-client-results"
        aria-required="true"
        value={value?.id ?? ""}
        disabled={disabled || busy}
        onChange={(event) =>
          onChange(options.find((client) => client.id === event.target.value) ?? null)
        }
      >
        <option value="">Select client…</option>
        {options.map((client) => (
          <option key={client.id} value={client.id}>
            {client.name}
          </option>
        ))}
      </select>
      {value && <p className="text-muted-foreground text-xs">Selected client: {value.name}</p>}
      <div
        id="inv-client-results"
        role="status"
        aria-live="polite"
        className="text-muted-foreground text-xs"
      >
        {busy
          ? "Loading clients…"
          : clients.isError
            ? "Client results unavailable."
            : !rows.length
              ? "No clients found. Try another search."
              : `Page ${pagination?.page} of ${pagination?.pageCount} · ${pagination?.total} clients`}
      </div>
      {clients.isError && (
        <div role="alert" className="text-destructive text-sm">
          <p>
            {clients.error instanceof HttpError && clients.error.status === 403
              ? "You do not have permission to view clients."
              : "Could not load clients."}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || busy}
            onClick={() => {
              void clients.refetch();
            }}
          >
            Retry clients
          </Button>
        </div>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || busy || page <= 1}
          onClick={() => setPage((previous) => Math.max(1, previous - 1))}
        >
          Previous clients
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || busy || clients.isError || !pagination?.hasNextPage}
          onClick={() => setPage((previous) => previous + 1)}
        >
          Next clients
        </Button>
      </div>
    </div>
  );
}
