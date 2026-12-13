import { readTicketStreamBatch, type TicketStreamPosition } from "@/server/support-stream";
import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { apiErrorResponse } from "@/server/api/helpers";
import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { dbForTenant } from "@/server/db/tenant-db";
import { supportTickets } from "@/db/schema";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";

import { ticketStreamPositionSchema } from "@/schemas/history-pagination";

export const dynamic = "force-dynamic";

export const GET = withWorkspaceRequest(async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: ticketId } = await params;
    const session = await getServerSession({ feature: "client-portal" });

    if (!session?.user) {
      return new Response("Unauthorized", { status: 401 });
    }

    // Verify access: admin OR member of the ticket's org
    const isAdmin = session.user.isPlatformAdmin;
    let portalOrganizationId: string | null = null;

    if (!isAdmin) {
      const ctx = await getOrganizationSettingsContextForUser(session.user.id);
      if (!ctx || ctx.roleKey !== "client") {
        return new Response("Forbidden", { status: 403 });
      }
      portalOrganizationId = ctx.organizationId;
      // Verify ticket belongs to user's org
      const [ticket] = await dbForTenant(ctx.organizationId)
        .select({ organizationId: supportTickets.organizationId })
        .from(supportTickets)
        .where(eq(supportTickets.id, ticketId));
      if (!ticket || ticket.organizationId !== ctx.organizationId) {
        return new Response("Forbidden", { status: 403 });
      }
    }

    const sinceParam = new URL(req.url).searchParams.get("since");
    const since = sinceParam ? new Date(sinceParam) : new Date(0);
    if (!Number.isFinite(since.getTime()) || (sinceParam?.length ?? 0) > 64)
      return new Response("Invalid stream position.", { status: 422 });
    const query = new URL(req.url).searchParams;
    let after: TicketStreamPosition | undefined;
    if (query.has("afterAt") || query.has("afterId"))
      after = ticketStreamPositionSchema.parse({
        at: query.get("afterAt"),
        id: query.get("afterId"),
      });
    let disconnected = false;

    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      async start(controller) {
        const send = (data: string) => {
          try {
            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
          } catch {
            disconnected = true;
          }
        };

        const keepalive = () => {
          try {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
          } catch {
            disconnected = true;
          }
        };

        while (!disconnected && !req.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (disconnected || req.signal.aborted) break;

          try {
            const messages = await readTicketStreamBatch(
              ticketId,
              isAdmin
                ? { kind: "admin" }
                : { kind: "portal", organizationId: portalOrganizationId! },
              since,
              after,
            );
            if (messages.length > 0) {
              for (const item of messages) {
                if (disconnected || req.signal.aborted) break;
                after = item.position;
                send(JSON.stringify(item.message));
              }
            } else {
              keepalive();
            }
          } catch {
            break;
          }
        }

        try {
          controller.close();
        } catch {
          // already closed
        }
      },
      cancel() {
        disconnected = true;
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
