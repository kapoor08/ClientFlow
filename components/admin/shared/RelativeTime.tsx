"use client";

import { useSyncExternalStore } from "react";
import { formatDistance } from "date-fns";
import { parseAdminDate, type AdminDateValue } from "@/utils/admin-time";

let currentTime: number | null = null;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function tick() {
  currentTime = Date.now();
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    tick();
    timer = setInterval(tick, 60_000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      timer = undefined;
      currentTime = null;
    }
  };
}

/** Server rendering and the first hydration pass deliberately have no live clock. */
export function useAdminNow() {
  return useSyncExternalStore(
    subscribe,
    () => currentTime,
    () => null,
  );
}

export function RelativeTime({
  value,
  fallback = "—",
}: {
  value: AdminDateValue;
  fallback?: string;
}) {
  const now = useAdminNow();
  const date = parseAdminDate(value);
  if (!date) return <>{fallback}</>;
  const iso = date.toISOString();
  return (
    <time dateTime={iso} title={iso}>
      {now === null ? iso : formatDistance(date, now, { addSuffix: true })}
    </time>
  );
}
