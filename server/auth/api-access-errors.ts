import "server-only";
import type { RateLimitSnapshot } from "@/server/rate-limit-headers";

export class OrganizationApiAccessError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(reason: "organization" | "subscription") {
    super(
      reason === "organization"
        ? "Organization access is unavailable."
        : "An accessible subscription is required. Recover billing through the application.",
    );
    this.name = "OrganizationApiAccessError";
    this.status = reason === "organization" ? 403 : 402;
    this.code =
      reason === "organization" ? "ORGANIZATION_ACCESS_DENIED" : "SUBSCRIPTION_ACCESS_REQUIRED";
  }
}

export class ApiKeyRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly rateLimit?: RateLimitSnapshot,
  ) {
    super(message);
    this.name = "ApiKeyRequestError";
  }
}
