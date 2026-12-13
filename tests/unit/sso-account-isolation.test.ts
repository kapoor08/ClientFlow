// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/db/schema", () => import("../../db/schemas/access"));
vi.mock("@/server/db/client", async () => {
  // Exercise the real Drizzle query builder/schema. Only SQL execution is mocked;
  // no connection, credentials or production database are involved.
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { db: drizzle((sql, params, method) => mocks.execute(sql, params, method)) };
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
const member = { rows: [["member-1", claims.email]] };

function successfulLink() {
  mocks.execute
    .mockResolvedValueOnce(member)
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce(member);
}
function writes() {
  return mocks.execute.mock.calls.filter(([sql]) => /^(insert|update|delete)\b/i.test(sql));
}

describe("CF-005: SSO account SQL isolation", () => {
  beforeEach(() => mocks.execute.mockReset());

  it("inserts only the scoped identity and never writes provider credentials", async () => {
    successfulLink();
    await linkSsoIdentity(
      scope,
      {
        ...claims,
        accessToken: "sso-access-token",
        refreshToken: "sso-refresh-token",
        idToken: "sso-id-token",
        password: "must-not-overwrite-password",
        access_token: "raw-access-token",
        refresh_token: "raw-refresh-token",
        id_token: "raw-id-token",
      },
      "member-1",
    );
    expect(writes()).toHaveLength(1);
    const [sql, params] = writes()[0];
    const key = getSsoIdentityKey(scope, claims.sub);
    expect(sql).toMatch(/^insert into "account"/);
    expect(params).toEqual([
      key.id,
      key.accountId,
      key.providerId,
      "member-1",
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), // schema-generated updatedAt
    ]);
    expect(sql).toContain('on conflict ("id") do nothing');
    expect(sql).not.toContain("do update");
  });

  it("relinking the same identity emits no account update or credential refresh", async () => {
    successfulLink();
    successfulLink();
    await linkSsoIdentity(scope, claims, "member-1");
    await linkSsoIdentity(scope, claims, "member-1");
    expect(writes()).toHaveLength(2);
    expect(writes()[0][1].slice(0, 4)).toEqual(writes()[1][1].slice(0, 4));
    for (const [sql] of writes()) {
      expect(sql).toMatch(/^insert into "account"/);
      expect(sql).toContain('on conflict ("id") do nothing');
      expect(sql).not.toContain("do update");
    }
  });

  it("a conflicting owner is rejected without an UPDATE or DELETE", async () => {
    mocks.execute
      .mockResolvedValueOnce(member)
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [["other-member", claims.email]] });
    await expect(linkSsoIdentity(scope, claims, "member-1")).rejects.toThrow("already linked");
    expect(writes()).toHaveLength(1);
    expect(writes()[0][0]).toContain('on conflict ("id") do nothing');
    expect(writes()[0][0]).not.toContain("do update");
  });

  it("normal SSO identity resolution is read-only and filters by the full external identity", async () => {
    mocks.execute.mockResolvedValueOnce(member);
    await expect(resolveSsoIdentity(scope, claims)).resolves.toEqual({
      id: "member-1",
      email: claims.email,
    });
    expect(writes()).toHaveLength(0);
    const [sql, params] = mocks.execute.mock.calls[0];
    const key = getSsoIdentityKey(scope, claims.sub);
    expect(sql).toContain('"account"."id" =');
    expect(sql).toContain('"account"."provider_id" =');
    expect(sql).toContain('"account"."account_id" =');
    expect(params).toEqual(
      expect.arrayContaining([
        key.id,
        key.providerId,
        key.accountId,
        scope.organizationId,
        "active",
      ]),
    );
    expect(params).not.toContain("credential");
    expect(params).not.toContain("google");
    expect(params).not.toContain("sso");
    expect(params).not.toContain(claims.email);
  });

  it("another tenant creates a different identity instead of modifying the first tenant's binding", async () => {
    successfulLink();
    successfulLink();
    const otherScope = { ...scope, organizationId: "org-b" };
    await linkSsoIdentity(scope, claims, "member-1");
    await linkSsoIdentity(otherScope, claims, "member-1");
    const first = writes()[0][1];
    const second = writes()[1][1];
    expect(first[0]).not.toBe(second[0]);
    expect(first[2]).not.toBe(second[2]);
    expect(second).toEqual([
      getSsoIdentityKey(otherScope, claims.sub).id,
      claims.sub,
      getSsoIdentityKey(otherScope, claims.sub).providerId,
      "member-1",
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    ]);
    expect(
      writes().every(([sql]) => /^insert into "account"/.test(sql) && !sql.includes("do update")),
    ).toBe(true);
  });
});
