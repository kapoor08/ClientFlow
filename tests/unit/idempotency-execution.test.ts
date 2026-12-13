// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ claim: vi.fn(), commit: vi.fn(), release: vi.fn() }));
vi.mock("@/server/api/idempotency", () => ({
  claimIdempotencyKey: mocks.claim,
  commitIdempotentMutation: mocks.commit,
  releaseIdempotencyClaim: mocks.release,
  idempotencyUnavailable: () => new Error("outcome unknown"),
}));
import {
  withIdempotency as executeIdempotency,
  type IdempotencyExecution,
} from "@/server/api/v1-with-idempotency";
import {
  createIdempotencyFingerprint,
  V1_CREATE_OPERATIONS,
} from "@/server/api/idempotency-fingerprint";
const withIdempotency = <T>(
  request: Request,
  organizationId: string,
  rawBody: string,
  handler: (execution?: IdempotencyExecution) => Promise<{ status: number; body: T }>,
) =>
  executeIdempotency(
    request,
    organizationId,
    JSON.stringify(rawBody),
    handler,
    V1_CREATE_OPERATIONS.clients,
  );
import { ApiError } from "@/server/api/helpers";
const claim = { id: "generation", organizationId: "org", key: "key", requestHash: "hash" };
const request = (key: string | null = "key") =>
  new Request("https://app.example/api/v1/clients", {
    method: "POST",
    headers: key === null ? {} : { "Idempotency-Key": key },
  });
const mutation = {} as never;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.claim.mockResolvedValue({ kind: "claimed", claim });
  mocks.commit.mockResolvedValue(undefined);
  mocks.release.mockResolvedValue(undefined);
});
describe("keyed execution boundary", () => {
  it("uses the server descriptor and ignores header/query operation hints", async () => {
    mocks.claim.mockResolvedValue({ kind: "cached", status: 201, body: { id: "one" } });
    const misleading = new Request(
      "https://alias.example/api/v1/clients?operation=projects&version=v2",
      {
        method: "POST",
        headers: {
          "Idempotency-Key": "key",
          "x-http-method-override": "DELETE",
          "x-api-version": "v2",
          "x-pathname": "/api/v1/projects",
        },
      },
    );
    await executeIdempotency(
      misleading,
      "org",
      '{"name":"One"}',
      vi.fn(),
      V1_CREATE_OPERATIONS.clients,
    );
    expect(mocks.claim).toHaveBeenCalledWith(
      "org",
      "key",
      createIdempotencyFingerprint(V1_CREATE_OPERATIONS.clients, '{"name":"One"}'),
    );
  });
  it("denies a descriptor/method mismatch before claiming", async () => {
    const handler = vi.fn();
    await expect(
      executeIdempotency(
        new Request("https://app.example/api/v1/clients", {
          method: "PUT",
          headers: { "Idempotency-Key": "key" },
        }),
        "org",
        "{}",
        handler,
        V1_CREATE_OPERATIONS.clients,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });
  it("claims before entering the handler and commits the business query with the canonical response", async () => {
    const result = await withIdempotency(request(), "org", "raw", async (execution) => {
      expect(mocks.claim).toHaveBeenCalledOnce();
      await execution!.commit(mutation, {
        status: 201,
        body: { id: "one", date: new Date("2026-11-24T00:00:00Z") },
      });
      return { status: 201, body: { id: "ignored return value" } };
    });
    expect(await result.json()).toEqual({ id: "one", date: "2026-11-24T00:00:00.000Z" });
    expect(mocks.commit).toHaveBeenCalledWith(claim, mutation, {
      status: 201,
      body: { id: "one", date: "2026-11-24T00:00:00.000Z" },
    });
    expect(mocks.release).not.toHaveBeenCalled();
  });
  it("replays without entering any mutation or preparation logic", async () => {
    mocks.claim.mockResolvedValue({ kind: "cached", status: 201, body: { id: "one" } });
    const handler = vi.fn();
    const result = await withIdempotency(request(), "org", "raw", handler);
    expect(await result.json()).toEqual({ id: "one" });
    expect(result.headers.get("idempotency-replayed")).toBe("true");
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(handler).not.toHaveBeenCalled();
  });
  it("fails closed before the handler on unavailable claim storage", async () => {
    mocks.claim.mockRejectedValue(new Error("storage failed"));
    const handler = vi.fn();
    await expect(withIdempotency(request(), "org", "raw", handler)).rejects.toThrow(
      "storage failed",
    );
    expect(handler).not.toHaveBeenCalled();
  });
  it("releases only pre-submission failures so corrected validation can retry", async () => {
    await expect(
      withIdempotency(request(), "org", "raw", async () => {
        throw new ApiError("Invalid parent", 404);
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(mocks.release).toHaveBeenCalledWith(claim);
    expect(mocks.commit).not.toHaveBeenCalled();
  });
  it("never releases an ambiguous/failed submitted transaction", async () => {
    mocks.commit.mockRejectedValue(new Error("HTTP acknowledgement lost"));
    await expect(
      withIdempotency(request(), "org", "raw", async (execution) => {
        await execution!.commit(mutation, { status: 201, body: { id: "one" } });
        return { status: 201, body: {} };
      }),
    ).rejects.toThrow("outcome unknown");
    expect(mocks.release).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    "handles proven quota rollback and release failure=%s",
    async (releaseFails) => {
      mocks.commit.mockRejectedValue({
        code: "P0001",
        message: "CF031_QUOTA_EXCEEDED",
        detail: JSON.stringify({ featureKey: "clients", limit: 5, current: 5 }),
      });
      if (releaseFails) mocks.release.mockRejectedValue(new Error("release unavailable"));
      const result = withIdempotency(request(), "org", "raw", async (execution) => {
        await execution!.commit(mutation, { status: 201, body: { id: "one" } });
        return { status: 201, body: {} };
      });
      if (releaseFails) await expect(result).rejects.toThrow("outcome unknown");
      else
        await expect(result).rejects.toMatchObject({
          statusCode: 402,
          meta: { featureKey: "clients", limit: 5, current: 5 },
        });
      expect(mocks.release).toHaveBeenCalledExactlyOnceWith(claim);
      expect(mocks.commit).toHaveBeenCalledOnce();
    },
  );
  it("does not mask pre-submission release-storage failure as a correctable validation error", async () => {
    mocks.release.mockRejectedValue(new Error("release unavailable"));
    await expect(
      withIdempotency(request(), "org", "raw", async () => {
        throw new ApiError("Invalid parent", 404);
      }),
    ).rejects.toThrow("outcome unknown");
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledExactlyOnceWith(claim);
  });
  it("returns the durable response even if post-commit handler code fails", async () => {
    const result = await withIdempotency(request(), "org", "raw", async (execution) => {
      await execution!.commit(mutation, { status: 201, body: { id: "one" } });
      throw new Error("post-commit failure");
    });
    expect(await result.json()).toEqual({ id: "one" });
    expect(mocks.release).not.toHaveBeenCalled();
  });
  it("permits only one commit attempt per handler", async () => {
    await withIdempotency(request(), "org", "raw", async (execution) => {
      await execution!.commit(mutation, { status: 201, body: {} });
      await execution!.commit(mutation, { status: 201, body: {} });
      return { status: 201, body: {} };
    });
    expect(mocks.commit).toHaveBeenCalledOnce();
  });
  it("rejects a keyed handler that forgot to commit", async () => {
    await expect(
      withIdempotency(request(), "org", "raw", async () => ({ status: 201, body: {} })),
    ).rejects.toThrow("outcome unknown");
    expect(mocks.release).toHaveBeenCalledOnce();
  });
  it("validates JSON serialization before submitting a write", async () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    await expect(
      withIdempotency(request(), "org", "raw", async (execution) => {
        await execution!.commit(mutation, { status: 201, body: cyclic });
        return { status: 201, body: cyclic };
      }),
    ).rejects.toThrow();
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
  });
  it.each(["", " ", "x".repeat(201)])("rejects malformed keys before claiming", async (key) => {
    await expect(withIdempotency(request(key), "org", "raw", vi.fn())).rejects.toMatchObject({
      status: 400,
    });
    expect(mocks.claim).not.toHaveBeenCalled();
  });
  it("retains optional-key behavior for explicitly unkeyed requests", async () => {
    const handler = vi.fn().mockResolvedValue({ status: 201, body: { id: "unkeyed" } });
    expect((await withIdempotency(request(null), "org", "raw", handler)).status).toBe(201);
    expect(handler).toHaveBeenCalledWith();
    expect(mocks.claim).not.toHaveBeenCalled();
  });
});
