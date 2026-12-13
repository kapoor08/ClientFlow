import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async (actor: string) => ({
    organizationId: actor === "other" ? "other-org" : "lifecycle-org",
    canManageSettings: actor !== "viewer",
    currencyCode: "USD",
  }),
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: async () => {} }));
import {
  db,
  setup,
  reset,
  cleanup,
  raw,
  table,
  invoiceLifecyclePreflight,
} from "./transaction-harness";
import { invoices, manualInvoiceNumbers } from "@/db/schemas/billing";
import { organizations } from "@/db/schemas/access";
import { clients } from "@/db/schemas/work";
import {
  createInvoiceForUser,
  updateInvoiceForUser,
  markInvoicePaidForUser,
  markInvoiceSentForUser,
  voidInvoiceForUser,
  deleteInvoiceForUser,
} from "@/server/invoices";
import { databaseInvoiceLifecycleError } from "@/server/invoices/lifecycle";
import { databaseInvoiceNumberError } from "@/server/invoices/numbering";
const line = { description: "Work", quantity: 1, unitPriceCents: 100 };
const input = { clientId: "lifecycle-client", title: "Work", lineItems: [line] };
const create = async () => (await createInvoiceForUser("owner", input)).invoiceId;
const row = async () => (await db.select().from(invoices))[0];
async function rejects(promise: PromiseLike<unknown>, code?: string) {
  const failure = await Promise.resolve(promise).then(
    () => undefined,
    (error) => error,
  );
  const parsed =
    databaseInvoiceLifecycleError(failure) ?? databaseInvoiceNumberError(failure) ?? failure;
  expect(parsed).toMatchObject(code ? { code } : { status: 409 });
}
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  await db.insert(organizations).values([
    { id: "lifecycle-org", name: "Lifecycle", slug: "lifecycle" },
    { id: "other-org", name: "Other", slug: "other" },
  ]);
  await db.insert(clients).values({
    id: "lifecycle-client",
    organizationId: "lifecycle-org",
    name: "Client",
    status: "active",
  });
});
describe("CF-034 atomic manual invoice lifecycle", () => {
  it("settles zero-value drafts with explicit paid metadata", async () => {
    const { invoiceId } = await createInvoiceForUser("owner", {
      ...input,
      lineItems: [{ ...line, unitPriceCents: 0 }],
    });
    await markInvoicePaidForUser("owner", invoiceId);
    expect(await row()).toMatchObject({ status: "paid", amountDueCents: 0, amountPaidCents: 0 });
    expect((await row()).paidAt).toBeInstanceOf(Date);
  });
  it("supports coherent retained payment failures without reopening their content", async () => {
    await raw(
      `alter table ${table("invoices")} disable trigger clientflow_manual_invoice_lifecycle`,
    );
    try {
      await db.insert(invoices).values({
        id: "failed",
        organizationId: "lifecycle-org",
        isManual: true,
        status: "payment_failed",
        // This represents a retained, already-issued invoice. Use the
        // database clock so application/DB clock skew cannot put issuance
        // after the database-owned payment timestamp.
        sentAt: sql`(clock_timestamp() at time zone 'UTC') - interval '1 minute'`,
        amountDueCents: 100,
        amountPaidCents: 0,
      });
    } finally {
      await raw(
        `alter table ${table("invoices")} enable trigger clientflow_manual_invoice_lifecycle`,
      );
    }
    await invoiceLifecyclePreflight();
    const failed = await row();
    await rejects(
      updateInvoiceForUser("owner", "failed", { title: "Changed" }),
      "INVOICE_ISSUED_IMMUTABLE",
    );
    await markInvoiceSentForUser("owner", "failed");
    expect((await row()).sentAt).toEqual(failed.sentAt);
    await markInvoicePaidForUser("owner", "failed");
    expect(await row()).toMatchObject({ status: "paid", amountPaidCents: 100 });
  });
  it("issues then settles one immutable financial record", async () => {
    const id = await create();
    await updateInvoiceForUser("owner", id, { lineItems: [{ ...line, unitPriceCents: 250 }] });
    await markInvoiceSentForUser("owner", id);
    const sent = await row();
    expect(sent).toMatchObject({ status: "sent", amountPaidCents: 0, paidAt: null });
    expect(sent.sentAt).toBeInstanceOf(Date);
    await markInvoicePaidForUser("owner", id);
    const paid = await row();
    expect(paid).toMatchObject({
      status: "paid",
      amountDueCents: 250,
      amountPaidCents: 250,
      sentAt: sent.sentAt,
    });
    expect(paid.paidAt).toBeInstanceOf(Date);
    expect(paid.paidAt!.getTime()).toBeGreaterThanOrEqual(sent.sentAt!.getTime());
  });
  it("can settle a draft directly without inventing an issuance timestamp", async () => {
    const id = await create();
    await markInvoicePaidForUser("owner", id);
    expect(await row()).toMatchObject({ status: "paid", sentAt: null, amountPaidCents: 100 });
  });
  it("repeat send and pay preserve the first metadata and updated timestamp", async () => {
    const id = await create();
    await markInvoiceSentForUser("owner", id);
    const sent = await row();
    await markInvoiceSentForUser("owner", id);
    expect(await row()).toEqual(sent);
    await markInvoicePaidForUser("owner", id);
    const paid = await row();
    await Promise.all(Array.from({ length: 8 }, () => markInvoicePaidForUser("owner", id)));
    expect(await row()).toEqual(paid);
  });
  it.each(["sent", "paid", "void"])("freezes every issued content field in %s", async (status) => {
    const id = await create();
    await (
      status === "sent"
        ? markInvoiceSentForUser
        : status === "paid"
          ? markInvoicePaidForUser
          : voidInvoiceForUser
    )("owner", id);
    const before = await row();
    for (const patch of [
      { title: "Changed" },
      { notes: "Changed" },
      { lineItems: [{ ...line, unitPriceCents: 500 }] },
      { dueAt: "2027-01-01" },
    ])
      await rejects(updateInvoiceForUser("owner", id, patch), "INVOICE_ISSUED_IMMUTABLE");
    for (const patch of [
      { currencyCode: "EUR" },
      { amountDueCents: 999 },
      { clientId: null },
      { gstinAtInvoice: "CHANGED" },
      {
        taxBreakdown: {
          regime: "exempt" as const,
          cgstCents: 0,
          sgstCents: 0,
          igstCents: 0,
          totalTaxCents: 0,
        },
      },
      { createdAt: new Date("2020-01-01") },
    ])
      await rejects(
        db.update(invoices).set(patch).where(eq(invoices.id, id)),
        "INVOICE_ISSUED_IMMUTABLE",
      );
    expect(await row()).toEqual(before);
  });
  it("does not allow generic status writes or mixed edit/action service payloads", async () => {
    const id = await create();
    for (const value of [
      { status: "paid" },
      { status: "sent", title: "Mixed" },
      { action: "mark_paid", title: "Mixed" },
    ]) {
      await expect(updateInvoiceForUser("owner", id, value)).rejects.toMatchObject({ status: 422 });
    }
    expect(await row()).toMatchObject({
      status: "draft",
      amountPaidCents: 0,
      paidAt: null,
      sentAt: null,
    });
  });
  it("guards payment metadata and combined SQL edits/transitions", async () => {
    const id = await create();
    for (const patch of [
      { paidAt: new Date() },
      { amountPaidCents: 100 },
      { sentAt: new Date() },
      { amountRefundedCents: 1 },
    ])
      await rejects(
        db.update(invoices).set(patch).where(eq(invoices.id, id)),
        "INVOICE_PAYMENT_METADATA_PROTECTED",
      );
    await rejects(
      db.update(invoices).set({ status: "paid", amountDueCents: 500 }).where(eq(invoices.id, id)),
      "INVOICE_MIXED_TRANSITION",
    );
    await db.update(invoices).set({ status: "paid" }).where(eq(invoices.id, id));
    expect(await row()).toMatchObject({ status: "paid", amountPaidCents: 100 });
  });
  it("rejects paid-to-sent and paid-to-draft without changing financial state", async () => {
    const id = await create();
    await markInvoicePaidForUser("owner", id);
    const paid = await row();
    await rejects(markInvoiceSentForUser("owner", id), "INVOICE_STATE_CONFLICT");
    await rejects(
      db.update(invoices).set({ status: "draft" }).where(eq(invoices.id, id)),
      "INVOICE_STATE_CONFLICT",
    );
    await rejects(voidInvoiceForUser("owner", id), "INVOICE_NOT_VOIDABLE");
    await rejects(deleteInvoiceForUser("owner", id), "INVOICE_REQUIRES_VOID");
    expect(await row()).toEqual(paid);
  });
  it("voids an unpaid issued invoice and gives its replacement a new number", async () => {
    const id = await create();
    await markInvoiceSentForUser("owner", id);
    await voidInvoiceForUser("owner", id);
    const original = await row();
    await voidInvoiceForUser("owner", id);
    expect(await row()).toEqual(original);
    await rejects(markInvoiceSentForUser("owner", id), "INVOICE_VOID_FINAL");
    const replacement = await create();
    expect((await db.select().from(invoices).where(eq(invoices.id, replacement)))[0].number).toBe(
      "INV-0002",
    );
    expect(original).toMatchObject({
      status: "void",
      number: "INV-0001",
      amountPaidCents: 0,
      paidAt: null,
    });
  });
  it("edit versus settlement cannot produce a mismatched paid amount", async () => {
    const id = await create();
    await Promise.allSettled([
      updateInvoiceForUser("owner", id, { lineItems: [{ ...line, unitPriceCents: 999 }] }),
      markInvoicePaidForUser("owner", id),
    ]);
    const paid = await row();
    expect(paid.status).toBe("paid");
    expect(paid.amountPaidCents).toBe(paid.amountDueCents);
    expect(paid.amountDueCents).toBe(paid.lineItems![0].unitPriceCents);
  });
  it("edit versus issuance freezes whichever draft content commits first", async () => {
    const id = await create();
    await Promise.allSettled([
      updateInvoiceForUser("owner", id, { title: "Updated" }),
      markInvoiceSentForUser("owner", id),
    ]);
    const issued = await row();
    expect(issued.status).toBe("sent");
    await rejects(
      updateInvoiceForUser("owner", id, { title: "After issuance" }),
      "INVOICE_ISSUED_IMMUTABLE",
    );
    expect(await row()).toEqual(issued);
  });
  it("send versus pay converges on a coherent paid record", async () => {
    const id = await create();
    await Promise.allSettled([
      markInvoiceSentForUser("owner", id),
      markInvoicePaidForUser("owner", id),
    ]);
    expect(await row()).toMatchObject({
      status: "paid",
      amountDueCents: 100,
      amountPaidCents: 100,
    });
  });
  it("pay versus void permits only one terminal financial result", async () => {
    const id = await create();
    const results = await Promise.allSettled([
      markInvoicePaidForUser("owner", id),
      voidInvoiceForUser("owner", id),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const terminal = await row();
    if (terminal.status === "paid") expect(terminal).toMatchObject({ amountPaidCents: 100 });
    else expect(terminal).toMatchObject({ status: "void", amountPaidCents: 0, paidAt: null });
  });
  it("rolls a transition and its registry metadata back if a later write fails", async () => {
    const id = await create();
    const before = await row();
    await expect(
      db.batch([
        db.update(invoices).set({ status: "paid" }).where(eq(invoices.id, id)),
        db.execute(sql`select 1/0`),
      ]),
    ).rejects.toThrow();
    expect(await row()).toEqual(before);
    expect((await db.select().from(manualInvoiceNumbers))[0].issuedAt).toBeNull();
  });
  it("keeps reminder bookkeeping available only for unpaid issued records", async () => {
    const id = await create();
    await markInvoiceSentForUser("owner", id);
    await db
      .update(invoices)
      .set({ dunningStage: 1, lastDunningAt: new Date() })
      .where(eq(invoices.id, id));
    await markInvoicePaidForUser("owner", id);
    expect(await row()).toMatchObject({ dunningStage: 0, lastDunningAt: null });
    await rejects(
      db.update(invoices).set({ dunningStage: 2 }).where(eq(invoices.id, id)),
      "INVOICE_PAYMENT_METADATA_PROTECTED",
    );
  });
  it("does not mutate foreign/provider invoices or permit viewer commands", async () => {
    const id = await create();
    const before = await row();
    await expect(markInvoicePaidForUser("other", id)).rejects.toMatchObject({ status: 404 });
    await expect(markInvoicePaidForUser("viewer", id)).rejects.toThrow("Only admins");
    await db
      .insert(invoices)
      .values({ id: "provider", organizationId: "lifecycle-org", status: "paid", isManual: false });
    await expect(voidInvoiceForUser("owner", "provider")).rejects.toMatchObject({ status: 404 });
    expect((await db.select().from(invoices).where(eq(invoices.id, id)))[0]).toEqual(before);
    await db
      .update(invoices)
      .set({ status: "sent", amountPaidCents: 4 })
      .where(eq(invoices.id, "provider"));
  });
  it("requires new manual records to start with coherent draft state", async () => {
    for (const patch of [
      { status: "paid" },
      { status: "refunded" },
      { amountPaidCents: 1 },
      { amountDueCents: null },
    ])
      await rejects(
        db.insert(invoices).values({
          id: crypto.randomUUID(),
          organizationId: "lifecycle-org",
          isManual: true,
          status: "draft",
          amountDueCents: 100,
          amountPaidCents: 0,
          ...patch,
        }),
        "INVOICE_INVALID_INITIAL_STATE",
      );
    expect(await db.select().from(invoices)).toHaveLength(0);
  });
  it("migration rejects contradictory history without rewriting it", async () => {
    await raw(
      `alter table ${table("invoices")} disable trigger clientflow_manual_invoice_lifecycle`,
    );
    try {
      await db.insert(invoices).values({
        id: "legacy",
        organizationId: "lifecycle-org",
        isManual: true,
        status: "paid",
        amountDueCents: 100,
        amountPaidCents: 0,
      });
      const before = await row();
      await expect(invoiceLifecyclePreflight()).rejects.toMatchObject({
        code: "P0001",
        message: "CF-034: reconcile inconsistent manual invoice state before migrating",
      });
      expect(await row()).toEqual(before);
    } finally {
      await raw(
        `alter table ${table("invoices")} enable trigger clientflow_manual_invoice_lifecycle`,
      );
    }
    await rejects(markInvoicePaidForUser("owner", "legacy"), "INVOICE_LEGACY_REQUIRES_REVIEW");
  });
});
