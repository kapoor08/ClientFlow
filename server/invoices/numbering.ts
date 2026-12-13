import "server-only";
export class InvoiceNumberError extends Error {
  constructor(
    message: string,
    public status = 409,
    public code = "INVOICE_NUMBER_CONFLICT",
  ) {
    super(message);
    this.name = "InvoiceNumberError";
  }
}
export function requestedInvoiceNumber(value: unknown): string | undefined {
  if (value === undefined || value === null) return;
  if (typeof value !== "string")
    throw new InvoiceNumberError("Invoice number must be text.", 422, "INVALID_INVOICE_NUMBER");
  const number = value.trim();
  if (!number) return;
  if (number.length > 64 || /[\u0000-\u001f\u007f]/u.test(number))
    throw new InvoiceNumberError(
      "Invoice number must be at most 64 characters without control characters.",
      422,
      "INVALID_INVOICE_NUMBER",
    );
  return number;
}
export function databaseInvoiceNumberError(error: unknown): InvoiceNumberError | undefined {
  const messages: Record<string, [string, number, string]> = {
    CF032_NUMBER_TAKEN: [
      "That invoice number is already reserved for this organization.",
      409,
      "INVOICE_NUMBER_CONFLICT",
    ],
    CF032_NUMBER_INVALID: [
      "Use a valid custom number or the canonical INV-0001 format above the current sequence.",
      422,
      "INVALID_INVOICE_NUMBER",
    ],
    CF032_NUMBER_IMMUTABLE: [
      "Invoice numbers and ownership cannot be changed.",
      409,
      "INVOICE_NUMBER_IMMUTABLE",
    ],
    CF032_ISSUED_REQUIRES_VOID: [
      "Issued invoices must be voided instead of deleted.",
      409,
      "INVOICE_REQUIRES_VOID",
    ],
    CF032_VOID_FINAL: ["Voided invoices cannot be reopened.", 409, "INVOICE_VOID_FINAL"],
    CF032_PAID_NOT_VOIDABLE: [
      "Paid invoices require a correction or refund flow.",
      409,
      "INVOICE_NOT_VOIDABLE",
    ],
    CF032_SEQUENCE_EXHAUSTED: [
      "The automatic invoice number range is exhausted.",
      409,
      "INVOICE_SEQUENCE_EXHAUSTED",
    ],
    CF032_REGISTRY_IMMUTABLE: [
      "Reserved invoice identities cannot be removed or rewound.",
      409,
      "INVOICE_NUMBER_IMMUTABLE",
    ],
  };
  const seen = new Set<unknown>();
  for (
    let value = error;
    value && typeof value === "object" && !seen.has(value);
    value = (value as { cause?: unknown }).cause
  ) {
    seen.add(value);
    const row = value as { code?: unknown; message?: unknown; constraint?: unknown };
    if (
      row.code === "P0001" &&
      typeof row.message === "string" &&
      Object.hasOwn(messages, row.message)
    )
      return new InvoiceNumberError(...messages[row.message]);
    if (
      row.code === "23505" &&
      [
        "invoices_manual_org_number_unique",
        "manual_invoice_numbers_organization_id_number_pk",
        "manual_invoice_numbers_invoice_unique",
      ].includes(String(row.constraint))
    )
      return new InvoiceNumberError(...messages.CF032_NUMBER_TAKEN);
  }
}
