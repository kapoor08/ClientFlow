import { afterEach, describe, expect, it, vi } from "vitest";
import {
  runUpload,
  UPLOAD_TIMEOUT_MS,
  uploadErrorMessage,
} from "@/core/infrastructure/upload-request";
import { beginQueryTransition } from "@/core/infrastructure/query-transition";
let transition: ReturnType<typeof beginQueryTransition> | undefined;
afterEach(() => {
  transition?.restore();
  transition = undefined;
  vi.useRealTimers();
});
describe("CF-070 bounded upload lifetime", () => {
  it("settles caller cancellation even if the operation ignores its signal", async () => {
    const controller = new AbortController();
    let received!: AbortSignal;
    const work = runUpload(
      (signal) => {
        received = signal;
        return new Promise(() => {});
      },
      { signal: controller.signal },
    );
    const rejection = expect(work).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    controller.abort();
    await rejection;
    expect(received.aborted).toBe(true);
  });
  it("does not start work for pre-aborted callers", async () => {
    const controller = new AbortController();
    controller.abort();
    const operation = vi.fn();
    await expect(runUpload(operation, { signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(operation).not.toHaveBeenCalled();
  });
  it("aborts and rejects at the default two-minute upper bound", async () => {
    vi.useFakeTimers();
    let received!: AbortSignal;
    const pending = runUpload((signal) => {
      received = signal;
      return new Promise(() => {});
    });
    const rejection = expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS);
    await rejection;
    expect(received.aborted).toBe(true);
    expect(uploadErrorMessage(received.reason)).toBe("Upload timed out. Try again.");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("supports shorter deadlines and ignores late success", async () => {
    vi.useFakeTimers();
    let resolve!: (value: string) => void;
    const pending = runUpload(
      () =>
        new Promise<string>((r) => {
          resolve = r;
        }),
      { timeoutMs: 50 },
    );
    const rejection = expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(50);
    await rejection;
    resolve("late");
    await Promise.resolve();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("retires uploads synchronously before session/workspace cookie changes", async () => {
    let received!: AbortSignal;
    const pending = runUpload((signal) => {
      received = signal;
      return new Promise(() => {});
    });
    const rejection = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    transition = beginQueryTransition();
    expect(received.aborted).toBe(true);
    await rejection;
    const operation = vi.fn();
    await expect(runUpload(operation)).rejects.toMatchObject({ name: "AbortError" });
    expect(operation).not.toHaveBeenCalled();
  });
  it("cleans timers/listeners after success and error", async () => {
    vi.useFakeTimers();
    const controller = new AbortController(),
      remove = vi.spyOn(controller.signal, "removeEventListener");
    expect(await runUpload(async () => "saved", { signal: controller.signal })).toBe("saved");
    await expect(
      runUpload(async () => {
        throw new Error("Rejected");
      }),
    ).rejects.toThrow("Rejected");
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([0, -1, NaN, Infinity, UPLOAD_TIMEOUT_MS + 1])(
    "rejects an invalid/unbounded deadline %s",
    async (timeoutMs) => {
      const operation = vi.fn();
      await expect(runUpload(operation, { timeoutMs })).rejects.toBeInstanceOf(RangeError);
      expect(operation).not.toHaveBeenCalled();
    },
  );
});
