import { createRequire } from "node:module";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { load } = require("js-yaml");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export function validateActionReference(reference, directory = root) {
  if (typeof reference !== "string") throw new Error("Action references must be literal strings.");
  if (reference.startsWith("./")) {
    const target = resolve(directory, reference);
    const path = relative(directory, target);
    if (
      path.startsWith("..") ||
      path.split(sep).includes("..") ||
      !existsSync(target) ||
      lstatSync(target).isSymbolicLink()
    )
      throw new Error("Local action reference escaped its reviewed repository.");
    let ancestor = directory;
    for (const component of path.split(sep)) {
      ancestor = resolve(ancestor, component);
      if (lstatSync(ancestor).isSymbolicLink())
        throw new Error("Linked local references are not supported.");
    }
    const normalized = path.split(sep).join("/");
    if (lstatSync(target).isDirectory()) {
      if (
        !normalized.startsWith(".github/actions/") ||
        !["action.yml", "action.yaml"].some((file) => existsSync(resolve(target, file)))
      )
        throw new Error("Local actions require a scanned .github/actions definition.");
    } else if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(normalized)) {
      throw new Error("Local reusable workflows require a scanned workflow definition.");
    }
    return;
  }
  if (/^docker:\/\/[a-zA-Z0-9./:_-]+@sha256:[a-f0-9]{64}$/.test(reference)) return;
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_./-]+)?@[a-f0-9]{40}$/.test(reference))
    throw new Error("Remote actions require a full commit SHA; Docker actions require a digest.");
}
export function validateWorkflow(document, directory = root) {
  if (!document || typeof document !== "object" || Array.isArray(document))
    throw new Error("Invalid workflow YAML.");
  const visited = new Set();
  let references = 0,
    objects = 0;
  function visit(value) {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (++objects > 10000) throw new Error("Workflow graph exceeds inspection limits.");
    for (const [key, child] of Object.entries(value)) {
      if (key === "uses") {
        validateActionReference(child, directory);
        references++;
      } else visit(child);
    }
  }
  visit(document);
  if (!references) throw new Error("Workflow/action has no inspectable action references.");
  return references;
}
export function checkActions(directory = root) {
  const workflows = resolve(directory, ".github/workflows");
  if (
    lstatSync(resolve(directory, ".github")).isSymbolicLink() ||
    lstatSync(workflows).isSymbolicLink()
  )
    throw new Error("Linked workflow directories are not supported.");
  const files = readdirSync(workflows)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => resolve(workflows, name));
  function actions(path) {
    if (!existsSync(path)) return;
    if (lstatSync(path).isSymbolicLink())
      throw new Error("Linked action directories are not supported.");
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = resolve(path, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Linked action definitions are not supported.");
      if (entry.isDirectory()) actions(child);
      else if (/^action\.ya?ml$/.test(entry.name)) files.push(child);
    }
  }
  actions(resolve(directory, ".github/actions"));
  if (!files.length) throw new Error("No workflows found.");
  let count = 0;
  for (const file of files) {
    if (lstatSync(file).isSymbolicLink()) throw new Error("Linked workflows are not supported.");
    const source = readFileSync(file, "utf8");
    if (source.length > 1024 * 1024) throw new Error("Workflow exceeds inspection size limit.");
    const document = load(source);
    if (
      /^action\.ya?ml$/.test(file.split(sep).pop()) &&
      ["node20", "node24", "docker"].includes(document?.runs?.using)
    )
      continue;
    count += validateWorkflow(document, directory);
  }
  return { files: files.length, references: count };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = checkActions();
    console.log(
      `Action pin policy: ${result.references} references checked in ${result.files} definitions.`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
