import { expect, it } from "vitest";
import { checkFreshness } from "@/server/status/freshness";
import { deriveBannerState, latestProbeCheck, type PublicComponent } from "@/server/status/queries";
const now = new Date("2026-12-22T12:00:00Z");
it("distinguishes missing, stale, invalid, future and current monitoring", () => {
  expect(checkFreshness(null, now)).toBe("missing");
  expect(checkFreshness(new Date(now.getTime() - 180000), now)).toBe("fresh");
  expect(checkFreshness(new Date(now.getTime() - 180001), now)).toBe("stale");
  expect(checkFreshness(new Date(now.getTime() + 6000), now)).toBe("stale");
  expect(checkFreshness(new Date(NaN), now)).toBe("stale");
});
it("does not claim healthy for absent monitoring or use state-transition time as check time", () => {
  const c = {
    id: "fixture",
    slug: "fixture",
    name: "Fixture",
    description: null,
    currentState: "unknown",
    lastKnownState: "operational",
    freshness: "stale",
    lastCheckedAt: new Date(now.getTime() - 600000),
    stateUpdatedAt: now,
  } satisfies PublicComponent;
  expect(deriveBannerState([])).toBe("unknown");
  expect(deriveBannerState([c])).toBe("unknown");
  expect(latestProbeCheck([c])).toEqual(c.lastCheckedAt);
  expect(deriveBannerState([{ ...c, currentState: "outage" }])).toBe("outage");
});
