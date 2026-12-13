import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import {
  organizations,
  organizationMemberships,
  roles,
  clients,
  projects,
  tasks,
  taskAttachments,
  taskAttachmentUploadIntents as intents,
  taskAuditLogs,
} from "@/db/schema";
import { commitDomainMutation } from "@/server/outbox/commit";
import { pendingTaskUpload } from "@/server/task-attachments/uploads";
import { runWithWorkspaceActor } from "@/server/auth/workspace-scope";
const prefix = randomUUID();
const org = `${prefix}-a`,
  foreign = `${prefix}-b`,
  actor = `${prefix}-owner`,
  other = `${prefix}-other`;
let task: string, foreignTask: string;
beforeAll(async () => {
  await db.insert(organizations).values([
    { id: org, name: "Attachment A", slug: org },
    { id: foreign, name: "Attachment B", slug: foreign },
  ]);
  await db.insert(user).values([
    { id: actor, name: "Owner A", email: `${actor}@example.invalid` },
    { id: other, name: "Owner B", email: `${other}@example.invalid` },
  ]);
  await db
    .insert(roles)
    .values({ id: `${prefix}-role`, key: "owner", name: "Owner", scope: "organization" })
    .onConflictDoNothing({ target: [roles.scope, roles.key] });
  const [role] = await db.select().from(roles).where(eq(roles.key, "owner"));
  await db.insert(organizationMemberships).values([
    { id: `${prefix}-ma`, organizationId: org, userId: actor, roleId: role.id, status: "active" },
    {
      id: `${prefix}-mb`,
      organizationId: foreign,
      userId: other,
      roleId: role.id,
      status: "active",
    },
  ]);
  await db.insert(clients).values([
    { id: `${org}-client`, organizationId: org, name: "Client A", status: "active" },
    { id: `${foreign}-client`, organizationId: foreign, name: "Client B", status: "active" },
  ]);
  await db.insert(projects).values([
    {
      id: `${org}-project`,
      organizationId: org,
      clientId: `${org}-client`,
      name: "A",
      status: "planning",
    },
    {
      id: `${foreign}-project`,
      organizationId: foreign,
      clientId: `${foreign}-client`,
      name: "B",
      status: "planning",
    },
  ]);
});
beforeEach(async () => {
  task = randomUUID();
  foreignTask = randomUUID();
  await db.insert(tasks).values([
    { id: task, organizationId: org, projectId: `${org}-project`, title: "A", status: "todo" },
    {
      id: foreignTask,
      organizationId: foreign,
      projectId: `${foreign}-project`,
      title: "B",
      status: "todo",
    },
  ]);
});
afterAll(async () => {
  // This database is dropped by the runner. Release the shared role key for
  // later suites while retaining the audit records and their parent identities.
  await db.delete(organizationMemberships).where(eq(organizationMemberships.organizationId, org));
  await db
    .delete(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, foreign));
  await db.delete(roles).where(eq(roles.id, `${prefix}-role`));
});
async function receipt(verified = true) {
  const id = randomUUID(),
    key = `clientflow/${org}/tasks/${task}/${id}`;
  await db.insert(intents).values({
    id,
    organizationId: org,
    taskId: task,
    userId: actor,
    storageKey: key,
    resourceType: "image",
    expiresAt: sql`(clock_timestamp() at time zone 'UTC')+interval '15 minutes'`,
    cleanupAfter: new Date(),
  });
  if (verified)
    await db
      .update(intents)
      .set({
        contentVerifiedAt: new Date(),
        verifiedUrl: `https://res.cloudinary.com/fixture/image/upload/v1/${key}.png`,
        verifiedMime: "image/png",
        verifiedBytes: 8,
      })
      .where(eq(intents.id, id));
  return (await db.select().from(intents).where(eq(intents.id, id)))[0];
}
function attachment(r: Awaited<ReturnType<typeof receipt>>): typeof taskAttachments.$inferInsert {
  return {
    id: randomUUID(),
    organizationId: org,
    taskId: task,
    uploadedByUserId: actor,
    storageProvider: "cloudinary",
    storageKey: r.storageKey,
    storageUrl: r.verifiedUrl,
    mimeType: r.verifiedMime,
    sizeBytes: r.verifiedBytes,
    uploadIntentId: r.id,
    resourceType: "image",
    fileName: "safe.png",
  };
}
async function state(id: string) {
  return (await db.select().from(intents).where(eq(intents.id, id)))[0].state;
}
const attachmentAudits = () =>
  db
    .select()
    .from(taskAuditLogs)
    .where(and(eq(taskAuditLogs.taskId, task), like(taskAuditLogs.action, "attachment.%")));
describe("CF-104 migrated task attachment ownership", () => {
  it.each([
    "organizationId",
    "taskId",
    "uploadedByUserId",
    "storageKey",
    "storageUrl",
    "resourceType",
    "mimeType",
    "sizeBytes",
    "storageProvider",
  ])("rejects forged %s without committing receipt or attachment", async (field) => {
    const r = await receipt(),
      value = attachment(r);
    const changes: Record<string, unknown> = {
      organizationId: foreign,
      taskId: foreignTask,
      uploadedByUserId: other,
      storageKey: "foreign-key",
      storageUrl: "https://evil.invalid/x",
      resourceType: "raw",
      mimeType: "text/html",
      sizeBytes: 9,
      storageProvider: "foreign",
    };
    await expect(
      commitDomainMutation(
        actor,
        db.insert(taskAttachments).values({ ...value, [field]: changes[field] }),
      ),
    ).rejects.toThrow();
    expect(await state(r.id)).toBe("pending");
    expect(
      await db.select().from(taskAttachments).where(eq(taskAttachments.id, value.id)),
    ).toHaveLength(0);
  });
  it.each(["expired", "unverified", "cleanup", "wrong-actor", "no-receipt"])(
    "rejects %s finalization",
    async (mode) => {
      const r = await receipt(mode !== "unverified");
      if (mode === "expired")
        await db
          .update(intents)
          .set({ expiresAt: new Date(0) })
          .where(eq(intents.id, r.id));
      if (mode === "cleanup")
        await db.update(intents).set({ state: "cleanup" }).where(eq(intents.id, r.id));
      const value = attachment(r);
      if (mode === "no-receipt") value.uploadIntentId = randomUUID();
      await expect(
        commitDomainMutation(
          mode === "wrong-actor" ? other : actor,
          db.insert(taskAttachments).values(value),
        ),
      ).rejects.toThrow();
    },
  );
  it("atomically binds verified metadata, commits receipt, audits once and queues exact deletion", async () => {
    const r = await receipt(),
      value = attachment(r);
    await commitDomainMutation(actor, db.insert(taskAttachments).values(value));
    expect(await state(r.id)).toBe("committed");
    expect((await attachmentAudits()).map((x) => x.action)).toEqual(["attachment.added"]);
    await expect(
      commitDomainMutation(
        actor,
        db.insert(taskAttachments).values({ ...value, id: randomUUID() }),
      ),
    ).rejects.toThrow();
    await expect(
      db
        .update(taskAttachments)
        .set({ storageKey: "foreign-key" })
        .where(eq(taskAttachments.id, value.id)),
    ).rejects.toThrow();
    await expect(
      db.update(intents).set({ verifiedBytes: 99 }).where(eq(intents.id, r.id)),
    ).rejects.toThrow();
    await commitDomainMutation(
      actor,
      db.delete(taskAttachments).where(eq(taskAttachments.id, value.id)),
    );
    expect(await state(r.id)).toBe("deleting");
    expect((await attachmentAudits()).map((x) => x.action).sort()).toEqual([
      "attachment.added",
      "attachment.deleted",
    ]);
  });
  it("rolls back attachment, receipt and audit if a later statement fails", async () => {
    const r = await receipt(),
      value = attachment(r);
    await expect(
      db.batch([
        db.execute(sql`select set_config('clientflow.actor_user_id',${actor},true)`),
        db.insert(taskAttachments).values(value),
        db.execute(sql`select 1/0`),
      ]),
    ).rejects.toThrow();
    expect(await state(r.id)).toBe("pending");
    expect(await attachmentAudits()).toHaveLength(0);
  });
  it("preserves cleanup evidence when the parent task cascades", async () => {
    const r = await receipt();
    await commitDomainMutation(actor, db.insert(taskAttachments).values(attachment(r)));
    await db.delete(tasks).where(eq(tasks.id, task));
    expect(await state(r.id)).toBe("deleting");
  });
  it("rejects another tenant's receipt through the real service lookup", async () => {
    const r = await receipt();
    expect(
      (
        await runWithWorkspaceActor({ userId: actor, organizationId: org }, () =>
          pendingTaskUpload(actor, task, r.id),
        )
      ).id,
    ).toBe(r.id);
    await expect(
      runWithWorkspaceActor({ userId: other, organizationId: foreign }, () =>
        pendingTaskUpload(other, foreignTask, r.id),
      ),
    ).rejects.toThrow();
  });
  it("rejects foreign reservation identity and later ownership changes", async () => {
    const r = await receipt();
    await expect(
      db.update(intents).set({ taskId: foreignTask }).where(eq(intents.id, r.id)),
    ).rejects.toThrow();
    await expect(
      db.insert(intents).values({
        id: randomUUID(),
        organizationId: foreign,
        taskId: task,
        userId: other,
        resourceType: "image",
        storageKey: r.storageKey,
        expiresAt: new Date(),
        cleanupAfter: new Date(),
      }),
    ).rejects.toThrow();
  });
  it("rechecks membership liveness at attachment admission", async () => {
    const r = await receipt();
    await db
      .update(organizationMemberships)
      .set({ status: "suspended" })
      .where(eq(organizationMemberships.userId, actor));
    try {
      await expect(
        commitDomainMutation(actor, db.insert(taskAttachments).values(attachment(r))),
      ).rejects.toThrow();
      expect(await state(r.id)).toBe("pending");
    } finally {
      await db
        .update(organizationMemberships)
        .set({ status: "active" })
        .where(eq(organizationMemberships.userId, actor));
    }
  });
});
