// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  context: vi.fn(),
  session: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.execute,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { replyToTicketAction } from "@/server/actions/support";
import { adminReplyAction } from "@/server/actions/admin/support";
import {
  replyToSupportTicketForUser,
  replyToSupportTicketAsAdmin,
  getSupportTicket,
  listSupportTickets,
} from "@/server/support";

type Ticket = {
  id: string;
  org: string;
  creator: string;
  activity: string;
  firstResponse: string | null;
};
type Message = { ticket: string; actor: string; role: string; body: string; internal: boolean };
let tickets: Ticket[],
  messages: Message[],
  events: { ticket: string; actor: string; type: string }[];
let failWrite: boolean;
const initialActivity = "2026-11-01T00:00:00.000Z";
function parameter(sql: string, params: unknown[], pattern: RegExp): unknown {
  const match = sql.match(pattern);
  expect(match, pattern.source).not.toBeNull();
  return params[Number(match![1]) - 1];
}
function equality(sql: string, params: unknown[], field: string) {
  return parameter(sql, params, new RegExp(`"support_tickets"\\."${field}" = \\$(\\d+)`));
}
function execute(
  sql: string,
  params: unknown[],
  config: { arrayMode: boolean; fullResults: boolean },
) {
  expect(config.fullResults).toBe(true);
  if (sql.includes("WITH authorized_ticket AS")) {
    // Exercise real Neon HTTP/Drizzle compilation and its raw result shape.
    expect(config.arrayMode).toBe(false);
    expect(sql).toMatch(/UPDATE "support_tickets"[\s\S]+WHERE[\s\S]+RETURNING id/);
    expect(sql).toMatch(
      /INSERT INTO "support_ticket_messages"[\s\S]+FROM authorized_ticket\s+RETURNING ticket_id/,
    );
    expect(sql).toMatch(
      /INSERT INTO "support_ticket_events"[\s\S]+FROM inserted_message\s+RETURNING id/,
    );
    expect(sql.match(/;(?=\s*\S)/g)).toBeNull();
    const ticketId = equality(sql, params, "id");
    const scope = sql.includes('"support_tickets"."organization_id" =')
      ? equality(sql, params, "organization_id")
      : undefined;
    const ticket = tickets.find(
      (t) => t.id === ticketId && (scope === undefined || t.org === scope),
    );
    if (!ticket) return { rows: [] };
    const fields = sql.match(
      /SELECT gen_random_uuid\(\)::text, id, \$(\d+), \$(\d+), \$(\d+), \$(\d+)/,
    );
    expect(fields).not.toBeNull();
    const [actor, role, body, internal] = fields!.slice(1).map((n) => params[Number(n) - 1]);
    const type = parameter(
      sql,
      params,
      /SELECT gen_random_uuid\(\)::text, ticket_id, \$\d+,\s+\$(\d+)/,
    );
    // Failure is simulated before committing any fixture changes; this is not a live rollback test.
    if (failWrite) throw new Error("Database unavailable: private detail");
    ticket.activity = String(params[0]);
    if (sql.includes("COALESCE") && !ticket.firstResponse) ticket.firstResponse = String(params[0]);
    messages.push({
      ticket: ticket.id,
      actor: String(actor),
      role: String(role),
      body: String(body),
      internal: internal === true,
    });
    events.push({ ticket: ticket.id, actor: String(actor), type: String(type) });
    return { rows: [{ id: "event-id" }] };
  }
  expect(sql).toMatch(/^select /);
  if (sql.includes('from "support_tickets"')) {
    const org = equality(sql, params, "organization_id");
    if (sql.includes('"support_tickets"."id" =')) {
      const id = equality(sql, params, "id");
      const ticket = tickets.find((t) => t.org === org && t.id === id);
      return {
        rows: ticket
          ? [
              [
                ticket.id,
                "Subject",
                "Description",
                "open",
                "normal",
                "general",
                null,
                ticket.firstResponse,
                null,
                null,
                ticket.activity,
                initialActivity,
              ],
            ]
          : [],
      };
    }
    return {
      rows: tickets
        .filter((t) => t.org === org)
        .map((t) => [
          t.id,
          "Subject",
          "open",
          "normal",
          "general",
          0,
          null,
          t.firstResponse,
          t.activity,
          initialActivity,
        ]),
    };
  }
  expect(sql).toContain('from "support_ticket_messages"');
  expect(sql).toMatch(/"support_ticket_messages"\."is_internal" = \$\d+/);
  expect(params).toContain(false);
  const id = parameter(sql, params, /"support_ticket_messages"\."ticket_id" = \$(\d+)/);
  return {
    rows: messages
      .filter((m) => m.ticket === id && !m.internal)
      .map((m, i) => [String(i), m.actor, m.role, m.body, initialActivity]),
  };
}
function snapshot() {
  return structuredClone({ tickets, messages, events });
}
beforeEach(() => {
  vi.clearAllMocks();
  tickets = [
    {
      id: "ticket-a",
      org: "org-a",
      creator: "client-a",
      activity: initialActivity,
      firstResponse: null,
    },
    {
      id: "ticket-a-other-author",
      org: "org-a",
      creator: "client-a2",
      activity: initialActivity,
      firstResponse: null,
    },
    {
      id: "ticket-b",
      org: "org-b",
      creator: "client-b",
      activity: initialActivity,
      firstResponse: null,
    },
  ];
  messages = [];
  events = [];
  failWrite = false;
  mocks.context.mockImplementation(async (id: string) => ({
    organizationId: id === "client-b" ? "org-b" : "org-a",
    roleKey: "client",
  }));
  mocks.session.mockResolvedValue({ user: { id: "client-a", isPlatformAdmin: false } });
  mocks.execute.mockImplementation(execute);
});
describe("portal reply boundary", () => {
  it.each(["ticket-b", "missing-ticket"])(
    "rejects %s identically without changing any ticket, message or event",
    async (ticketId) => {
      const before = snapshot();
      await expect(replyToTicketAction({ ticketId, body: "Hello" })).resolves.toEqual({
        error: "Ticket is unavailable.",
      });
      expect(snapshot()).toEqual(before);
      expect(mocks.revalidate).not.toHaveBeenCalled();
      expect(mocks.execute).toHaveBeenCalledOnce();
    },
  );
  it("allows an own-ticket reply with a server-derived user author and no first-response change", async () => {
    const before = snapshot();
    await expect(
      replyToTicketAction({ ticketId: "ticket-a", body: "  Hello support  " }),
    ).resolves.toEqual({});
    expect(messages).toEqual([
      {
        ticket: "ticket-a",
        actor: "client-a",
        role: "user",
        body: "Hello support",
        internal: false,
      },
    ]);
    expect(events).toEqual([{ ticket: "ticket-a", actor: "client-a", type: "message.user" }]);
    expect(tickets[0].activity).not.toBe(initialActivity);
    expect(tickets[0].firstResponse).toBeNull();
    expect(tickets.slice(1)).toEqual(before.tickets.slice(1));
    expect(mocks.revalidate).toHaveBeenCalledExactlyOnceWith("/client-portal/support/ticket-a");
  });
  it("preserves the organization-wide policy for another client's ticket in the same organization", async () => {
    await expect(
      replyToTicketAction({ ticketId: "ticket-a-other-author", body: "Shared inbox reply" }),
    ).resolves.toEqual({});
    expect(messages[0]).toMatchObject({ ticket: "ticket-a-other-author", actor: "client-a" });
    const detail = await getSupportTicket("ticket-a-other-author", "org-a");
    expect(detail?.messages).toHaveLength(1);
    expect((await listSupportTickets("org-a")).map((t) => t.id)).toEqual([
      "ticket-a",
      "ticket-a-other-author",
    ]);
  });
  it("uses the actor's actual active organization in the opposite direction too", async () => {
    mocks.session.mockResolvedValue({ user: { id: "client-b" } });
    const before = snapshot();
    expect(await replyToTicketAction({ ticketId: "ticket-a", body: "Foreign" })).toEqual({
      error: "Ticket is unavailable.",
    });
    expect(snapshot()).toEqual(before);
    expect(await replyToTicketAction({ ticketId: "ticket-b", body: "Own" })).toEqual({});
    expect(messages[0].actor).toBe("client-b");
  });
  it("ignores forged tenant, actor, platform role and internal-note fields", async () => {
    await replyToTicketAction({
      ticketId: "ticket-a",
      body: "Hello",
      userId: "client-b",
      authorUserId: "platform-admin",
      organizationId: "org-b",
      orgId: "org-b",
      authorRole: "admin",
      isInternal: true,
      isPlatformAdmin: true,
    });
    expect(messages[0]).toMatchObject({ actor: "client-a", role: "user", internal: false });
    expect(events[0].type).toBe("message.user");
    expect(tickets[0].firstResponse).toBeNull();
  });
  it("cannot obtain a foreign ticket by submitting that ticket's organization", async () => {
    const before = snapshot();
    expect(
      await replyToTicketAction({
        ticketId: "ticket-b",
        body: "Hello",
        organizationId: "org-b",
        orgId: "org-b",
        authorUserId: "client-b",
      }),
    ).toEqual({ error: "Ticket is unavailable." });
    expect(snapshot()).toEqual(before);
  });
  it("uses the trusted active organization rather than inferring one from the user ID", async () => {
    mocks.context.mockResolvedValue({ organizationId: "org-b", roleKey: "client" });
    expect(await replyToTicketAction({ ticketId: "ticket-a", body: "Old workspace" })).toEqual({
      error: "Ticket is unavailable.",
    });
    expect(await replyToTicketAction({ ticketId: "ticket-b", body: "Active workspace" })).toEqual(
      {},
    );
    expect(messages[0]).toMatchObject({ ticket: "ticket-b", actor: "client-a" });
  });
  it("keeps an existing first response unchanged for a portal reply", async () => {
    tickets[0].firstResponse = initialActivity;
    await replyToSupportTicketForUser("client-a", { ticketId: "ticket-a", body: "Followup" });
    expect(tickets[0].firstResponse).toBe(initialActivity);
  });
  it("binds ticket IDs and message text as parameters", async () => {
    const body = "Hello'); DELETE FROM support_tickets; --";
    expect(await replyToTicketAction({ ticketId: "ticket-a", body })).toEqual({});
    const [statement, params] = mocks.execute.mock.calls[0];
    expect(statement).not.toContain(body);
    expect(params).toContain(body);
    const before = snapshot();
    expect(await replyToTicketAction({ ticketId: "ticket-a' OR true --", body: "Hello" })).toEqual({
      error: "Ticket is unavailable.",
    });
    expect(snapshot()).toEqual(before);
  });
  it.each(["owner", "admin", "manager", "member", "unknown", null])(
    "denies role %s in both action and domain helper",
    async (roleKey) => {
      mocks.context.mockResolvedValue({
        organizationId: "org-a",
        roleKey,
        canManageSettings: true,
      });
      expect(await replyToTicketAction({ ticketId: "ticket-a", body: "Hello" })).toEqual({
        error: "Unauthorized",
      });
      await expect(
        replyToSupportTicketForUser("client-a", { ticketId: "ticket-a", body: "Hello" }),
      ).rejects.toThrow("Unauthorized");
      expect(mocks.execute).not.toHaveBeenCalled();
      expect(mocks.revalidate).not.toHaveBeenCalled();
    },
  );
  it("denies missing active membership/context without SQL writes", async () => {
    mocks.context.mockResolvedValue(null);
    expect(await replyToTicketAction({ ticketId: "ticket-a", body: "Hello" })).toEqual({
      error: "Unauthorized",
    });
    await expect(
      replyToSupportTicketForUser("client-a", { ticketId: "ticket-a", body: "Hello" }),
    ).rejects.toThrow("Unauthorized");
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("rejects anonymous actions before context lookup", async () => {
    mocks.session.mockResolvedValue(null);
    expect(await replyToTicketAction({ ticketId: "ticket-a", body: "Hello" })).toEqual({
      error: "Unauthorized",
    });
    expect(mocks.context).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("rechecks domain authority even when called without the Server Action", async () => {
    const before = snapshot();
    await expect(
      replyToSupportTicketForUser("client-a", { ticketId: "ticket-b", body: "Hello" }),
    ).rejects.toThrow("Ticket is unavailable.");
    expect(snapshot()).toEqual(before);
  });
  it.each([
    null,
    {},
    { ticketId: "ticket-a", body: " " },
    { ticketId: " ", body: "Hello" },
    { ticketId: 4, body: "Hello" },
    { ticketId: "ticket-a", body: 4 },
    { ticketId: "ticket-a", body: "x".repeat(5001) },
  ])("validates action and direct domain input %# before mutation SQL", async (values) => {
    expect(await replyToTicketAction(values)).toHaveProperty("error");
    await expect(replyToSupportTicketForUser("client-a", values)).rejects.toThrow("Invalid reply.");
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("handles a failed atomic write without a success invalidation or exposed database error", async () => {
    failWrite = true;
    const before = snapshot();
    expect(await replyToTicketAction({ ticketId: "ticket-a", body: "Hello" })).toEqual({
      error: "Failed to send reply.",
    });
    expect(snapshot()).toEqual(before);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("does not read messages for a foreign ticket", async () => {
    expect(await getSupportTicket("ticket-b", "org-a")).toBeNull();
    expect(mocks.execute).toHaveBeenCalledOnce();
  });
});
describe("separate platform reply boundary", () => {
  beforeEach(() => {
    mocks.session.mockResolvedValue({ user: { id: "platform-admin", isPlatformAdmin: true } });
  });
  it.each([false, true])(
    "allows platform cross-organization reply internal=%s and preserves note filtering",
    async (isInternal) => {
      expect(
        await adminReplyAction({ ticketId: "ticket-b", body: "Staff reply", isInternal }),
      ).toEqual({});
      expect(messages[0]).toEqual({
        ticket: "ticket-b",
        actor: "platform-admin",
        role: "admin",
        body: "Staff reply",
        internal: isInternal,
      });
      expect(events[0].type).toBe(isInternal ? "message.internal" : "message.admin");
      expect(tickets[2].firstResponse).not.toBeNull();
      const detail = await getSupportTicket("ticket-b", "org-b");
      expect(detail?.messages).toHaveLength(isInternal ? 0 : 1);
      expect(mocks.revalidate).toHaveBeenCalledExactlyOnceWith("/admin/support/ticket-b");
    },
  );
  it("does not overwrite an earlier first response", async () => {
    tickets[2].firstResponse = initialActivity;
    await replyToSupportTicketAsAdmin({ ticketId: "ticket-b", body: "Followup" });
    expect(tickets[2].firstResponse).toBe(initialActivity);
  });
  it("rejects missing tickets with no event/activity change", async () => {
    const before = snapshot();
    expect(await adminReplyAction({ ticketId: "missing-ticket", body: "Staff" })).toEqual({
      error: "Failed to post reply.",
    });
    expect(snapshot()).toEqual(before);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("returns a generic failure after an admin write error without success invalidation", async () => {
    failWrite = true;
    const before = snapshot();
    expect(await adminReplyAction({ ticketId: "ticket-b", body: "Staff" })).toEqual({
      error: "Failed to post reply.",
    });
    expect(snapshot()).toEqual(before);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it.each([false, undefined, "true"])(
    "denies non-platform sessions with flag %s even with spoofed input",
    async (isPlatformAdmin) => {
      mocks.session.mockResolvedValue({ user: { id: "workspace-admin", isPlatformAdmin } });
      const values = {
        ticketId: "ticket-b",
        body: "Staff",
        isPlatformAdmin: true,
        authorRole: "admin",
      };
      expect(await adminReplyAction(values)).toEqual({ error: "Forbidden" });
      await expect(replyToSupportTicketAsAdmin(values)).rejects.toThrow("Forbidden");
      expect(mocks.execute).not.toHaveBeenCalled();
    },
  );
  it("denies anonymous direct admin service calls", async () => {
    mocks.session.mockResolvedValue(null);
    await expect(
      replyToSupportTicketAsAdmin({ ticketId: "ticket-b", body: "Staff" }),
    ).rejects.toThrow("Forbidden");
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each([
    { ticketId: " ", body: "Reply" },
    { ticketId: "ticket-b", body: " " },
    { ticketId: "ticket-b", body: "Reply", isInternal: "true" },
  ])("validates direct admin reply %#", async (values) => {
    expect(await adminReplyAction(values)).toHaveProperty("error");
    await expect(replyToSupportTicketAsAdmin(values)).rejects.toThrow("Invalid reply.");
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
