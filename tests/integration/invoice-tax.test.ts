import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({
    organizationId: "tax-org",
    organizationName: "Live seller name",
    roleKey: "owner",
    canManageSettings: true,
    currencyCode: "INR",
  }),
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: async () => {} }));
import { db, setup, reset, cleanup, raw, table, invoiceTaxPreflight } from "./transaction-harness";
import { organizations } from "@/db/schemas/access";
import { clients } from "@/db/schemas/work";
import { invoices, manualInvoiceCounters, manualInvoiceNumbers } from "@/db/schemas/billing";
import {
  createInvoiceForUser,
  updateInvoiceForUser,
  getInvoicePDFDataForUser,
  markInvoiceSentForUser,
  markInvoicePaidForUser,
} from "@/server/invoices";
import {
  createManualTaxContext,
  calculateManualTax,
  type InvoiceTaxInput,
} from "@/lib/billing/manual-invoice-tax";
import { databaseInvoiceLifecycleError } from "@/server/invoices/lifecycle";
const seller = {
  name: "Seller",
  gstLegalName: "Original legal seller",
  gstin: "27AAACR5055K1Z5",
  gstStateCode: "27",
};
const line = { description: "Work", quantity: 1, unitPriceCents: 10000 };
const input = { clientId: "tax-client", title: "Work", lineItems: [line] };
const row = async () => (await db.select().from(invoices))[0];
const create = async (tax: InvoiceTaxInput = { mode: "gst18", buyerStateCode: "27" }) =>
  (await createInvoiceForUser("owner", { ...input, tax })).invoiceId;
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  await db.insert(organizations).values({ id: "tax-org", slug: "tax", ...seller });
  await db.insert(clients).values([
    { id: "tax-client", organizationId: "tax-org", name: "Client", status: "active" },
    { id: "tax-client-2", organizationId: "tax-org", name: "Other client", status: "active" },
  ]);
});
describe("CF-035 manual invoice tax snapshots", () => {
  it.each(["27", "29"])("persists the %s supply split and exact gross", async (buyerStateCode) => {
    await create({ mode: "gst18", buyerStateCode });
    expect(await row()).toMatchObject({
      subtotalCents: 10000,
      amountDueCents: 11800,
      gstinAtInvoice: seller.gstin,
      hsnSacCode: "998314",
      taxBreakdown:
        buyerStateCode === "27"
          ? { regime: "intra_state", cgstCents: 900, sgstCents: 900, igstCents: 0 }
          : { regime: "inter_state", cgstCents: 0, sgstCents: 0, igstCents: 1800 },
    });
  });
  it("stores a user-declared exemption separately from no-GST treatment", async () => {
    await create({ mode: "exempt", buyerStateCode: "29", reason: "Reviewed exemption" });
    expect(await row()).toMatchObject({
      subtotalCents: 10000,
      amountDueCents: 10000,
      taxBreakdown: {
        regime: "exempt",
        totalTaxCents: 0,
        manual: { mode: "exempt", exemptionReason: "Reviewed exemption" },
      },
    });
  });
  it("defaults to explicit no GST instead of inferring tax from registration", async () => {
    await createInvoiceForUser("owner", input);
    expect(await row()).toMatchObject({
      amountDueCents: 10000,
      subtotalCents: 10000,
      hsnSacCode: null,
      taxBreakdown: { totalTaxCents: 0, manual: { mode: "none" } },
    });
  });
  it("keeps the creation-time policy and PDF data across organization edits", async () => {
    const id = await create();
    const original = await row();
    await db
      .update(organizations)
      .set({
        name: "Changed name",
        gstLegalName: "Changed legal seller",
        gstin: "29AAACR5055K1Z5",
        gstStateCode: "29",
      })
      .where(eq(organizations.id, "tax-org"));
    const data = await getInvoicePDFDataForUser("owner", id);
    expect(data?.invoice.taxBreakdown).toEqual(original.taxBreakdown);
    expect(data?.invoice.gstinAtInvoice).toBe(seller.gstin);
    await updateInvoiceForUser("owner", id, { lineItems: [{ ...line, unitPriceCents: 20000 }] });
    expect(await row()).toMatchObject({
      amountDueCents: 23600,
      taxBreakdown: {
        regime: "intra_state",
        manual: { sellerName: "Original legal seller", sellerStateCode: "27" },
      },
    });
  });
  it("requires explicit tax treatment when changing a taxed draft's client", async () => {
    const id = await create();
    await expect(
      updateInvoiceForUser("owner", id, { clientId: "tax-client-2" }),
    ).rejects.toMatchObject({ status: 422, field: "tax" });
    await updateInvoiceForUser("owner", id, {
      clientId: "tax-client-2",
      tax: { mode: "gst18", buyerStateCode: "29" },
    });
    expect(await row()).toMatchObject({
      clientId: "tax-client-2",
      taxBreakdown: { regime: "inter_state", igstCents: 1800 },
    });
  });
  it("freezes issued tax context and settles the tax-inclusive amount", async () => {
    const id = await create();
    await markInvoiceSentForUser("owner", id);
    const error = await updateInvoiceForUser("owner", id, { tax: { mode: "none" } }).catch(
      (error) => error,
    );
    expect(databaseInvoiceLifecycleError(error)?.code).toBe("INVOICE_ISSUED_IMMUTABLE");
    await markInvoicePaidForUser("owner", id);
    expect(await row()).toMatchObject({
      status: "paid",
      amountPaidCents: 11800,
      amountDueCents: 11800,
    });
  });
  it("rejects tax-inclusive overflow and invalid configuration without allocating numbers", async () => {
    await expect(
      createInvoiceForUser("owner", {
        ...input,
        lineItems: [{ ...line, unitPriceCents: 2147483647 }],
        tax: { mode: "gst18", buyerStateCode: "27" },
      }),
    ).rejects.toMatchObject({ status: 422 });
    await db.update(organizations).set({ gstin: null }).where(eq(organizations.id, "tax-org"));
    await expect(create()).rejects.toMatchObject({ status: 422 });
    expect(await db.select().from(invoices)).toHaveLength(0);
    expect(await db.select().from(manualInvoiceCounters)).toHaveLength(0);
    expect(await db.select().from(manualInvoiceNumbers)).toHaveLength(0);
  });
  it("blocks stale subtotal, erased policy and forged SQL tax components", async () => {
    const id = await create();
    const original = await row();
    for (const patch of [
      { amountDueCents: 10000 },
      { hsnSacCode: null },
      { lineItems: [{ ...line, unitPriceCents: 20000 }] },
      { taxBreakdown: { ...original.taxBreakdown!, cgstCents: 1 } },
      { taxBreakdown: null },
    ]) {
      const error = await db
        .update(invoices)
        .set(patch)
        .where(eq(invoices.id, id))
        .catch((error) => error);
      expect(databaseInvoiceLifecycleError(error)?.code).toBe("INVOICE_TAX_SNAPSHOT_CONFLICT");
    }
    expect(await row()).toEqual(original);
  });
  it("concurrent tax and line edits retain a coherent single financial tuple", async () => {
    const id = await create();
    const results = await Promise.allSettled([
      updateInvoiceForUser("owner", id, { lineItems: [{ ...line, unitPriceCents: 20000 }] }),
      updateInvoiceForUser("owner", id, { tax: { mode: "gst18", buyerStateCode: "29" } }),
    ]);
    for (const result of results)
      if (result.status === "rejected") expect(result.reason.code).toBe("INVOICE_EDIT_CONFLICT");
    const current = await row();
    expect(current).toMatchObject(
      calculateManualTax(
        current.lineItems![0].unitPriceCents,
        "INR",
        current.taxBreakdown!.manual!,
      ),
    );
  });
  it("matches the JavaScript rounding contract in PostgreSQL across policy variants", async () => {
    for (const subtotal of [0, 1, 3, 101, 10001])
      for (const tax of [
        { mode: "none" },
        { mode: "gst18", buyerStateCode: "27" },
        { mode: "gst18", buyerStateCode: "29" },
        { mode: "exempt", buyerStateCode: "27", reason: "Declared" },
      ] as InvoiceTaxInput[]) {
        const fields = calculateManualTax(
          subtotal,
          "INR",
          createManualTaxContext(tax, "INR", seller),
        );
        await db.insert(invoices).values({
          id: crypto.randomUUID(),
          organizationId: "tax-org",
          isManual: true,
          status: "draft",
          amountPaidCents: 0,
          currencyCode: "INR",
          lineItems: [{ ...line, unitPriceCents: subtotal }],
          ...fields,
        });
      }
    expect(await db.select().from(invoices)).toHaveLength(20);
  });
  it("does not backfill tax from present-day settings into legacy invoices", async () => {
    await db.insert(invoices).values({
      id: "legacy",
      organizationId: "tax-org",
      isManual: true,
      status: "draft",
      amountDueCents: 10000,
      amountPaidCents: 0,
      currencyCode: "INR",
      lineItems: [line],
    });
    expect((await getInvoicePDFDataForUser("owner", "legacy"))?.invoice).toMatchObject({
      subtotalCents: null,
      taxBreakdown: null,
      gstinAtInvoice: null,
      hsnSacCode: null,
    });
  });
  it("rolls back snapshots and reservations after a later transaction failure", async () => {
    const fields = calculateManualTax(
      10000,
      "INR",
      createManualTaxContext({ mode: "gst18", buyerStateCode: "27" }, "INR", seller),
    );
    await expect(
      db.batch([
        db.insert(invoices).values({
          id: "rollback",
          organizationId: "tax-org",
          isManual: true,
          status: "draft",
          amountPaidCents: 0,
          currencyCode: "INR",
          lineItems: [line],
          ...fields,
        }),
        db.execute(sql`select 1/0`),
      ]),
    ).rejects.toThrow();
    expect(await db.select().from(invoices)).toHaveLength(0);
    expect(await db.select().from(manualInvoiceNumbers)).toHaveLength(0);
  });
  it("migration rejects corrupt marked snapshots without rewriting history", async () => {
    await raw(`alter table ${table("invoices")} disable trigger clientflow_manual_invoice_tax`);
    try {
      const fields = calculateManualTax(
        10000,
        "INR",
        createManualTaxContext({ mode: "gst18", buyerStateCode: "27" }, "INR", seller),
      );
      await db.insert(invoices).values({
        id: "bad",
        organizationId: "tax-org",
        isManual: true,
        status: "draft",
        amountPaidCents: 0,
        currencyCode: "INR",
        lineItems: [line],
        ...fields,
        subtotalCents: 9999,
      });
      const before = await row();
      await expect(invoiceTaxPreflight()).rejects.toMatchObject({
        code: "P0001",
        message: "CF-035: reconcile invalid manual invoice tax snapshots before migrating",
      });
      expect(await row()).toEqual(before);
    } finally {
      await raw(`alter table ${table("invoices")} enable trigger clientflow_manual_invoice_tax`);
    }
  });
});
