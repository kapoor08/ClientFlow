import { reportDiagnostic } from "@/server/observability/diagnostics";
import { NextResponse } from "next/server";
import { getServerSession } from "@/server/auth/session";
import { SessionAccessError, type SessionPolicyOptions } from "@/server/auth/session-policy";
import { PlanLimitError } from "@/server/subscription/plan-enforcement";
import { databaseQuotaError, databaseUploadIntentError } from "@/server/subscription/quota-error";
import {
  UploadIntentError,
  UploadVerificationError,
  UnverifiedFileAssetError,
} from "@/server/files/errors";
import { authenticateApiKeyRequest } from "@/server/auth/api-key-request";
import { ApiKeyRequestError, OrganizationApiAccessError } from "@/server/auth/api-access-errors";
import { RateLimitUnavailableError } from "@/server/rate-limit-resilience";
import { SsoRequiredError } from "@/server/security/sso-policy";
import { ModulePermissionDeniedError } from "@/server/auth/module-action";
import {
  TaskReferenceError,
  TaskNotFoundError,
  TaskAssignmentConflictError,
  databaseTaskAssignmentError,
} from "@/server/tasks/errors";
import { TimeEntryError } from "@/server/time-entries-errors";
import { TaskOrderConflictError } from "@/server/tasks/order-errors";
import { InvoiceReferenceError, InvoiceNotFoundError } from "@/server/invoices/errors";
import { InvoiceNumberError, databaseInvoiceNumberError } from "@/server/invoices/numbering";
import { InvoiceInputError } from "@/server/invoices/validation";
import { InvoiceLifecycleError, databaseInvoiceLifecycleError } from "@/server/invoices/lifecycle";
import { WebhookAccessError, WebhookNotFoundError } from "@/server/webhooks/errors";
import { UnsafeOutboundUrlError, OutboundRequestError } from "@/server/security/outbound-http";
import { IpAllowlistError } from "@/server/security/ip-allowlist";
import { DomainError } from "@/server/domain-errors";
import { ZodError } from "zod";
import { rateLimitHeaders } from "@/server/rate-limit-headers";

export type AuthenticatedContext = {
  userId: string;
};

/**
 * Context returned when a request is authenticated via either a user session
 * or a bearer API key.
 */
export type ApiAuthContext =
  | { type: "session"; userId: string }
  | { type: "apiKey"; organizationId: string };

export class ApiError extends Error {
  constructor(
    public override message: string,
    public status: number = 400,
    public code?: string,
    public retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Call at the top of any API route handler.
 * Enforces the shared session policy before returning { userId }.
 * Bind a fixed feature, or a reviewed recovery purpose, in the route's server code.
 * Throws ApiError(401) when no session exists and typed policy errors on denial.
 */
export async function requireAuth(
  options: SessionPolicyOptions = {},
): Promise<AuthenticatedContext> {
  const session = await getServerSession(options);

  if (!session?.user) {
    throw new ApiError("Unauthorized.", 401);
  }

  return { userId: session.user.id };
}

/**
 * Accepts either a session cookie OR an `X-API-Key` header.
 * Returns ApiAuthContext so the caller can branch on `.type`.
 *
 * Throws ApiError(401) if neither credential is valid.
 */
export async function requireSessionOrApiKeyAuth(request: Request): Promise<ApiAuthContext> {
  if (request.headers.has("x-api-key")) {
    const result = await authenticateApiKeyRequest(request);
    return { type: "apiKey", organizationId: result.organizationId };
  }

  const session = await getServerSession();
  if (!session?.user) {
    throw new ApiError("Unauthorized.", 401);
  }
  return { type: "session", userId: session.user.id };
}

/**
 * Wraps any thrown value into a properly typed NextResponse.
 * Use in every route handler's catch block.
 */
export function apiErrorResponse(error: unknown): NextResponse {
  if (error instanceof DomainError)
    return NextResponse.json(
      { error: error.message, code: error.code },
      {
        status: error.status,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  if (error instanceof ZodError)
    return NextResponse.json(
      { error: error.issues[0]?.message ?? "Invalid request.", code: "VALIDATION_FAILED" },
      {
        status: 422,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  if (error instanceof TaskOrderConflictError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  error = databaseTaskAssignmentError(error) ?? error;
  if (error instanceof TaskAssignmentConflictError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  error = databaseInvoiceLifecycleError(error) ?? error;
  if (error instanceof InvoiceLifecycleError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof InvoiceInputError)
    return NextResponse.json(
      { error: error.message, code: error.code, field: error.field },
      { status: error.status },
    );
  error = databaseInvoiceNumberError(error) ?? error;
  if (error instanceof InvoiceNumberError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof UploadVerificationError)
    return NextResponse.json(
      { error: error.message, code: "UPLOAD_VERIFICATION_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "private, no-store", "Retry-After": "5" } },
    );
  if (error instanceof UnverifiedFileAssetError)
    return NextResponse.json(
      { error: error.message, code: "FILE_ASSET_UNVERIFIED" },
      { status: 409, headers: { "Cache-Control": "private, no-store" } },
    );
  if (error instanceof UploadIntentError || databaseUploadIntentError(error))
    return NextResponse.json(
      {
        error: "Upload expired or unavailable. Request a new upload.",
        code: "UPLOAD_INTENT_UNAVAILABLE",
      },
      { status: 409, headers: { "Cache-Control": "private, no-store" } },
    );
  error = databaseQuotaError(error) ?? error;
  if (error instanceof SessionAccessError)
    return NextResponse.json(
      { error: error.message, code: error.code, redirectTo: error.redirectTo },
      { status: error.status, headers: { "Cache-Control": "private, no-store" } },
    );
  if (error instanceof RateLimitUnavailableError)
    return NextResponse.json(
      { error: error.message },
      { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } },
    );
  if (error instanceof OrganizationApiAccessError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof ApiKeyRequestError)
    return NextResponse.json(
      { error: error.message },
      {
        status: error.status,
        headers: {
          "Cache-Control": "private, no-store",
          ...(error.rateLimit
            ? rateLimitHeaders(error.rateLimit, "api-key", error.status === 429)
            : {}),
        },
      },
    );
  if (error instanceof UnsafeOutboundUrlError || error instanceof OutboundRequestError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof WebhookAccessError || error instanceof WebhookNotFoundError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof InvoiceReferenceError)
    return NextResponse.json(
      { error: error.message, code: error.code, field: error.field },
      { status: error.status },
    );
  if (error instanceof InvoiceNotFoundError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof TimeEntryError)
    return NextResponse.json(
      { error: error.message, code: error.code, ...(error.field ? { field: error.field } : {}) },
      { status: error.status },
    );
  if (error instanceof TaskNotFoundError)
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof TaskReferenceError)
    return NextResponse.json(
      { error: error.message, code: error.code, field: error.field },
      { status: error.status },
    );
  if (error instanceof ModulePermissionDeniedError)
    return NextResponse.json(
      { error: error.message, code: error.code, module: error.moduleKey, action: error.action },
      { status: error.status },
    );
  if (error instanceof SsoRequiredError) {
    return NextResponse.json(
      { error: error.message, code: error.code, signInUrl: error.signInUrl },
      { status: error.status },
    );
  }
  if (error instanceof ApiError) {
    return NextResponse.json(
      { error: error.message, ...(error.code ? { code: error.code } : {}) },
      {
        status: error.status,
        ...(error.code
          ? {
              headers: {
                "Cache-Control": "private, no-store",
                ...(error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {}),
              },
            }
          : {}),
      },
    );
  }

  if (error instanceof IpAllowlistError) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode });
  }

  if (error instanceof PlanLimitError) {
    return NextResponse.json(
      {
        error: error.message,
        upgrade: true,
        featureKey: error.meta.featureKey,
        limit: error.meta.limit,
        current: error.meta.current,
        upgradeUrl: error.meta.upgradeUrl,
      },
      { status: 402 },
    );
  }

  reportDiagnostic("error", "application.server.api.helpers", "[API Error]", error);

  return NextResponse.json({ error: "An unexpected error occurred." }, { status: 500 });
}
