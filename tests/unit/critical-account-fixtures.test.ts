// @vitest-environment node
import { expect, it, vi } from "vitest";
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
