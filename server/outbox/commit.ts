import "server-only";
import type { BatchItem } from "drizzle-orm/batch";
import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { dbForTenant } from "@/server/db/tenant-db";

export const domainActorContext = (actorUserId: string | null) =>
  db.execute(sql`select set_config('clientflow.actor_user_id',${actorUserId ?? ""},true)`);
export async function commitDomainMutation<T extends BatchItem<"pg">>(
  actorUserId: string | null,
  mutation: T,
): Promise<Awaited<T>> {
  const results = await db.batch([domainActorContext(actorUserId), mutation]);
  return results[1] as Awaited<T>;
}
export async function commitDomainBatch(
  actorUserId: string | null,
  queries: [BatchItem<"pg">, ...BatchItem<"pg">[]],
): Promise<unknown[]> {
  const results = await db.batch([domainActorContext(actorUserId), ...queries]);
  return results.slice(1);
}

export async function commitTenantMutation<T extends BatchItem<"pg">>(
  organizationId: string,
  actorUserId: string | null,
  mutation: T,
): Promise<Awaited<T>> {
  const results = await dbForTenant(organizationId).batch([
    domainActorContext(actorUserId),
    mutation,
  ]);
  return results[1] as Awaited<T>;
}

export async function commitTenantBatch(
  organizationId: string,
  actorUserId: string | null,
  queries: [BatchItem<"pg">, ...BatchItem<"pg">[]],
): Promise<unknown[]> {
  const results = await dbForTenant(organizationId).batch([
    domainActorContext(actorUserId),
    ...queries,
  ]);
  return results.slice(1);
}
