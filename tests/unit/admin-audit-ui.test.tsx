import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams(
      "source=platform&actor=Synthetic&q=change&entityType=subscription&dateFrom=2020-01-01&dateTo=2020-01-02&page=2",
    ),
}));
import { AuditLogsTable } from "@/components/admin/audit-logs/AuditLogsTable";
import { buildPaginationMeta } from "@/utils/pagination";
import type { AdminAuditLogRow } from "@/server/admin/audit-logs";
const row: AdminAuditLogRow = {
  id: "platform:fixture",
  source: "platform",
  action: "change_subscription_plan",
  entityType: "subscription",
  entityId: "full-target-identifier",
  ipAddress: null,
  metadata: null,
  beforeSnapshot: { planId: "old" },
  afterSnapshot: { planId: "new" },
  reason: "Customer requested upgrade",
  outcome: "recorded",
  createdAt: new Date("2020-01-01T00:00:00.000Z"),
  actorName: "Synthetic admin",
  actorEmail: "admin@example.invalid",
  orgName: "Synthetic org",
};
afterEach(cleanup);
const show = (value = row) =>
  render(
    <NuqsTestingAdapter>
      <AuditLogsTable data={[value]} pagination={buildPaginationMeta(1, 1, 20)} />
    </NuqsTestingAdapter>,
  );
describe("reviewed platform audit UI", () => {
  it("shows source, full target, reason and reviewed before/after state", async () => {
    show();
    expect(screen.getByText("Platform admin")).toBeVisible();
    expect(screen.getByText(/full-target-identifier/)).toBeVisible();
    await userEvent.click(screen.getByText("View audit details"));
    expect(screen.getByText("Reason: Customer requested upgrade")).toBeVisible();
    expect(screen.getByText(/Recorded \(outcome not established\)/)).toBeVisible();
    expect(screen.getByText(/"old"/)).toBeVisible();
    expect(screen.getByText(/"new"/)).toBeVisible();
    expect(screen.getByText("2020-01-01 00:00:00 UTC")).toBeVisible();
  });
  it("preserves all audit filters, including source, on CSV export", () => {
    show();
    const link = screen.getByRole("link", { name: "Export CSV" });
    const url = new URL(link.getAttribute("href")!, "http://localhost");
    for (const [key, value] of Object.entries({
      source: "platform",
      actor: "Synthetic",
      q: "change",
      entityType: "subscription",
      dateFrom: "2020-01-01",
      dateTo: "2020-01-02",
    }))
      expect(url.searchParams.get(key)).toBe(value);
    expect(url.searchParams.has("page")).toBe(false);
  });
  it("renders completed status only for an explicitly supplied completed outcome", async () => {
    show({ ...row, outcome: "completed" });
    await userEvent.click(screen.getByText("View audit details"));
    expect(screen.getByText("Outcome: Completed")).toBeVisible();
  });
});
