import "server-only";
import { createHash } from "node:crypto";
import { and, desc, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  historyTimestampSchema,
  historyPaginationSchema,
  type HistoryOptions,
  type HistoryPage,
} from "@/schemas/history-pagination";
import { DomainError } from "@/server/domain-errors";

const cursorSchema = z.strictObject({
  v: z.literal(1),
  scope: z.string().regex(/^[a-f0-9]{64}$/),
  at: historyTimestampSchema,
  id: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => value.trim() === value && !value.includes("\0")),
  snapshot: historyTimestampSchema,
});
type HistoryKey = { __cursorAt: string; __snapshotAt: string };
const precision = (column: AnyPgColumn) =>
  sql<string>`to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

/** Untrusted cursor positions never authorize a resource. Callers must apply
 * fresh account/module/tenant/resource predicates on every page. */
export function historyWindow(
  scopeParts: readonly string[],
  columns: { at: AnyPgColumn; id: AnyPgColumn; createdAt: AnyPgColumn },
  options: HistoryOptions = {},
) {
  const { limit, cursor } = historyPaginationSchema.parse(options);
  const scope = createHash("sha256").update(JSON.stringify(scopeParts)).digest("hex");
  let position: z.infer<typeof cursorSchema> | undefined;
  if (cursor) {
    try {
      position = cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
      if (position.scope !== scope) throw new Error("Cursor scope mismatch");
    } catch {
      throw DomainError.validation("Invalid history cursor. Open the latest page and try again.");
    }
  }
  const snapshot = position
    ? sql`${position.snapshot}::timestamp`
    : sql`(statement_timestamp() at time zone 'UTC')`;
  return {
    limit: limit + 1,
    fields: {
      __cursorAt: precision(columns.at).as("__cursor_at"),
      __snapshotAt: sql<string>`to_char(${snapshot}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`.as(
        "__snapshot_at",
      ),
    },
    where: and(
      sql`${columns.createdAt} <= ${snapshot}`,
      position
        ? sql`(${columns.at}, ${columns.id}) < (${position.at}::timestamp, ${position.id})`
        : undefined,
    ),
    orderBy: [desc(columns.at), desc(columns.id)],
    page<T extends HistoryKey & { id: string }>(rows: T[]): HistoryPage<Omit<T, keyof HistoryKey>> {
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const hasMore = rows.length > limit;
      const nextCursor =
        hasMore && last
          ? Buffer.from(
              JSON.stringify(
                cursorSchema.parse({
                  v: 1,
                  scope,
                  at: last.__cursorAt,
                  id: last.id,
                  snapshot: last.__snapshotAt,
                }),
              ),
            ).toString("base64url")
          : null;
      return {
        items: page.map(({ __cursorAt: _at, __snapshotAt: _snapshot, ...row }) => {
          void _at;
          void _snapshot;
          return row;
        }),
        pageInfo: { hasMore, nextCursor },
      };
    },
  };
}
