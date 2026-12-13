// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
const fixtures = vi.hoisted(() => ({
  application: { kind: "application" },
  restricted: { kind: "restricted" },
  tenant: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ db: fixtures.application }));
vi.mock("@/server/db/tenant-client", () => ({ tenantDatabase: fixtures.tenant }));
import { dbForTenant } from "@/server/db/tenant-db";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
describe("staged tenant database admission", () => {
  it("retains the application-scoped path while RLS activation is staged", () => {
    vi.stubEnv("CLIENTFLOW_TENANT_ISOLATION", "application");
    expect(dbForTenant("tenant-a")).toBe(fixtures.application);
    expect(fixtures.tenant).not.toHaveBeenCalled();
  });
  it("uses only the restricted connection in RLS mode", () => {
    vi.stubEnv("CLIENTFLOW_TENANT_ISOLATION", "rls");
    fixtures.tenant.mockReturnValue(fixtures.restricted);
    expect(dbForTenant("tenant-a")).toBe(fixtures.restricted);
    expect(fixtures.tenant).toHaveBeenCalledWith("tenant-a");
  });
  it("propagates restricted connection failure without falling back to owner access", () => {
    vi.stubEnv("CLIENTFLOW_TENANT_ISOLATION", "rls");
    fixtures.tenant.mockImplementation(() => {
      throw new Error("restricted connection unavailable");
    });
    expect(() => dbForTenant("tenant-a")).toThrow("restricted connection unavailable");
  });
  it.each(["", "enabled", "RLS", "typo"])("rejects an invalid configured mode %s", (mode) => {
    vi.stubEnv("CLIENTFLOW_TENANT_ISOLATION", mode);
    expect(() => dbForTenant("tenant-a")).toThrow("Invalid CLIENTFLOW");
    expect(fixtures.tenant).not.toHaveBeenCalled();
  });
  it.each(["", " tenant", "tenant ", "x".repeat(257), "tenant\0other"])(
    "rejects invalid tenant scope %s before either path",
    (scope) => {
      vi.stubEnv("CLIENTFLOW_TENANT_ISOLATION", "application");
      expect(() => dbForTenant(scope)).toThrow("valid tenant");
      expect(fixtures.tenant).not.toHaveBeenCalled();
    },
  );
});
