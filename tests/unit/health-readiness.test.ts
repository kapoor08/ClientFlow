// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ execute: vi.fn(), verify: vi.fn() }));
vi.mock("@/server/db/client", () => ({ db: { execute: mocks.execute } }));
vi.mock("@/server/db/tenant-client", () => ({ verifyTenantRuntime: mocks.verify }));
import { GET } from "@/app/api/health/route";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
describe("CF-094 database readiness contract", () => {
  it("does not report a healthy owner connection as proof of safe RLS runtime", async () => {
    vi.stubEnv("CLIENTFLOW_TENANT_ISOLATION", "rls");
    mocks.execute.mockResolvedValue({ rows: [{ value: 1 }] });
    mocks.verify.mockRejectedValue(new Error("private role/policy failure"));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private role");
  });
  it("accepts readiness only when both RLS-mode connections pass", async () => {
    vi.stubEnv("CLIENTFLOW_TENANT_ISOLATION", "rls");
    mocks.execute.mockResolvedValue({ rows: [{ value: 1 }] });
    expect((await GET()).status).toBe(200);
    expect(mocks.verify).toHaveBeenCalledOnce();
  });
  it("bounds stalled RLS readiness and retires its request signal", async () => {
    vi.stubEnv("CLIENTFLOW_TENANT_ISOLATION", "rls");
    vi.useFakeTimers();
    mocks.execute.mockResolvedValue({ rows: [] });
    mocks.verify.mockImplementation(() => new Promise(() => {}));
    const pending = GET();
    await vi.advanceTimersByTimeAsync(3001);
    expect((await pending).status).toBe(503);
    expect(mocks.verify.mock.calls[0][0].aborted).toBe(true);
  });
  it("returns uncached successful readiness for a database round trip", async () => {
    mocks.execute.mockResolvedValue({ rows: [{ value: 1 }] });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ status: "ok", db: "ok" });
  });
  it("returns 503 on a database failure without exposing driver diagnostics", async () => {
    mocks.execute.mockRejectedValue(new Error("private connection/password/query"));
    const response = await GET();
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ status: "degraded", db: "fail" });
    expect(text).not.toContain("password");
  });
  it("returns 503 within three seconds for a stalled database read", async () => {
    vi.useFakeTimers();
    mocks.execute.mockImplementation(() => new Promise(() => {}));
    const response = GET();
    await vi.advanceTimersByTimeAsync(3001);
    expect((await response).status).toBe(503);
    expect(vi.getTimerCount()).toBe(0);
  });
});
