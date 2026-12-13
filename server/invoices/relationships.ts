import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { clients, invoices } from "@/db/schema";

import { InvoiceReferenceError } from "./errors";

export async function validateInvoiceClient(
  organizationId: string,
  clientId: unknown,
): Promise<void> {
  if (typeof clientId !== "string" || !clientId.trim()) throw new InvoiceReferenceError();
  const tenantDb = dbForTenant(organizationId);
  const [client] = await tenantDb
    .select({ id: clients.id })
    .from(clients)
    .where(
      and(
        eq(clients.id, clientId),
        eq(clients.organizationId, organizationId),
        isNull(clients.deletedAt),
      ),
    )
    .limit(1);
  if (!client) throw new InvoiceReferenceError();
}

/** Keep historical invoices, but never resolve a foreign or deleted client's details. */
export function invoiceClientJoin() {
  return and(
    eq(invoices.clientId, clients.id),
    eq(invoices.organizationId, clients.organizationId),
    isNull(clients.deletedAt),
  );
}
