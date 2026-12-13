// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ session: vi.fn(), billing: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getServerSession: mock.session }));
vi.mock("@/server/billing", () => ({ getBillingContextForUser: mock.billing }));
import { GET } from "@/app/api/billing/route";
beforeEach(() => {
  vi.clearAllMocks();
  mock.session.mockResolvedValue({ user: { id: "actor" } });
  mock.billing.mockResolvedValue({
    invoices: [],
    invoiceHistory: {
      source: "stripe",
      coverage: "partial",
      totalIsExact: false,
      limitations: ["scan_limit"],
    },
  });
});
describe("CF-105 billing HTTP contract", () => {
  it("forwards all filters with strict paging and preserves coverage metadata", async () => {
    const res = await GET(
      new Request(
        "http://localhost/api/billing?status=paid&dateFrom=2026-01-01&dateTo=2026-12-01&page=2&pageSize=20",
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mock.billing).toHaveBeenCalledWith("actor", {
      status: "paid",
      dateFrom: new Date("2026-01-01"),
      dateTo: new Date("2026-12-01"),
      page: 2,
      pageSize: 20,
    });
    expect((await res.json()).invoiceHistory.totalIsExact).toBe(false);
  });
  it.each([
    "page=Infinity",
    "page=-1",
    "page=1&page=2",
    "pageSize=201",
    "status=bad",
    "status=paid&status=open",
    "dateFrom=bad",
    "dateFrom=2026-12-01&dateTo=2026-01-01",
    "dateTo=2026-01-01&dateTo=2026-02-01",
  ])("rejects invalid query %s before service/provider work", async (query) => {
    const res = await GET(new Request(`http://localhost/api/billing?${query}`));
    expect(res.status).toBe(422);
    expect(mock.billing).not.toHaveBeenCalled();
  });
  it("requires authentication before loading billing records", async () => {
    mock.session.mockResolvedValue(null);
    expect((await GET(new Request("http://localhost/api/billing"))).status).toBe(401);
    expect(mock.billing).not.toHaveBeenCalled();
  });
});
