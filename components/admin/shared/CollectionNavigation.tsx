"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { PaginationMeta } from "@/utils/pagination";

export function collectionHref(
  pathname: string,
  current: URLSearchParams,
  changes: Record<string, string | null>,
) {
  const params = new URLSearchParams(current);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  return `${pathname}${params.size ? `?${params}` : ""}`;
}

export function CollectionNavigation({
  prefix,
  pagination,
  label,
}: {
  prefix: string;
  pagination: PaginationMeta;
  label: string;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const href = (page: number) =>
    collectionHref(pathname, new URLSearchParams(params.toString()), {
      [`${prefix}Page`]: String(page),
    });
  return (
    <nav
      aria-label={`${label} pagination`}
      className="mt-3 flex flex-wrap items-center gap-4 text-sm"
    >
      <span role="status">
        Page {pagination.page} of {pagination.pageCount} · {pagination.total} results
      </span>
      {pagination.page > 1 && (
        <Link prefetch={false} href={href(1)} className="underline">
          First
        </Link>
      )}
      {pagination.hasPreviousPage && (
        <Link prefetch={false} href={href(pagination.page - 1)} className="underline">
          Previous
        </Link>
      )}
      {pagination.hasNextPage && (
        <Link prefetch={false} href={href(pagination.page + 1)} className="underline">
          Next
        </Link>
      )}
    </nav>
  );
}
