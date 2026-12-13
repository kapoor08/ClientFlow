// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  declaredUploadPolicy,
  validateUploadBytes,
  readBoundedUpload,
} from "@/server/files/content-policy";
import { PROJECT_UPLOAD_MAX_BYTES } from "@/config/upload-policy";
describe("CF-043 independent upload policy", () => {
  it.each([
    ["x.svg", "image/svg+xml"],
    ["x.html", "text/html"],
    ["x.exe", "application/octet-stream"],
    ["x.png", "application/pdf"],
    ["x.bin", null],
  ])("rejects declared %s / %s", (name, mime) => {
    expect(() => declaredUploadPolicy(name, mime)).toThrow();
  });
  it.each([0, -1, 1.5, PROJECT_UPLOAD_MAX_BYTES + 1])(
    "rejects invalid declared byte count %s",
    (size) => {
      expect(() => declaredUploadPolicy("x.png", "image/png", size)).toThrow();
    },
  );
  it("accepts exact-boundary size and infers missing browser MIME from a safe extension", () => {
    expect(declaredUploadPolicy("x.png", null, PROJECT_UPLOAD_MAX_BYTES)).toMatchObject({
      mimeType: "image/png",
      resourceType: "image",
      maxBytes: PROJECT_UPLOAD_MAX_BYTES,
    });
  });
  it.each([
    ["image/png", '<svg onload="evil()"/>'],
    ["application/pdf", "<html>bad</html>"],
    ["text/plain", "MZexecutable"],
    ["text/plain", "<script>bad()</script>"],
  ])("rejects disguised %s bytes", (mime, body) => {
    expect(() => validateUploadBytes(Buffer.from(body), mime)).toThrow();
  });
  it("rejects a non-image logo even when its declared type is allowed for projects", () => {
    expect(() => declaredUploadPolicy("x.pdf", "application/pdf", 10, true)).toThrow();
  });
  it("bounds actual streamed bytes with no Content-Length and cancels excess data", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(6));
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request("http://localhost", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    await expect(readBoundedUpload(request, 5)).rejects.toMatchObject({ status: 413 });
    expect(cancelled).toBe(true);
  });
  it("does not trust a smaller claimed Content-Length", async () => {
    const request = new Request("http://localhost", {
      method: "POST",
      headers: { "content-length": "1" },
      body: new Uint8Array(6),
    });
    await expect(readBoundedUpload(request, 5)).rejects.toMatchObject({ status: 413 });
  });
  it("rejects a large declared Content-Length before reading a body", async () => {
    const request = new Request("http://localhost", {
      method: "POST",
      headers: { "content-length": "6" },
      body: new Uint8Array(1),
    });
    await expect(readBoundedUpload(request, 5)).rejects.toMatchObject({ status: 413 });
  });
  it("accepts an exact bounded body and rejects an empty body", async () => {
    expect(
      await readBoundedUpload(
        new Request("http://localhost", { method: "POST", body: new Uint8Array(5) }),
        5,
      ),
    ).toHaveLength(5);
    await expect(
      readBoundedUpload(
        new Request("http://localhost", { method: "POST", body: new Uint8Array() }),
        5,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});
