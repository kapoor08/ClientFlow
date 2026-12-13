import "server-only";

export class InvoiceLifecycleError extends Error {
  readonly status = 409;
  constructor(
    message: string,
    public code = "INVOICE_STATE_CONFLICT",
  ) {
    super(message);
    this.name = "InvoiceLifecycleError";
  }
}
export function databaseInvoiceLifecycleError(error: unknown): InvoiceLifecycleError | undefined {
  const messages: Record<string, [string, string]> = {
    CF035_INVALID_SNAPSHOT: [
      "The invoice tax snapshot is inconsistent. Refresh and review its financial details.",
      "INVOICE_TAX_SNAPSHOT_CONFLICT",
    ],
    CF034_INVALID_TRANSITION: [
      "This invoice cannot move to that state. Refresh before retrying.",
      "INVOICE_STATE_CONFLICT",
    ],
    CF034_ISSUED_IMMUTABLE: [
      "Issued invoices cannot be edited. Void an unpaid invoice and create a replacement; paid invoices require a correction workflow.",
      "INVOICE_ISSUED_IMMUTABLE",
    ],
    CF034_METADATA_PROTECTED: [
      "Payment and issuance metadata can only change through invoice actions.",
      "INVOICE_PAYMENT_METADATA_PROTECTED",
    ],
    CF034_LEGACY_REVIEW: [
      "This invoice has inconsistent historical state and requires review.",
      "INVOICE_LEGACY_REQUIRES_REVIEW",
    ],
    CF034_INITIAL_STATE: [
      "Manual invoices must start as unpaid drafts with a valid total.",
      "INVOICE_INVALID_INITIAL_STATE",
    ],
    CF034_MIXED_TRANSITION: [
      "Save draft edits before changing invoice state.",
      "INVOICE_MIXED_TRANSITION",
    ],
  };
  const seen = new Set<unknown>();
  for (
    let current = error;
    current && typeof current === "object" && !seen.has(current);
    current = (current as { cause?: unknown }).cause
  ) {
    seen.add(current);
    const row = current as { code?: unknown; message?: unknown };
    if (
      row.code === "P0001" &&
      typeof row.message === "string" &&
      Object.hasOwn(messages, row.message)
    )
      return new InvoiceLifecycleError(...messages[row.message]);
  }
}
