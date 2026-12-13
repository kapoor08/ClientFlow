import { createHash } from "node:crypto";
export const digest = (value) => createHash("sha256").update(value).digest("hex");
export function assertOwnedTarget(value) {
  const target = new URL(value);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    target.hostname !== "127.0.0.1" ||
    target.username !== "cf083" ||
    target.password !== "cf083-test-only" ||
    !/^\/cf083_[a-f0-9]{32}$/.test(target.pathname)
  )
    throw new Error("Operations drills require an owned local test database.");
  return target;
}
export function verifyArchive(bytes, expectedDigest) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length < 6 ||
    bytes.length > 64 * 1024 * 1024 ||
    bytes.subarray(0, 5).toString() !== "PGDMP" ||
    digest(bytes) !== expectedDigest
  )
    throw new Error("Owned archive integrity check failed.");
}
export function pgCommand(tool, database, container) {
  if (!["pg_dump", "pg_restore"].includes(tool) || !/^cf083_[a-f0-9]{32}$/.test(database))
    throw new Error("Invalid owned backup command.");
  const args =
    tool === "pg_dump"
      ? ["--format=custom", "--no-owner", "--no-acl", database]
      : [
          "--exit-on-error",
          "--clean",
          "--if-exists",
          "--no-owner",
          "--no-acl",
          "--dbname",
          database,
        ];
  if (container) {
    if (!/^[a-f0-9]{64}$/.test(container))
      throw new Error("Use the exact local PostgreSQL service container ID.");
    return {
      command: "docker",
      args: [
        process.platform === "win32"
          ? "--host=npipe:////./pipe/docker_engine"
          : "--host=unix:///var/run/docker.sock",
        "exec",
        "-i",
        "-e",
        "PGPASSWORD=cf083-test-only",
        container,
        tool,
        "--host=127.0.0.1",
        "--username=cf083",
        ...args,
      ],
    };
  }
  return { command: tool, args: ["--host=127.0.0.1", "--username=cf083", ...args] };
}
