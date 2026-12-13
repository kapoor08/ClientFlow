import "server-only";

export type DatabaseEnvironment = Readonly<Record<string, string | undefined>>;
export function databaseIsolationMode(env: DatabaseEnvironment = process.env) {
  const mode = env.CLIENTFLOW_TENANT_ISOLATION ?? "application";
  if (mode !== "application" && mode !== "rls")
    throw new Error("Invalid CLIENTFLOW_TENANT_ISOLATION mode.");
  return mode;
}
export function privilegedConnectionString(env: DatabaseEnvironment = process.env) {
  const mode = databaseIsolationMode(env);
  const connection =
    mode === "rls" ? env.NEON_PRIVILEGED_DATABASE_URL : env.NEON_DATABASE_URL || env.DATABASE_URL;
  if (!connection)
    throw new Error(
      mode === "rls"
        ? "Configure NEON_PRIVILEGED_DATABASE_URL for reviewed bootstrap/admin/job access in RLS mode."
        : "Set NEON_DATABASE_URL or DATABASE_URL in your environment before using the database client",
    );
  if (mode === "rls" && !env.NEON_TENANT_DATABASE_URL)
    throw new Error("Configure NEON_TENANT_DATABASE_URL before activating RLS mode.");
  if (mode === "rls" && connection === env.NEON_TENANT_DATABASE_URL)
    throw new Error("Tenant and privileged runtime connections must use separate roles.");
  return connection;
}
