import "server-only";

export class WebhookAccessError extends Error {
  readonly status = 403;
  readonly code = "WEBHOOK_ACCESS_DENIED";
  constructor() {
    super("Only workspace administrators can manage webhooks.");
    this.name = "WebhookAccessError";
  }
}

export class WebhookNotFoundError extends Error {
  readonly status = 404;
  readonly code = "WEBHOOK_NOT_FOUND";
  constructor() {
    super("Webhook is unavailable in this workspace.");
    this.name = "WebhookNotFoundError";
  }
}
