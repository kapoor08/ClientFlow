import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async (user: string) => ({
    organizationId: "validation-org",
    canManageSettings: true,
    currencyCode: user === "jpy" ? "JPY" : "USD",
  }),
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: async () => {} }));
import { db, setup, reset, cleanup } from "./transaction-harness";
import { invoices, manualInvoiceCounters, manualInvoiceNumbers } from "@/db/schemas/billing";
import { organizations } from "@/db/schemas/access";
import { clients } from "@/db/schemas/work";
import { createInvoiceForUser, updateInvoiceForUser } from "@/server/invoices";
const line = { description: "Work", quantity: 1, unitPriceCents: 100 };
const input = { clientId: "validation-client", title: "Work", lineItems: [line] };
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  await db
    .insert(organizations)
    .values({ id: "validation-org", name: "Validation", slug: "validation" });
  await db.insert(clients).values({
    id: "validation-client",
    organizationId: "validation-org",
    name: "Client",
    status: "active",
  });
});
describe("CF-033 persisted manual invoice validation", () => {
  it("stores exact per-line rounding and replaces totals using the same rule", async () => {
    const { invoiceId } = await createInvoiceForUser("actor", {
      ...input,
      currencyCode: " eur ",
      lineItems: [
        { ...line, quantity: 0.005 },
        { ...line, quantity: 0.005 },
      ],
    });
    expect((await db.select().from(invoices))[0]).toMatchObject({
      amountDueCents: 2,
      currencyCode: "EUR",
    });
    await updateInvoiceForUser("actor", invoiceId, { lineItems: [{ ...line, quantity: 1.005 }] });
    expect((await db.select().from(invoices))[0]).toMatchObject({
      amountDueCents: 101,
      currencyCode: "EUR",
      number: "INV-0001",
    });
  });
  it("does not allocate a number or registry entry for malformed financial inputs", async () => {
    for (const patch of [
      { lineItems: [{ ...line, quantity: -1 }] },
      { lineItems: [{ ...line, unitPriceCents: 1.5 }] },
      { lineItems: [{ ...line, quantity: Infinity }] },
      { dueAt: "2026-02-30" },
      { currencyCode: "JPY" },
      { amountDueCents: 1 },
    ]) {
      await expect(createInvoiceForUser("actor", { ...input, ...patch })).rejects.toMatchObject({
        status: 422,
      });
    }
    expect(await db.select().from(invoices)).toHaveLength(0);
    expect(await db.select().from(manualInvoiceCounters)).toHaveLength(0);
    expect(await db.select().from(manualInvoiceNumbers)).toHaveLength(0);
  });
  it("stores the integer boundary and rejects overflow without changing financial state", async () => {
    const { invoiceId } = await createInvoiceForUser("actor", {
      ...input,
      lineItems: [{ ...line, unitPriceCents: 2147483647 }],
    });
    await expect(
      updateInvoiceForUser("actor", invoiceId, {
        lineItems: [{ ...line, unitPriceCents: 2147483647 }, line],
      }),
    ).rejects.toMatchObject({ status: 422 });
    expect((await db.select().from(invoices))[0].amountDueCents).toBe(2147483647);
    expect((await db.select().from(manualInvoiceCounters))[0].lastValue).toBe(BigInt(1));
  });
  it("validates default currency and accepts an explicit supported denomination", async () => {
    await expect(createInvoiceForUser("jpy", input)).rejects.toMatchObject({
      status: 422,
      field: "currencyCode",
    });
    await createInvoiceForUser("jpy", { ...input, currencyCode: "INR" });
    expect((await db.select().from(invoices))[0].currencyCode).toBe("INR");
  });
  it("persists explicit date offsets, clears optional fields and rejects forged edits", async () => {
    const { invoiceId } = await createInvoiceForUser("actor", {
      ...input,
      dueAt: "2026-11-26T16:00:00+05:30",
    });
    expect((await db.select().from(invoices))[0].dueAt?.toISOString()).toBe(
      "2026-11-26T10:30:00.000Z",
    );
    await updateInvoiceForUser("actor", invoiceId, { dueAt: null, notes: null });
    for (const patch of [
      { status: "invented" },
      { currencyCode: "EUR" },
      { organizationId: "foreign" },
    ])
      await expect(updateInvoiceForUser("actor", invoiceId, patch)).rejects.toMatchObject({
        status: 422,
      });
    expect((await db.select().from(invoices).where(eq(invoices.id, invoiceId)))[0]).toMatchObject({
      dueAt: null,
      status: "draft",
      currencyCode: "USD",
      organizationId: "validation-org",
    });
  });
});
