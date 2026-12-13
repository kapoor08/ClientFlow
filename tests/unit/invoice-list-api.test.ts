// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InvoiceItem } from "@/server/invoices";
import { buildPaginationMeta } from "@/utils/pagination";
const mocks = vi.hoisted(() => ({ session: vi.fn(), list: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/invoices", () => ({
  listInvoicesForUser: mocks.list,
  createInvoiceForUser: vi.fn(),
}));
import { GET } from "@/app/api/invoices/route";
import { DomainError } from "@/server/domain-errors";
import { toInvoiceListItem } from "@/server/invoices/transport";

const request = (query = "") => new Request(`http://localhost/api/invoices?${query}`);
const stamp = new Date("2026-12-01T12:00:00.000Z");
const invoice: InvoiceItem = {
  id: "invoice",
  number: "INV-1",
  title: "Design",
  status: "draft",
  isManual: true,
  clientId: "client",
  clientName: "Acme",
  lineItems: [],
  notes: "Detail only",
  amountDueCents: 100,
  amountPaidCents: 0,
  currencyCode: "USD",
  invoiceUrl: null,
  dueAt: stamp,
  paidAt: null,
  sentAt: null,
  createdAt: stamp,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "actor" } });
  mocks.list.mockImplementation(async (_user, options) => ({
    invoices: [invoice],
    pagination: buildPaginationMeta(25, options.page, options.pageSize),
  }));
});

describe("CF-101 invoice list HTTP contract", () => {
  it("returns default paging and an explicit ISO projection matching RSC rows", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const result = await response.json();
    expect(result).toEqual({
      invoices: [toInvoiceListItem(invoice)],
      pagination: buildPaginationMeta(25, 1, 10),
    });
    expect(result.invoices[0]).toMatchObject({
      dueAt: stamp.toISOString(),
      createdAt: stamp.toISOString(),
      paidAt: null,
    });
    expect(result.invoices[0]).not.toHaveProperty("notes");
    expect(result.invoices[0]).not.toHaveProperty("lineItems");
  });
  it("passes page, search, status, client, sorting and inclusive date bounds to the authorized service", async () => {
    const response = await GET(
      request(
        "page=2&pageSize=2&q=Design&status=draft&clientId=client&sort=number&order=asc&dateFrom=2026-12-01&dateTo=2026-12-31T23%3A59%3A59%2B00%3A00",
      ),
    );
    expect(response.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith("actor", {
      page: 2,
      pageSize: 2,
      query: "Design",
      status: "draft",
      clientId: "client",
      sort: "number",
      order: "asc",
      dateFrom: new Date("2026-12-01T00:00:00Z"),
      dateTo: new Date("2026-12-31T23:59:59Z"),
    });
    expect((await response.json()).pagination).toEqual(buildPaginationMeta(25, 2, 2));
  });
  it.each([
    "page=0",
    "page=1.5",
    "page=1e2",
    "page=01",
    "page=1&page=2",
    "pageSize=0",
    "pageSize=201",
    "pageSize=2&pageSize=3",
    "page=52&pageSize=200",
    "page=Infinity",
    "sort=__proto__",
    "sort=invalid",
    "order=sideways",
    "q=a&q=b",
    "status=a&status=b",
    "clientId=a&clientId=b",
    "dateFrom=2026-02-30",
    "dateTo=invalid",
    "dateFrom=2026-12-02&dateTo=2026-12-01",
    "dateFrom=2026-12-01&dateFrom=2026-12-02",
  ])("rejects invalid or duplicate queries before list work: %s", async (query) => {
    const response = await GET(request(query));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("retains the requested empty-page metadata when there is no workspace", async () => {
    mocks.list.mockResolvedValue(null);
    const response = await GET(request("page=3&pageSize=2"));
    expect(await response.json()).toEqual({
      invoices: [],
      pagination: buildPaginationMeta(0, 3, 2),
    });
  });
  it("authenticates before query validation and preserves permission denials", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await GET(request("page=bad"))).status).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
    mocks.session.mockResolvedValue({ user: { id: "actor" } });
    mocks.list.mockRejectedValue(DomainError.forbidden());
    expect((await GET(request("page=2"))).status).toBe(403);
  });
});
