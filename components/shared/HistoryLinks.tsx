import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { HistoryPageInfo } from "@/schemas/history-pagination";
export function HistoryLinks({
  href,
  pageInfo,
  isOlder,
  noun = "entries",
}: {
  href: string;
  pageInfo?: HistoryPageInfo;
  isOlder: boolean;
  noun?: string;
}) {
  return (
    <nav aria-label={`${noun} history navigation`} className="my-3 flex flex-wrap gap-2">
      {isOlder && (
        <Button variant="outline" size="sm" asChild>
          <Link href={href}>Latest {noun}</Link>
        </Button>
      )}
      {pageInfo?.nextCursor && (
        <Button variant="outline" size="sm" asChild>
          <Link href={`${href}?cursor=${encodeURIComponent(pageInfo.nextCursor)}`}>
            Older {noun}
          </Link>
        </Button>
      )}
    </nav>
  );
}
