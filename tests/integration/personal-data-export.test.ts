import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
import { db, setup, cleanup, raw, table, captureQueries } from "./transaction-harness";
import { user, session, account, twoFactorTable, verification } from "@/db/auth-schema";
import { organizations, roles, organizationMemberships, apiKeys } from "@/db/schemas/access";
import {
  clients,
  projects,
  tasks,
  taskComments,
  timeEntries,
  clientNotes,
} from "@/db/schemas/work";
import {
  auditLogs,
  notifications,
  notificationPreferences,
  pushSubscriptions,
  emailSuppressions,
  emailCategoryPreferences,
} from "@/db/schemas/platform";
import { supportTickets, supportTicketMessages } from "@/db/schemas/support";
import {
  buildPersonalDataExport,
  PERSONAL_EXPORT_SCOPE,
  type PersonalDataExport,
} from "@/server/gdpr/personal-export";
let exported: PersonalDataExport;
const secret = "credential-sentinel-must-not-export";
const email = (id: string) => `${id}@export.invalid`;
beforeAll(async () => {
  await setup();
  await db.insert(roles).values({ id: "role", key: "owner", scope: "organization", name: "Owner" });
  for (const id of ["subject", "other"]) {
    await db.batch([
      db.insert(user).values({
        id,
        name: id,
        email: id === "subject" ? "Subject@Export.Invalid" : email(id),
        emailVerified: true,
        twoFactorEnabled: true,
      }),
      db.insert(organizations).values({ id, name: id, slug: id }),
      db
        .insert(organizationMemberships)
        .values({ id, organizationId: id, userId: id, roleId: "role", status: "active" }),
      db.insert(session).values({
        id,
        userId: id,
        token: `${secret}-${id}`,
        expiresAt: new Date("2099-01-01"),
        updatedAt: new Date(),
      }),
      db.insert(account).values({
        id,
        userId: id,
        accountId: id,
        providerId: "credential",
        password: secret,
        accessToken: secret,
        refreshToken: secret,
        idToken: secret,
        updatedAt: new Date(),
      }),
      db.insert(twoFactorTable).values({ id, userId: id, secret, backupCodes: secret }),
      db.insert(verification).values({
        id,
        identifier: `reset-password:${id}`,
        value: secret,
        expiresAt: new Date("2099-01-01"),
      }),
      db
        .insert(notificationPreferences)
        .values({ id, organizationId: id, userId: id, eventKey: "task.assigned" }),
      db.insert(pushSubscriptions).values({
        id,
        organizationId: id,
        userId: id,
        endpoint: `https://push.invalid/${secret}`,
        p256dh: secret,
        auth: secret,
      }),
      db
        .insert(emailSuppressions)
        .values({ email: email(id), reason: "unsubscribe", metadata: { sensitive: secret } }),
      db
        .insert(emailCategoryPreferences)
        .values({ email: email(id), productOptIn: false, marketingOptIn: false }),
      db.insert(notifications).values({
        id,
        organizationId: id,
        userId: id,
        type: "task",
        title: id,
        data: { sensitive: secret },
        actionUrl: `https://invalid/${secret}`,
      }),
      db.insert(auditLogs).values({
        id,
        organizationId: id,
        actorUserId: id,
        action: "test",
        entityType: "task",
        metadata: { sensitive: secret },
      }),
      db.insert(apiKeys).values({
        id,
        organizationId: id,
        createdByUserId: id,
        name: id,
        keyHash: `${secret}-${id}`,
        keyPrefix: "cf_test",
      }),
      db.insert(clients).values({ id, organizationId: id, name: id, status: "active" }),
      db
        .insert(projects)
        .values({ id, organizationId: id, clientId: id, name: id, status: "planning" }),
      db.insert(tasks).values({
        id,
        organizationId: id,
        projectId: id,
        title: id,
        status: "todo",
        assigneeUserId: id,
      }),
      db
        .insert(taskComments)
        .values({ id, organizationId: id, taskId: id, authorUserId: id, body: `${id} comment` }),
      db
        .insert(timeEntries)
        .values({ id, organizationId: id, projectId: id, taskId: id, userId: id, minutes: 30 }),
      db.insert(clientNotes).values({
        id,
        organizationId: id,
        clientId: id,
        createdByUserId: id,
        content: `${id} note`,
      }),
      db.insert(supportTickets).values({
        id,
        organizationId: id,
        createdByUserId: id,
        subject: id,
        description: `${id} request`,
        category: "general",
      }),
      db
        .insert(supportTicketMessages)
        .values({ id, ticketId: id, authorUserId: id, authorRole: "user", body: `${id} message` }),
    ]);
  }
  await db.insert(user).values({ id: "empty", name: "Empty", email: email("empty") });
  await db.insert(supportTicketMessages).values([
    {
      id: "internal",
      ticketId: "subject",
      authorUserId: "subject",
      authorRole: "admin",
      body: secret,
      isInternal: true,
    },
    {
      id: "reply-from-other",
      ticketId: "subject",
      authorUserId: "other",
      authorRole: "user",
      body: "Other person's reply",
    },
  ]);
  exported = await buildPersonalDataExport("subject");
});
afterAll(cleanup);
function atPath(value: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], value);
}
describe("CF-074 personal-data export inventory", () => {
  it.each(PERSONAL_EXPORT_SCOPE.included)(
    "exports the populated %s category with subject ownership",
    (path) => {
      const rows = atPath(exported, path);
      if (path.startsWith("preferences.email")) {
        expect(rows).toMatchObject({ email: email("subject") });
      } else if (path === "account.user") {
        expect(rows).toMatchObject({ id: "subject", email: "Subject@Export.Invalid" });
      } else {
        expect(rows).toMatchObject([
          path === "work.taskAssignments"
            ? { userId: "subject", taskId: "subject" }
            : { id: "subject" },
        ]);
        expect(rows).toHaveLength(1);
      }
    },
  );
  it("omits credentials, endpoint capabilities, internal support notes and unstructured metadata", () => {
    const serialized = JSON.stringify(exported);
    expect(serialized).not.toContain(secret);
    for (const key of [
      "token",
      "password",
      "accessToken",
      "refreshToken",
      "idToken",
      "secret",
      "backupCodes",
      "keyHash",
      "p256dh",
      "auth",
      "endpoint",
      "metadata",
      "data",
      "actionUrl",
    ])
      expect(serialized).not.toContain(`"${key}":`);
    expect(exported.support.messages).toHaveLength(1);
    expect(exported.exportInfo).toMatchObject({
      version: 2,
      userId: "subject",
      scope: PERSONAL_EXPORT_SCOPE,
    });
  });
  it("uses explicit projections and excludes future sensitive columns", async () => {
    await raw(
      `alter table ${table("user")} add column cf074_future_secret text default '${secret}'`,
    );
    const { value, queries } = await captureQueries(() => buildPersonalDataExport("subject"));
    expect(JSON.stringify(value)).not.toContain(secret);
    expect(queries).toHaveLength(PERSONAL_EXPORT_SCOPE.included.length);
    expect(queries.every((q) => !/select\s+\*/i.test(q.sql))).toBe(true);
  });
  it("returns empty arrays and null address preferences for an account without related rows", async () => {
    const result = await buildPersonalDataExport("empty");
    for (const path of PERSONAL_EXPORT_SCOPE.included.filter((p) => p !== "account.user"))
      expect(atPath(result, path)).toEqual(path.startsWith("preferences.email") ? null : []);
    expect(result.account.twoFactorEnabled).toBe(false);
  });
  it("does not disclose address-based consent records to an unverified account", async () => {
    await db.batch([
      db.insert(user).values({
        id: "unverified",
        name: "Unverified",
        email: email("unverified"),
        emailVerified: false,
      }),
      db.insert(emailSuppressions).values({ email: email("unverified"), reason: "complaint" }),
      db
        .insert(emailCategoryPreferences)
        .values({ email: email("unverified"), marketingOptIn: false }),
    ]);
    const result = await buildPersonalDataExport("unverified");
    expect(result.preferences.emailSuppression).toBeNull();
    expect(result.preferences.emailCategoryPreferences).toBeNull();
  });
  it("includes own multi-organization content without treating membership as ownership of others' rows", async () => {
    await db.batch([
      db.insert(organizationMemberships).values({
        id: "shared-membership",
        organizationId: "other",
        userId: "subject",
        roleId: "role",
        status: "suspended",
      }),
      db.insert(clientNotes).values({
        id: "historical-subject-note",
        organizationId: "other",
        clientId: "other",
        createdByUserId: "subject",
        content: "My retained note",
      }),
    ]);
    const result = await buildPersonalDataExport("subject");
    expect(result.work.clientNotes).toHaveLength(2);
    expect(result.work.clientNotes).toContainEqual(
      expect.objectContaining({ id: "historical-subject-note", content: "My retained note" }),
    );
    expect(JSON.stringify(result.work)).not.toContain("other note");
    expect(JSON.stringify(result.support)).not.toContain("Other person's reply");
  });
  it("rejects a missing or SQL-like identity without exporting another account", async () => {
    await expect(buildPersonalDataExport("missing")).rejects.toMatchObject({ status: 404 });
    await expect(buildPersonalDataExport("subject' OR 1=1 --")).rejects.toMatchObject({
      status: 404,
    });
  });
});
