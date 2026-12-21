"use client";

import { useEffect, useState } from "react";
import type { ScrollTrigger } from "gsap/ScrollTrigger";

const desktopMotion =
  "(min-width: 1000px) and (min-height: 720px) and (prefers-reduced-motion: no-preference)";

export function useDesktopScrollTrigger() {
  const [plugin, setPlugin] = useState<typeof ScrollTrigger | null>(null);
  useEffect(() => {
    let disposed = false;
    const media = window.matchMedia(desktopMotion);
    const load = () => {
      if (!media.matches) return;
      void Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(
        ([{ default: gsap }, { ScrollTrigger }]) => {
          if (disposed || !media.matches) return;
          gsap.registerPlugin(ScrollTrigger);
          setPlugin(() => ScrollTrigger);
        },
      );
    };
    load();
    media.addEventListener("change", load);
    return () => {
      disposed = true;
      media.removeEventListener("change", load);
    };
  }, []);
  return plugin;
}

export function refreshDesktopScrollTrigger() {
  if (!window.matchMedia(desktopMotion).matches) return;
  void import("gsap/ScrollTrigger").then(({ ScrollTrigger }) => ScrollTrigger.refresh());
}
