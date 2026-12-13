// @vitest-environment node
import { describe, it, expect } from "vitest";
import { databaseQuotaError, databaseUploadIntentError } from "@/server/subscription/quota-error";
const marker = (detail: unknown = { featureKey: "tasks_created", limit: 20, current: 20 }) => ({
  code: "P0001",
  message: "CF031_QUOTA_EXCEEDED",
  detail: typeof detail === "string" ? detail : JSON.stringify(detail),
});
describe("database quota rollback classification", () => {
  it("recognizes an exact PostgreSQL marker through Drizzle causes", () => {
    expect(databaseQuotaError({ cause: { cause: marker() } })).toMatchObject({
      statusCode: 402,
      meta: { featureKey: "tasks_created", limit: 20, current: 20, upgradeUrl: "/billing" },
    });
  });
  it.each([
    { message: "CF031_QUOTA_EXCEEDED" },
    { ...marker(), code: "ECONNRESET" },
    { ...marker(), message: "CF031_QUOTA_EXCEEDED extra" },
  ])("does not infer rollback from a transport error or message substring: %j", (error) => {
    expect(databaseQuotaError(error)).toBeUndefined();
  });
  it.each([
    { featureKey: "unknown", limit: 1, current: 1 },
    { featureKey: "tasks_created", limit: -1, current: 1 },
    "not-json",
  ])("rejects malformed quota metadata: %j", (detail) => {
    expect(databaseQuotaError(marker(detail))).toBeUndefined();
  });
  it("fixes upgrade destinations rather than trusting exception metadata", () => {
    expect(
      databaseQuotaError(
        marker({
          featureKey: "clients",
          limit: 0,
          current: 0,
          upgradeUrl: "https://untrusted.invalid",
        }),
      )?.meta.upgradeUrl,
    ).toBe("/billing");
  });
  it("handles cyclic causes without looping", () => {
    const error: { cause?: unknown } = {};
    error.cause = error;
    expect(databaseQuotaError(error)).toBeUndefined();
  });
  it("recognizes only the explicit database upload-intent rejection", () => {
    expect(
      databaseUploadIntentError({
        cause: { code: "P0001", message: "CF031_INVALID_UPLOAD_INTENT" },
      }),
    ).toBe(true);
    expect(databaseUploadIntentError({ message: "CF031_INVALID_UPLOAD_INTENT" })).toBe(false);
  });
});
