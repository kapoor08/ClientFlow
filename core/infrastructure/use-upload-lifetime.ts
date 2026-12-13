import { useEffect, useRef } from "react";
import { queryTransitionSnapshot, registerTransitionCleanup } from "./query-transition";

/** Component/task lifetime plus an explicit Cancel action. Fresh work after a
 * manual cancellation gets a new signal; retired callers keep their old signal.
 */
export function useUploadLifetime(scope: string) {
  const controller = useRef<AbortController | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    const stop = registerTransitionCleanup(() => {
      active.current = false;
      controller.current?.abort();
      controller.current = null;
    });
    return stop;
  }, [scope]);
  return {
    isActive: () => active.current && !queryTransitionSnapshot().blocked,
    signal: () => {
      if (!active.current || queryTransitionSnapshot().blocked) {
        const retired = new AbortController();
        retired.abort();
        return retired.signal;
      }
      if (!controller.current || controller.current.signal.aborted)
        controller.current = new AbortController();
      return controller.current.signal;
    },
    cancel: () => controller.current?.abort(),
  };
}
