import { readFileSync, readdirSync, lstatSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkMarkdownLinks } from "./documentation/readme-links.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function selectedDocumentation(manifest) {
  return [manifest.manifest, ...manifest.maintained, ...manifest.historical, ...manifest.evidence];
}
export function credentialFindingCount(text) {
  const patterns = [
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
    /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,
    /\b(?:sk_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9+/]{24,}|gh[pousr]_[A-Za-z0-9]{24,}|AKIA[A-Z0-9]{16})\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
  ];
  let count = patterns.reduce((total, pattern) => total + [...text.matchAll(pattern)].length, 0);
  for (const match of text.matchAll(/\b(?:postgres(?:ql)?|rediss?):\/\/[^\s`<>]+/g)) {
    if (!/example|placeholder|localhost|127\.0\.0\.1|YOUR_|\$\{|\.invalid/i.test(match[0])) count++;
  }
  return count;
}
function git(directory, args, input) {
  const result = spawnSync("git", args, {
    cwd: directory,
    input,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.status !== 0 && !(args[0] === "check-ignore" && result.status === 1))
    throw new Error("Documentation Git check failed.");
  return result.stdout.split("\0").filter(Boolean);
}
function ignored(directory, paths) {
  return paths.length
    ? new Set(
        git(directory, ["check-ignore", "--no-index", "--stdin", "-z"], `${paths.join("\0")}\0`),
      )
    : new Set();
}
export function checkPublishedDocs(directory = root, staged = false) {
  const manifest = JSON.parse(readFileSync(join(directory, "docs/published-docs.json"), "utf8"));
  const selected = selectedDocumentation(manifest);
  const selectedSet = new Set(selected);
  const issues = [];
  if (manifest.version !== 1 || selected.length !== selectedSet.size)
    issues.push("Invalid or duplicate publication manifest entries.");
  for (const path of manifest.rootDocuments)
    if (!/^[A-Za-z0-9_-]+\.md$/.test(path)) throw new Error("Invalid root documentation path.");
  for (const path of selected)
    if (!/^docs\/[A-Za-z0-9_./-]+$/.test(path) || path.includes(".."))
      throw new Error("Invalid publication path.");
  const tracked = git(directory, ["ls-files", "-z"]);
  const trackedDocs = tracked.filter((path) => path.startsWith("docs/"));
  for (const path of trackedDocs)
    if (!selectedSet.has(path)) issues.push(`Unselected tracked documentation: ${path}`);
  if (staged)
    for (const path of selected)
      if (!trackedDocs.includes(path)) issues.push(`Document not in Git index: ${path}`);
  if (staged)
    for (const path of manifest.rootDocuments)
      if (!tracked.includes(path)) issues.push(`Root document not in Git index: ${path}`);
  for (const path of ignored(directory, [...selected, ...manifest.rootDocuments]))
    issues.push(`Selected document is ignored: ${path}`);
  const localDocs = [];
  function walk(path) {
    for (const entry of readdirSync(join(directory, path), { withFileTypes: true })) {
      const next = `${path}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else localDocs.push(next);
    }
  }
  walk("docs");
  const unselected = localDocs.filter((path) => !selectedSet.has(path));
  const privatePaths = ignored(directory, unselected);
  for (const path of unselected)
    if (!privatePaths.has(path))
      issues.push(`Unselected document is eligible for publication: ${path}`);
  let credentialFindings = 0,
    links = 0,
    readmeLinks = 0;
  const linkTargets = new Set();
  const review = new Set([...selected, ...manifest.rootDocuments]);
  // Follow published supporting Markdown/JSON too, including root security
  // guides, while retaining explicit selection for everything under docs/.
  for (const path of review) {
    const file = join(directory, path);
    if (!existsSync(file)) {
      issues.push(`Missing selected document: ${path}`);
      continue;
    }
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) {
      issues.push(`Unsupported selected file: ${path}`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    const found = credentialFindingCount(text);
    credentialFindings += found;
    if (found) {
      issues.push(`Potential credential material requires private review: ${path}`);
      // Never turn a credential-shaped link into an error containing its value.
      continue;
    }
    if (!path.endsWith(".md")) continue;
    const checked = checkMarkdownLinks(directory, path);
    issues.push(...checked.issues);
    links += checked.checked;
    if (path === "README.md") readmeLinks = checked.checked;
    for (const target of checked.targets) {
      linkTargets.add(target);
      if (target.startsWith("docs/") && !selectedSet.has(target))
        issues.push(`Link targets unpublished document: ${path} -> ${target}`);
      else if (/\.(?:md|json)$/i.test(target) || target === ".env.example") review.add(target);
    }
  }
  for (const path of ignored(directory, [...linkTargets]))
    issues.push(`Link targets ignored documentation: ${path}`);
  if (staged)
    for (const path of linkTargets)
      if (!tracked.includes(path)) issues.push(`Link target not in Git index: ${path}`);
  if (staged) {
    const publication = [...new Set([...selected, ...manifest.rootDocuments, ...linkTargets])];
    for (const path of git(directory, [
      "--literal-pathspecs",
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--name-only",
      "-z",
      "--",
      ...publication,
    ]))
      issues.push(`Publication file differs from Git index: ${path}`);
  }
  return {
    selectedDocuments: selected.length,
    rootDocuments: manifest.rootDocuments.length,
    privateLocalDocuments: unselected.length,
    checkedLocalLinks: links,
    checkedReadmeLinks: readmeLinks,
    reviewedFiles: review.size,
    linkTargets: [...linkTargets].sort(),
    credentialFindings,
    issues,
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = checkPublishedDocs(root, process.argv.includes("--staged"));
    console.log(JSON.stringify({ ...report, linkTargets: undefined }, null, 2));
    if (report.issues.length) process.exitCode = 1;
  } catch {
    console.error("Documentation check could not complete. No document content was printed.");
    process.exitCode = 1;
  }
}
