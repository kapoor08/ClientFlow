// @vitest-environment node
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkReadmeLinks,
  checkMarkdownLinks,
  markdownDestinations,
  markdownAnchors,
} from "../../scripts/documentation/readme-links.mjs";

function fixture(run: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "cf096-links-"));
  try {
    mkdirSync(join(root, "docs"));
    writeFileSync(
      join(root, "docs/Guide (reviewed).md"),
      "# Auth & Schema (CF-095)\n\n# Repeat\n\n# Repeat\n",
    );
    writeFileSync(join(root, ".env.example"), "PLACEHOLDER=\n");
    writeFileSync(join(root, "vercel.json"), "{}\n");
    writeFileSync(join(root, "image.svg"), "<svg/>\n");
    run(root);
  } finally {
    if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith("cf096-links-"))
      throw new Error("Unsafe README fixture cleanup");
    rmSync(root, { recursive: true, force: true });
  }
}

describe("CF-096 local README destinations", () => {
  it("resolves nested document files, images and self-fragments relative to their source", () => {
    fixture((root) => {
      writeFileSync(
        join(root, "docs/nested.md"),
        "# Nested\n\n[self](#nested) [config](../vercel.json) ![image](../image.svg)\n",
      );
      expect(checkMarkdownLinks(root, "docs/nested.md")).toMatchObject({ checked: 3, issues: [] });
      writeFileSync(join(root, "docs/nested.md"), "[invalid](../image-missing.svg)\n");
      expect(checkMarkdownLinks(root, "docs/nested.md").issues).toContain(
        "Broken local docs/nested.md link: image-missing.svg",
      );
      expect(checkMarkdownLinks(root, "../outside.md").issues.length).toBeGreaterThan(0);
    });
  });
  it("checks images, non-document files, balanced/encoded paths, references, HTML and fragments", () => {
    fixture((root) => {
      writeFileSync(
        join(root, "README.md"),
        [
          "# ClientFlow",
          "[env](.env.example) [config](vercel.json) ![diagram](image.svg)",
          "[guide](docs/Guide%20(reviewed).md#auth--schema-cf-095)",
          "[reference][guide]",
          '[guide]: <docs/Guide (reviewed).md#repeat-1> "Reviewed guide"',
          '<a href="#clientflow">Top</a>',
          '<img src="image.svg">',
          "[remote](https://example.invalid/not-fetched)",
          "```md\n[example](missing.ts)\n```",
          "`[inline example](missing.ts)`",
        ].join("\n"),
      );
      const result = checkReadmeLinks(root);
      expect(result.issues).toEqual([]);
      expect(result.checked).toBe(7);
      expect(result.targets).toContain(".env.example");
      expect(result.targets).toContain("vercel.json");
      expect(result.targets).not.toContain("missing.ts");
    });
  });
  it.each([
    "missing.ts",
    "missing.svg",
    ".env.missing",
    "docs/Guide%20(reviewed).md#not-a-heading",
    "../outside.md",
    "bad%ZZ.md",
    "/absolute.md",
  ])("rejects broken or invalid target %s", (target) => {
    fixture((root) => {
      writeFileSync(join(root, "README.md"), `[target](<${target}>)`);
      expect(checkReadmeLinks(root).issues.length).toBeGreaterThan(0);
    });
  });
  it("rejects directory links instead of treating an uncopied directory as a published file", () => {
    fixture((root) => {
      writeFileSync(join(root, "README.md"), "[directory](docs/)");
      expect(checkReadmeLinks(root).issues).toEqual(["Unsupported local README target: docs"]);
    });
  });
  it("handles repeated headings, explicit anchors and fenced headings without invented anchors", () => {
    const anchors = markdownAnchors(
      '# A title\n\n# A title\n\n<a id="manual"></a>\n\n```\n# Fake\n```',
    );
    expect([...anchors]).toEqual(["manual", "a-title", "a-title-1"]);
    expect(anchors.has("fake")).toBe(false);
    expect(markdownDestinations('[title](<docs/with spaces.md> "Optional title")')).toEqual([
      "docs/with spaces.md",
    ]);
  });
});
