// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
const mocks = vi.hoisted(() => ({
  limit: vi.fn(),
  values: vi.fn(),
  conflict: vi.fn(),
  where: vi.fn(),
  join: vi.fn(),
}));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/db/schema", () => import("../../db/schemas/access"));
vi.mock("@/server/db/client", () => {
  const query = {
    from: vi.fn().mockReturnThis(),
    innerJoin: mocks.join.mockReturnThis(),
    where: mocks.where.mockReturnThis(),
    limit: mocks.limit,
  };
  return {
    db: {
      select: vi.fn(() => query),
      insert: vi.fn(() => ({ values: mocks.values })),
    },
  };
});
import {
  getSsoIdentityKey,
  linkSsoIdentity,
  resolveSsoIdentity,
} from "@/server/security/sso-identity";

const scope = {
  organizationId: "org-a",
  issuer: "https://idp.example",
  clientId: "client-a",
  discoveryUrl: "https://idp.example/discovery",
};
const claims = { sub: "subject-1", email: "member@example.com", email_verified: true };

describe("SSO identity binding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.limit.mockResolvedValue([]);
    mocks.values.mockReturnValue({
      onConflictDoNothing: mocks.conflict.mockResolvedValue(undefined),
    });
  });
  it("isolates identical subjects by organization, issuer and client", () => {
    const original = getSsoIdentityKey(scope, claims.sub);
    for (const changed of [
      { ...scope, organizationId: "org-b" },
      { ...scope, issuer: "https://other.example" },
      { ...scope, clientId: "client-b" },
      { ...scope, discoveryUrl: "https://attacker.example/discovery" },
    ])
      expect(getSsoIdentityKey(changed, claims.sub).id).not.toBe(original.id);
    expect(getSsoIdentityKey(scope, "subject-2").id).not.toBe(original.id);
  });
  it.each([false, undefined, "true", 1])(
    "rejects unverified or mistyped email_verified=%s",
    async (verified) => {
      await expect(
        resolveSsoIdentity(scope, { ...claims, email_verified: verified }),
      ).rejects.toThrow();
      expect(mocks.where).not.toHaveBeenCalled();
    },
  );
  it.each(["", undefined, 123])("rejects an invalid subject %s", async (sub) => {
    await expect(resolveSsoIdentity(scope, { ...claims, sub })).rejects.toThrow();
  });
  it("does not use claimed email as the account lookup key", async () => {
    await expect(resolveSsoIdentity(scope, claims)).resolves.toBeNull();
    const dialect = new PgDialect();
    const filter = dialect.sqlToQuery(mocks.where.mock.calls[0][0]);
    expect(filter.params).toContain(getSsoIdentityKey(scope, claims.sub).id);
    expect(filter.params).not.toContain(claims.email);
    const joins = mocks.join.mock.calls.map(([, condition]) => dialect.sqlToQuery(condition));
    expect(
      joins.some((join) => join.params.includes("org-a") && join.params.includes("active")),
    ).toBe(true);
    expect(joins.some((join) => join.params.includes(true))).toBe(true);
  });
  it("rejects first-time linking without an eligible membership", async () => {
    await expect(linkSsoIdentity(scope, claims, "member-1")).rejects.toThrow("active member");
    expect(mocks.values).not.toHaveBeenCalled();
  });
  it("rejects a provider assertion for another email", async () => {
    mocks.limit.mockResolvedValueOnce([{ id: "member-1", email: "victim@example.com" }]);
    await expect(linkSsoIdentity(scope, claims, "member-1")).rejects.toThrow("same verified email");
    expect(mocks.values).not.toHaveBeenCalled();
  });
  it("creates only the scoped identity and stores no provider tokens", async () => {
    mocks.limit
      .mockResolvedValueOnce([{ id: "member-1", email: "MEMBER@example.com" }])
      .mockResolvedValueOnce([{ id: "member-1", email: claims.email }]);
    await linkSsoIdentity(scope, claims, "member-1");
    expect(mocks.values).toHaveBeenCalledWith({
      ...getSsoIdentityKey(scope, claims.sub),
      userId: "member-1",
    });
    expect(mocks.conflict).toHaveBeenCalledOnce();
  });
  it("cannot reassign an identity already claimed by another user", async () => {
    mocks.limit
      .mockResolvedValueOnce([{ id: "member-1", email: claims.email }])
      .mockResolvedValueOnce([{ id: "other-user", email: claims.email }]);
    await expect(linkSsoIdentity(scope, claims, "member-1")).rejects.toThrow("already linked");
    // The only mutation is INSERT ON CONFLICT DO NOTHING, never an account UPDATE.
    expect(mocks.values).toHaveBeenCalledOnce();
  });
});
