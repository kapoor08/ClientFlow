// @vitest-environment node
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const fixture = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: fixture.query,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
import { validateApiKey, markApiKeyUsed } from "@/server/auth/api-key-auth";
const raw = "cf_fixture_known_key";
// Independent SHA-256 known answer; validation itself is imported.
const hash = "b9d77456a2aee49a2eab36b9f1f86de16fd57bb92ee1b8da6016a7368b5fdd6d";
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
  fixture.query.mockResolvedValue({ rows: [["key-fixture", "org-fixture", null]] });
});
afterEach(() => vi.useRealTimers());
describe("production API-key credential validation", () => {
  it("binds the production SHA-256 digest and excludes revoked keys in SQL", async () => {
    expect(await validateApiKey(raw)).toEqual({
      keyId: "key-fixture",
      organizationId: "org-fixture",
    });
    const [statement, params] = fixture.query.mock.calls[0];
    expect(params).toContain(hash);
    expect(params).not.toContain(raw);
    expect(statement).toContain('"api_keys"."revoked_at" is null');
    expect(statement).toContain('"api_keys"."key_hash" =');
    expect(fixture.query).toHaveBeenCalledOnce();
  });
  it.each(["", "x".repeat(1025)])("rejects malformed credential before querying", async (value) => {
    expect(await validateApiKey(value)).toBeNull();
    expect(fixture.query).not.toHaveBeenCalled();
  });
  it("rejects a missing row returned by the database", async () => {
    fixture.query.mockResolvedValue({ rows: [] });
    expect(await validateApiKey(raw)).toBeNull();
  });
  it.each(["2026-12-07T11:59:59Z", "2026-12-07T12:00:00Z", "not-a-date"])(
    "rejects expired/exact-boundary/invalid expiry %s",
    async (expiry) => {
      fixture.query.mockResolvedValue({
        rows: [["key-fixture", "org-fixture", expiry.replace(/Z$/, "")]],
      });
      expect(await validateApiKey(raw)).toBeNull();
    },
  );
  it("accepts future expiry without performing accepted-request accounting", async () => {
    fixture.query.mockResolvedValue({
      rows: [["key-fixture", "org-fixture", "2026-12-08T12:00:00"]],
    });
    expect(await validateApiKey(raw)).toMatchObject({ keyId: "key-fixture" });
    expect(fixture.query).toHaveBeenCalledOnce();
  });
  it("propagates database failure rather than authenticating", async () => {
    fixture.query.mockRejectedValue(new Error("Fixture outage"));
    await expect(validateApiKey(raw)).rejects.toThrow();
  });
  it("binds tenant/key and active-key predicates when recording accepted use", async () => {
    fixture.query.mockResolvedValue({ rows: [] });
    await markApiKeyUsed({ keyId: "key-fixture", organizationId: "org-fixture" });
    const [statement, params] = fixture.query.mock.calls[0];
    expect(statement).toContain('"api_keys"."revoked_at" is null');
    expect(statement).toContain('"api_keys"."expires_at" >');
    expect(params).toEqual(expect.arrayContaining(["key-fixture", "org-fixture"]));
  });
});
