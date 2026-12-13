// @vitest-environment node
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { checkReadmeLinks } from "../../scripts/documentation/readme-links.mjs";
import {
  checkPublishedDocs,
  credentialFindingCount,
  selectedDocumentation,
} from "../../scripts/check-published-docs.mjs";
const manifest = JSON.parse(readFileSync("docs/published-docs.json", "utf8"));
function git(directory: string, args: string[]) {
  const result = spawnSync(
    "git",
    ["-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...args],
    { cwd: directory, encoding: "utf8", windowsHide: true },
  );
  if (result.status !== 0) throw new Error("Temporary documentation Git operation failed");
  return result.stdout;
}
describe("CF-081 explicit documentation publication", () => {
  it("keeps every selected guide visible, private drafts ignored, links available and supported credential patterns absent", () => {
    expect(checkPublishedDocs()).toMatchObject({
      selectedDocuments: selectedDocumentation(manifest).length,
      rootDocuments: 5,
      credentialFindings: 0,
      issues: [],
    });
  });
  it.each([
    "docs/architecture.md",
    "docs/deployment.md",
    "docs/admin-portal-proposal.md",
    "docs/new-private-draft.md",
    "docs/performance/raw-provider-export.json",
  ])("does not expose unselected %s", (path) => {
    expect(
      spawnSync("git", ["check-ignore", "--no-index", "--quiet", path], { windowsHide: true })
        .status,
    ).toBe(0);
  });
  it("flags credential material without exposing credential values", () => {
    expect(credentialFindingCount("-----BEGIN PRIVATE KEY-----")).toBe(1);
    expect(credentialFindingCount("sk_live_" + "a".repeat(24))).toBe(1);
    expect(credentialFindingCount("github_pat_" + "a".repeat(40))).toBe(1);
    expect(credentialFindingCount("postgres://user:private-secret@db.internal/data")).toBe(1);
    expect(credentialFindingCount("postgres://ci:ci@localhost/test")).toBe(0);
    expect(
      credentialFindingCount("Use CSC_LINK and APPLE_API_KEY from the release environment."),
    ).toBe(0);
  });
  it("includes the intended runbooks and evidence in a real clean clone of the proposed snapshot", () => {
    // Reject ignored/private destinations before copying any linked support file.
    const reviewed = checkPublishedDocs();
    if (reviewed.issues.length)
      throw new Error("Cannot rehearse an invalid documentation publication snapshot");
    const directory = mkdtempSync(join(tmpdir(), "cf081-clone-"));
    const fixture = join(directory, "source"),
      clone = join(directory, "clone");
    mkdirSync(fixture);
    const selected = selectedDocumentation(manifest);
    const copied = new Set<string>([...selected, ...manifest.rootDocuments, ".gitignore"]);
    for (const path of reviewed.linkTargets) copied.add(path);
    try {
      for (const path of copied) {
        mkdirSync(dirname(join(fixture, path)), { recursive: true });
        copyFileSync(path, join(fixture, path));
      }
      writeFileSync(join(fixture, "docs/private-draft.md"), "Not selected for publication.");
      git(fixture, ["init", "--quiet"]);
      git(fixture, ["add", "."]);
      git(fixture, [
        "-c",
        "user.name=CF081 Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "--quiet",
        "-m",
        "Proposed documentation snapshot",
      ]);
      git(directory, ["clone", "--quiet", "--no-local", fixture, clone]);
      for (const path of selected) expect(existsSync(join(clone, path)), path).toBe(true);
      expect(existsSync(join(clone, "docs/private-draft.md"))).toBe(false);
      expect(existsSync(join(clone, ".env"))).toBe(false);
      expect(existsSync(join(clone, ".env.example"))).toBe(true);
      expect(existsSync(join(clone, "vercel.json"))).toBe(true);
      expect(checkReadmeLinks(clone).issues).toEqual([]);
      expect(checkPublishedDocs(clone, true).issues).toEqual([]);
      const example = join(clone, ".env.example");
      const originalExample = readFileSync(example, "utf8");
      writeFileSync(example, originalExample + "\nTOKEN=github_pat_" + "a".repeat(40) + "\n");
      expect(checkPublishedDocs(clone).credentialFindings).toBe(1);
      writeFileSync(example, originalExample);
      const support = join(clone, "scripts/rls/README.md");
      const originalSupport = readFileSync(support, "utf8");
      writeFileSync(support, originalSupport + "\ngithub_pat_" + "a".repeat(40) + "\n");
      expect(checkPublishedDocs(clone).credentialFindings).toBe(1);
      writeFileSync(support, originalSupport);
      const guide = join(clone, "docs/SYSTEM_ARCHITECTURE.md");
      const originalGuide = readFileSync(guide, "utf8");
      const privateTarget = "github_pat_" + "a".repeat(40);
      writeFileSync(guide, originalGuide + `\n[private token](${privateTarget})\n`);
      const flagged = checkPublishedDocs(clone);
      expect(flagged.credentialFindings).toBe(1);
      expect(JSON.stringify(flagged)).not.toContain(privateTarget);
      writeFileSync(guide, originalGuide + "\n[broken fragment](../README.md#no-such-heading)\n");
      expect(checkPublishedDocs(clone).issues).toContain(
        "Missing docs/SYSTEM_ARCHITECTURE.md heading target in: README.md",
      );
      writeFileSync(guide, originalGuide + "\nUnstaged publication change.\n");
      expect(checkPublishedDocs(clone, true).issues).toContain(
        "Publication file differs from Git index: docs/SYSTEM_ARCHITECTURE.md",
      );
      writeFileSync(guide, originalGuide);
      writeFileSync(join(clone, ".env"), "FIXTURE_ONLY=not-a-real-secret\n");
      writeFileSync(
        join(clone, "README.md"),
        readFileSync(join(clone, "README.md"), "utf8") + "\n[private configuration](.env)\n",
      );
      expect(checkPublishedDocs(clone).issues).toContain(
        "Link targets ignored documentation: .env",
      );
      // A staged private file or a newly exposed draft must fail review.
      writeFileSync(join(clone, "docs/private-draft.md"), "Private fixture");
      git(clone, ["add", "--force", "docs/private-draft.md"]);
      expect(checkPublishedDocs(clone).issues).toContain(
        "Unselected tracked documentation: docs/private-draft.md",
      );
    } finally {
      if (
        dirname(resolve(directory)) !== resolve(tmpdir()) ||
        !basename(directory).startsWith("cf081-clone-")
      )
        throw new Error("Unsafe clone fixture cleanup");
      rmSync(directory, { recursive: true, force: true });
    }
  }, 30000);
});
