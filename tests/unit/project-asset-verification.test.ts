// @vitest-environment node
import { describe, it, expect } from "vitest";
import { assertProjectAssetScope, verifiedAssetMetadata } from "@/server/files/asset-verification";
import { finalizeProjectFileSchema } from "@/schemas/files";
const id = "9cff09c6-a096-4ad6-a96d-686d8ef61855";
const key = `clientflow/org-a/projects/project-a/${id}`;
const asset = {
  public_id: key,
  resource_type: "image",
  type: "upload",
  version: 123,
  bytes: 4,
  format: "jpg",
};
describe("CF-042 exact project asset binding", () => {
  it.each([
    key + "/child",
    key + "-other",
    key + ".jpg",
    key.replace("org-a", "org-b"),
    key.replace("project-a", "project-b"),
    key.replace(id, "..%2f" + id),
    `https://evil.invalid/${key}`,
  ])("rejects non-reserved image key %s", (candidate) => {
    expect(() => assertProjectAssetScope("org-a", "project-a", id, candidate, "image")).toThrow();
  });
  it.each(["../org", "org/child", "org%2fchild", "org\\child", ".", ""])(
    "rejects unsafe path component %s",
    (org) => {
      expect(() =>
        assertProjectAssetScope(
          org,
          "project-a",
          id,
          `clientflow/${org}/projects/project-a/${id}`,
          "image",
        ),
      ).toThrow();
    },
  );
  it("permits only the exact UUID leaf and bounded raw extension", () => {
    expect(() => assertProjectAssetScope("org-a", "project-a", id, key, "image")).not.toThrow();
    expect(() =>
      assertProjectAssetScope("org-a", "project-a", id, key + ".pdf", "raw"),
    ).not.toThrow();
    expect(() => assertProjectAssetScope("org-a", "project-a", id, key, "raw")).toThrow();
    expect(() =>
      assertProjectAssetScope("org-a", "project-a", id, key + ".pdf/other", "raw"),
    ).toThrow();
  });
  it("builds a versioned delivery URL and MIME from authenticated provider fields, ignoring supplied URL", () => {
    expect(
      verifiedAssetMetadata(
        { ...asset, secure_url: "javascript:alert(1)" },
        key,
        "image",
        "fixture",
      ),
    ).toEqual({
      resourceType: "image",
      storageUrl: `https://res.cloudinary.com/fixture/image/upload/v123/${key}.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 4,
    });
  });
  it.each([
    { public_id: key + "-other" },
    { resource_type: "raw" },
    { type: "authenticated" },
    { version: 0 },
    { version: "123" },
    { bytes: -1 },
    { bytes: 1.5 },
    { bytes: 2147483648 },
    { format: "../html" },
    { format: undefined },
  ])("rejects malformed provider metadata %j", (change) => {
    expect(() => verifiedAssetMetadata({ ...asset, ...change }, key, "image", "fixture")).toThrow();
  });
  it("retains raw extensions once and uses a conservative MIME for raw/unrecognized formats", () => {
    expect(
      verifiedAssetMetadata(
        { ...asset, public_id: key + ".pdf", resource_type: "raw", format: undefined },
        key + ".pdf",
        "raw",
        "fixture",
      ),
    ).toMatchObject({
      storageUrl: `https://res.cloudinary.com/fixture/raw/upload/v123/${key}.pdf`,
      mimeType: "application/octet-stream",
    });
    expect(
      verifiedAssetMetadata({ ...asset, format: "custom" }, key, "image", "fixture").mimeType,
    ).toBe("application/octet-stream");
  });
  it("maps provider audio formats hosted under the video resource correctly", () => {
    expect(
      verifiedAssetMetadata(
        { ...asset, resource_type: "video", format: "mp3" },
        key,
        "video",
        "fixture",
      ).mimeType,
    ).toBe("audio/mpeg");
  });
  it("strips retired browser metadata and bounds finalization identity/display input", () => {
    expect(
      finalizeProjectFileSchema.parse({
        uploadIntentId: id,
        projectId: "project-a",
        storageKey: key,
        fileName: " Photo ",
        storageUrl: "javascript:bad",
        mimeType: { forged: true },
        sizeBytes: -1,
      }),
    ).toEqual({ uploadIntentId: id, projectId: "project-a", storageKey: key, fileName: "Photo" });
    expect(
      finalizeProjectFileSchema.safeParse({
        uploadIntentId: id,
        projectId: "project-a",
        storageKey: key,
        fileName: "x".repeat(256),
      }).success,
    ).toBe(false);
  });
});
