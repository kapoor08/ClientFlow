import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { organizations } from "@/db/schemas/access";
import { historyWindow } from "@/server/db/history-pagination";
import { db, setup, cleanup, reset, raw, table, withDatabaseTimezone } from "./transaction-harness";

beforeAll(setup);
afterAll(cleanup);
beforeEach(reset);
describe("UTC storage across session timezones (CF-106)", () => {
  it("applies the requested timezone to raw and ORM database transactions", async () => {
    const expected = process.env.CLIENTFLOW_TRANSACTION_TEST_TIMEZONE || "UTC";
    await withDatabaseTimezone(expected, async () => {
      expect((await raw("select current_setting('TimeZone') as zone"))[0].zone).toBe(expected);
      expect((await db.execute(sql`select current_setting('TimeZone') as zone`)).rows[0].zone).toBe(
        expected,
      );
    });
  });
  it("round trips default business timestamps as UTC instants", async () => {
    const [row] = await db
      .insert(organizations)
      .values({ id: "utc", name: "UTC", slug: "utc" })
      .returning();
    const [stored] =
      await raw(`select to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS.MS')||'Z' as serialized,
      extract(epoch from (created_at-(clock_timestamp() at time zone 'UTC')))::float8 as delta
      from ${table("organizations")} where id='utc'`);
    expect(row.createdAt.toISOString()).toBe(stored.serialized);
    expect(stored.delta).toBeGreaterThan(-30);
    expect(stored.delta).toBeLessThanOrEqual(0);
  });
  it("preserves microsecond history positions and stored legacy values across zones", async () => {
    for (const id of ["a", "b", "c"])
      await db
        .insert(organizations)
        .values({ id, name: id, slug: id, createdAt: sql`timestamp '2026-01-01 00:00:00.123456'` });
    const read = async (cursor?: string | null) => {
      const w = historyWindow(
        ["utc-fixture"],
        { at: organizations.createdAt, id: organizations.id, createdAt: organizations.createdAt },
        { limit: 1, cursor },
      );
      return w.page(
        await db
          .select({ id: organizations.id, ...w.fields })
          .from(organizations)
          .where(w.where)
          .orderBy(...w.orderBy)
          .limit(w.limit),
      );
    };
    const first = await withDatabaseTimezone("Asia/Kolkata", () => read());
    expect(first.items.map((r) => r.id)).toEqual(["c"]);
    expect(JSON.parse(Buffer.from(first.pageInfo.nextCursor!, "base64url").toString()).at).toBe(
      "2026-01-01T00:00:00.123456",
    );
    const second = await withDatabaseTimezone("America/Los_Angeles", () =>
      read(first.pageInfo.nextCursor),
    );
    expect(second.items.map((r) => r.id)).toEqual(["b"]);
    const third = await withDatabaseTimezone("UTC", () => read(second.pageInfo.nextCursor));
    expect(third.items.map((r) => r.id)).toEqual(["a"]);
    expect(third.pageInfo.hasMore).toBe(false);
    const [row] = await db
      .select({
        value: sql<string>`to_char(${organizations.createdAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
      })
      .from(organizations)
      .where(eq(organizations.id, "a"));
    expect(row.value).toBe("2026-01-01T00:00:00.123456");
  });
});
