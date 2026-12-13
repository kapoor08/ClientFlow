// @vitest-environment node
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { createHash } from "node:crypto";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  batch: vi.fn(),
  drain: vi.fn(),
  prune: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ db: { execute: mocks.execute, batch: mocks.batch } }));
vi.mock("@/server/outbox/worker", () => ({
  drainDomainOutbox: mocks.drain,
  pruneDomainOutbox: mocks.prune,
}));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.send };
  },
}));
import { commitDomainMutation, commitDomainBatch } from "@/server/outbox/commit";
import { GET, POST } from "@/app/api/cron/domain-outbox/route";
import { sendTransactionalEmailViaResend } from "@/server/third-party/resend";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.execute.mockReturnValue({ context: true });
  mocks.batch.mockResolvedValue([{}, "one", "two"]);
  mocks.drain.mockResolvedValue({ claimed: 1, delivered: 1 });
  mocks.prune.mockResolvedValue({ deleted: 0 });
  mocks.send.mockResolvedValue({ error: null });
  vi.stubEnv("CRON_SECRET", "secret");
  vi.stubEnv("RESEND_API_KEY", "fixture");
});
afterEach(() => vi.unstubAllEnvs());
describe("CF-040 commit boundary", () => {
  it("sets the actor transaction-locally in the same batch and preserves the mutation result", async () => {
    const mutation = { write: true } as never;
    expect(await commitDomainMutation("actor", mutation)).toBe("one");
    expect(mocks.batch).toHaveBeenCalledExactlyOnceWith([{ context: true }, mutation]);
    const query = new PgDialect().sqlToQuery(mocks.execute.mock.calls[0][0]);
    expect(query.sql).toContain("set_config('clientflow.actor_user_id'");
    expect(query.sql).toContain(",true)");
    expect(query.params).toEqual(["actor"]);
  });
  it("explicitly clears actor attribution for system/API-key writers and preserves ordered results", async () => {
    expect(await commitDomainBatch(null, [{ one: true }, { two: true }] as never)).toEqual([
      "one",
      "two",
    ]);
    expect(new PgDialect().sqlToQuery(mocks.execute.mock.calls[0][0]).params).toEqual([""]);
  });
  it("propagates transaction failure without returning a successful mutation", async () => {
    const failure = new Error("rollback");
    mocks.batch.mockRejectedValueOnce(failure);
    await expect(commitDomainMutation("actor", {} as never)).rejects.toBe(failure);
  });
});
describe("CF-040 scheduler authentication", () => {
  const request = (token?: string) =>
    new Request("http://localhost/api/cron/domain-outbox", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  it.each([undefined, "incorrect"])("denies token %s before any queue work", async (token) => {
    expect((await POST(request(token))).status).toBe(401);
    expect(mocks.drain).not.toHaveBeenCalled();
    expect(mocks.prune).not.toHaveBeenCalled();
  });
  it("fails closed when CRON_SECRET is unconfigured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(request("secret"))).status).toBe(503);
    expect(mocks.drain).not.toHaveBeenCalled();
  });
  it("runs a bounded drain and retention pass for an authenticated request", async () => {
    const response = await POST(request("secret"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, claimed: 1, delivered: 1, deleted: 0 });
    expect(mocks.drain).toHaveBeenCalledExactlyOnceWith();
    expect(mocks.prune).toHaveBeenCalledOnce();
  });
  it("reports storage failure so the scheduler can retry", async () => {
    mocks.drain.mockRejectedValueOnce(new Error("storage unavailable"));
    expect((await POST(request("secret"))).status).toBe(500);
    expect(mocks.prune).not.toHaveBeenCalled();
  });
});
it("passes a stable bounded hash of the delivery identity to Resend", async () => {
  const message = {
    to: "fixture@invalid",
    subject: "Subject",
    html: "<p>Body</p>",
    idempotencyKey: "delivery-one",
  };
  await sendTransactionalEmailViaResend(message);
  await sendTransactionalEmailViaResend(message);
  const key = createHash("sha256").update("delivery-one").digest("hex");
  expect(mocks.send.mock.calls[0][1]).toEqual({ idempotencyKey: key });
  expect(mocks.send.mock.calls[1]).toEqual(mocks.send.mock.calls[0]);
  await sendTransactionalEmailViaResend({ ...message, idempotencyKey: "delivery-two" });
  expect(mocks.send.mock.calls[2][1]).not.toEqual({ idempotencyKey: key });
});
