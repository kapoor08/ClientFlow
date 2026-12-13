import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { eq } from "drizzle-orm";

import { organizations } from "@/db/schema";
import {
  createManualTaxContext,
  calculateManualTax,
  ManualTaxValidationError,
  type InvoiceTaxInput,
  type ManualTaxContext,
} from "@/lib/billing/manual-invoice-tax";
import { InvoiceInputError } from "./validation";
export async function readInvoiceTaxSeller(organizationId: string) {
  const tenantDb = dbForTenant(organizationId);
  const [seller] = await tenantDb
    .select({
      name: organizations.name,
      gstin: organizations.gstin,
      gstStateCode: organizations.gstStateCode,
      gstLegalName: organizations.gstLegalName,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  if (!seller) throw new InvoiceInputError("tax", "Seller registration is unavailable.");
  return seller;
}
export async function captureInvoiceTax(
  organizationId: string,
  currency: string,
  subtotal: number,
  input: InvoiceTaxInput,
) {
  const seller = await readInvoiceTaxSeller(organizationId);
  try {
    return calculateManualTax(subtotal, currency, createManualTaxContext(input, currency, seller));
  } catch (error) {
    if (error instanceof ManualTaxValidationError)
      throw new InvoiceInputError("tax", error.message);
    throw error;
  }
}
export function recalculateInvoiceTax(
  subtotal: number,
  currency: string,
  context: ManualTaxContext,
) {
  try {
    return calculateManualTax(subtotal, currency, context);
  } catch (error) {
    if (error instanceof ManualTaxValidationError)
      throw new InvoiceInputError("tax", error.message);
    throw error;
  }
}
