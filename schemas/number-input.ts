import { z } from "zod";

/** Blank optional numbers are omitted; zero remains an intentional value. */
export function optionalNumberInput<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) =>
      value === null || (typeof value === "string" && value.trim() === "") ? undefined : value,
    schema.optional(),
  );
}

/** Coercion must not turn a required blank/null value into zero. */
export function requiredNumberInput<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) =>
      value === null || (typeof value === "string" && value.trim() === "") ? Number.NaN : value,
    schema,
  );
}
