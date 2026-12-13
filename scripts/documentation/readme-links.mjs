import { readFileSync, existsSync, lstatSync, realpathSync } from "node:fs";
import { resolve, relative, sep, dirname } from "node:path";

function prose(source) {
  let fence;
  return source
    .split(/\r?\n/)
    .filter((line) => {
      const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = undefined;
        return false;
      }
      return !fence;
    })
    .join("\n");
}

// Repository-local Markdown destinations: inline/image, reference definitions,
// and quoted HTML href/src. Fenced examples are excluded; no remote URL is fetched.
export function markdownDestinations(source) {
  const text = prose(source).replace(/(`+)[^\n]*?\1/g, "");
  const destinations = [];
  for (let cursor = 0; cursor < text.length; ) {
    const start = text.indexOf("](", cursor);
    if (start < 0) break;
    let index = start + 2;
    while (/\s/.test(text[index] || "") && index < text.length) index++;
    if (text[index] === "<") {
      const end = text.indexOf(">", index);
      if (end >= 0) destinations.push(text.slice(index + 1, end));
      cursor = end >= 0 ? end + 1 : text.length;
    } else {
      const beginning = index;
      let depth = 0;
      for (; index < text.length; index++) {
        if (text[index] === "\\") {
          index++;
          continue;
        }
        if (text[index] === "(") depth++;
        else if (text[index] === ")") {
          if (!depth) break;
          depth--;
        } else if (/\s/.test(text[index]) && !depth) break;
      }
      if (index > beginning)
        destinations.push(text.slice(beginning, index).replace(/\\([() ])/g, "$1"));
      cursor = index + 1;
    }
  }
  for (const match of text.matchAll(/^\s{0,3}\[[^\]\n]+\]:\s*(<[^>]+>|\S+)/gm))
    destinations.push(match[1].replace(/^<|>$/g, ""));
  for (const match of text.matchAll(
    /<(?:a|img)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"']+)["'][^>]*>/gi,
  ))
    destinations.push(match[1]);
  return destinations;
}

export function markdownAnchors(source) {
  const text = prose(source),
    anchors = new Set(),
    seen = new Map();
  for (const match of text.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)) anchors.add(match[1]);
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const heading =
      lines[index].match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/)?.[1] ||
      (/^ {0,3}(?:=+|-+)\s*$/.test(lines[index + 1] || "") ? lines[index].trim() : "");
    if (!heading) continue;
    const slug = heading
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]*>/g, "")
      .replace(/&amp;/g, "&")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, "")
      .replace(/\s/g, "-");
    const count = seen.get(slug) || 0;
    seen.set(slug, count + 1);
    anchors.add(count ? `${slug}-${count}` : slug);
  }
  return anchors;
}

export function checkMarkdownLinks(directory, document = "README.md") {
  const issues = [],
    targets = new Set(),
    root = realpathSync(directory);
  const source = resolve(directory, document);
  const label = document === "README.md" ? "README" : document;
  const sourcePath = relative(resolve(directory), source);
  if (
    sourcePath.startsWith(`..${sep}`) ||
    sourcePath === ".." ||
    !existsSync(source) ||
    !lstatSync(source).isFile()
  )
    return { checked: 0, targets: [], issues: [`Unsupported local Markdown source: ${document}`] };
  const realSource = relative(root, realpathSync(source));
  if (realSource.startsWith(`..${sep}`) || realSource === "..")
    return { checked: 0, targets: [], issues: [`Unsupported local Markdown source: ${document}`] };
  let checked = 0;
  for (const destination of markdownDestinations(readFileSync(source, "utf8"))) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(destination)) continue;
    checked++;
    let path, fragment;
    try {
      const hash = destination.indexOf("#");
      const beforeHash = hash >= 0 ? destination.slice(0, hash) : destination;
      path = decodeURIComponent(beforeHash.split("?")[0]);
      fragment = hash >= 0 ? decodeURIComponent(destination.slice(hash + 1)) : "";
      if (path.includes("\\") || path.startsWith("/")) throw new Error("Unsupported path");
    } catch {
      issues.push(`Invalid local ${label} destination.`);
      continue;
    }
    const file = path ? resolve(dirname(source), path) : source;
    const local = relative(resolve(directory), file).split(sep).join("/");
    if (local.startsWith("../") || local === ".." || !existsSync(file)) {
      issues.push(`Broken local ${label} link: ${local}`);
      continue;
    }
    const real = relative(root, realpathSync(file));
    if (real.startsWith(`..${sep}`) || real === ".." || !lstatSync(file).isFile()) {
      issues.push(`Unsupported local ${label} target: ${local}`);
      continue;
    }
    targets.add(local);
    if (
      fragment &&
      local.endsWith(".md") &&
      !markdownAnchors(readFileSync(file, "utf8")).has(fragment)
    )
      issues.push(`Missing ${label} heading target in: ${local}`);
  }
  return { checked, targets: [...targets], issues };
}
export const checkReadmeLinks = (directory) => checkMarkdownLinks(directory);
