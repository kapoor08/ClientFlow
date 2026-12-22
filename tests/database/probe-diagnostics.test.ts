import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { statusComponents, statusCheckResults } from "@/db/schema";
import { getAdminProbeDiagnostics } from "@/server/admin/probe-diagnostics";
const prefix = `po019-${randomUUID()}`;
const id = (key: string) => `${prefix}-${key}`;
const privateMarker = "po019-private-legacy-error-token";
beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example");
  vi.stubEnv("STATUS_MONITORING_API_KEY", privateMarker);
  await db.insert(statusComponents).values([
    {
      id: id("http"),
      slug: id("http"),
      name: "Synthetic API",
      currentState: "operational",
      probeConfig: {
        kind: "http",
        url: "{APP_URL}/api/v1/clients",
        method: "GET",
        expectedStatus: 200,
        authHeader: "X-API-Key",
        authValueEnv: "STATUS_MONITORING_API_KEY",
      },
    },
    {
      id: id("signal"),
      slug: id("signal"),
      name: "Empty heartbeat",
      isActive: false,
      probeConfig: { kind: "signal", signalKey: "email_send_success", staleAfterMin: 90 },
    },
  ]);
  await db.insert(statusCheckResults).values(
    Array.from({ length: 55 }, (_, n) => ({
      id: id(`check-${n.toString().padStart(2, "0")}`),
      componentId: id("http"),
      checkedAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
      success: false,
      httpStatus: 401,
      latencyMs: 136,
      error: `https://private.example/?token=${privateMarker}`,
    })),
  );
});
afterAll(async () => {
  await db.delete(statusComponents).where(inArray(statusComponents.id, [id("http"), id("signal")]));
  vi.unstubAllEnvs();
});
describe("read-only status diagnostics", () => {
  it("bounds history at 50 newest checks and reports target authentication failure", async () => {
    const result = (await getAdminProbeDiagnostics(id("http")))!;
    expect(result.checks).toHaveLength(50);
    expect(result.checks[0].id).toBe(id("check-54"));
    expect(result.checks.at(-1)!.id).toBe(id("check-05"));
    expect(result.checks[0]).toMatchObject({
      httpStatus: 401,
      latencyMs: 136,
      category: "Target authentication rejected",
      success: false,
    });
    expect(result.currentState).toBe("operational");
    expect(result.derivedState).toBe("unknown");
  });
  it("excludes raw errors/configuration and secret values while showing presence only", async () => {
    const result = (await getAdminProbeDiagnostics(id("http")))!;
    expect(JSON.stringify(result)).not.toContain(privateMarker);
    expect(JSON.stringify(result)).not.toContain("private.example");
    expect(result).not.toHaveProperty("probeConfig");
    expect(result.checks[0]).not.toHaveProperty("error");
    expect(result.credential).toBe("Monitoring key configured (validity not checked)");
    vi.stubEnv("STATUS_MONITORING_API_KEY", "");
    expect((await getAdminProbeDiagnostics(id("http")))!.credential).toBe("Monitoring key missing");
  });
  it("does not change cached state, check history or component timestamps", async () => {
    const before = await db
      .select()
      .from(statusComponents)
      .where(eq(statusComponents.id, id("http")));
    const checks = await db
      .select()
      .from(statusCheckResults)
      .where(eq(statusCheckResults.componentId, id("http")));
    await getAdminProbeDiagnostics(id("http"));
    await getAdminProbeDiagnostics(id("http"));
    expect(
      await db
        .select()
        .from(statusComponents)
        .where(eq(statusComponents.id, id("http"))),
    ).toEqual(before);
    expect(
      await db
        .select()
        .from(statusCheckResults)
        .where(eq(statusCheckResults.componentId, id("http"))),
    ).toEqual(checks);
  });
  it("handles inactive components, no history and unknown identifiers", async () => {
    expect(await getAdminProbeDiagnostics(id("signal"))).toMatchObject({
      isActive: false,
      checks: [],
      derivedState: "unknown",
      credential: "Not required",
    });
    expect(await getAdminProbeDiagnostics(id("missing"))).toBeNull();
  });
  it("withholds unsupported credential configuration and query secrets", async () => {
    await db
      .update(statusComponents)
      .set({
        probeConfig: {
          kind: "http",
          url: `https://other.example/path?token=${privateMarker}`,
          method: "GET",
          expectedStatus: 200,
          authHeader: "Authorization",
          authValueEnv: "DATABASE_URL",
        },
      })
      .where(eq(statusComponents.id, id("signal")));
    const result = (await getAdminProbeDiagnostics(id("signal")))!;
    expect(result.configuration).toBe("Unknown probe configuration");
    expect(JSON.stringify(result)).not.toContain(privateMarker);
  });
});
