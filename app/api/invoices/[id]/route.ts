import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { invoiceActionSchema } from "@/schemas/invoices";
import { parseInvoiceInput } from "@/server/invoices/validation";
import {
  getInvoiceForUser,
  updateInvoiceForUser,
  markInvoicePaidForUser,
  markInvoiceSentForUser,
  deleteInvoiceForUser,
  voidInvoiceForUser,
} from "@/server/invoices";

type Params = { params: Promise<{ id: string }> };

export const GET = withWorkspaceRequest(async function GET(_req: Request, { params }: Params) {
  try {
    const { userId } = await requireAuth({ feature: "invoices" });
    const { id } = await params;
    const invoice = await getInvoiceForUser(userId, id);
    if (!invoice) {
      return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
    }
    return NextResponse.json(invoice);
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const PATCH = withWorkspaceRequest(async function PATCH(
  request: Request,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "invoices" });
    const { id } = await params;
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid invoice input." }, { status: 422 });
    }

    // Special actions
    if (Object.hasOwn(body, "action")) parseInvoiceInput(invoiceActionSchema, body);
    if (body.action === "void") {
      await voidInvoiceForUser(userId, id);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "mark_paid") {
      await markInvoicePaidForUser(userId, id);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "mark_sent") {
      await markInvoiceSentForUser(userId, id);
      return NextResponse.json({ ok: true });
    }

    await updateInvoiceForUser(userId, id, body);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const DELETE = withWorkspaceRequest(async function DELETE(
  _req: Request,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "invoices" });
    const { id } = await params;
    await deleteInvoiceForUser(userId, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
