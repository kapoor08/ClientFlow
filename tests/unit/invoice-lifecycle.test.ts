// @vitest-environment node
import { describe, it, expect } from "vitest";
import { databaseInvoiceLifecycleError } from "@/server/invoices/lifecycle";
import { manualInvoiceActions } from "@/core/invoices/entity";
import { updateInvoiceSchema } from "@/schemas/invoices";
describe("CF-034 lifecycle boundaries", () => {
  it.each(["draft", "sent", "paid", "payment_failed", "void"])(
    "requires explicit actions instead of generic status %s",
    (status) => {
      expect(updateInvoiceSchema.safeParse({ status }).success).toBe(false);
      expect(updateInvoiceSchema.safeParse({ status, title: "Mixed" }).success).toBe(false);
    },
  );
  it.each(["paid", "void", "refunded", "unknown"])(
    "exposes no manual mutation actions for %s",
    (status) => {
      expect(manualInvoiceActions({ isManual: true, status })).toEqual({
        canMarkSent: false,
        canMarkPaid: false,
        canVoid: false,
        canDelete: false,
      });
    },
  );
  it("allows legacy failed invoices to retry send or settle, while keeping content retained", () => {
    expect(manualInvoiceActions({ isManual: true, status: "payment_failed" })).toEqual({
      canMarkSent: true,
      canMarkPaid: true,
      canVoid: true,
      canDelete: false,
    });
    expect(manualInvoiceActions({ isManual: false, status: "draft" }).canMarkPaid).toBe(false);
  });
  it.each([
    "CF034_INVALID_TRANSITION",
    "CF034_ISSUED_IMMUTABLE",
    "CF034_METADATA_PROTECTED",
    "CF034_LEGACY_REVIEW",
    "CF034_INITIAL_STATE",
    "CF034_MIXED_TRANSITION",
  ])("maps the exact database marker %s to a safe conflict", (message) => {
    const error = databaseInvoiceLifecycleError(
      new Error("private query", { cause: { code: "P0001", message } }),
    );
    expect(error?.status).toBe(409);
    expect(error?.message).not.toContain("private");
  });
  it("does not classify arbitrary errors or recurse forever through cycles", () => {
    expect(databaseInvoiceLifecycleError({ message: "CF034_INVALID_TRANSITION" })).toBeUndefined();
    expect(databaseInvoiceLifecycleError({ code: "P0001", message: "unknown" })).toBeUndefined();
    const cyclic: { cause?: unknown } = {};
    cyclic.cause = cyclic;
    expect(databaseInvoiceLifecycleError(cyclic)).toBeUndefined();
  });
});
