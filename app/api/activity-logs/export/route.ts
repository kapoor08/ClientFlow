import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextRequest, NextResponse } from "next/server";
import { listActivityExportForUser } from "@/server/activity";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";

function escapeCsv(value: unknown): string {
  const str = value == null ? "" : String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function rowToCsv(cols: unknown[]): string {
  return cols.map(escapeCsv).join(",");
}

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "activity-logs" });
    const { searchParams } = request.nextUrl;

    const query = searchParams.get("q") ?? undefined;
    const entityType = searchParams.get("entityType") ?? undefined;
    const dateFrom = searchParams.get("dateFrom") ?? undefined;
    const dateTo = searchParams.get("dateTo") ?? undefined;

    const result = await listActivityExportForUser(userId, {
      query,
      entityType,
      dateFrom,
      dateTo,
    });

    if (!result) {
      return NextResponse.json({ error: "Access denied." }, { status: 403 });
    }

    const headers = [
      "Timestamp",
      "Actor",
      "Actor Email",
      "Action",
      "Entity Type",
      "Entity ID",
      "Entity Name",
      "IP Address",
      "User Agent",
    ];

    const rows = result.entries.map((e) =>
      rowToCsv([
        e.createdAt,
        e.actorName ?? "",
        e.actorEmail ?? "",
        e.action,
        e.entityType,
        e.entityId ?? "",
        (e.metadata?.name as string) ?? "",
        e.ipAddress ?? "",
        e.userAgent ?? "",
      ]),
    );

    const csv = [rowToCsv(headers), ...rows].join("\n");
    const filename = `activity-logs-${new Date().toISOString().slice(0, 10)}.csv`;

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
