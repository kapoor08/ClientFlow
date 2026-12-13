// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn(), transaction: vi.fn() }));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.query,
        transaction: mocks.transaction,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
import { loadAccountLifecycle } from "@/server/auth/account-eligibility";
import { scheduleDeletion, cancelDeletion, anonymizeUser } from "@/server/account/deletion";
type Query = { sql: string; params: unknown[] };
let lifecycle: unknown[][], returning: unknown[][];
const deadline = new Date("2026-12-23T18:00:00Z");
function result(sql: string) {
  return {
    rows: sql.includes('from "organization_memberships"')
      ? []
      : sql.startsWith("select")
        ? lifecycle
        : sql.includes("returning")
          ? returning
          : [],
    rowCount: 1,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  lifecycle = [[false, null, null]];
  returning = [["2026-12-23 18:00:00"]];
  mocks.query.mockImplementation((sql: string, params: unknown[]) => ({
    sql,
    params,
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result(sql)).then(resolve, reject),
  }));
  mocks.transaction.mockImplementation(async (queries: Query[]) =>
    queries.map((query) => result(query.sql)),
  );
});
describe("account lifecycle persistence through the Neon HTTP adapter", () => {
  it("reads current lifecycle state by bound user ID", async () => {
    expect(await loadAccountLifecycle("subject")).toEqual({
      isSuspended: false,
      deletedAt: null,
      deletionScheduledAt: null,
    });
    expect(mocks.query.mock.calls[0][0]).toContain('"deletion_scheduled_at"');
    expect(mocks.query.mock.calls[0][1]).toEqual(["subject", 1]);
    lifecycle = [];
    expect(await loadAccountLifecycle("missing")).toBeNull();
  });
  it("atomically schedules deletion and revokes sessions, preserving an existing future deadline", async () => {
    expect(await scheduleDeletion("subject")).toEqual({ scheduledFor: deadline });
    expect(mocks.transaction).toHaveBeenCalledOnce();
    const [queries] = mocks.transaction.mock.calls[0] as [Query[]];
    expect(queries).toHaveLength(2);
    expect(queries[0].sql).toContain('coalesce("user"."deletion_scheduled_at",');
    expect(queries[0].sql).toContain('"user"."deleted_at" is null');
    expect(queries[0].sql).toContain('"user"."deletion_scheduled_at" >');
    expect(queries[1].sql).toContain('delete from "session" where "session"."user_id" =');
    for (const query of queries) expect(query.params).toContain("subject");
  });
  it("reports schedule failure without claiming successful invalidation when the batch fails", async () => {
    mocks.transaction.mockRejectedValue(new Error("transaction failed"));
    await expect(scheduleDeletion("subject")).rejects.toThrow("transaction failed");
  });
  it("does not reschedule an unavailable account", async () => {
    returning = [];
    await expect(scheduleDeletion("subject")).rejects.toThrow("Account access is unavailable.");
  });
  it("permits cancellation only for an eligible account before its deadline", async () => {
    returning = [["subject"]];
    await cancelDeletion("subject");
    const [sql, params] = mocks.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('"user"."deletion_scheduled_at" >');
    expect(sql).toContain('"user"."deleted_at" is null');
    expect(params).toContain(false);
    expect(params).toContain("subject");
    returning = [];
    await expect(cancelDeletion("subject")).rejects.toThrow("Account access is unavailable.");
  });
  it("anonymizes, removes credentials/factors and revokes sessions in one HTTP transaction batch", async () => {
    await anonymizeUser("subject");
    expect(mocks.transaction).toHaveBeenCalledOnce();
    const [queries] = mocks.transaction.mock.calls[0] as [Query[]];
    expect(queries).toHaveLength(16);
    expect(queries[0].sql).toContain("for update");
    expect(queries[1].sql).toContain('delete from "verification"');
    expect(queries[1].sql).toContain("2fa-attempts-");
    expect(queries[1].sql).toContain("sign-in-otp-");
    for (const table of ["session", "account", "two_factor"])
      expect(queries.some((query) => query.sql.startsWith(`delete from "${table}"`))).toBe(true);
    const tombstone = queries.at(-1)!;
    expect(tombstone.sql).toContain('update "user" set');
    expect(tombstone.sql).toContain('"is_suspended" =');
    expect(tombstone.sql).toContain('"deleted_at" =');
    expect(tombstone.params).toContain("deleted-subject@deleted.clientflow.local");
    for (const query of queries) expect(query.params).toContain("subject");
  });
  it("propagates atomic anonymization failure for housekeeping retry", async () => {
    mocks.transaction.mockRejectedValue(new Error("transaction failed"));
    await expect(anonymizeUser("subject")).rejects.toThrow("transaction failed");
  });
});
