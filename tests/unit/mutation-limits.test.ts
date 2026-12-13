// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { readBoundedText, readJsonBody } from "@/server/api/request";
import { apiErrorResponse } from "@/server/api/helpers";
import { commentBodySchema, taskTagsSchema, columnReorderSchema } from "@/schemas/task-mutations";
import { taskAssigneesSchema } from "@/schemas/task-assignees";
import { taskReorderSchema } from "@/schemas/task-reorder";
import { taskInputBoundsSchema } from "@/schemas/tasks";
import { MAX_COMMENT_BYTES } from "@/config/mutation-limits";
function streamed(chunks: Uint8Array[], length?: string) {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
    },
    cancel,
  });
  const request = new Request("http://localhost", {
    method: "POST",
    body,
    duplex: "half",
    headers: length ? { "content-length": length } : {},
  } as RequestInit);
  return { request, cancel };
}
const bytes = (value: string) => new TextEncoder().encode(value);
describe("CF-050 bounded mutation transport", () => {
  it.each([undefined, "1", "bad"])(
    "enforces actual bytes despite Content-Length=%s and cancels",
    async (length) => {
      const { request, cancel } = streamed([bytes("abc"), bytes("def")], length);
      await expect(readBoundedText(request, 5)).rejects.toMatchObject({
        status: 413,
        code: "REQUEST_TOO_LARGE",
      });
      expect(cancel).toHaveBeenCalledOnce();
      expect(request.body?.locked).toBe(false);
    },
  );
  it("rejects excessive declared size without parsing the stream", async () => {
    const { request, cancel } = streamed([bytes("a")], "100");
    await expect(readBoundedText(request, 5)).rejects.toMatchObject({ status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("decodes UTF-8 split across chunks and accepts the exact byte limit", async () => {
    const source = bytes("é😀");
    const request = new Request("http://localhost", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          for (const value of source) controller.enqueue(Uint8Array.of(value));
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    expect(await readBoundedText(request, 6)).toBe("é😀");
  });
  it("parses and validates bounded JSON at its exact limit", async () => {
    const text = '{"name":"é"}';
    expect(
      await readJsonBody(
        new Request("http://localhost", { method: "POST", body: text }),
        z.object({ name: z.string() }),
        bytes(text).length,
      ),
    ).toEqual({ name: "é" });
  });
  it.each(["", "{", "null", "[]"])("preserves JSON error classification for %j", async (text) => {
    const error = await readJsonBody(
      new Request("http://localhost", { method: "POST", body: text }),
      undefined,
      100,
    ).catch((value) => value);
    const response = apiErrorResponse(error);
    expect(response.status).toBe(text === "" || text === "{" ? 400 : 422);
  });
  it("returns a stable non-logged 413 before decoding malformed oversized JSON", async () => {
    const logging = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const error = await readJsonBody(
        new Request("http://localhost", { method: "POST", body: "{{{{{{" }),
        undefined,
        5,
      ).catch((value) => value);
      const response = apiErrorResponse(error);
      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({ code: "REQUEST_TOO_LARGE" });
      expect(logging).not.toHaveBeenCalled();
    } finally {
      logging.mockRestore();
    }
  });
});
describe("CF-050 domain work limits", () => {
  it.each([MAX_COMMENT_BYTES - 1, MAX_COMMENT_BYTES])("accepts %i UTF-8 comment bytes", (size) => {
    const body = "é".repeat(Math.floor(size / 2)) + (size % 2 ? "a" : "");
    expect(commentBodySchema.parse(body)).toBe(body);
  });
  it.each([
    "a".repeat(MAX_COMMENT_BYTES + 1),
    "😀".repeat(MAX_COMMENT_BYTES / 4 + 1),
    " ",
    42,
    null,
  ])("rejects invalid comment %#", (value) => {
    expect(commentBodySchema.safeParse(value).success).toBe(false);
  });
  it("bounds tag counts and multibyte per-tag values", () => {
    expect(taskTagsSchema.parse(Array(20).fill("😀".repeat(16)))).toHaveLength(20);
    expect(taskTagsSchema.safeParse(Array(21).fill("tag")).success).toBe(false);
    expect(taskTagsSchema.safeParse(["😀".repeat(17)]).success).toBe(false);
    expect(taskInputBoundsSchema.safeParse({ description: "a".repeat(5001) }).success).toBe(false);
    expect(taskInputBoundsSchema.safeParse({ assigneeUserId: "a".repeat(257) }).success).toBe(
      false,
    );
  });
  it("retains the existing explicit 500-assignee bound before deduplication", () => {
    expect(taskAssigneesSchema.parse({ userIds: Array(500).fill("member") }).userIds).toHaveLength(
      500,
    );
    expect(taskAssigneesSchema.safeParse({ userIds: Array(501).fill("member") }).success).toBe(
      false,
    );
  });
  it("accepts a 1000-item task permutation and rejects 1001", () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `task-${i}`);
    expect(
      taskReorderSchema.safeParse({
        columnId: "column",
        orderedIds: ids.toReversed(),
        expectedIds: ids,
      }).success,
    ).toBe(true);
    ids.push("one-more");
    expect(
      taskReorderSchema.safeParse({ columnId: "column", orderedIds: ids, expectedIds: ids })
        .success,
    ).toBe(false);
  });
  it("bounds column batches, rejects duplicate/oversized IDs and retains empty no-ops", () => {
    const orderedIds = Array.from({ length: 100 }, (_, i) => `column-${i}`);
    expect(columnReorderSchema.parse({ orderedIds }).orderedIds).toHaveLength(100);
    expect(columnReorderSchema.safeParse({ orderedIds: [...orderedIds, "extra"] }).success).toBe(
      false,
    );
    expect(columnReorderSchema.safeParse({ orderedIds: ["same", "same"] }).success).toBe(false);
    expect(columnReorderSchema.safeParse({ orderedIds: ["x".repeat(257)] }).success).toBe(false);
    expect(columnReorderSchema.parse({ orderedIds: [] }).orderedIds).toEqual([]);
  });
});
