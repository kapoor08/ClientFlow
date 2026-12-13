import "server-only";
import { neon, NeonQueryPromise, type NeonQueryFunction } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { protectedTables } from "@/db/tenant-ownership-v1.mjs";
import { safeQueryLogger } from "@/server/observability/diagnostics";

type Client = NeonQueryFunction<boolean, boolean>;
type Query = ReturnType<Client["query"]>;

/** Checked in the same transaction as each business operation. Fail closed if
 * the role can bypass policies, assume an owner role, or any modeled tenant
 * table loses ENABLE/FORCE or the restrictive guard. No privileged fallback.
 */
const runtimeGuard = `select 1 / case when
  not exists (select 1 from pg_catalog.pg_roles where rolname in (current_user,session_user) and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb))
  and not exists (select 1 from pg_catalog.pg_database where datname=current_database() and pg_catalog.pg_has_role(current_user,datdba,'MEMBER'))
  and not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef and p.prorettype<>'pg_catalog.trigger'::regtype
      and pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE'))
  and (select count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and c.relname=any($1::text[])
      and c.relrowsecurity and c.relforcerowsecurity
      and not pg_catalog.pg_has_role(current_user,c.relowner,'MEMBER')
      and exists (select 1 from pg_catalog.pg_policy p where p.polrelid=c.oid
        and p.polname='clientflow_tenant_guard' and not p.polpermissive
        and p.polcmd=case when c.relname='user' then 'r'::"char" else '*'::"char" end
        and p.polroles=ARRAY[0::oid] and p.polqual is not null
        and (c.relname='user' or p.polwithcheck is not null)))=$2::integer
  then 1 else 0 end as cf053_runtime_guard`;

/** Storage boundary, not authentication. The caller must derive organizationId
 * from a freshly verified workspace/API-key/job principal. Queries stay lazy;
 * every single read/write and whole batch shares its transaction-local context.
 */
export function createTenantDatabase(client: Client, organizationId: string) {
  if (
    typeof organizationId !== "string" ||
    !organizationId ||
    organizationId.length > 256 ||
    organizationId.trim() !== organizationId ||
    organizationId.includes("\0")
  )
    throw new Error("A verified tenant identifier is required.");

  const prefix = () => [
    client.query("select pg_catalog.set_config('search_path','pg_catalog, public, pg_temp',true)"),
    client.query("select pg_catalog.set_config('app.current_org_id',$1,true)", [organizationId]),
    client.query(runtimeGuard, [protectedTables, protectedTables.length]),
  ];
  const wrap = (query: Query): Query =>
    new NeonQueryPromise<boolean, boolean>(
      async () => {
        const results = await client.transaction([...prefix(), query], query.opts);
        return results[results.length - 1];
      },
      query.queryData,
      query.opts,
    );
  // Drizzle uses query()/transaction(); tagged Neon queries and promise catch/
  // finally also go through wrap, so those paths cannot escape the prefix.
  const scoped = new Proxy(client, {
    apply(target, receiver, args) {
      return wrap(Reflect.apply(target, receiver, args));
    },
    get(target, property) {
      if (property === "query")
        return (...args: Parameters<Client["query"]>) => wrap(target.query(...args));
      if (property === "transaction")
        return async (queries: Query[], options: Parameters<Client["transaction"]>[1]) => {
          if (!Array.isArray(queries) || !queries.length)
            throw new Error("A non-empty tenant query batch is required.");
          const results = await target.transaction([...prefix(), ...queries], options);
          return results.slice(-queries.length);
        };
      return undefined;
    },
  });
  return drizzle(scoped, {
    logger: process.env.DRIZZLE_LOG_QUERIES === "1" ? safeQueryLogger : false,
  });
}

let runtimeClient: Client | undefined;
let runtimeConnection: string | undefined;
function restrictedRuntimeClient() {
  const connection = process.env.NEON_TENANT_DATABASE_URL;
  if (!connection)
    throw new Error("Configure NEON_TENANT_DATABASE_URL for the restricted tenant connection.");
  if (!runtimeClient || runtimeConnection !== connection) {
    runtimeClient = neon<boolean, boolean>(connection);
    runtimeConnection = connection;
  }
  return runtimeClient;
}
export function tenantDatabase(organizationId: string) {
  return createTenantDatabase(restrictedRuntimeClient(), organizationId);
}

/** Read-only readiness check. No organization is selected and no tenant rows
 * are queried. The caller controls its deadline through a per-request signal.
 */
export async function verifyTenantRuntime(signal?: AbortSignal): Promise<void> {
  const client = restrictedRuntimeClient();
  await client.transaction(
    [
      client.query(
        "select pg_catalog.set_config('search_path','pg_catalog, public, pg_temp',true)",
      ),
      client.query(runtimeGuard, [protectedTables, protectedTables.length]),
    ],
    { readOnly: true, fetchOptions: { signal } },
  );
}
