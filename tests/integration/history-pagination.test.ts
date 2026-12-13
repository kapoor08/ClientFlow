import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const principal = vi.hoisted(() => ({ organizationId: "history-a", roleKey: "owner" }));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => principal,
}));
vi.mock("@/server/auth/session", () => ({
  getServerSession: async () => ({ user: { id: "a", isPlatformAdmin: false } }),
}));
import {
  db,
  setup,
  reset,
  cleanup,
  raw,
  table,
  captureQueries,
  explainScopedQuery,
  applyHistoryIndexMigration,
} from "./transaction-harness";
import { organizations, organizationMemberships, roles } from "@/db/schemas/access";
import { user } from "@/db/auth-schema";
import { clients, projects, tasks, taskAuditLogs } from "@/db/schemas/work";
import {
  listTaskCommentsPage,
  listTaskActivityPage,
  listTaskComments,
} from "@/server/task-comments";
import {
  listTimeEntriesForProjectPage,
  listTimeEntriesForTaskPage,
  getProjectTimeSummary,
  getTimeEntryHistoryTotal,
} from "@/server/time-entries";
import { listSupportTicketsPage, countSupportTickets, getSupportTicket } from "@/server/support";
import { getAdminTicketDetail } from "@/server/admin/support";
import { readTicketStreamBatch } from "@/server/support-stream";
import { listTasksForUser } from "@/server/tasks";
import { GET as commentsGet } from "@/app/api/tasks/[id]/comments/route";
import { NextRequest } from "next/server";
import type { HistoryPage } from "@/schemas/history-pagination";

beforeAll(async () => {
  await setup();
  await applyHistoryIndexMigration();
  for (const name of [
    "task_comments",
    "task_audit_logs",
    "time_entries",
    "support_tickets",
    "support_ticket_messages",
    "support_ticket_events",
  ])
    await raw(`alter table ${table(name)} disable trigger user`);
});
afterAll(cleanup);
beforeEach(async () => {
  principal.organizationId = "history-a";
  principal.roleKey = "owner";
  await reset();
  await db.batch([
    db.insert(organizations).values([
      { id: "history-a", name: "A", slug: "history-a" },
      { id: "history-b", name: "B", slug: "history-b" },
    ]),
    db.insert(user).values([
      { id: "a", name: "A", email: "a@history.invalid" },
      { id: "b", name: "B", email: "b@history.invalid" },
      { id: "admin", name: "Admin", email: "admin@history.invalid", isPlatformAdmin: true },
    ]),
    db.insert(roles).values({ id: "role", scope: "organization", key: "owner", name: "Owner" }),
    db.insert(organizationMemberships).values([
      { id: "ma", organizationId: "history-a", userId: "a", roleId: "role", status: "active" },
      { id: "mb", organizationId: "history-b", userId: "b", roleId: "role", status: "active" },
    ]),
    db.insert(clients).values([
      { id: "client-a", organizationId: "history-a", name: "A", status: "active" },
      { id: "client-b", organizationId: "history-b", name: "B", status: "active" },
    ]),
    db.insert(projects).values([
      {
        id: "project-a",
        organizationId: "history-a",
        clientId: "client-a",
        name: "A",
        status: "planning",
      },
      {
        id: "project-b",
        organizationId: "history-b",
        clientId: "client-b",
        name: "B",
        status: "planning",
      },
    ]),
    db.insert(tasks).values([
      {
        id: "task-a",
        organizationId: "history-a",
        projectId: "project-a",
        title: "A",
        status: "todo",
      },
      {
        id: "task-b",
        organizationId: "history-b",
        projectId: "project-b",
        title: "B",
        status: "todo",
      },
    ]),
  ]);
  await db.delete(taskAuditLogs);
  await raw(
    `insert into ${table("task_comments")} (id,organization_id,task_id,author_user_id,body,created_at) select 'c-'||lpad(n::text,4,'0'),'history-a','task-a','a','<p>Comment '||n||'</p>',timestamp '2026-01-01 00:00:00.123456' from generate_series(1,105)n`,
  );
  await raw(
    `insert into ${table("task_audit_logs")} (id,organization_id,task_id,actor_user_id,action,created_at) select 'a-'||lpad(n::text,4,'0'),'history-a','task-a','a','fixture',timestamp '2026-01-01 00:00:00.123456' from generate_series(1,105)n`,
  );
  await raw(
    `insert into ${table("time_entries")} (id,organization_id,project_id,task_id,user_id,minutes,logged_at,created_at) select 'e-'||lpad(n::text,4,'0'),'history-a','project-a','task-a','a',5,timestamp '2025-12-31 00:00:00.123456',timestamp '2026-01-01 00:00:00.123456' from generate_series(1,105)n`,
  );
  await raw(
    `insert into ${table("support_tickets")} (id,organization_id,created_by_user_id,subject,description,category,created_at) select 'ticket-'||lpad(n::text,4,'0'),'history-a','a','Subject '||n,'Description','general',timestamp '2026-01-01 00:00:00.123456' from generate_series(1,105)n`,
  );
  await raw(
    `insert into ${table("support_tickets")} (id,organization_id,created_by_user_id,subject,description,category) values ('ticket-b','history-b','b','Foreign','Foreign','general')`,
  );
  await raw(
    `insert into ${table("support_ticket_messages")} (id,ticket_id,author_user_id,author_role,body,is_internal,created_at) select 'm-'||lpad(n::text,4,'0'),'ticket-0105','a','user','Message '||n,false,timestamp '2026-01-01 00:00:00.123456' from generate_series(1,105)n`,
  );
  await raw(
    `insert into ${table("support_ticket_messages")} (id,ticket_id,author_user_id,author_role,body,is_internal,created_at) values ('private','ticket-0105','admin','admin','Private note',true,timestamp '2026-01-01 00:00:00.123456')`,
  );
});
async function walk(read: (cursor?: string | null) => Promise<HistoryPage<{ id: string }> | null>) {
  const ids: string[] = [];
  let cursor: string | null = null;
  for (let pageNumber = 0; pageNumber < 200; pageNumber++) {
    const page = await read(cursor);
    if (!page) throw Error("History unavailable");
    expect(page.items.length).toBeLessThanOrEqual(100);
    ids.push(...page.items.map((item) => item.id));
    if (!page.pageInfo.hasMore) {
      expect(page.pageInfo.nextCursor).toBeNull();
      return ids;
    }
    expect(page.pageInfo.nextCursor).not.toBe(cursor);
    cursor = page.pageInfo.nextCursor;
  }
  throw Error("History cursor did not terminate");
}
describe("CF-055 cursor histories on PostgreSQL", () => {
  it("uses the same ID tie in task page selection and enrichment", async () => {
    await db.insert(tasks).values({
      id: "task-aa",
      organizationId: "history-a",
      projectId: "project-a",
      title: "Same timestamp",
      status: "todo",
    });
    await raw(
      `update ${table("tasks")} set position=0,created_at=timestamp '2026-01-01 00:00:00.123456' where organization_id='history-a'`,
    );
    for (const order of ["asc", "desc"] as const) {
      const first = await listTasksForUser("a", { page: 1, pageSize: 1, order });
      const second = await listTasksForUser("a", { page: 2, pageSize: 1, order });
      expect(first?.tasks.map((row) => row.id)).toEqual(["task-a"]);
      expect(second?.tasks.map((row) => row.id)).toEqual(["task-aa"]);
      expect(
        (await listTasksForUser("a", { page: 1, pageSize: 1, order }))?.tasks.map((row) => row.id),
      ).toEqual(["task-a"]);
    }
  });
  it.each([
    [
      "comments",
      (cursor?: string | null) => listTaskCommentsPage("a", "task-a", { cursor, limit: 17 }),
    ],
    [
      "activity",
      (cursor?: string | null) => listTaskActivityPage("a", "task-a", { cursor, limit: 17 }),
    ],
    [
      "project time",
      (cursor?: string | null) =>
        listTimeEntriesForProjectPage("a", "project-a", { cursor, limit: 17 }),
    ],
    [
      "task time",
      (cursor?: string | null) => listTimeEntriesForTaskPage("a", "task-a", { cursor, limit: 17 }),
    ],
    [
      "tickets",
      (cursor?: string | null) => listSupportTicketsPage("history-a", { cursor, limit: 17 }),
    ],
  ] as const)("traverses every equal-timestamp %s row once", async (_name, read) => {
    const ids = await walk(read);
    expect(ids).toHaveLength(105);
    expect(new Set(ids).size).toBe(105);
  });
  it("retains native microseconds across a one-row boundary", async () => {
    await raw(`delete from ${table("task_comments")}`);
    await raw(
      `insert into ${table("task_comments")} (id,organization_id,task_id,author_user_id,body,created_at) values ('z-older','history-a','task-a','a','Older',timestamp '2026-01-01 00:00:00.123100'),('a-newer','history-a','task-a','a','Newer',timestamp '2026-01-01 00:00:00.123900')`,
    );
    const first = await listTaskCommentsPage("a", "task-a", { limit: 1 });
    expect(first?.items[0].id).toBe("a-newer");
    const second = await listTaskCommentsPage("a", "task-a", {
      limit: 1,
      cursor: first!.pageInfo.nextCursor,
    });
    expect(second?.items[0].id).toBe("z-older");
    expect(second?.pageInfo.hasMore).toBe(false);
  });
  it("keeps concurrent appends out of an older comment traversal", async () => {
    const first = await listTaskCommentsPage("a", "task-a", { limit: 20 });
    await raw(
      `insert into ${table("task_comments")} (id,organization_id,task_id,author_user_id,body) values ('new-after-page','history-a','task-a','a','New')`,
    );
    const remainder = await walk((cursor) =>
      listTaskCommentsPage("a", "task-a", {
        limit: 20,
        cursor: cursor ?? first!.pageInfo.nextCursor,
      }),
    );
    const ids = [...first!.items.map((row) => row.id), ...remainder];
    expect(ids).toHaveLength(105);
    expect(new Set(ids).size).toBe(105);
    expect(ids).not.toContain("new-after-page");
    expect((await listTaskCommentsPage("a", "task-a"))?.items.at(-1)?.id).toBe("new-after-page");
  });
  it("excludes a concurrently inserted backdated time entry from the existing window", async () => {
    const first = await listTimeEntriesForProjectPage("a", "project-a", { limit: 20 });
    await raw(
      `insert into ${table("time_entries")} (id,organization_id,project_id,task_id,user_id,minutes,logged_at) values ('backdated-new','history-a','project-a','task-a','a',7,timestamp '2020-01-01')`,
    );
    const remainder = await walk((cursor) =>
      listTimeEntriesForProjectPage("a", "project-a", {
        limit: 20,
        cursor: cursor ?? first!.pageInfo.nextCursor,
      }),
    );
    expect(remainder).not.toContain("backdated-new");
    expect(remainder).toHaveLength(85);
    expect(await getTimeEntryHistoryTotal("a", { projectId: "project-a" })).toBe(532);
  });
  it("does not move tickets across pages when replies change last activity", async () => {
    const first = await listSupportTicketsPage("history-a", { limit: 20 });
    await raw(
      `update ${table("support_tickets")} set last_activity_at=now() where id='ticket-0001'`,
    );
    const remainder = await walk((cursor) =>
      listSupportTicketsPage("history-a", {
        limit: 20,
        cursor: cursor ?? first.pageInfo.nextCursor,
      }),
    );
    expect(new Set([...first.items.map((row) => row.id), ...remainder]).size).toBe(105);
    expect(remainder).toContain("ticket-0001");
    expect(await countSupportTickets("history-a")).toBe(105);
  });
  it("retains full totals while returning only the latest time window", async () => {
    expect((await listTimeEntriesForProjectPage("a", "project-a"))?.items).toHaveLength(50);
    expect(await getProjectTimeSummary("a", "project-a")).toMatchObject({
      totalMinutes: 525,
      entryCount: 105,
    });
    expect(await getTimeEntryHistoryTotal("a", { taskId: "task-a" })).toBe(525);
  });
  it("rechecks access and rejects cross-resource/tenant cursors", async () => {
    const first = await listTaskCommentsPage("a", "task-a", { limit: 1 });
    expect(
      await listTaskCommentsPage("a", "task-b", { cursor: first!.pageInfo.nextCursor }),
    ).toBeNull();
    principal.organizationId = "history-b";
    await expect(
      listTaskCommentsPage("b", "task-b", { cursor: first!.pageInfo.nextCursor }),
    ).rejects.toMatchObject({ status: 422 });
    principal.organizationId = "history-a";
    principal.roleKey = "client";
    await expect(
      listTaskCommentsPage("a", "task-a", { cursor: first!.pageInfo.nextCursor }),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("separates portal and admin message windows and internal visibility", async () => {
    const portal = await getSupportTicket("ticket-0105", "history-a", { limit: 17 });
    expect(portal?.messages).toHaveLength(17);
    expect(portal?.messages.some((m) => m.id === "private")).toBe(false);
    expect(await getSupportTicket("ticket-b", "history-a")).toBeNull();
    await expect(
      getAdminTicketDetail("ticket-0105", { cursor: portal!.messagePageInfo!.nextCursor }),
    ).rejects.toMatchObject({ status: 422 });
    const ids = await walk(async (cursor) => {
      const ticket = await getSupportTicket("ticket-0105", "history-a", { cursor, limit: 17 });
      return ticket ? { items: ticket.messages, pageInfo: ticket.messagePageInfo! } : null;
    });
    expect(ids).toHaveLength(105);
    expect(ids).not.toContain("private");
    const admin = await getAdminTicketDetail("ticket-0105", { limit: 100 });
    expect(admin?.messages.some((m) => m.id === "private")).toBe(true);
  });
  it("drains bounded stream batches using row positions, including timestamp ties", async () => {
    const first = await readTicketStreamBatch(
      "ticket-0105",
      { kind: "portal", organizationId: "history-a" },
      new Date(0),
    );
    expect(first).toHaveLength(100);
    expect(first.some((r) => r.message.id === "private")).toBe(false);
    const second = await readTicketStreamBatch(
      "ticket-0105",
      { kind: "portal", organizationId: "history-a" },
      new Date(0),
      first.at(-1)!.position,
    );
    expect(second).toHaveLength(5);
    expect(new Set([...first, ...second].map((r) => r.message.id)).size).toBe(105);
    expect(
      await readTicketStreamBatch(
        "ticket-0105",
        { kind: "portal", organizationId: "history-b" },
        new Date(0),
      ),
    ).toEqual([]);
    const adminFirst = await readTicketStreamBatch("ticket-0105", { kind: "admin" }, new Date(0));
    const adminSecond = await readTicketStreamBatch(
      "ticket-0105",
      { kind: "admin" },
      new Date(0),
      adminFirst.at(-1)!.position,
    );
    expect([...adminFirst, ...adminSecond].some((r) => r.message.id === "private")).toBe(true);
    const latest = await getSupportTicket("ticket-0105", "history-a");
    expect(latest?.streamPosition).toEqual({ at: "2026-01-01T00:00:00.123456", id: "m-0105" });
    expect(
      await readTicketStreamBatch(
        "ticket-0105",
        { kind: "portal", organizationId: "history-a" },
        new Date(0),
        latest!.streamPosition,
      ),
    ).toEqual([]);
  });
  it("returns cursor metadata and no private keys through the existing HTTP envelope", async () => {
    const response = await commentsGet(
      new NextRequest("http://localhost/api/tasks/task-a/comments?limit=2"),
      { params: Promise.resolve({ id: "task-a" }) },
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.comments).toHaveLength(2);
    expect(payload.pageInfo.nextCursor).toEqual(expect.any(String));
    expect(JSON.stringify(payload)).not.toContain("__cursor");
    const invalid = await commentsGet(
      new NextRequest("http://localhost/api/tasks/task-a/comments?limit=0"),
      { params: Promise.resolve({ id: "task-a" }) },
    );
    expect(invalid.status).toBe(422);
  });
  it("bounds a multi-thousand-row history and uses its cursor index", async () => {
    await raw(
      `insert into ${table("task_comments")} (id,organization_id,task_id,author_user_id,body,created_at) select 'large-'||lpad(n::text,5,'0'),'history-a','task-a','a','Large',timestamp '2026-01-01 00:00:00.123456' from generate_series(1,4900)n`,
    );
    await raw(`analyze ${table("task_comments")}`);
    const captured = await captureQueries(() =>
      listTaskCommentsPage("a", "task-a", { limit: 100 }),
    );
    expect(captured.queries).toHaveLength(2);
    expect(captured.value?.items).toHaveLength(100);
    const query = captured.queries.at(-1)!;
    const plan = await explainScopedQuery(query.sql, query.params);
    expect(JSON.stringify(plan)).toContain("task_comments_history_idx");
    expect(await listTaskComments("a", "task-a")).toHaveLength(50);
    const all = await walk((cursor) => listTaskCommentsPage("a", "task-a", { cursor, limit: 100 }));
    expect(all).toHaveLength(5005);
    expect(new Set(all).size).toBe(5005);
  });
});
