export function assertToolchain(manifest, lock, installed, nodeVersion = process.versions.node) {
  const version = manifest.dependencies?.["better-auth"];
  if (
    !/^\d+\.\d+\.\d+$/.test(version || "") ||
    manifest.devDependencies?.auth !== version ||
    lock.packages?.[""].dependencies?.["better-auth"] !== version ||
    lock.packages?.[""].devDependencies?.auth !== version
  )
    throw new Error("Pin Better Auth runtime and auth CLI to the same exact version.");
  for (const name of ["better-auth", "@better-auth/core", "auth"])
    if (lock.packages?.[`node_modules/${name}`]?.version !== version || installed[name] !== version)
      throw new Error("Auth toolchain differs from the reviewed lockfile; run npm ci.");
  const parts =
    typeof nodeVersion === "string" && /^\d+\.\d+\.\d+$/.test(nodeVersion)
      ? nodeVersion.split(".").map(Number)
      : [];
  const [major, minor] = parts;
  if (
    parts.length !== 3 ||
    !parts.every(Number.isSafeInteger) ||
    major < 22 ||
    (major === 22 && minor < 12)
  )
    throw new Error("Auth generation requires Node.js 22.12 or newer.");
  return version;
}

export const normalizeSchema = (source) => source.replaceAll("\r\n", "\n").trim() + "\n";

export function assertExpectedSchema(first, second, expected) {
  if (!first.trim() || normalizeSchema(first) !== normalizeSchema(second))
    throw new Error("Auth schema generation is empty or nondeterministic.");
  if (normalizeSchema(first) !== normalizeSchema(expected))
    throw new Error(
      "Auth schema changed; review the candidate and update the baseline explicitly.",
    );
}

export function offlineEnvironment(env) {
  const result = {};
  for (const key of ["SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "PATH", "Path"])
    if (env[key]) result[key] = env[key];
  return {
    ...result,
    NODE_ENV: "test",
    BETTER_AUTH_TELEMETRY: "0",
    DO_NOT_TRACK: "1",
    NO_COLOR: "1",
    CI: "1",
  };
}
