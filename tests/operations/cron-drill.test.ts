import { describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
vi.mock("@/server/third-party/stripe", () => ({ stripe: {}, isStripeConfigured: false }));
vi.mock("@/server/observability/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
import { db } from "@/server/db/client";
import { POST } from "@/app/api/cron/nightly-housekeeping/route";
import { runCron } from "@/server/cron/guard";
import { classifyCronResult } from "../../scripts/operations/policy.mjs";

describe("CF-093 isolated cron drill against actual PostgreSQL", () => {
  it("denies unauthorized cleanup, then deletes an expired synthetic session and safely repeats", async () => {
    expect(process.env.CLIENTFLOW_OPERATIONS_DRILL).toBe("1");
    await db.execute(
      sql`INSERT INTO session(id,user_id,token,expires_at,updated_at) VALUES('cf093-expired','gate-user-owner','cf093-synthetic-session-only',now()-interval '1 day',now())`,
    );
    const denied = await POST(
      new Request("http://localhost/api/cron/nightly-housekeeping", {
        method: "POST",
        headers: { Authorization: "Bearer wrong" },
      }),
    );
    expect(denied.status).toBe(401);
    expect(
      (await db.execute(sql`SELECT id FROM session WHERE id='cf093-expired'`)).rows,
    ).toHaveLength(1);
    const invoke = () =>
      POST(
        new Request("http://localhost/api/cron/nightly-housekeeping", {
          method: "POST",
          headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
        }),
      );
    const first = await invoke();
    const body = await first.json();
    expect(classifyCronResult(first.status, body)).toBe("partial");
    expect(body.sessionsDeleted).toBe(1);
    expect(body.stripeReconciled).toBe("skipped");
    expect(
      (await db.execute(sql`SELECT id FROM session WHERE id='cf093-expired'`)).rows,
    ).toHaveLength(0);
    const second = await invoke();
    expect((await second.json()).sessionsDeleted).toBe(0);
  });
  it("detects thrown and partial cron failures instead of accepting HTTP 200 alone", async () => {
    const failed = await runCron("nightly-housekeeping", async () => {
      throw new Error("synthetic drill failure");
    });
    expect(classifyCronResult(failed.status, await failed.json())).toBe("failed");
    const partial = await runCron("nightly-housekeeping", async () => ({
      sessionsDeleted: "error",
    }));
    expect(classifyCronResult(partial.status, await partial.json())).toBe("partial");
  });
});
