// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { seedCriticalDatabase } from "../../scripts/critical-tests/seed.mjs";

const database = vi.hoisted(() => ({
  connect: vi.fn(),
  end: vi.fn(),
  query: vi
    .fn<(sql: string, parameters?: unknown[]) => Promise<{ rows: unknown[] }>>()
    .mockResolvedValue({ rows: [] }),
}));
vi.mock("@neondatabase/serverless", () => ({
  Client: class {
    connect = database.connect;
    query = database.query;
    end = database.end;
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  database.query.mockReset().mockResolvedValue({ rows: [] });
});

it("separates a no-workspace onboarding account from the new-workspace billing account", async () => {
  await seedCriticalDatabase("postgresql://fixture.invalid/test");
  const memberships = database.query.mock.calls
    .filter(([sql]) => sql.includes("insert into organization_memberships"))
    .map(([, parameters]) => parameters ?? []);
  expect(memberships.some((row) => row.includes("gate-user-onboarding"))).toBe(false);
  expect(memberships).toContainEqual([
    "gate-member-fresh",
    "gate-org-fresh",
    "gate-user-fresh",
    "gate-role-owner",
  ]);
  expect(
    database.query.mock.calls.some(
      ([sql, parameters]) =>
        sql.includes('insert into public."user"') && parameters?.includes("gate-user-onboarding"),
    ),
  ).toBe(true);
  expect(database.end).toHaveBeenCalledOnce();
});

it("seeds admin pagination and catalog fixtures in the same transaction only when requested", async () => {
  await seedCriticalDatabase("postgresql://fixture.invalid/test");
  expect(database.query.mock.calls.some(([sql]) => sql.includes("po024-client-"))).toBe(false);
  database.query.mockClear();
  await seedCriticalDatabase("postgresql://fixture.invalid/test", { adminCollections: true });
  const statements = database.query.mock.calls.map(([sql]) => sql);
  expect(
    statements.some(
      (sql) => sql.includes("po024-client-") && sql.includes("generate_series(1,45)"),
    ),
  ).toBe(true);
  expect(
    statements.some(
      (sql) => sql.includes("po024-incident-") && sql.includes("generate_series(1,90)"),
    ),
  ).toBe(true);
  for (const code of ["agency_plus", "legacy_agency", "__all__"])
    expect(statements.some((sql) => sql.includes(code))).toBe(true);
  expect(statements[0]).toBe("BEGIN");
  expect(statements.at(-1)).toBe("COMMIT");
});

it("rolls back the entire fixture when admin catalog seeding fails", async () => {
  database.query.mockImplementation(async (sql) => {
    if (sql.includes("po025-active-id")) throw new Error("catalog fixture failed");
    return { rows: [] };
  });
  await expect(
    seedCriticalDatabase("postgresql://fixture.invalid/test", { adminCollections: true }),
  ).rejects.toThrow("catalog fixture failed");
  const statements = database.query.mock.calls.map(([sql]) => sql);
  expect(statements.at(-1)).toBe("ROLLBACK");
  expect(statements).not.toContain("COMMIT");
  expect(database.end).toHaveBeenCalledOnce();
});
