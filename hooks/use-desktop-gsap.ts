"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type DependencyList,
  type RefObject,
} from "react";

type Engine = typeof import("gsap").default;
type ContextSafe = <T extends (...args: never[]) => unknown>(callback: T) => T;
type Setup = (engine: Engine, contextSafe: ContextSafe) => void | (() => void);

export const desktopMotionMedia =
  "(min-width: 1000px) and (min-height: 720px) and (prefers-reduced-motion: no-preference)";

function subscribeDesktopMotion(changed: () => void) {
  const media = window.matchMedia(desktopMotionMedia);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}
const desktopSnapshot = () => window.matchMedia(desktopMotionMedia).matches;
const serverSnapshot = () => false;

/** Keep desktop enhancements out of the mobile download and revert them on resize. */
export function useDesktopGsap(
  setup: Setup,
  {
    scope,
    dependencies = [],
  }: {
    scope: RefObject<HTMLElement | null>;
    dependencies?: DependencyList;
    revertOnUpdate?: boolean;
  },
) {
  const latest = useRef(setup);
  const [engine, setEngine] = useState<Engine | null>(null);
  const eligible = useSyncExternalStore(subscribeDesktopMotion, desktopSnapshot, serverSnapshot);
  useLayoutEffect(() => {
    latest.current = setup;
  });

  useEffect(() => {
    if (!eligible) return;
    let disposed = false;
    void import("gsap").then(({ default: gsap }) => {
      if (!disposed) setEngine(() => gsap);
    });
    return () => {
      disposed = true;
    };
  }, [eligible]);

  useEffect(() => {
    if (!eligible || !engine) return;
    const context = engine.context(
      (current) =>
        latest.current(engine, (callback) => current.add("safe", callback) as typeof callback),
      scope,
    );
    return () => context.revert();
    // This hook accepts an explicit dependency list, like GSAP's scoped hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible, engine, scope, ...dependencies]);
}
