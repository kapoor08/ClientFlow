// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  requestedInvoiceNumber,
  databaseInvoiceNumberError,
  InvoiceNumberError,
} from "@/server/invoices/numbering";
describe("manual invoice number input and database errors", () => {
  it.each([undefined, null, "", "   "])("uses automatic allocation for %s", (value) => {
    expect(requestedInvoiceNumber(value)).toBeUndefined();
  });
  it("trims custom labels without case folding", () => {
    expect(requestedInvoiceNumber("  Client-42  ")).toBe("Client-42");
  });
  it.each([42, {}, [], "x".repeat(65), "A\nB", "A\u0000B"])(
    "rejects malformed label %j",
    (value) => {
      expect(() => requestedInvoiceNumber(value)).toThrow(InvoiceNumberError);
      try {
        requestedInvoiceNumber(value);
      } catch (error) {
        expect((error as InvoiceNumberError).status).toBe(422);
      }
    },
  );
  it("recognizes wrapped PostgreSQL conflicts without leaking database details", () => {
    const error = databaseInvoiceNumberError(
      new Error("query contains private input", {
        cause: { code: "P0001", message: "CF032_NUMBER_TAKEN" },
      }),
    );
    expect(error).toMatchObject({ status: 409, code: "INVOICE_NUMBER_CONFLICT" });
    expect(error?.message).not.toContain("private");
  });
  it("only translates explicit markers and known constraints", () => {
    expect(databaseInvoiceNumberError({ message: "CF032_NUMBER_TAKEN" })).toBeUndefined();
    expect(
      databaseInvoiceNumberError({ code: "23505", constraint: "unrelated_unique" }),
    ).toBeUndefined();
    expect(
      databaseInvoiceNumberError({ code: "23505", constraint: "invoices_manual_org_number_unique" })
        ?.status,
    ).toBe(409);
    expect(databaseInvoiceNumberError({ code: "P0001", message: "CF032_VOID_FINAL" })?.code).toBe(
      "INVOICE_VOID_FINAL",
    );
  });
  it("terminates cyclic error chains", () => {
    const cyclic: { cause?: unknown } = {};
    cyclic.cause = cyclic;
    expect(databaseInvoiceNumberError(cyclic)).toBeUndefined();
  });
});
