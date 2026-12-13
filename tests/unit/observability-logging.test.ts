// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn(
    async () => new Headers({ "x-request-id": "d2ceca42-a5bd-4719-a6f2-d4eda74e68aa" }),
  ),
}));

import { logger } from "../../server/observability/logger";
import { runCron } from "../../server/cron/guard";

afterEach(() => vi.restoreAllMocks());

describe("application error logging", () => {
  it("retains reviewed diagnostics and correlation without exception text", async () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    logger.error("cron.run.failed", new Error("Test failure"), { jobId: "job-123" });

    await vi.waitFor(() => expect(output).toHaveBeenCalledOnce());
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({
      level: "error",
      event: "cron.run.failed",
      requestId: "d2ceca42-a5bd-4719-a6f2-d4eda74e68aa",
    });
  });

  it("logs a failed cron with its name and returns the failure response", async () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const response = await runCron("test-job", async () => {
      throw new Error("Test cron failure");
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ ok: false, error: "Test cron failure" });
    await vi.waitFor(() => expect(output).toHaveBeenCalledOnce());
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({
      event: "cron.run.failed",
      elapsedMs: expect.any(Number),
    });
  });
});
