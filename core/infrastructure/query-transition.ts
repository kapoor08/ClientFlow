import type { QueryClient } from "@tanstack/react-query";

const clients = new Map<QueryClient, number>();
const listeners = new Set<() => void>();
const cleanups = new Set<() => void>();
const initial = { version: 0, blocked: false };
let state = initial;
export const queryTransitionSnapshot = () => state;
export const queryTransitionServerSnapshot = () => initial;
export function subscribeQueryTransition(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** Close document-private streams/timers synchronously before cookie changes.
 * The returned disposer also serves as an idempotent component cleanup.
 */
export function registerTransitionCleanup(cleanup: () => void) {
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cleanups.delete(dispose);
    // One broken resource must not prevent other streams/caches being retired.
    try {
      cleanup();
    } catch {
      /* Continue retiring the document. */
    }
  };
  if (state.blocked) dispose();
  else cleanups.add(dispose);
  return dispose;
}
function discard(client: QueryClient) {
  // Cancellation also fences transports that ignore AbortSignal. An already
  // committed mutation cannot be canceled or rolled back here.
  void client.cancelQueries().catch(() => {});
  client.clear();
}
export function registerQueryClient(client: QueryClient) {
  clients.set(client, (clients.get(client) ?? 0) + 1);
  return () => {
    const remaining = (clients.get(client) ?? 1) - 1;
    if (remaining) clients.set(client, remaining);
    else clients.delete(client);
    queueMicrotask(() => {
      if (!clients.has(client)) discard(client);
    });
  };
}
/** Suspend before changing cookies; restoration mounts fresh client instances. */
export function beginQueryTransition() {
  if (typeof window === "undefined")
    throw new Error("Query transitions require a browser document.");
  if (state.blocked) throw new Error("A session/workspace transition is already in progress.");
  const ticket = { version: state.version + 1, blocked: true };
  const retiring = [...clients.keys()];
  state = ticket;
  [...cleanups].forEach((dispose) => dispose());
  listeners.forEach((listener) => listener());
  retiring.forEach(discard);
  return {
    restore() {
      if (state !== ticket) return;
      state = { version: ticket.version + 1, blocked: false };
      listeners.forEach((listener) => listener());
    },
  };
}
