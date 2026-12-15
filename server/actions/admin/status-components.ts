"use server";
import { DomainError } from "@/server/domain-errors";
import { reportDiagnostic } from "@/server/observability/diagnostics";

import { asc, sql, type SQL } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/server/db/client";
import { statusComponents, platformAdminActions } from "@/db/schema";
import { getServerSession } from "@/server/auth/session";
import { componentFormSchema, type ComponentFormValues } from "@/schemas/admin/status-components";
import { assertProbePolicy } from "@/server/status/probe-policy";

/**
 * All admin actions in this file:
 *   - require platform-admin session
 *   - validate input via Zod
 *   - revalidate both the admin page and the public status page so cached
 *     ISR + cached `currentState` reflect the change immediately
 *   - return `{ error?: string }` shaped responses (matches the existing
 *     plans/actions convention)
 */

async function requirePlatformAdmin(): Promise<string> {
  const session = await getServerSession({ action: "platform-admin" });
  if (!session?.user?.isPlatformAdmin) {
    throw DomainError.forbidden("Forbidden");
  }
  return session.user.id;
}

function auditedComponentQuery(mutation: SQL, actorId: string, action: string) {
  // Capture the old row and lock it before mutation; the event and change commit together.
  return db.execute(sql`WITH changed AS (${mutation})
    INSERT INTO ${platformAdminActions} (id,platform_admin_user_id,action,entity_type,entity_id,before_snapshot,after_snapshot)
    SELECT gen_random_uuid()::text, ${actorId}, ${action}, 'status_component', changed.id,
      changed.before_snapshot, changed.after_snapshot FROM changed RETURNING entity_id`);
}
async function auditedComponentChange(mutation: SQL, actorId: string, action: string) {
  const result = await auditedComponentQuery(mutation, actorId, action);
  if (!result.rows.length) throw DomainError.notFound("Status component not found.");
}
const snapshot = (alias: string) =>
  sql`jsonb_build_object('name', ${sql.identifier(alias)}.name, 'slug', ${sql.identifier(alias)}.slug, 'isActive', ${sql.identifier(alias)}.is_active, 'displayOrder', ${sql.identifier(alias)}.display_order, 'autoOpenIncidentAfterMin', ${sql.identifier(alias)}.auto_open_incident_after_min, 'probeKind', ${sql.identifier(alias)}.probe_config->>'kind')`;
function failure(error: unknown) {
  if (error instanceof DomainError) return { error: error.message };
  reportDiagnostic("error", "application.server.actions.admin.status.components", error);
  return { error: "Unable to save the status component. Refresh and try again." };
}

function revalidateStatusPaths(): void {
  revalidatePath("/admin/status/components");
  revalidatePath("/status");
}

export async function createComponentAction(
  input: ComponentFormValues,
): Promise<{ id?: string; error?: string }> {
  try {
    const actorId = await requirePlatformAdmin();
    const parsed = componentFormSchema.safeParse(input);
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
    }
    assertProbePolicy(parsed.data.probeConfig);
    const id = crypto.randomUUID();
    const insert = db
      .insert(statusComponents)
      .values({
        id,
        slug: parsed.data.slug,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        probeConfig: parsed.data.probeConfig,
        autoOpenIncidentAfterMin: parsed.data.autoOpenIncidentAfterMin ?? null,
        displayOrder: parsed.data.displayOrder,
        isActive: parsed.data.isActive,
      })
      .returning({
        id: statusComponents.id,
        before_snapshot: sql`NULL::jsonb`.as("before_snapshot"),
        after_snapshot:
          sql`${snapshot("status_components")} || '{"outcome":"completed"}'::jsonb`.as(
            "after_snapshot",
          ),
      });
    await auditedComponentChange(insert.getSQL(), actorId, "create_status_component");
    revalidateStatusPaths();
    return { id };
  } catch (err) {
    return failure(err);
  }
}

export async function updateComponentAction(
  id: string,
  input: ComponentFormValues,
): Promise<{ error?: string }> {
  try {
    const actorId = await requirePlatformAdmin();
    const parsed = componentFormSchema.safeParse(input);
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
    }
    assertProbePolicy(parsed.data.probeConfig);
    await auditedComponentChange(
      sql`WITH old AS (SELECT * FROM ${statusComponents} WHERE id=${id} FOR UPDATE)
      UPDATE ${statusComponents} c SET slug=${parsed.data.slug}, name=${parsed.data.name}, description=${parsed.data.description ?? null},
        probe_config=${JSON.stringify(parsed.data.probeConfig)}::jsonb, auto_open_incident_after_min=${parsed.data.autoOpenIncidentAfterMin ?? null}, display_order=${parsed.data.displayOrder}, is_active=${parsed.data.isActive}, updated_at=now()
      FROM old WHERE c.id=old.id RETURNING c.id, ${snapshot("old")} AS before_snapshot, ${snapshot("c")} || '{"outcome":"completed"}'::jsonb AS after_snapshot`,
      actorId,
      "update_status_component",
    );
    revalidateStatusPaths();
    return {};
  } catch (err) {
    return failure(err);
  }
}

export async function toggleComponentActiveAction(
  id: string,
  isActive: boolean,
): Promise<{ error?: string }> {
  try {
    const actorId = await requirePlatformAdmin();
    if (typeof isActive !== "boolean") throw DomainError.validation("Active state is required.");
    await auditedComponentChange(
      sql`WITH old AS (SELECT * FROM ${statusComponents} WHERE id=${id} FOR UPDATE)
      UPDATE ${statusComponents} c SET is_active=${isActive},updated_at=now() FROM old WHERE c.id=old.id
      RETURNING c.id, ${snapshot("old")} AS before_snapshot, ${snapshot("c")} || '{"outcome":"completed"}'::jsonb AS after_snapshot`,
      actorId,
      "toggle_status_component",
    );
    revalidateStatusPaths();
    return {};
  } catch (err) {
    return failure(err);
  }
}

export async function deleteComponentAction(id: string): Promise<{ error?: string }> {
  try {
    const actorId = await requirePlatformAdmin();
    // FK cascades drop status_check_results, status_check_daily_rollups, and
    // status_incident_components rows automatically (see schema).
    await auditedComponentChange(
      sql`DELETE FROM ${statusComponents} c WHERE id=${id}
      RETURNING c.id, ${snapshot("c")} AS before_snapshot, '{"outcome":"completed"}'::jsonb AS after_snapshot`,
      actorId,
      "delete_status_component",
    );
    revalidateStatusPaths();
    return {};
  } catch (err) {
    return failure(err);
  }
}

/**
 * Move a component up or down in display order by re-numbering ALL rows
 * to a clean 0..N-1 sequence after the swap. Cheap (handful of rows),
 * avoids the "everyone has displayOrder=0" corner case where naive swaps
 * are no-ops.
 */
export async function moveComponentAction(
  id: string,
  direction: "up" | "down",
): Promise<{ error?: string }> {
  try {
    const actorId = await requirePlatformAdmin();
    if (!["up", "down"].includes(direction))
      throw DomainError.validation("Invalid move direction.");
    const all = await db
      .select({ id: statusComponents.id })
      .from(statusComponents)
      .orderBy(asc(statusComponents.displayOrder), asc(statusComponents.name));

    const idx = all.findIndex((c) => c.id === id);
    if (idx === -1) return { error: "Component not found" };

    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= all.length) return {}; // already at edge

    const reordered = [...all];
    [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];

    const queries = reordered.map((component, i) =>
      auditedComponentQuery(
        sql`WITH old AS (SELECT * FROM ${statusComponents} WHERE id=${component.id} FOR UPDATE)
        UPDATE ${statusComponents} c SET display_order=${i},updated_at=now() FROM old WHERE c.id=old.id
        RETURNING c.id, ${snapshot("old")} AS before_snapshot, ${snapshot("c")} || '{"outcome":"completed"}'::jsonb AS after_snapshot`,
        actorId,
        "reorder_status_component",
      ),
    );
    await db.batch([queries[0]!, ...queries.slice(1)]);

    revalidateStatusPaths();
    return {};
  } catch (err) {
    return failure(err);
  }
}
