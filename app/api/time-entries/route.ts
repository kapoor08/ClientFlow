import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { parsePagePagination } from "@/schemas/pagination";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import {
  logTimeForUser,
  listTimeEntriesForTaskPage,
  listTimeEntriesForProjectPage,
  getTimeEntryHistoryTotal,
  listTimeEntriesForOrg,
} from "@/server/time-entries";
import { logTimeSchema } from "@/schemas/time-entries";
import { parseHistoryPagination } from "@/schemas/history-pagination";

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "time-tracking" });
    const sp = request.nextUrl.searchParams;
    const taskId = sp.get("taskId");
    const projectId = sp.get("projectId");
    const scope = sp.get("scope");

    // Org-wide listing for the /time-tracking page. Triggered explicitly with
    // ?scope=org so existing callers (task / project drawers) keep their
    // narrow behaviour.
    if (scope === "org") {
      const filterUserId = sp.get("userId") ?? undefined;
      const dateFrom = sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined;
      const dateTo = sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined;
      const { page, pageSize } = parsePagePagination(sp, 25, 100);

      const result = await listTimeEntriesForOrg(userId, {
        projectId: projectId ?? undefined,
        userId: filterUserId,
        dateFrom,
        dateTo,
        page,
        pageSize,
      });

      if (result === null) {
        return NextResponse.json({ error: "No active organization found." }, { status: 403 });
      }

      return NextResponse.json({
        entries: result.entries.map((e) => ({
          ...e,
          loggedAt: e.loggedAt.toISOString(),
          createdAt: e.createdAt.toISOString(),
        })),
        pagination: result.pagination,
        totalMinutes: result.totalMinutes,
      });
    }

    if (!taskId && !projectId) {
      return NextResponse.json(
        { error: "Either taskId, projectId, or scope=org is required." },
        { status: 400 },
      );
    }

    const options = parseHistoryPagination(sp);
    const [entries, totalMinutes] = await Promise.all([
      taskId
        ? listTimeEntriesForTaskPage(userId, taskId, options)
        : listTimeEntriesForProjectPage(userId, projectId!, options),
      getTimeEntryHistoryTotal(userId, {
        taskId: taskId ?? undefined,
        projectId: projectId ?? undefined,
      }),
    ]);

    if (entries === null) {
      return NextResponse.json({ error: "No active organization found." }, { status: 403 });
    }

    return NextResponse.json({
      entries: entries.items.map((e) => ({
        ...e,
        loggedAt: e.loggedAt.toISOString(),
        createdAt: e.createdAt.toISOString(),
      })),
      pageInfo: entries.pageInfo,
      totalMinutes,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: Request) {
  try {
    const { userId } = await requireAuth({ feature: "time-tracking" });
    const body: unknown = await readJsonBody(request);
    const parsed = logTimeSchema.safeParse(body);
    if (!parsed.success) throw new ApiError("Invalid time entry input.", 422);
    const result = await logTimeForUser(userId, parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
