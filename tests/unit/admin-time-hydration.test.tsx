import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot, type Root } from "react-dom/client";
import { StrictMode } from "react";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { RelativeTime } from "@/components/admin/shared/RelativeTime";
import { adminTimestamp } from "@/utils/admin-time";
import { buildPaginationMeta } from "@/utils/pagination";
import type { AdminApiKeyRow } from "@/server/admin/api-keys";
import type { BillingWebhookEventRow } from "@/server/admin/billing-webhook-events";
import type { AdminTicketRow } from "@/server/admin/support";
import { BillingWebhookEventsTable } from "@/components/admin/billing-webhook-events/BillingWebhookEventsTable";
import { SupportTicketsTable } from "@/components/admin/support/SupportTicketsTable";

vi.mock("@/components/admin/api-keys/ApiKeyActions", () => ({
  ApiKeyActions: ({ isActive }: { isActive: boolean }) => (
    <button disabled={!isActive}>Revoke fixture</button>
  ),
}));
import { ApiKeysTable } from "@/components/admin/api-keys/ApiKeysTable";

const created = "2026-12-15T12:00:00.000Z";
const roots: Root[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T12:03:00Z"));
});
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});
async function hydrateAcrossBoundary(tree: React.ReactNode) {
  const container = document.createElement("div");
  container.innerHTML = renderToString(tree);
  document.body.append(container);
  const before = container.innerHTML;
  vi.setSystemTime(new Date("2026-12-15T12:04:01Z"));
  const recover = vi.fn();
  await act(async () => {
    roots.push(hydrateRoot(container, tree, { onRecoverableError: recover }));
  });
  expect(recover).not.toHaveBeenCalled();
  return { container, before };
}
describe("admin timestamp hydration", () => {
  it("renders an exact UTC timestamp on the server regardless of the render clock", () => {
    const first = renderToString(<RelativeTime value={created} />);
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
    expect(renderToString(<RelativeTime value={created} />)).toBe(first);
    expect(
      new DOMParser()
        .parseFromString(first, "text/html")
        .querySelector("time")
        ?.getAttribute("datetime"),
    ).toBe(created);
    expect(first).toContain(`>${created}</time>`);
  });
  it("hydrates across a minute boundary without regeneration, then shows relative time", async () => {
    const { container, before } = await hydrateAcrossBoundary(<RelativeTime value={created} />);
    expect(before).toContain(created);
    expect(container.textContent).toBe("4 minutes ago");
    expect(container.querySelector("time")).toHaveAttribute("title", created);
    act(() => vi.advanceTimersByTime(60_000));
    expect(container.textContent).toBe("5 minutes ago");
  });
  it("uses one timer for many timestamps and releases it on unmount in Strict Mode", () => {
    const result = render(
      <StrictMode>
        {Array.from({ length: 50 }, (_, i) => (
          <RelativeTime key={i} value={created} />
        ))}
      </StrictMode>,
    );
    expect(vi.getTimerCount()).toBe(1);
    result.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("resets the initial snapshot after an earlier mounted view has used the clock", async () => {
    const first = render(<RelativeTime value={created} />);
    first.unmount();
    const { before } = await hydrateAcrossBoundary(<RelativeTime value={created} />);
    expect(before).toContain(`>${created}</time>`);
  });
  it.each([null, undefined, "invalid-date"])(
    "handles unavailable timestamps: %s",
    async (value) => {
      const { container } = await hydrateAcrossBoundary(
        <RelativeTime value={value} fallback="Never" />,
      );
      expect(container.textContent).toBe("Never");
      expect(container.querySelector("time")).toBeNull();
    },
  );
  it("updates future timestamps and timestamp prop changes", () => {
    const view = render(<RelativeTime value="2026-12-15T12:05:00Z" />);
    expect(view.container.textContent).toBe("in 2 minutes");
    view.rerender(<RelativeTime value={created} />);
    expect(view.container.textContent).toBe("3 minutes ago");
  });
  it("normalizes explicit timezone offsets and handles invalid absolute dates", () => {
    expect(adminTimestamp("2026-12-15T01:30:00+05:30")).toBe("2026-12-14T20:00:00.000Z");
    expect(adminTimestamp(null)).toBe("—");
    expect(adminTimestamp("invalid")).toBe("—");
    expect(adminTimestamp("2026-12-15T01:30:00")).toBe("2026-12-15T01:30:00.000Z");
    expect(adminTimestamp("12/15/2026")).toBe("—");
  });
  it("hydrates API key creation and expiry across a boundary without enabling expired-key actions", async () => {
    const row: AdminApiKeyRow = {
      id: "fixture",
      name: "Monitoring",
      keyPrefix: "cf_fixture",
      orgName: "Fixture",
      creatorName: null,
      creatorEmail: null,
      createdAt: new Date(created),
      lastUsedAt: null,
      revokedAt: null,
      expiresAt: new Date("2026-12-15T12:03:30Z"),
    };
    const { before } = await hydrateAcrossBoundary(
      <NuqsTestingAdapter>
        <ApiKeysTable data={[row]} pagination={buildPaginationMeta(1, 1, 20)} />
      </NuqsTestingAdapter>,
    );
    expect(before).toContain("checking");
    expect(screen.getByText("expired")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke fixture" })).toBeDisabled();
  });
  it("hydrates an expired processing lease before enabling replay, without making a request", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const row: BillingWebhookEventRow = {
      id: "receipt",
      eventId: "event",
      eventType: "invoice.paid",
      receivedAt: new Date(created),
      processedAt: null,
      processingError: null,
      processingState: "processing",
      leaseExpiresAt: new Date("2026-12-15T12:03:30Z"),
      pendingEffects: 0,
      uncertainEffects: 0,
    };
    const { before } = await hydrateAcrossBoundary(
      <NuqsTestingAdapter>
        <BillingWebhookEventsTable data={[row]} pagination={buildPaginationMeta(1, 1, 20)} />
      </NuqsTestingAdapter>,
    );
    expect(before).toContain("processing");
    expect(screen.getByText("interrupted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replay" })).toBeEnabled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("hydrates an SLA deadline crossing before displaying the breach indicator", async () => {
    const row: AdminTicketRow = {
      id: "ticket",
      subject: "Support fixture",
      status: "open",
      priority: "normal",
      category: "general",
      orgId: "org",
      orgName: "Fixture",
      createdByName: null,
      assignedAdminName: null,
      messageCount: 0,
      lastActivityAt: new Date(created),
      firstResponseDueAt: new Date("2026-12-15T12:03:30Z"),
      firstRespondedAt: null,
      escalationLevel: 0,
      createdAt: new Date(created),
    };
    const { before } = await hydrateAcrossBoundary(
      <NuqsTestingAdapter>
        <SupportTicketsTable data={[row]} pagination={buildPaginationMeta(1, 1, 20)} />
      </NuqsTestingAdapter>,
    );
    expect(before).not.toContain(">SLA<");
    expect(screen.getByText("SLA")).toBeInTheDocument();
  });
});
