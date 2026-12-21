import { cpSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** Copy application sources only, never local env files or generated output. */
export function copyApplicationSources(root, directory) {
  for (const name of [
    "app",
    "components",
    "config",
    "constants",
    "core",
    "data",
    "db",
    "emails",
    "hooks",
    "lib",
    "providers",
    "public",
    "schemas",
    "server",
    "shared",
    "types",
    "utils",
  ])
    if (existsSync(join(root, name)))
      cpSync(join(root, name), join(directory, name), {
        recursive: true,
        filter: (source) => !source.split(/[\\/]/).pop().toLowerCase().startsWith(".env"),
      });
  for (const name of [
    "package.json",
    "tsconfig.json",
    "next.config.ts",
    "postcss.config.mjs",
    "middleware.ts",
    "instrumentation.ts",
    "components.json",
  ])
    if (existsSync(join(root, name))) copyFileSync(join(root, name), join(directory, name));
}
