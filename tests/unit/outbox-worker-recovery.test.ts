// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const storage = vi.hoisted(() => ({
  execute: vi.fn(),
  update: vi.fn(),
  returning: vi.fn(),
  set: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ db: { execute: storage.execute, update: storage.update } }));
vi.mock("@/db/schema", async () => import("../../db/schema"));
import {
  drainDomainOutbox,
  failDomainDelivery,
  pruneDomainOutbox,
  type DomainDelivery,
} from "@/server/outbox/worker";
import { PermanentDeliveryError } from "@/server/outbox/dispatch";
const job = { id: "job", kind: "webhook", claimToken: "lease", attempts: 1 } as DomainDelivery;
function claim(value: DomainDelivery | undefined) {
  storage.execute
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: value ? [value] : [] });
}
beforeEach(() => {
  vi.resetAllMocks();
  storage.update.mockReturnValue({ set: storage.set });
  storage.set.mockReturnValue({ where: () => ({ returning: storage.returning }) });
  storage.returning.mockResolvedValue([{ id: "job" }]);
});
describe("CF-089 production outbox worker boundaries (controlled storage/provider)", () => {
  it("does not call the provider when no job is claimable", async () => {
    claim(undefined);
    const dispatch = vi.fn();
    expect(await drainDomainOutbox(1, dispatch)).toEqual({
      claimed: 0,
      delivered: 0,
      skipped: 0,
      failed: 0,
      stale: 0,
    });
    expect(dispatch).not.toHaveBeenCalled();
  });
  it.each(["delivered", "skipped"] as const)(
    "acknowledges a confirmed %s outcome",
    async (outcome) => {
      claim(job);
      const dispatch = vi.fn(async () => outcome);
      const result = await drainDomainOutbox(1, dispatch);
      expect(result[outcome]).toBe(1);
      expect(dispatch).toHaveBeenCalledExactlyOnceWith(job);
      expect(storage.set).toHaveBeenCalledWith(
        expect.objectContaining({ state: outcome, claimToken: null, lastError: null }),
      );
    },
  );
  it("records stale acknowledgement rather than claiming external success is durable", async () => {
    claim(job);
    storage.returning.mockResolvedValue([]);
    expect(await drainDomainOutbox(1, async () => "delivered")).toMatchObject({
      stale: 1,
      delivered: 0,
    });
  });
  it("retains the notification dispatch contract when its transaction already completed the delivery", async () => {
    claim({ ...job, kind: "notification" });
    storage.returning.mockResolvedValue([]);
    expect(await drainDomainOutbox(1, async () => "delivered")).toMatchObject({
      delivered: 1,
      stale: 0,
    });
  });
  it.each([new Error("temporary"), new PermanentDeliveryError("invalid")])(
    "schedules retry or operator review for provider failure %#",
    async (error) => {
      claim(job);
      expect(
        await drainDomainOutbox(1, async () => {
          throw error;
        }),
      ).toMatchObject({ failed: 1, delivered: 0 });
      expect(storage.set).toHaveBeenCalledWith(
        expect.objectContaining({
          state: error instanceof PermanentDeliveryError ? "dead" : "pending",
          claimToken: null,
        }),
      );
    },
  );
  it("exhausted attempts require review rather than retry forever", async () => {
    await failDomainDelivery({ ...job, attempts: 12 });
    expect(storage.set).toHaveBeenCalledWith(
      expect.objectContaining({ state: "dead", lastError: "Delivery requires operator review." }),
    );
  });
  it("propagates claim and retry-persistence failures", async () => {
    storage.execute.mockRejectedValueOnce(new Error("claim storage"));
    await expect(drainDomainOutbox(1, async () => "delivered")).rejects.toThrow("claim storage");
    claim(job);
    storage.set.mockImplementationOnce(() => {
      throw new Error("retry storage");
    });
    await expect(
      drainDomainOutbox(1, async () => {
        throw new Error("provider");
      }),
    ).rejects.toThrow("retry storage");
  });
  it("prunes using the actual production operation and surfaces its row count", async () => {
    storage.execute.mockResolvedValue({ rowCount: 3 });
    expect(await pruneDomainOutbox()).toEqual({ deleted: 3 });
  });
});
