"use client";

import Form from "next/form";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@/components/data-table";
import type { AdminOrganizationDetail } from "@/types/admin/organization-detail";
import {
  CollectionNavigation,
  collectionHref,
} from "@/components/admin/shared/CollectionNavigation";

export function OrgCollectionTable<T extends { id: string }>({
  data,
  columns,
  collection,
  label,
}: {
  data: T[];
  columns: ColumnDef<T>[];
  collection: NonNullable<AdminOrganizationDetail["collection"]>;
  label: string;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const params = new URLSearchParams(search.toString());
  const { key, query, pagination } = collection;
  const replaced = [`${key}Q`, `${key}Status`, `${key}Role`, `${key}Page`, `${key}PageSize`];
  const sizes = Array.from(new Set([10, 20, 50, 100, query.pageSize])).sort((a, b) => a - b);
  return (
    <div>
      <Form
        key={`${key}-${JSON.stringify(query)}`}
        action={pathname}
        scroll={false}
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        {Array.from(params.entries())
          .filter(([name]) => !replaced.includes(name))
          .map(([name, value], index) => (
            <input key={`${name}-${index}`} type="hidden" name={name} value={value} />
          ))}
        {!params.has("tab") && <input type="hidden" name="tab" value={key} />}
        <label className="flex flex-col gap-1 text-xs">
          Search {label.toLowerCase()}
          <input
            className="border-border rounded border bg-transparent px-2 py-2 text-sm"
            name={`${key}Q`}
            defaultValue={query.q}
            maxLength={200}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Status (exact)
          <input
            className="border-border w-32 rounded border bg-transparent px-2 py-2 text-sm"
            name={`${key}Status`}
            defaultValue={query.status}
            maxLength={64}
            placeholder="Any status"
          />
        </label>
        {key === "members" && (
          <label className="flex flex-col gap-1 text-xs">
            Role key (exact)
            <input
              className="border-border w-32 rounded border bg-transparent px-2 py-2 text-sm"
              name={`${key}Role`}
              defaultValue={query.role}
              maxLength={100}
              placeholder="Any role"
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-xs">
          Rows per page
          <select
            className="border-border rounded border bg-transparent px-2 py-2 text-sm"
            name={`${key}PageSize`}
            defaultValue={query.pageSize}
          >
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <button className="border-border rounded border px-3 py-2 text-sm" type="submit">
          Apply filters
        </button>
        <Link
          className="py-2 text-sm underline"
          prefetch={false}
          href={collectionHref(
            pathname,
            params,
            Object.fromEntries(replaced.map((name) => [name, null])),
          )}
        >
          Clear filters
        </Link>
      </Form>
      <div className="border-border overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <caption className="sr-only">{label}</caption>
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  className="border-border border-b px-4 py-3 text-left"
                  aria-sort={
                    column.sortable
                      ? query.sort === column.key
                        ? query.order === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                      : undefined
                  }
                >
                  {column.sortable ? (
                    <Link
                      prefetch={false}
                      href={collectionHref(pathname, params, {
                        [`${key}Sort`]: column.key,
                        [`${key}Order`]:
                          query.sort === column.key && query.order === "asc" ? "desc" : "asc",
                        [`${key}Page`]: null,
                      })}
                    >
                      {column.header}
                    </Link>
                  ) : (
                    column.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={row.id}>
                {columns.map((column) => (
                  <td key={column.key} className="border-border border-b px-4 py-3">
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!data.length && <p className="p-4 text-sm">No {label.toLowerCase()} match this view.</p>}
      </div>
      <CollectionNavigation prefix={key} pagination={pagination} label={label} />
    </div>
  );
}
