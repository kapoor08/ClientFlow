import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { databaseIsolationMode } from "@/server/db/config";
import { verifyTenantRuntime } from "@/server/db/tenant-client";

/**
 * Database readiness probe (root-page reachability is checked separately).
 *
 * Uptime monitors (Vercel, Better Stack, UptimeRobot) and load-balancer health
 * checks should hit this endpoint. Returns 200 only when the DB round-trips
 * successfully; 503 otherwise so monitors correctly flag a dead instance.
 *
 * Application mode uses one SELECT 1. RLS mode also checks the restricted
 * role/policies, without selecting an organization or reading tenant data.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const startedAt = Date.now();

  let dbStatus: "ok" | "fail" = "ok";
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const cancellation = new AbortController();
  try {
    await Promise.race([
      Promise.all([
        db.execute(sql`SELECT 1`),
        ...(databaseIsolationMode() === "rls" ? [verifyTenantRuntime(cancellation.signal)] : []),
      ]),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error("Readiness deadline exceeded.")), 3000);
      }),
    ]);
  } catch {
    dbStatus = "fail";
  } finally {
    if (deadline) clearTimeout(deadline);
    cancellation.abort();
  }

  const body = {
    status: dbStatus === "ok" ? "ok" : "degraded",
    ts: new Date().toISOString(),
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev",
    region: process.env.VERCEL_REGION ?? "local",
    db: dbStatus,
    latencyMs: Date.now() - startedAt,
  };

  return NextResponse.json(body, {
    status: dbStatus === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
