import "server-only";
import { createHash } from "node:crypto";
import { ApiError } from "@/server/api/helpers";

export type IdempotencyOperation = {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  apiVersion: string;
};
export const V1_CREATE_OPERATIONS = {
  clients: { method: "POST", path: "/api/v1/clients", apiVersion: "v1" },
  projects: { method: "POST", path: "/api/v1/projects", apiVersion: "v1" },
  tasks: { method: "POST", path: "/api/v1/tasks", apiVersion: "v1" },
} as const satisfies Record<string, IdempotencyOperation>;
declare const fingerprintBrand: unique symbol;
export type IdempotencyFingerprint = string & { readonly [fingerprintBrand]: true };
export function isIdempotencyFingerprint(value: unknown): value is IdempotencyFingerprint {
  return typeof value === "string" && /^op1:[a-f0-9]{64}$/.test(value);
}
function invalid(): never {
  throw new ApiError(
    "Invalid idempotency operation or JSON payload.",
    400,
    "INVALID_IDEMPOTENCY_REQUEST",
  );
}
function canonical(value: unknown, depth = 0): string {
  if (depth > 100) return invalid();
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : invalid();
  if (Array.isArray(value))
    return `[${value.map((entry) => canonical(entry, depth + 1)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key], depth + 1)}`)
      .join(",")}}`;
  }
  return invalid();
}
/** Versioned, unambiguous operation + canonical JSON identity; never a client-supplied hash. */
export function createIdempotencyFingerprint(
  operation: IdempotencyOperation,
  rawBody: string,
): IdempotencyFingerprint {
  if (
    !operation ||
    !["POST", "PUT", "PATCH", "DELETE"].includes(operation.method) ||
    !/^v[1-9]\d*$/.test(operation.apiVersion) ||
    typeof operation.path !== "string" ||
    !operation.path.startsWith(`/api/${operation.apiVersion}/`) ||
    operation.path.length > 500 ||
    /[?#\\\s]/.test(operation.path) ||
    [...operation.path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    operation.path.includes("//") ||
    operation.path.endsWith("/") ||
    operation.path.split("/").some((part) => part === "." || part === "..") ||
    typeof rawBody !== "string"
  )
    return invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return invalid();
  }
  const envelope = JSON.stringify([
    1,
    operation.apiVersion,
    operation.method,
    operation.path,
    canonical(parsed),
  ]);
  return `op1:${createHash("sha256").update(envelope).digest("hex")}` as IdempotencyFingerprint;
}
