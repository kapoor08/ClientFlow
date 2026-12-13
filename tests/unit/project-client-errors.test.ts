// @vitest-environment node
import { describe, expect, it } from "vitest";
import { databaseProjectClientError } from "@/server/projects/errors";
import { apiErrorResponse } from "@/server/api/helpers";

describe("CF-103 project/client transaction conflict mapping", () => {
  it("maps only the explicit database rollback signal through wrapped causes", async () => {
    const error = databaseProjectClientError({
      cause: { code: "P0001", message: "CF103_PROJECT_CLIENT_UNAVAILABLE" },
    });
    expect(error).toMatchObject({ status: 409, code: "CONFLICT" });
    const response = apiErrorResponse(error);
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toMatchObject({ code: "CONFLICT" });
    expect(JSON.stringify(body).includes("CF103_")).toBe(false);
  });
  it.each([
    null,
    "CF103_PROJECT_CLIENT_UNAVAILABLE",
    { code: "23503", message: "CF103_PROJECT_CLIENT_UNAVAILABLE" },
    { code: "P0001", message: "different" },
    { message: "CF103_PROJECT_CLIENT_UNAVAILABLE" },
  ])("does not classify unrelated failures: %j", (error) => {
    expect(databaseProjectClientError(error)).toBeUndefined();
  });
  it("terminates safely on a cyclic cause", () => {
    const cycle: { cause?: unknown } = {};
    cycle.cause = cycle;
    expect(databaseProjectClientError(cycle)).toBeUndefined();
  });
});
