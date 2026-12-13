import "server-only";

/** Expected, safe-to-display business failures; infrastructure errors stay opaque. */
export class DomainError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422,
    readonly code: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
  static unauthorized(message = "Unauthorized.") {
    return new DomainError(message, 401, "UNAUTHORIZED");
  }
  static forbidden(message = "Forbidden.") {
    return new DomainError(message, 403, "FORBIDDEN");
  }
  static notFound(message = "Resource not found.") {
    return new DomainError(message, 404, "NOT_FOUND");
  }
  static conflict(message: string) {
    return new DomainError(message, 409, "CONFLICT");
  }
  static validation(message: string) {
    return new DomainError(message, 422, "VALIDATION_FAILED");
  }
}
