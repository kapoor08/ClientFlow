import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
const external = vi.hoisted(() => ({ audit: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async (id: string) => ({
    organizationId: id,
    canManageSettings: true,
    currencyCode: "USD",
  }),
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: external.audit }));
import {
  db,
  setup,
  reset,
  cleanup,
  table,
  enableInvoiceLegacyFixture,
  invoiceNumberingBackfill,
} from "./transaction-harness";
import { invoices, manualInvoiceCounters, manualInvoiceNumbers } from "@/db/schemas/billing";
import { organizations } from "@/db/schemas/access";
import { clients } from "@/db/schemas/work";
import {
  createInvoiceForUser,
  deleteInvoiceForUser,
  voidInvoiceForUser,
  updateInvoiceForUser,
  markInvoiceSentForUser,
  markInvoicePaidForUser,
} from "@/server/invoices";
import { databaseInvoiceNumberError } from "@/server/invoices/numbering";
import { databaseInvoiceLifecycleError } from "@/server/invoices/lifecycle";
enableInvoiceLegacyFixture();
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  external.audit.mockClear();
  await db.insert(organizations).values([
    { id: "number-org", name: "Numbers", slug: "numbers" },
    { id: "other-org", name: "Other", slug: "other" },
  ]);
  await db.insert(clients).values([
    { id: "number-client", organizationId: "number-org", name: "Client", status: "active" },
    { id: "other-client", organizationId: "other-org", name: "Other", status: "active" },
  ]);
});
const create = (number?: string, org = "number-org") =>
  createInvoiceForUser(org, {
    clientId: org === "number-org" ? "number-client" : "other-client",
    title: "Work",
    lineItems: [{ description: "Work", quantity: 1, unitPriceCents: 100 }],
    number,
  });
const rows = () => db.select().from(invoices);
const counter = async () =>
  (
    await db
      .select()
      .from(manualInvoiceCounters)
      .where(eq(manualInvoiceCounters.organizationId, "number-org"))
  )[0]?.lastValue;
async function conflict(promise: PromiseLike<unknown>, code: string) {
  try {
    await promise;
    throw new Error("Expected invoice identity rejection");
  } catch (error) {
    expect(
      databaseInvoiceNumberError(error)?.code ??
        databaseInvoiceLifecycleError(error)?.code ??
        (error as { code?: string }).code,
    ).toBe(code);
  }
}
describe("CF-032 manual invoice identity", () => {
  it.each(["missing", "duplicate", "out-of-range"])(
    "migration rejects ambiguous legacy %s numbers atomically",
    async (kind) => {
      const guard = readFileSync("drizzle/0040_manual_invoice_numbering.sql", "utf8").split(
        "--> statement-breakpoint",
      )[1];
      const numbers =
        kind === "missing"
          ? [null]
          : kind === "duplicate"
            ? ["LEGACY", " LEGACY "]
            : ["INV-9223372036854775808"];
      const failure = await db
        .batch([
          db.execute(sql.raw(`alter table ${table("invoices")} disable trigger user`)),
          db.execute(sql.raw(`drop index ${table("invoices_manual_org_number_unique")}`)),
          db.insert(invoices).values(
            numbers.map((number, i) => ({
              id: `bad-${i}`,
              organizationId: "number-org",
              isManual: true,
              status: "draft",
              number,
            })),
          ),
          db.execute(sql.raw(guard)),
        ])
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      const databaseError = (failure as { cause?: unknown })?.cause ?? failure;
      expect(databaseError).toMatchObject({
        code: "P0001",
        message: expect.stringMatching(/^CF-032: reconcile/),
      });
      expect(await rows()).toHaveLength(0);
      await create();
      expect((await rows())[0].number).toBe("INV-0001");
    },
  );
  it("backfills legacy labels without rewriting them and ignores provider ordinals", () => {
    expect(invoiceNumberingBackfill).toHaveLength(4);
    expect(invoiceNumberingBackfill.find((x) => x.id === "legacy-99")).toMatchObject({
      number: " INV-0099 ",
      last_value: "99",
    });
    expect(invoiceNumberingBackfill.find((x) => x.id === "legacy-99")?.issued_at).toBeTruthy();
    expect(invoiceNumberingBackfill.find((x) => x.id === "legacy-42")?.issued_at).toBeNull();
    expect(invoiceNumberingBackfill.find((x) => x.id === "legacy-provider")?.issued_at).toBeNull();
  });
  it("serializes 24 concurrent service creations and audits the committed DB numbers", async () => {
    await Promise.all(Array.from({ length: 24 }, () => create()));
    const numbers = (await rows()).map((x) => x.number).sort();
    expect(numbers).toEqual(
      Array.from({ length: 24 }, (_, i) => `INV-${String(i + 1).padStart(4, "0")}`),
    );
    expect(await counter()).toBe(BigInt("24"));
    expect(await db.select().from(manualInvoiceNumbers)).toHaveLength(24);
    expect(external.audit.mock.calls.map((x) => x[0].metadata.number).sort()).toEqual(numbers);
  });
  it("isolates tenant sequences and custom namespaces", async () => {
    await Promise.all([create(), create(undefined, "other-org")]);
    expect((await rows()).map((x) => x.number)).toEqual(["INV-0001", "INV-0001"]);
    await Promise.all([create("CUSTOM"), create("CUSTOM", "other-org")]);
  });
  it("allows only one concurrent reservation of a custom label", async () => {
    const results = await Promise.allSettled([create("CUSTOM"), create("CUSTOM")]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const failure = results.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(databaseInvoiceNumberError(failure.reason)?.code).toBe("INVOICE_NUMBER_CONFLICT");
  });
  it("does not reuse automatic numbers after every draft is deleted", async () => {
    const first = await create();
    await deleteInvoiceForUser("number-org", first.invoiceId);
    await create();
    expect((await rows())[0].number).toBe("INV-0002");
    expect(await db.select().from(manualInvoiceNumbers)).toHaveLength(2);
  });
  it("keeps custom tombstones and trims surrounding spaces", async () => {
    const first = await create("  CLIENT-A  ");
    await deleteInvoiceForUser("number-org", first.invoiceId);
    await conflict(create("CLIENT-A"), "INVOICE_NUMBER_CONFLICT");
    await create("client-a"); // labels are case sensitive
    expect(await counter()).toBe(BigInt("0"));
  });
  it("advances high water for numeric overrides and rejects earlier gaps", async () => {
    await create("INV-0200");
    await create();
    expect(await counter()).toBe(BigInt("201"));
    await conflict(create("INV-0005"), "INVOICE_NUMBER_CONFLICT");
  });
  it.each(["INV-1", "INV-0000", "INV-00001", "INV-9223372036854775808"])(
    "rejects invalid reserved label %s",
    async (number) => {
      await conflict(create(number), "INVALID_INVOICE_NUMBER");
      expect(await counter()).toBeUndefined();
    },
  );
  it("widens automatic labels past 9999", async () => {
    await create("INV-9999");
    await create();
    expect((await rows()).map((x) => x.number).sort()).toEqual(["INV-10000", "INV-9999"]);
  });
  it("fails closed at bigint exhaustion", async () => {
    await create("INV-9223372036854775807");
    await conflict(create(), "INVOICE_SEQUENCE_EXHAUSTED");
    expect(await counter()).toBe(BigInt("9223372036854775807"));
  });
  it("rolls back counter and registry if a later batch statement fails", async () => {
    await expect(
      db.batch([
        db.insert(invoices).values({
          id: "rolled-back",
          amountDueCents: 0,
          amountPaidCents: 0,
          organizationId: "number-org",
          isManual: true,
          status: "draft",
        }),
        db.execute(sql`select 1/0`),
      ]),
    ).rejects.toThrow();
    expect(await counter()).toBeUndefined();
    expect(await db.select().from(manualInvoiceNumbers)).toHaveLength(0);
    await create();
    expect((await rows())[0].number).toBe("INV-0001");
  });
  it("retains issued invoices and permits void with immutable number", async () => {
    const { invoiceId } = await create();
    await markInvoiceSentForUser("number-org", invoiceId);
    await conflict(deleteInvoiceForUser("number-org", invoiceId), "INVOICE_REQUIRES_VOID");
    await voidInvoiceForUser("number-org", invoiceId);
    expect((await rows())[0]).toMatchObject({ number: "INV-0001", status: "void" });
    await conflict(markInvoicePaidForUser("number-org", invoiceId), "INVOICE_VOID_FINAL");
    await conflict(markInvoiceSentForUser("number-org", invoiceId), "INVOICE_VOID_FINAL");
    await conflict(deleteInvoiceForUser("number-org", invoiceId), "INVOICE_REQUIRES_VOID");
    await create();
    expect(await counter()).toBe(BigInt("2"));
  });
  it("rejects legacy callers resetting issued status and timestamps", async () => {
    const { invoiceId } = await create();
    await markInvoiceSentForUser("number-org", invoiceId);
    await conflict(
      db.update(invoices).set({ status: "draft", sentAt: null }).where(eq(invoices.id, invoiceId)),
      "INVOICE_STATE_CONFLICT",
    );
    await conflict(deleteInvoiceForUser("number-org", invoiceId), "INVOICE_REQUIRES_VOID");
  });
  it("requires a correction flow for paid invoices", async () => {
    const { invoiceId } = await create();
    await markInvoicePaidForUser("number-org", invoiceId);
    await conflict(voidInvoiceForUser("number-org", invoiceId), "INVOICE_NOT_VOIDABLE");
  });
  it("rejects number edits in the service and database", async () => {
    const { invoiceId } = await create();
    await conflict(
      updateInvoiceForUser("number-org", invoiceId, { number: "NEW" }),
      "INVOICE_NUMBER_IMMUTABLE",
    );
    await conflict(
      db.update(invoices).set({ number: "NEW" }).where(eq(invoices.id, invoiceId)),
      "INVOICE_NUMBER_IMMUTABLE",
    );
    await conflict(
      db.update(invoices).set({ organizationId: "other-org" }).where(eq(invoices.id, invoiceId)),
      "INVOICE_NUMBER_IMMUTABLE",
    );
    await conflict(
      db.update(invoices).set({ isManual: false }).where(eq(invoices.id, invoiceId)),
      "INVOICE_NUMBER_IMMUTABLE",
    );
  });
  it("blocks registry deletion and counter rewinds", async () => {
    await create();
    await conflict(db.delete(manualInvoiceNumbers), "INVOICE_NUMBER_IMMUTABLE");
    await conflict(db.delete(manualInvoiceCounters), "INVOICE_NUMBER_IMMUTABLE");
    await conflict(
      db.update(manualInvoiceCounters).set({ lastValue: BigInt("0") }),
      "INVOICE_NUMBER_IMMUTABLE",
    );
  });
  it("keeps provider numbers independent of manual allocation", async () => {
    await db.insert(invoices).values({
      id: "provider",
      organizationId: "number-org",
      number: "INV-0001",
      isManual: false,
      status: "paid",
    });
    await create();
    expect(await counter()).toBe(BigInt("1"));
    expect(await rows()).toHaveLength(2);
    await conflict(
      db.update(invoices).set({ isManual: true }).where(eq(invoices.id, "provider")),
      "INVOICE_NUMBER_IMMUTABLE",
    );
  });
  it("allows permanent organization deletion to end its numbering namespace", async () => {
    // LIKE does not clone FKs; install the real organization cascade for this case.
    await db.execute(
      sql.raw(
        `alter table ${table("invoices")} add constraint cf032_org_cascade foreign key (organization_id) references ${table("organizations")}(id) on delete cascade`,
      ),
    );
    const { invoiceId } = await create();
    await voidInvoiceForUser("number-org", invoiceId);
    await db.delete(organizations).where(eq(organizations.id, "number-org"));
    expect(await rows()).toHaveLength(0);
    expect(await db.select().from(manualInvoiceCounters)).toHaveLength(0);
    expect(await db.select().from(manualInvoiceNumbers)).toHaveLength(0);
  });
});
