import "server-only";
import { z } from "zod";
import { InvoiceReferenceError } from "./errors";
import { InvoiceNumberError } from "./numbering";

export class InvoiceInputError extends Error {
  readonly status = 422;
  readonly code = "INVALID_INVOICE_INPUT";
  constructor(
    public field: string,
    message: string,
  ) {
    super(message);
    this.name = "InvoiceInputError";
  }
}
export function parseInvoiceInput<T extends z.ZodType>(
  schema: T,
  value: unknown,
  defaultField = "input",
): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  if (issue.path[0] === "clientId") throw new InvoiceReferenceError();
  if (issue.path[0] === "number")
    throw new InvoiceNumberError("Invalid invoice number.", 422, "INVALID_INVOICE_NUMBER");
  throw new InvoiceInputError(
    issue.path.join(".") || defaultField,
    issue.code === "unrecognized_keys"
      ? "Only documented invoice fields are accepted."
      : issue.message,
  );
}
