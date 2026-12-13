import { registerTransitionCleanup } from "./query-transition";

/** Upper bound for one browser upload workflow, including signing/finalization. */
export const UPLOAD_TIMEOUT_MS = 120_000;
export type UploadRequestOptions = { signal?: AbortSignal; timeoutMs?: number };

export function isUploadCanceled(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "name" in error && error.name === "AbortError"
  );
}
export function uploadErrorMessage(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "TimeoutError"
  )
    return "Upload timed out. Try again.";
  return error instanceof Error || error instanceof DOMException ? error.message : "Upload failed.";
}

/** Abort transports and fence late completions. Cancellation never promises to
 * undo a server commit. Every phase must check this signal before proceeding.
 */
export async function runUpload<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  options: UploadRequestOptions = {},
  lifetimeSignal?: AbortSignal,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? UPLOAD_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > UPLOAD_TIMEOUT_MS) {
    throw new RangeError(`Upload timeout must be between 1 and ${UPLOAD_TIMEOUT_MS} milliseconds.`);
  }
  const controller = new AbortController();
  // Link both sources explicitly rather than requiring AbortSignal.any.
  const unlink = [options.signal, lifetimeSignal].flatMap((source) => {
    if (!source) return [];
    const cancel = () =>
      controller.abort(source.reason ?? new DOMException("Upload canceled.", "AbortError"));
    source.addEventListener("abort", cancel, { once: true });
    if (source.aborted) cancel();
    return [() => source.removeEventListener("abort", cancel)];
  });
  const retire = registerTransitionCleanup(() =>
    controller.abort(new DOMException("Upload canceled.", "AbortError")),
  );
  const timer = setTimeout(
    () => controller.abort(new DOMException("Upload timed out.", "TimeoutError")),
    timeoutMs,
  );
  let onAbort: () => void = () => {};
  try {
    controller.signal.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(controller.signal.reason);
      controller.signal.addEventListener("abort", onAbort, { once: true });
    });
    const work = Promise.resolve().then(async () => {
      controller.signal.throwIfAborted();
      const result = await operation(controller.signal);
      controller.signal.throwIfAborted();
      return result;
    });
    return await Promise.race([work, aborted]);
  } finally {
    clearTimeout(timer);
    unlink.forEach((remove) => remove());
    controller.signal.removeEventListener("abort", onAbort);
    retire();
  }
}
