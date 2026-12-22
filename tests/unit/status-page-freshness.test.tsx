import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PublicComponent } from "@/server/status/queries";
const fixture = vi.hoisted(() => ({ components: [] as PublicComponent[] }));
vi.mock("@/server/status/queries", async (original) => ({
  ...(await original<typeof import("@/server/status/queries")>()),
  listActiveComponents: async () => fixture.components,
  listActiveIncidents: async () => [],
  listIncidentsByDay: async () => [{ date: new Date(), incidents: [] }],
}));
vi.mock("@/server/status/uptime-bars", () => ({ getUptimeBarsByComponent: async () => new Map() }));
import StatusPage from "@/app/status/page";
afterEach(cleanup);
it("shows stale monitoring and last-known state instead of an operational banner", async () => {
  fixture.components = [
    {
      id: "fixture",
      slug: "fixture",
      name: "Fixture service",
      description: null,
      currentState: "unknown",
      lastKnownState: "operational",
      freshness: "stale",
      lastCheckedAt: new Date(Date.now() - 600000),
      stateUpdatedAt: new Date(Date.now() - 7200000),
    },
  ];
  render(await StatusPage());
  expect(screen.getByRole("heading", { name: "Service Health Unverified" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("1 of 1 services");
  expect(screen.getByText(/Monitoring stale · Last known state: operational/)).toBeVisible();
  expect(screen.getByText(/Latest recorded check/)).toBeVisible();
  expect(screen.getByText(/State last changed/)).toBeVisible();
  expect(screen.getByText(/No resolved incidents started/)).toBeVisible();
});
it("reports empty monitoring as unverified", async () => {
  fixture.components = [];
  render(await StatusPage());
  expect(screen.getByRole("heading", { name: "Service Health Unverified" })).toBeVisible();
  expect(screen.queryByText("All Systems Operational")).toBeNull();
});
