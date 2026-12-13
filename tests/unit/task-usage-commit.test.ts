// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn(), check: vi.fn(), increment: vi.fn() }));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.query,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
vi.mock("@/server/subscription/usage", () => ({
  checkMonthlyUsage: mocks.check,
  incrementMonthlyUsage: mocks.increment,
}));
import { enforceTaskCreationLimit } from "@/server/subscription/plan-enforcement";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.query.mockResolvedValue({ rows: [["free"]] });
  mocks.check.mockResolvedValue({
    isBlocked: false,
    isWarning: false,
    used: 0,
    limit: 20,
    percent: 0,
  });
  mocks.increment.mockResolvedValue(undefined);
});
describe("v1 preparation can check a task limit without recording an uncommitted creation", () => {
  it.each(["free", "professional"])(
    "keeps %s checks read-only when recording is deferred",
    async (plan) => {
      mocks.query.mockResolvedValue({ rows: [[plan]] });
      await enforceTaskCreationLimit("org");
      expect(mocks.increment).not.toHaveBeenCalled();
    },
  );
  it("continues to deny exhausted quotas without recording usage", async () => {
    mocks.check.mockResolvedValue({ isBlocked: true, used: 20, limit: 20 });
    await expect(enforceTaskCreationLimit("org")).rejects.toMatchObject({ statusCode: 402 });
    expect(mocks.increment).not.toHaveBeenCalled();
  });
  it("keeps default preparation read-only; the database records only committed inserts", async () => {
    await enforceTaskCreationLimit("org");
    expect(mocks.increment).not.toHaveBeenCalled();
  });
});
