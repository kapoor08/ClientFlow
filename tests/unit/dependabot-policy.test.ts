// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const { load } = createRequire(import.meta.url)("js-yaml");
const config = load(readFileSync(".github/dependabot.yml", "utf8"));

describe("Dependabot review volume", () => {
  it("keeps weekly routine updates enabled with bounded npm and Actions queues", () => {
    const limits: Record<string, number> = { npm: 3, "github-actions": 1 };
    for (const entry of config.updates) {
      expect(entry.directory).toBe("/");
      expect(entry.schedule.interval).toBe("weekly");
      expect(entry["open-pull-requests-limit"]).toBe(limits[entry["package-ecosystem"]]);
      expect(entry).not.toHaveProperty("target-branch");
    }
    expect(
      config.updates.map((entry: Record<string, unknown>) => entry["package-ecosystem"]).sort(),
    ).toEqual(["github-actions", "npm"]);
  });

  it("groups compatible version updates while keeping security updates separate", () => {
    for (const entry of config.updates) {
      for (const group of Object.values(entry.groups) as Array<Record<string, unknown>>) {
        expect(group["applies-to"]).toBe("version-updates");
        expect(group["update-types"]).toEqual(expect.arrayContaining(["minor", "patch"]));
        expect(group["update-types"]).not.toContain("major");
      }
    }
    const actions = config.updates.find(
      (entry: Record<string, unknown>) => entry["package-ecosystem"] === "github-actions",
    );
    expect(actions.groups["actions-compatible"].patterns).toEqual(["*"]);
    expect(actions).not.toHaveProperty("ignore");
  });

  it("lets Dependabot append the npm dependency scope once", () => {
    const npm = config.updates.find(
      (entry: Record<string, unknown>) => entry["package-ecosystem"] === "npm",
    );
    expect(npm["commit-message"]).toEqual({
      prefix: "chore",
      "prefix-development": "chore",
      include: "scope",
    });
  });
});
