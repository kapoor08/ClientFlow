export type TurnstileApi = {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark" | "auto";
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
      "timeout-callback"?: () => void;
      "unsupported-callback"?: () => void;
      "response-field"?: boolean;
      retry?: "auto" | "never";
      "refresh-expired"?: "auto" | "manual" | "never";
      "refresh-timeout"?: "auto" | "manual" | "never";
      appearance?: "always" | "execute" | "interaction-only";
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SCRIPT_TIMEOUT_MS = 15_000;
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
type Attempt = { promise: Promise<TurnstileApi>; users: number; fail: () => void };
let pending: Attempt | null = null;

/** Share in-flight loading, not failures. A failed or abandoned attempt removes
 * only its own script/listeners/timer, so the next acquisition can retry. */
export function acquireTurnstile(): { promise: Promise<TurnstileApi>; release: () => void } {
  const ready = window.turnstile;
  if (ready && typeof ready.render === "function" && typeof ready.remove === "function")
    return { promise: Promise.resolve(ready), release: () => {} };
  let attempt = pending;
  if (!attempt) {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.dataset.clientflowTurnstile = "";
    let resolve!: (api: TurnstileApi) => void, reject!: (error: Error) => void;
    const promise = new Promise<TurnstileApi>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    let settled = false;
    const finish = (api?: TurnstileApi) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.removeEventListener("load", loaded);
      script.removeEventListener("error", failed);
      if (pending === created) pending = null;
      if (api) resolve(api);
      else {
        script.remove();
        reject(new Error("Security verification unavailable."));
      }
    };
    const loaded = () => {
      const api = window.turnstile;
      finish(
        api && typeof api.render === "function" && typeof api.remove === "function"
          ? api
          : undefined,
      );
    };
    const failed = () => finish();
    const created: Attempt = { promise, users: 0, fail: failed };
    pending = created;
    attempt = created;
    const timer = setTimeout(failed, TURNSTILE_SCRIPT_TIMEOUT_MS);
    script.addEventListener("load", loaded);
    script.addEventListener("error", failed);
    try {
      document.head.appendChild(script);
    } catch {
      failed();
    }
  }
  const owned = attempt;
  owned.users++;
  let released = false;
  return {
    promise: owned.promise,
    release: () => {
      if (released) return;
      released = true;
      owned.users--;
      // React Strict Mode can resubscribe before this microtask.
      queueMicrotask(() => {
        if (!owned.users && pending === owned) owned.fail();
      });
    },
  };
}
