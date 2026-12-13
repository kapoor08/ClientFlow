import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { invoices } from "@/db/schema";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { resolveModulePermissionsForUser } from "@/server/auth/permissions";
import { assertModuleAction } from "@/server/auth/module-action";
import { DomainError } from "@/server/domain-errors";

/** Workspace invoices are administrative; client reads retain portal visibility and linkage. */
export async function getInvoiceReadAccess(userId: string) {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) return null;
  const tenant = eq(invoices.organizationId, context.organizationId);
  if ((context.roleKey === "owner" || context.roleKey === "admin") && context.canManageSettings)
    return { context, predicate: tenant };
  if (context.roleKey !== "client") throw DomainError.forbidden("Invoice access denied.");
  const permissions = await resolveModulePermissionsForUser({
    organizationId: context.organizationId,
    roleKey: context.roleKey,
    roleConfig: context.rolePermissionsConfig,
    memberOverrides: context.memberPermissionOverrides,
    moduleKey: "portal-invoices",
  });
  assertModuleAction(permissions, "portal-invoices", "read");
  // Evaluate linkage in the read itself, including counts/search/PDF contact joins.
  // Duplicate contact addresses are ambiguous and must not widen client authority.
  const linked = sql`exists (
    select 1 from clients invoice_reader_client
    join "user" invoice_reader_user
      on invoice_reader_user.email = invoice_reader_client.contact_email
    where invoice_reader_user.id = ${userId}
      and invoice_reader_user.email_verified = true
      and invoice_reader_user.deleted_at is null
      and invoice_reader_user.is_suspended = false
      and invoice_reader_user.deletion_scheduled_at is null
      and invoice_reader_client.organization_id = ${context.organizationId}
      and invoice_reader_client.id = ${invoices.clientId}
      and invoice_reader_client.deleted_at is null
      and (select count(*) from clients invoice_reader_link
        where invoice_reader_link.organization_id = ${context.organizationId}
          and invoice_reader_link.contact_email = invoice_reader_user.email
          and invoice_reader_link.deleted_at is null) = 1
  )`;
  return { context, predicate: and(tenant, linked) };
}
