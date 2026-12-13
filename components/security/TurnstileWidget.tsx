"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { acquireTurnstile } from "./turnstile-script";

type Props = {
  /** A single React-owned form field; provider-generated fields are disabled. */
  name?: string;
  onToken?: (token: string) => void;
  className?: string;
};

/** Unconfigured development retains its existing no-widget behavior. */
export function TurnstileWidget(props: Props) {
  const { resolvedTheme } = useTheme();
  const sitekey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const theme = resolvedTheme === "dark" ? "dark" : "light";
  if (!sitekey) return null;
  return (
    <TurnstileSession key={`${sitekey}:${theme}`} {...props} sitekey={sitekey} theme={theme} />
  );
}

function TurnstileSession({
  name = "cf-turnstile-response",
  onToken,
  className,
  sitekey,
  theme,
}: Props & { sitekey: string; theme: "light" | "dark" }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tokenCallback = useRef(onToken);
  useEffect(() => {
    tokenCallback.current = onToken;
  }, [onToken]);
  const [token, setToken] = useState("");
  const [phase, setPhase] = useState<"loading" | "ready" | "verified" | "failed">("loading");
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const inputId = useId();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let active = true,
      invalidated = false;
    let widgetId: string | null = null;
    let api: Awaited<ReturnType<typeof acquireTurnstile>["promise"]> | undefined;
    const loader = acquireTurnstile();
    const fail = (message: string) => {
      if (!active) return;
      invalidated = true;
      setToken("");
      tokenCallback.current?.("");
      setFailure(message);
      setPhase("failed");
    };
    loader.promise
      .then((loaded) => {
        if (!active) return;
        api = loaded;
        setPhase("ready");
        widgetId = api.render(container, {
          sitekey,
          theme,
          "response-field": false,
          retry: "never",
          "refresh-expired": "never",
          "refresh-timeout": "never",
          callback: (value) => {
            if (!active || invalidated) return;
            if (!value) {
              fail("Security verification failed. Please try again.");
              return;
            }
            setToken(value);
            tokenCallback.current?.(value);
            setPhase("verified");
          },
          "expired-callback": () => fail("Security verification expired. Please try again."),
          "error-callback": () => fail("Security verification failed. Please try again."),
          "timeout-callback": () => fail("Security verification timed out. Please try again."),
          "unsupported-callback": () =>
            fail("Security verification is unavailable in this browser. Please try again."),
        });
        if (typeof widgetId !== "string" || !widgetId)
          fail("Security verification failed. Please try again.");
      })
      .catch(() => fail("Unable to load security verification. Please retry."));
    return () => {
      active = false;
      loader.release();
      if (widgetId !== null && api) {
        try {
          api.remove(widgetId);
        } catch {
          /* Clear the owned container below. */
        }
      }
      container.replaceChildren();
      tokenCallback.current?.("");
    };
  }, [sitekey, theme, attempt]);

  return (
    <div className={className}>
      {phase === "loading" && (
        <p role="status" className="text-muted-foreground text-sm">
          Loading security verification…
        </p>
      )}
      <div ref={containerRef} />
      <input id={inputId} type="hidden" name={name} value={token} readOnly />
      {phase === "failed" && (
        <div>
          <p role="alert" className="text-danger text-sm">
            {failure}
          </p>
          <button
            type="button"
            className="text-primary focus-visible:ring-ring rounded px-1 py-1 text-sm underline focus-visible:ring-2"
            onClick={() => {
              setToken("");
              tokenCallback.current?.("");
              setFailure("");
              setPhase("loading");
              setAttempt((value) => value + 1);
            }}
          >
            Retry security verification
          </button>
        </div>
      )}
    </div>
  );
}
