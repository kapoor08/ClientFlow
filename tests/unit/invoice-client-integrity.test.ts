// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { getInvoiceReadAccess } from "@/server/invoices/read-access";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  context: vi.fn(),
  session: vi.fn(),
  audit: vi.fn(),
  key: vi.fn(),
  rate: vi.fn(),
  usage: vi.fn(),
  render: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.execute,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("@/server/auth/api-key-auth", () => ({
  validateApiKey: mocks.key,
  markApiKeyUsed: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/server/auth/organization-api-access", () => ({
  assertOrganizationApiAccess: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/server/rate-limit", () => ({
  apiKeyRatelimit: { limit: mocks.rate },
  incrementApiKeyMonthlyUsage: mocks.usage,
}));
vi.mock("@/server/security/ip-allowlist", () => ({
  assertIpAllowedForUser: vi.fn(),
  assertIpAllowedForOrg: vi.fn(),
  IpAllowlistError: class extends Error {},
}));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  PlanLimitError: class extends Error {},
}));
vi.mock("@react-pdf/renderer", () => ({ renderToBuffer: mocks.render }));
vi.mock("@/components/invoices/InvoicePDFDocument", () => ({ InvoicePDFDocument: () => null }));
import { clients as clientsTable, invoices as invoicesTable } from "@/db/schema";
import {
  createInvoiceForUser,
  updateInvoiceForUser,
  listInvoicesForUser,
  getInvoiceForUser,
  getInvoicePDFDataForUser,
  type InvoiceFormValues,
} from "@/server/invoices";
import { POST, GET } from "@/app/api/invoices/route";
import { PATCH, GET as detailGet } from "@/app/api/invoices/[id]/route";
import { GET as pdfGet } from "@/app/api/invoices/[id]/pdf/route";
import { GET as v1Get } from "@/app/api/v1/invoices/route";
type Row = Record<string, unknown>;
let invoices: Row[], zeroUpdate: boolean;
let seller: Row;
const clients: Row[] = [
  {
    id: "client-a",
    organization_id: "org-a",
    name: "Own Client",
    contact_email: "own@example.com",
    contact_phone: "111",
    deleted_at: null,
  },
  { id: "client-a2", organization_id: "org-a", name: "Replacement", deleted_at: null },
  {
    id: "client-b",
    organization_id: "org-b",
    name: "Foreign Private Name",
    contact_email: "secret@example.com",
    contact_phone: "999",
    deleted_at: null,
  },
  {
    id: "deleted-client",
    organization_id: "org-a",
    name: "Deleted Private Name",
    contact_email: "deleted@example.com",
    contact_phone: "333",
    deleted_at: "2026-11-01",
  },
];
const input: InvoiceFormValues = {
  clientId: "client-a",
  title: "Consulting",
  lineItems: [{ description: "Work", quantity: 2, unitPriceCents: 1000 }],
};
function row(id: string, clientId: string | null, org = "org-a", manual = true): Row {
  return {
    id,
    organization_id: org,
    client_id: clientId,
    is_manual: manual,
    number: `INV-${id}`,
    title: "Historical invoice",
    status: "draft",
    line_items: input.lineItems,
    amount_due_cents: 2000,
    amount_paid_cents: 0,
    currency_code: "USD",
    // PostgreSQL timestamp-without-time-zone driver values have no UTC suffix.
    created_at: "2026-11-01 00:00:00.000",
    updated_at: "2026-11-01 00:00:00.000",
  };
}
function equalParam(sql: string, params: unknown[], table: string, field: string, required = true) {
  const match = sql.match(new RegExp(`"${table}"\\."${field}" = \\$(\\d+)`));
  if (required) expect(match, `${table}.${field}`).not.toBeNull();
  return match ? params[Number(match[1]) - 1] : undefined;
}
function projection(sql: string, data: Row, client?: Row) {
  const selected = sql.slice(
    sql.startsWith("select ") ? 7 : sql.indexOf(" returning ") + 11,
    sql.startsWith("select ") ? sql.indexOf(" from ") : undefined,
  );
  return selected.split(", ").map((field) => {
    const qualified = field.match(/"(\w+)"\."(\w+)"/);
    if (qualified) return (qualified[1] === "clients" ? client : data)?.[qualified[2]] ?? null;
    const column = field.match(/"(\w+)"/);
    return column ? (data[column[1]] ?? null) : null;
  });
}
function execute(sql: string, params: unknown[]) {
  if (sql.startsWith('insert into "invoices"')) {
    const insert = sql.match(/\(([^)]+)\) values \(([^)]+)\)/)!;
    const columns = [...insert[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
    const values = insert[2].split(", ").map((value) => {
      const match = value.match(/\$(\d+)/);
      return match ? params[Number(match[1]) - 1] : null;
    });
    const created = Object.fromEntries(columns.map((col, i) => [col, values[i]]));
    created.number ??= "INV-FIXTURE";
    for (const key of ["line_items", "tax_breakdown"])
      if (typeof created[key] === "string") created[key] = JSON.parse(created[key] as string);
    invoices.push(created);
    return { rows: [projection(sql, created)] };
  }
  if (sql.startsWith('update "invoices"')) {
    const org = equalParam(sql, params, "invoices", "organization_id");
    const id = equalParam(sql, params, "invoices", "id");
    expect(equalParam(sql, params, "invoices", "is_manual")).toBe(true);
    expect(sql).toContain(" returning ");
    const invoice = invoices.find((r) => r.id === id && r.organization_id === org && r.is_manual);
    if (!invoice || zeroUpdate) return { rows: [] };
    for (const field of sql.slice(sql.indexOf(" set ") + 5, sql.indexOf(" where ")).split(", ")) {
      const match = field.match(/"(\w+)" = \$(\d+)/);
      if (match) {
        const value = params[Number(match[2]) - 1];
        invoice[match[1]] =
          ["line_items", "tax_breakdown"].includes(match[1]) && typeof value === "string"
            ? JSON.parse(value)
            : value;
      }
    }
    return { rows: [projection(sql, invoice)] };
  }
  expect(sql).toMatch(/^select /);
  if (sql.includes('from "organizations"')) {
    equalParam(sql, params, "organizations", "id");
    return { rows: [projection(sql, seller)] };
  }
  if (sql.includes('from "clients"')) {
    const id = equalParam(sql, params, "clients", "id");
    const org = equalParam(sql, params, "clients", "organization_id");
    expect(sql).toContain('"clients"."deleted_at" is null');
    return {
      rows: clients
        .filter((c) => c.id === id && c.organization_id === org && !c.deleted_at)
        .map((c) => [c.id]),
    };
  }
  const org = equalParam(sql, params, "invoices", "organization_id");
  const id = equalParam(sql, params, "invoices", "id", false);
  const joined = sql.includes('left join "clients"');
  if (joined) {
    expect(sql).toContain('"invoices"."client_id" = "clients"."id"');
    expect(sql).toContain('"invoices"."organization_id" = "clients"."organization_id"');
    expect(sql).toContain('"clients"."deleted_at" is null');
  }
  let selected = invoices.filter(
    (r) => r.organization_id === org && (id === undefined || r.id === id),
  );
  const clientFor = (r: Row) =>
    clients.find(
      (c) => c.id === r.client_id && c.organization_id === r.organization_id && !c.deleted_at,
    );
  const pattern = params.find((p) => typeof p === "string" && p.startsWith("%")) as
    | string
    | undefined;
  if (pattern) {
    const q = pattern.slice(1, -1).toLowerCase();
    selected = selected.filter((r) =>
      [r.title, r.number, clientFor(r)?.name].some(
        (v) => typeof v === "string" && v.toLowerCase().includes(q),
      ),
    );
  }
  if (sql.includes("count(*)")) return { rows: [[selected.length]] };
  return { rows: selected.map((r) => projection(sql, r, joined ? clientFor(r) : undefined)) };
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
function request(values: unknown, method = "POST") {
  return new Request("http://localhost/api/invoices", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(values),
  });
}
beforeEach(() => {
  seller = { name: "Workspace A", gstin: null, gst_state_code: null, gst_legal_name: null };
  vi.clearAllMocks();
  zeroUpdate = false;
  invoices = [
    row("invoice-a", "client-a"),
    row("invoice-b", "client-b", "org-b"),
    row("legacy-foreign", "client-b"),
    row("legacy-missing", "missing-client"),
    row("legacy-deleted", "deleted-client"),
    row("stripe", null, "org-a", false),
  ];
  mocks.execute.mockImplementation(execute);
  mocks.context.mockImplementation(async (userId: string) => ({
    organizationId: userId === "actor-b" ? "org-b" : "org-a",
    organizationName: "Workspace A",
    roleKey: "owner",
    canManageSettings: true,
    currencyCode: "USD",
  }));
  mocks.session.mockResolvedValue({ user: { id: "actor-a" } });
  mocks.audit.mockResolvedValue(undefined);
  mocks.key.mockResolvedValue({ organizationId: "org-a", keyId: "key-a" });
  mocks.rate.mockResolvedValue({ success: true });
  mocks.usage.mockResolvedValue(undefined);
  mocks.render.mockImplementation(async (element: { props: { data: unknown } }) =>
    Buffer.from(JSON.stringify(element.props.data)),
  );
});
describe("invoice client writes", () => {
  it("captures manual GST and retains its basis across settings changes and draft line edits", async () => {
    seller = {
      name: "Workspace A",
      gstin: "27AAACR5055K1Z5",
      gst_state_code: "27",
      gst_legal_name: "Original legal name",
    };
    const response = await POST(
      request({ ...input, currencyCode: "INR", tax: { mode: "gst18", buyerStateCode: "27" } }),
    );
    expect(response.status).toBe(201);
    const { invoiceId } = await response.json();
    const created = invoices.find((i) => i.id === invoiceId)!;
    expect(created).toMatchObject({
      subtotal_cents: 2000,
      amount_due_cents: 2360,
      gstin_at_invoice: "27AAACR5055K1Z5",
      hsn_sac_code: "998314",
      tax_breakdown: {
        cgstCents: 180,
        sgstCents: 180,
        igstCents: 0,
        manual: { sellerName: "Original legal name" },
      },
    });
    seller.gst_state_code = "29";
    seller.gstin = "29AAACR5055K1Z5";
    seller.gst_legal_name = "Changed";
    await updateInvoiceForUser("actor-a", invoiceId, {
      lineItems: [{ description: "More", quantity: 1, unitPriceCents: 4000 }],
    });
    expect(created).toMatchObject({
      amount_due_cents: 4720,
      tax_breakdown: {
        regime: "intra_state",
        manual: { sellerName: "Original legal name", sellerStateCode: "27" },
      },
    });
    const detail = await detailGet(new Request("http://localhost"), params(invoiceId));
    expect(await detail.json()).toMatchObject({
      subtotalCents: 4000,
      amountDueCents: 4720,
      taxBreakdown: { manual: { sellerName: "Original legal name" } },
    });
    const pdf = await pdfGet(new Request("http://localhost/api/invoices/x/pdf"), params(invoiceId));
    expect(pdf.status).toBe(200);
    expect(mocks.render.mock.calls[0][0].props.data.invoice.taxBreakdown.manual.sellerName).toBe(
      "Original legal name",
    );
  });
  it("rejects missing seller setup, ambiguous supply data and tax-inclusive overflow before allocation", async () => {
    for (const tax of [
      { mode: "gst18", buyerStateCode: "27" },
      { mode: "exempt", buyerStateCode: "27", reason: "" },
      { mode: "gst18" },
    ]) {
      expect((await POST(request({ ...input, currencyCode: "INR", tax }))).status).toBe(422);
    }
    expect(invoices).toHaveLength(6);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it.each(["sent", "paid", "void"])(
    "rejects generic status %s without a business mutation",
    async (status) => {
      const before = structuredClone(invoices);
      expect((await PATCH(request({ status }, "PATCH"), params("invoice-a"))).status).toBe(422);
      expect(invoices).toEqual(before);
      expect(mocks.audit).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["mark_sent", "sent"],
    ["mark_paid", "paid"],
    ["void", "void"],
  ])("executes the explicit %s action with one tenant-scoped UPDATE", async (action, status) => {
    const response = await PATCH(request({ action }, "PATCH"), params("invoice-a"));
    expect(response.status).toBe(200);
    expect(invoices[0].status).toBe(status);
    expect(mocks.execute).toHaveBeenCalledOnce();
    expect(mocks.execute.mock.calls[0][0]).toMatch(/^update "invoices"/);
    expect(mocks.execute.mock.calls[0][0]).not.toMatch(/"amount_paid_cents" =/);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ amountCents: 2000 }) }),
    );
  });
  it.each([
    { organizationId: "org-b" },
    { createdByUserId: "actor-b" },
    { isManual: false },
    { amountDueCents: 1 },
  ])("rejects server-owned create fields %j", async (fields) => {
    expect((await POST(request({ ...input, ...fields }))).status).toBe(422);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it.each([
    { title: 42 },
    { lineItems: [{ description: "Work", quantity: -1, unitPriceCents: 100 }] },
    { lineItems: [{ description: "Work", quantity: 1, unitPriceCents: 0.1 }] },
    { currencyCode: "JPY" },
    { dueAt: "2026-02-30" },
  ])("rejects malformed financial input through both API and direct service %j", async (patch) => {
    const values = { ...input, ...patch };
    const response = await POST(request(values));
    expect(response.status).toBe(422);
    await expect(createInvoiceForUser("actor-a", values)).rejects.toMatchObject({ status: 422 });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("persists the per-line rounded total and normalized currency", async () => {
    const response = await POST(
      request({
        ...input,
        currencyCode: " eur ",
        lineItems: [
          { description: "Work", quantity: 0.005, unitPriceCents: 100 },
          { description: "Work", quantity: 0.005, unitPriceCents: 100 },
        ],
      }),
    );
    expect(response.status).toBe(201);
    const { invoiceId } = await response.json();
    expect(invoices.find((x) => x.id === invoiceId)).toMatchObject({
      amount_due_cents: 2,
      currency_code: "EUR",
    });
  });
  it.each([
    { title: null },
    { lineItems: [] },
    { lineItems: [{ description: "Work", quantity: 1, unitPriceCents: -1 }] },
    { currencyCode: "EUR" },
    { status: "invented" },
    { action: "unknown" },
    { action: "mark_paid", title: "Mixed" },
  ])("rejects invalid update/action %j without mutation", async (value) => {
    const before = structuredClone(invoices);
    expect((await PATCH(request(value, "PATCH"), params("invoice-a"))).status).toBe(422);
    expect(invoices).toEqual(before);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("validates direct update calls and rounds a replacement line set", async () => {
    await expect(updateInvoiceForUser("actor-a", "invoice-a", { title: 42 })).rejects.toMatchObject(
      { status: 422 },
    );
    await updateInvoiceForUser("actor-a", "invoice-a", {
      lineItems: [{ description: "Work", quantity: 1.005, unitPriceCents: 100 }],
    });
    expect(invoices[0].amount_due_cents).toBe(101);
  });
  it("validates the organization currency fallback without changing it silently", async () => {
    mocks.context.mockResolvedValue({
      organizationId: "org-a",
      canManageSettings: true,
      currencyCode: "JPY",
    });
    expect((await POST(request(input))).status).toBe(422);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect((await POST(request({ ...input, currencyCode: "INR" }))).status).toBe(201);
  });
  it("encodes custom labels in the actual PDF response path", async () => {
    invoices[0].number = '測試 "invoice"';
    const response = await pdfGet(
      new Request("http://localhost/api/invoices/invoice-a/pdf?download=1"),
      params("invoice-a"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain(
      encodeURIComponent('測試 "invoice"'),
    );
  });
  it.each(["client-b", "missing-client", "deleted-client", "", " ", null, 4, {}, []])(
    "rejects create reference %j before invoice-number generation, insert or audit",
    async (clientId) => {
      const before = structuredClone(invoices);
      const response = await POST(request({ ...input, clientId }));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        code: "INVALID_INVOICE_REFERENCE",
        field: "clientId",
      });
      expect(invoices).toEqual(before);
      expect(mocks.audit).not.toHaveBeenCalled();
      expect(
        mocks.execute.mock.calls.every(([statement]) => statement.includes('from "clients"')),
      ).toBe(true);
    },
  );
  it("rejects an omitted client on create", async () => {
    const withoutClient: Partial<InvoiceFormValues> = { ...input };
    delete withoutClient.clientId;
    expect((await POST(request(withoutClient))).status).toBe(422);
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each(["client-b", "missing-client", "deleted-client", "", " ", null, false, {}])(
    "rejects update reference %j without changing invoice or audit",
    async (clientId) => {
      const before = structuredClone(invoices);
      const response = await PATCH(
        request({ clientId, title: "Changed" }, "PATCH"),
        params("invoice-a"),
      );
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        code: "INVALID_INVOICE_REFERENCE",
        field: "clientId",
      });
      expect(invoices).toEqual(before);
      expect(mocks.audit).not.toHaveBeenCalled();
    },
  );
  it("creates a valid manual invoice with a server-derived tenant and actor", async () => {
    const response = await POST(request(input));
    expect(response.status).toBe(201);
    const { invoiceId } = await response.json();
    expect(invoices.find((r) => r.id === invoiceId)).toMatchObject({
      organization_id: "org-a",
      client_id: "client-a",
      is_manual: true,
      amount_due_cents: 2000,
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: "actor-a",
        organizationId: "org-a",
        action: "invoice.created",
      }),
    );
  });
  it("allows reassignment to another active client in the same tenant and only changes the target invoice", async () => {
    const before = structuredClone(invoices.slice(1));
    const response = await PATCH(request({ clientId: "client-a2" }, "PATCH"), params("invoice-a"));
    expect(response.status).toBe(200);
    expect(invoices[0].client_id).toBe("client-a2");
    expect(invoices.slice(1)).toEqual(before);
    expect(mocks.audit).toHaveBeenCalledOnce();
  });
  it("allows explicit repair of a malformed historical link", async () => {
    await updateInvoiceForUser("actor-a", "legacy-foreign", { clientId: "client-a" });
    expect(invoices.find((r) => r.id === "legacy-foreign")?.client_id).toBe("client-a");
  });
  it("preserves historical relationships when a partial update omits clientId", async () => {
    await updateInvoiceForUser("actor-a", "legacy-deleted", { notes: "History retained" });
    expect(invoices.find((r) => r.id === "legacy-deleted")?.client_id).toBe("deleted-client");
    expect(
      mocks.execute.mock.calls.some(([statement]) => statement.includes('from "clients"')),
    ).toBe(false);
  });
  it("protects direct service calls too", async () => {
    await expect(
      createInvoiceForUser("actor-a", { ...input, clientId: "client-b" }),
    ).rejects.toMatchObject({ code: "INVALID_INVOICE_REFERENCE" });
    await expect(
      updateInvoiceForUser("actor-a", "invoice-a", { clientId: "client-b" }),
    ).rejects.toMatchObject({ code: "INVALID_INVOICE_REFERENCE" });
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it.each(["invoice-b", "missing-invoice"])(
    "rejects inaccessible source %s before client lookup or mutation",
    async (id) => {
      const before = structuredClone(invoices);
      const response = await PATCH(request({ clientId: "client-a" }, "PATCH"), params(id));
      expect(response.status).toBe(404);
      expect(invoices).toEqual(before);
      expect(mocks.audit).not.toHaveBeenCalled();
      expect(mocks.execute).toHaveBeenCalledOnce();
    },
  );
  it("does not audit a zero-row final update", async () => {
    zeroUpdate = true;
    const before = structuredClone(invoices);
    expect(
      (await PATCH(request({ clientId: "client-a2" }, "PATCH"), params("invoice-a"))).status,
    ).toBe(409);
    expect(invoices).toEqual(before);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("uses the second tenant's actual context", async () => {
    await expect(createInvoiceForUser("actor-b", input)).rejects.toMatchObject({
      code: "INVALID_INVOICE_REFERENCE",
    });
    await createInvoiceForUser("actor-b", { ...input, clientId: "client-b" });
    expect(invoices.at(-1)).toMatchObject({ organization_id: "org-b", client_id: "client-b" });
  });
  it("keeps non-admin writes denied before SQL", async () => {
    mocks.context.mockResolvedValue({ organizationId: "org-a", canManageSettings: false });
    await expect(createInvoiceForUser("actor-a", input)).rejects.toThrow("Only admins");
    await expect(
      updateInvoiceForUser("actor-a", "invoice-a", { clientId: "client-a2" }),
    ).rejects.toThrow("Only admins");
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("keeps Stripe edits denied before client lookup", async () => {
    await expect(
      updateInvoiceForUser("actor-a", "stripe", { clientId: "client-a" }),
    ).rejects.toThrow("Stripe invoices cannot");
    expect(mocks.execute).toHaveBeenCalledOnce();
  });
  it("rejects unauthenticated write APIs", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await POST(request(input))).status).toBe(401);
    expect(
      (await PATCH(request({ clientId: "client-a" }, "PATCH"), params("invoice-a"))).status,
    ).toBe(401);
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each(["null", "[]", "{broken"])("rejects malformed API envelopes %s", async (body) => {
    for (const method of ["POST", "PATCH"]) {
      const req = new Request("http://localhost/api/invoices", {
        method,
        body,
        headers: { "Content-Type": "application/json" },
      });
      expect((await (method === "POST" ? POST(req) : PATCH(req, params("invoice-a")))).status).toBe(
        body === "{broken" ? 400 : 422,
      );
    }
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
describe("legacy invoice read isolation", () => {
  it("binds a portal grant to verified unique live client linkage in SQL", async () => {
    mocks.context.mockResolvedValue({
      organizationId: "org-a",
      roleKey: "client",
      canManageSettings: false,
      rolePermissionsConfig: null,
      memberPermissionOverrides: { "portal-invoices": { visible: true } },
    });
    const access = await getInvoiceReadAccess("actor-a");
    const query = new PgDialect().sqlToQuery(access!.predicate!);
    expect(query.params).toEqual(["org-a", "actor-a", "org-a", "org-a"]);
    expect(query.sql).toContain('"invoices"."client_id"');
    expect(query.sql).toContain("email_verified = true");
    expect(query.sql).toContain("invoice_reader_client.deleted_at is null");
    expect(query.sql).toContain("invoice_reader_link.deleted_at is null) = 1");
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each(["manager", "member", "unknown", null, "client"])(
    "rejects invoice HTTP reads for role %s without rendering or querying invoices",
    async (roleKey) => {
      mocks.context.mockResolvedValue({
        organizationId: "org-a",
        roleKey,
        canManageSettings: false,
        rolePermissionsConfig: null,
        memberPermissionOverrides: null,
      });
      expect((await GET(new Request("http://localhost/api/invoices"))).status).toBe(403);
      const params = { params: Promise.resolve({ id: "invoice-a" }) };
      expect(
        (await detailGet(new NextRequest("http://localhost/api/invoices/invoice-a"), params))
          .status,
      ).toBe(403);
      expect(
        (await pdfGet(new NextRequest("http://localhost/api/invoices/invoice-a/pdf"), params))
          .status,
      ).toBe(403);
      expect(mocks.execute).not.toHaveBeenCalled();
      expect(mocks.render).not.toHaveBeenCalled();
    },
  );
  it.each(["legacy-foreign", "legacy-missing", "legacy-deleted", "stripe"])(
    "retains %s but masks unavailable client ID/name/contact in detail and PDF",
    async (id) => {
      const detail = await getInvoiceForUser("actor-a", id);
      expect(detail).toMatchObject({ id, clientId: null, clientName: null });
      const pdf = await getInvoicePDFDataForUser("actor-a", id);
      expect(pdf?.invoice).toMatchObject({
        id,
        clientId: null,
        clientName: null,
        clientContactEmail: null,
        clientContactPhone: null,
      });
      expect(JSON.stringify(pdf)).not.toMatch(
        /secret@example|Foreign Private|Deleted Private|deleted@example/,
      );
    },
  );
  it.each(["owner", "admin"])(
    "returns legitimate same-tenant client details for %s",
    async (roleKey) => {
      mocks.context.mockResolvedValue({
        organizationId: "org-a",
        organizationName: "Workspace A",
        roleKey,
        canManageSettings: true,
      });
      expect((await getInvoicePDFDataForUser("actor-a", "invoice-a"))?.invoice).toMatchObject({
        clientId: "client-a",
        clientName: "Own Client",
        clientContactEmail: "own@example.com",
        clientContactPhone: "111",
      });
    },
  );
  it("returns no data for an unavailable workspace and denies inconsistent administrative authority", async () => {
    mocks.context.mockResolvedValue(null);
    expect(await listInvoicesForUser("actor-a")).toBeNull();
    expect(await getInvoiceForUser("actor-a", "invoice-a")).toBeNull();
    expect(await getInvoicePDFDataForUser("actor-a", "invoice-a")).toBeNull();
    mocks.context.mockResolvedValue({
      organizationId: "org-a",
      roleKey: "owner",
      canManageSettings: false,
    });
    await expect(getInvoicePDFDataForUser("actor-a", "invoice-a")).rejects.toMatchObject({
      status: 403,
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("does not expose foreign/deleted names through list results or search counts", async () => {
    const list = await listInvoicesForUser("actor-a");
    expect(list?.pagination.total).toBe(5);
    expect(list?.invoices.find((r) => r.id === "legacy-foreign")).toMatchObject({
      clientId: null,
      clientName: null,
    });
    for (const query of ["Foreign Private", "Deleted Private"]) {
      const result = await listInvoicesForUser("actor-a", { query });
      expect(result?.invoices).toEqual([]);
      expect(result?.pagination.total).toBe(0);
    }
    expect(
      (await listInvoicesForUser("actor-a", { query: "Own Client" }))?.invoices.map((r) => r.id),
    ).toEqual(["invoice-a"]);
  });
  it("keeps foreign invoices inaccessible in detail/PDF APIs", async () => {
    expect((await detailGet(new Request("http://localhost"), params("invoice-b"))).status).toBe(
      404,
    );
    expect(
      (
        await pdfGet(
          new Request("http://localhost/api/invoices/invoice-b/pdf"),
          params("invoice-b"),
        )
      ).status,
    ).toBe(404);
    expect(mocks.render).not.toHaveBeenCalled();
  });
  it("masks client data in actual list/detail/PDF response paths", async () => {
    const listResponse = await GET(new Request("http://localhost/api/invoices"));
    expect(listResponse.status).toBe(200);
    expect(await listResponse.json()).toMatchObject({
      invoices: expect.arrayContaining([
        expect.objectContaining({
          id: "legacy-foreign",
          clientId: null,
          clientName: null,
          createdAt: "2026-11-01T00:00:00.000Z",
        }),
      ]),
      pagination: { page: 1, pageSize: 10 },
    });
    const detail = await detailGet(new Request("http://localhost"), params("legacy-foreign"));
    expect(await detail.json()).toMatchObject({ clientId: null, clientName: null });
    const response = await pdfGet(
      new Request("http://localhost/api/invoices/legacy-foreign/pdf"),
      params("legacy-foreign"),
    );
    expect(response.status).toBe(200);
    expect(mocks.render).toHaveBeenCalledOnce();
    expect(await response.text()).not.toMatch(/secret@example|Foreign Private/);
  });
  it("keeps v1 API-key reads tenant-scoped and masks legacy client IDs", async () => {
    const response = await v1Get(
      new NextRequest("http://localhost/api/v1/invoices", { headers: { "x-api-key": "test-key" } }),
    );
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toHaveLength(5);
    expect(data.find((r: { id: string }) => r.id === "legacy-foreign")).toMatchObject({
      clientId: null,
    });
    expect(data.find((r: { id: string }) => r.id === "invoice-a")).toMatchObject({
      clientId: "client-a",
    });
    expect((await v1Get(new NextRequest("http://localhost/api/v1/invoices"))).status).toBe(401);
  });
});
describe("staged invoice/client database defense", () => {
  const ddl = readFileSync("drizzle/0034_add_invoice_client_integrity.sql", "utf8");
  it("creates referenced keys before the staged deferred FK without deleting history", () => {
    expect(ddl.indexOf('CREATE UNIQUE INDEX "clients_id_org_unique"')).toBeLessThan(
      ddl.indexOf('ALTER TABLE "invoices"'),
    );
    expect(ddl).toContain("DEFERRABLE INITIALLY DEFERRED NOT VALID");
    expect(ddl).not.toMatch(/DELETE FROM|DROP TABLE|ON DELETE cascade|ON DELETE set null/i);
  });
  it("binds nullable client references to the invoice organization and indexes both sides", () => {
    const config = getTableConfig(invoicesTable);
    const reference = config.foreignKeys
      .find((fk) => fk.getName() === "invoices_client_org_fk")!
      .reference();
    expect(reference.columns.map((c) => c.name)).toEqual(["client_id", "organization_id"]);
    expect(reference.foreignColumns.map((c) => c.name)).toEqual(["id", "organization_id"]);
    expect(invoicesTable.clientId.notNull).toBe(false);
    expect(
      getTableConfig(clientsTable).indexes.some(
        (i) => i.config.name === "clients_id_org_unique" && i.config.unique,
      ),
    ).toBe(true);
    expect(config.indexes.some((i) => i.config.name === "invoices_client_org_idx")).toBe(true);
  });
});
