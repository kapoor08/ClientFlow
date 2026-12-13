import "server-only";

export class InvoiceReferenceError extends Error {
  readonly status = 422;
  readonly code = "INVALID_INVOICE_REFERENCE";
  readonly field = "clientId";
  constructor() {
    super("Client is unavailable in this workspace.");
    this.name = "InvoiceReferenceError";
  }
}

export class InvoiceNotFoundError extends Error {
  readonly status = 404;
  readonly code = "INVOICE_NOT_FOUND";
  constructor() {
    super("Invoice is unavailable in this workspace.");
    this.name = "InvoiceNotFoundError";
  }
}
