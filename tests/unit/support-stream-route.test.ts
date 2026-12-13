// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ batch: vi.fn(), session: vi.fn() }));
vi.mock("@/server/support-stream", () => ({ readTicketStreamBatch: mocks.batch }));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
// This suite exercises stream transport; workspace/access resolution has separate coverage.
vi.mock("@/server/auth/workspace-scope", () => ({ withWorkspaceRequest: (fn: unknown) => fn }));
import { GET } from "@/app/api/support/tickets/[id]/stream/route";
const call = (query = "") =>
  GET(new NextRequest(`http://localhost/api/support/tickets/ticket/stream?${query}`), {
    params: Promise.resolve({ id: "ticket" }),
  });
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "admin", isPlatformAdmin: true } });
  mocks.batch.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());
describe("support stream transport", () => {
  it("stops polling when the response reader is cancelled", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    await response.body!.cancel();
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.batch).not.toHaveBeenCalled();
  });
  it("continues from the last delivered row rather than a polling clock", async () => {
    const position = { at: "2026-01-01T00:00:00.123456", id: "message" };
    mocks.batch.mockResolvedValueOnce([{ message: { id: "message", body: "New" }, position }]);
    const response = await call("since=2026-01-01T00%3A00%3A00.000Z");
    const reader = response.body!.getReader();
    const pending = reader.read();
    await vi.advanceTimersByTimeAsync(3000);
    expect(new TextDecoder().decode((await pending).value)).toContain('"id":"message"');
    await vi.advanceTimersByTimeAsync(3000);
    expect(mocks.batch.mock.calls[1][3]).toEqual(position);
    await reader.cancel();
    await vi.advanceTimersByTimeAsync(3000);
  });
  it("validates an initial exact position and preserves its microseconds", async () => {
    const response = await call("afterAt=2026-01-01T00%3A00%3A00.123456&afterId=message");
    await vi.advanceTimersByTimeAsync(3000);
    expect(mocks.batch.mock.calls[0][3]).toEqual({
      at: "2026-01-01T00:00:00.123456",
      id: "message",
    });
    await response.body!.cancel();
    await vi.advanceTimersByTimeAsync(3000);
    expect((await call("afterAt=2026-02-30T00%3A00%3A00.123456&afterId=message")).status).toBe(422);
    expect((await call("afterId=message")).status).toBe(422);
    expect((await call("since=invalid")).status).toBe(422);
  });
});
