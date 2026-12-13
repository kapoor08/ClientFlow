// @vitest-environment node
import { describe, expect, it } from "vitest";
import { privilegedConnectionString } from "@/server/db/config";
describe("database role connection admission", () => {
  it("preserves the existing application configuration before rollout", () => {
    expect(
      privilegedConnectionString({ NEON_DATABASE_URL: "neon-owner", DATABASE_URL: "fallback" }),
    ).toBe("neon-owner");
    expect(privilegedConnectionString({ DATABASE_URL: "fallback" })).toBe("fallback");
  });
  it("uses the separately configured privileged connection in RLS mode", () => {
    expect(
      privilegedConnectionString({
        CLIENTFLOW_TENANT_ISOLATION: "rls",
        NEON_PRIVILEGED_DATABASE_URL: "service-role",
        NEON_TENANT_DATABASE_URL: "tenant-role",
        NEON_DATABASE_URL: "owner",
      }),
    ).toBe("service-role");
  });
  it("never falls back to migration-owner credentials when privileged runtime credentials are missing", () => {
    expect(() =>
      privilegedConnectionString({
        CLIENTFLOW_TENANT_ISOLATION: "rls",
        NEON_DATABASE_URL: "owner",
      }),
    ).toThrow("NEON_PRIVILEGED_DATABASE_URL");
  });
  it("rejects unknown isolation modes without exposing configured values", () => {
    expect(() =>
      privilegedConnectionString({
        CLIENTFLOW_TENANT_ISOLATION: "typo",
        NEON_DATABASE_URL: "private-url",
      }),
    ).toThrow("Invalid CLIENTFLOW");
  });
  it("requires the restricted connection before activating RLS", () => {
    expect(() =>
      privilegedConnectionString({
        CLIENTFLOW_TENANT_ISOLATION: "rls",
        NEON_PRIVILEGED_DATABASE_URL: "service-role",
      }),
    ).toThrow("NEON_TENANT_DATABASE_URL");
  });
  it("rejects sharing the same connection between both roles", () => {
    expect(() =>
      privilegedConnectionString({
        CLIENTFLOW_TENANT_ISOLATION: "rls",
        NEON_PRIVILEGED_DATABASE_URL: "same",
        NEON_TENANT_DATABASE_URL: "same",
      }),
    ).toThrow("separate roles");
  });
});
