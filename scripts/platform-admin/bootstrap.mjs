import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
export class BootstrapError extends Error {}
const fail = (message) => {
  throw new BootstrapError(message);
};
const allowed = new Set([
  "mode",
  "email",
  "name",
  "reason",
  "approval-ref",
  "database-host",
  "database-name",
  "actor-id",
  "first-admin",
  "allow-remote",
  "apply",
  "password-stdin",
]);
const switches = new Set(["first-admin", "allow-remote", "apply", "password-stdin"]);
export function parseBootstrapOptions(argv, env = {}) {
  if (env.NODE_ENV === "production" || env.VERCEL || (env.CI && env.CI !== "false"))
    fail(
      "Bootstrap is disabled in application production/build/CI runtimes. Use the reviewed operator workflow.",
    );
  if (env.PLATFORM_ADMIN_PASSWORD)
    fail(
      "PLATFORM_ADMIN_PASSWORD is unsupported. Supply a new password through non-echoed stdin, never environment or arguments.",
    );
  const flags = {};
  for (let n = 0; n < argv.length; n++) {
    const flag = argv[n].startsWith("--") ? argv[n].slice(2) : "";
    if (!allowed.has(flag) || Object.hasOwn(flags, flag))
      fail(
        "Unknown, duplicate or positional bootstrap argument. Use --help; password arguments are never accepted.",
      );
    if (switches.has(flag)) flags[flag] = true;
    else {
      const value = argv[++n];
      if (!value || value.startsWith("--") || /[\u0000-\u001f\u007f]/.test(value))
        fail("A required argument value is missing or invalid.");
      flags[flag] = value;
    }
  }
  if (!["create", "promote"].includes(flags.mode))
    fail("Choose explicit --mode create or --mode promote.");
  const email = typeof flags.email === "string" ? flags.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    fail("Supply an explicit valid --email; no default identity is provided.");
  if (
    !flags.reason ||
    flags.reason.trim().length < 10 ||
    flags.reason.length > 500 ||
    !flags["approval-ref"] ||
    flags["approval-ref"].trim().length < 3 ||
    flags["approval-ref"].length > 120
  )
    fail("Supply a meaningful --reason and external --approval-ref (no credentials).");
  if (!!flags["actor-id"] === !!flags["first-admin"])
    fail(
      "Choose --actor-id for an existing administrator, or --first-admin for an empty admin population.",
    );
  if (flags.mode === "promote" && (flags["first-admin"] || flags["password-stdin"]))
    fail("Promotion requires an existing admin actor and never accepts a password.");
  if (flags.mode === "create" && flags.apply && !flags["password-stdin"])
    fail("Applying create requires --password-stdin. Passwords have no fallback.");
  const name = flags.name?.trim() || "Platform Admin";
  if (name.length > 100 || (flags["actor-id"] && flags["actor-id"].length > 256))
    fail("Name or actor identifier is too long.");
  const connection = env.NEON_DATABASE_URL || env.DATABASE_URL;
  let target;
  try {
    target = new URL(connection);
  } catch {
    fail("Supply DATABASE_URL or NEON_DATABASE_URL explicitly in the operator environment.");
  }
  if (!["postgres:", "postgresql:"].includes(target.protocol))
    fail("A PostgreSQL connection is required.");
  let database;
  try {
    database = decodeURIComponent(target.pathname.slice(1));
  } catch {
    fail("Invalid database target.");
  }
  if (
    !flags["database-host"] ||
    flags["database-host"].toLowerCase() !== target.host.toLowerCase() ||
    !flags["database-name"] ||
    flags["database-name"] !== database ||
    !database
  )
    fail(
      "Explicit database host/name must match the configured connection. No database was contacted.",
    );
  if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) && !flags["allow-remote"])
    fail("Remote bootstrap requires --allow-remote and the reviewed external approval reference.");
  return {
    mode: flags.mode,
    email,
    name,
    reason: flags.reason.trim(),
    approval: flags["approval-ref"].trim(),
    actorId: flags["actor-id"] ?? null,
    firstAdmin: !!flags["first-admin"],
    apply: !!flags.apply,
    connection,
    host: target.host,
    database,
  };
}
export function validateBootstrapPassword(password) {
  if (
    typeof password !== "string" ||
    password.length < 16 ||
    password.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(password) ||
    password.trim() !== password ||
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/\d/.test(password) ||
    !/[^\w\s]/.test(password)
  )
    fail(
      "New bootstrap passwords require 16–128 characters with upper/lowercase, a number and a symbol; surrounding whitespace/control characters are unsupported.",
    );
}
export async function readBootstrapPassword(input) {
  if (input.isTTY)
    fail(
      "Password input must be a non-echoed pipe from a trusted prompt or secret manager, not interactive plaintext input.",
    );
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of input) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 512) {
        bytes.fill(0);
        fail("Password input exceeds the allowed size.");
      }
      chunks.push(bytes);
    }
    const password = Buffer.concat(chunks)
      .toString("utf8")
      .replace(/\r?\n$/, "");
    validateBootstrapPassword(password);
    return password;
  } finally {
    for (const chunk of chunks) chunk.fill(0);
  }
}
/** Explicit target checks precede this operation. Credential creation and audit commit together. */
export async function executeAdminBootstrap(sql, config, password) {
  if (!config.apply) fail("Apply was not requested.");
  if (config.mode === "create") validateBootstrapPassword(password);
  else if (password !== undefined) fail("Promotion must not receive a password.");
  const actor = config.actorId,
    id = randomUUID(),
    auditId = randomUUID();
  const auditReason = `Approval ${config.approval}: ${config.reason}`;
  const snapshot = JSON.stringify({
    isPlatformAdmin: true,
    outcome: "completed",
    source: "privileged_operator_cli",
    approvalReference: config.approval,
    firstAdminBootstrap: config.firstAdmin,
  });
  const lock = sql`SELECT pg_advisory_xact_lock(723240021)`;
  let mutation;
  if (config.mode === "create") {
    const hashed = await hashPassword(password);
    mutation = sql`WITH eligible_actor AS (
      SELECT id FROM "user" WHERE id=${actor} AND is_platform_admin=true AND is_suspended=false AND deleted_at IS NULL AND deletion_scheduled_at IS NULL AND email_verified=true
    ), created AS (
      INSERT INTO "user" (id,name,email,email_verified,is_platform_admin,created_at,updated_at)
      SELECT ${id},${config.name},${config.email},false,true,now(),now()
      WHERE NOT EXISTS(SELECT 1 FROM "user" WHERE lower(email)=${config.email}) AND
        (EXISTS(SELECT 1 FROM eligible_actor) OR (${config.firstAdmin} AND NOT EXISTS(SELECT 1 FROM "user" WHERE is_platform_admin=true))) RETURNING id
    ), credential AS (
      INSERT INTO account(id,account_id,provider_id,user_id,password,created_at,updated_at)
      SELECT ${randomUUID()},id,'credential',id,${hashed},now(),now() FROM created RETURNING user_id
    ) INSERT INTO platform_admin_actions(id,platform_admin_user_id,action,entity_type,entity_id,reason,before_snapshot,after_snapshot)
      SELECT ${auditId},coalesce(${actor},user_id),'bootstrap_platform_admin','user',user_id,${auditReason},NULL,${snapshot}::jsonb FROM credential RETURNING entity_id AS id`;
  } else {
    mutation = sql`WITH eligible_actor AS (
      SELECT id FROM "user" WHERE id=${actor} AND is_platform_admin=true AND is_suspended=false AND deleted_at IS NULL AND deletion_scheduled_at IS NULL AND email_verified=true
    ), target AS (
      SELECT id FROM "user" WHERE lower(email)=${config.email} AND email_verified=true AND is_suspended=false AND deleted_at IS NULL AND deletion_scheduled_at IS NULL AND is_platform_admin=false
        AND (SELECT count(*) FROM "user" WHERE lower(email)=${config.email})=1 FOR UPDATE
    ), changed AS (
      UPDATE "user" SET is_platform_admin=true,updated_at=now() WHERE id IN(SELECT id FROM target) AND EXISTS(SELECT 1 FROM eligible_actor) RETURNING id
    ), revoked AS (
      DELETE FROM session WHERE user_id IN(SELECT id FROM changed) RETURNING id
    ) INSERT INTO platform_admin_actions(id,platform_admin_user_id,action,entity_type,entity_id,reason,before_snapshot,after_snapshot)
      SELECT ${auditId},${actor},'promote_platform_admin','user',id,${auditReason},'{"isPlatformAdmin":false}'::jsonb,${snapshot}::jsonb FROM changed RETURNING entity_id AS id`;
  }
  const results = await sql.transaction([lock, mutation]);
  const row = results[1][0];
  if (!row)
    fail(
      "No account was changed: target already exists/is ineligible, actor is ineligible, or first-admin admission is unavailable. Review the target and approval record.",
    );
  return { id: row.id };
}
