import { relative, isAbsolute } from "node:path";

// Warning debt is bounded per file/rule. It cannot be spent in another module.
// Shrinking a bucket requires shrinking the reviewed register in the same change.
export function evaluateLint(results, budget, root) {
  if (
    !Array.isArray(results) ||
    !results.length ||
    budget?.version !== 1 ||
    !Array.isArray(budget.entries)
  )
    throw new Error("Invalid lint report or warning budget.");
  const expected = new Map();
  for (const entry of budget.entries) {
    if (
      typeof entry.file !== "string" ||
      isAbsolute(entry.file) ||
      entry.file.includes("\\") ||
      entry.file.split("/").includes("..") ||
      typeof entry.rule !== "string" ||
      !entry.rule ||
      !Number.isInteger(entry.count) ||
      entry.count < 1 ||
      !entry.reason?.trim()
    )
      throw new Error("Invalid warning budget entry.");
    if (entry.rule.startsWith("react-hooks/"))
      throw new Error("React correctness warnings cannot receive a budget.");
    const key = `${entry.file}:${entry.rule}`;
    if (expected.has(key)) throw new Error("Duplicate warning budget entry.");
    expected.set(key, entry.count);
  }
  const actual = new Map();
  let errors = 0,
    warnings = 0;
  for (const result of results) {
    const file = relative(root, result.filePath).replaceAll("\\", "/");
    if (!file || file.startsWith("../") || isAbsolute(file) || !Array.isArray(result.messages))
      throw new Error("Unexpected lint report scope.");
    for (const message of result.messages) {
      if (message.severity === 2 || message.fatal) {
        errors++;
        continue;
      }
      if (message.severity !== 1 || !message.ruleId) throw new Error("Invalid lint diagnostic.");
      warnings++;
      const key = `${file}:${message.ruleId}`;
      actual.set(key, (actual.get(key) ?? 0) + 1);
    }
  }
  const violations = [];
  for (const key of new Set([...expected.keys(), ...actual.keys()])) {
    const allowed = expected.get(key) ?? 0,
      found = actual.get(key) ?? 0;
    if (allowed !== found) violations.push({ scope: key, allowed, found });
  }
  return {
    files: results.length,
    errors,
    warnings,
    violations,
    passed: errors === 0 && violations.length === 0,
  };
}
