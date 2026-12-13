import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
import { db, setup, reset, cleanup, raw, table } from "./transaction-harness";
import { user, session } from "@/db/auth-schema";
import { organizations, organizationMemberships, roles } from "@/db/schemas/access";
import { anonymizeUser, getDeletionBlockers, scheduleDeletion } from "@/server/account/deletion";
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  await db.batch([
    db
      .insert(user)
      .values(["subject", "other"].map((id) => ({ id, name: id, email: `${id}@example.test` }))),
    db.insert(roles).values(
      ["owner", "member", "client"].map((key) => ({
        id: key,
        scope: "organization",
        key,
        name: key,
      })),
    ),
  ]);
});
async function workspace(id: string, subjectRole = "owner", otherRole?: string) {
  await db.insert(organizations).values({ id, name: id, slug: id });
  await db.insert(organizationMemberships).values([
    {
      id: `${id}-subject`,
      organizationId: id,
      userId: "subject",
      roleId: subjectRole,
      status: "active",
      permissionOverrides: {},
    },
    ...(otherRole
      ? [
          {
            id: `${id}-other`,
            organizationId: id,
            userId: "other",
            roleId: otherRole,
            status: "active",
          },
        ]
      : []),
  ]);
}
async function org(id: string) {
  return (await db.select().from(organizations).where(eq(organizations.id, id)))[0];
}
describe("CF-073 membership and workspace finalization", () => {
  it("suspends a sole-member workspace and clears membership grants without deleting history", async () => {
    await workspace("solo");
    expect(await getDeletionBlockers("subject")).toEqual([]);
    await anonymizeUser("subject");
    expect(await org("solo")).toMatchObject({
      status: "suspended",
      isActive: false,
      deletedAt: null,
    });
    expect((await db.select().from(organizationMemberships))[0]).toMatchObject({
      status: "suspended",
      permissionOverrides: null,
    });
  });
  it("requires deliberate transfer for a shared sole-owner workspace even at the service boundary", async () => {
    await workspace("shared", "owner", "member");
    expect(await getDeletionBlockers("subject")).toMatchObject([
      { kind: "sole_owner_with_members", memberCount: 1 },
    ]);
    await expect(scheduleDeletion("subject")).rejects.toThrow("Transfer workspace ownership");
    expect(
      (await db.select().from(user).where(eq(user.id, "subject")))[0].deletionScheduledAt,
    ).toBeNull();
  });
  it("keeps a workspace and the other owner's membership active", async () => {
    await workspace("shared", "owner", "owner");
    expect(await getDeletionBlockers("subject")).toEqual([]);
    await anonymizeUser("subject");
    expect(await org("shared")).toMatchObject({ status: "active", isActive: true });
    expect(
      (
        await db
          .select()
          .from(organizationMemberships)
          .where(eq(organizationMemberships.userId, "other"))
      )[0].status,
    ).toBe("active");
  });
  it.each(["client", "member"])(
    "ends a %s membership without suspending a healthy workspace",
    async (role) => {
      await workspace("shared", role, "owner");
      await anonymizeUser("subject");
      expect((await org("shared")).status).toBe("active");
      expect(
        (
          await db
            .select()
            .from(organizationMemberships)
            .where(eq(organizationMemberships.userId, "subject"))
        )[0].status,
      ).toBe("suspended");
    },
  );
  it.each(["scheduled", "deleted", "suspended"])(
    "does not accept a %s owner as successor",
    async (state) => {
      await workspace("shared", "owner", "owner");
      await db
        .update(user)
        .set(
          state === "scheduled"
            ? { deletionScheduledAt: new Date("2099-01-01") }
            : state === "deleted"
              ? { deletedAt: new Date() }
              : { isSuspended: true },
        )
        .where(eq(user.id, "other"));
      expect(await getDeletionBlockers("subject")).toHaveLength(1);
      await anonymizeUser("subject");
      expect((await org("shared")).status).toBe("suspended");
    },
  );
  it("rechecks ownership drift after scheduling and resolves each workspace independently", async () => {
    await workspace("solo");
    await workspace("healthy", "client", "owner");
    await workspace("drift", "owner", "owner");
    await scheduleDeletion("subject");
    await db
      .update(organizationMemberships)
      .set({ roleId: "member" })
      .where(eq(organizationMemberships.id, "drift-other"));
    await anonymizeUser("subject");
    expect((await org("solo")).status).toBe("suspended");
    expect((await org("drift")).status).toBe("suspended");
    expect((await org("healthy")).status).toBe("active");
    expect(
      (
        await db
          .select()
          .from(organizationMemberships)
          .where(eq(organizationMemberships.userId, "subject"))
      ).every((m) => m.status === "suspended" && m.permissionOverrides === null),
    ).toBe(true);
  });
  it("serializes concurrent co-owner finalization and suspends the last owner's workspace", async () => {
    await workspace("shared", "owner", "owner");
    await Promise.all([anonymizeUser("subject"), anonymizeUser("other")]);
    expect((await org("shared")).status).toBe("suspended");
    expect(
      (await db.select().from(organizationMemberships)).every((m) => m.status === "suspended"),
    ).toBe(true);
  });
  it("rolls back membership and workspace changes when final profile erasure fails", async () => {
    await workspace("solo");
    await db.insert(session).values({
      id: "s",
      token: "synthetic",
      userId: "subject",
      expiresAt: new Date("2099-01-01"),
      updatedAt: new Date(),
    });
    await raw(
      `alter table ${table("user")} add constraint cf073_reject_erasure check (name <> 'Deleted user')`,
    );
    try {
      await expect(anonymizeUser("subject")).rejects.toThrow();
      expect((await org("solo")).status).toBe("active");
      expect((await db.select().from(organizationMemberships))[0]).toMatchObject({
        status: "active",
        permissionOverrides: {},
      });
      expect(await db.select().from(session)).toHaveLength(1);
    } finally {
      await raw(`alter table ${table("user")} drop constraint cf073_reject_erasure`);
    }
  });
  it("does not overwrite an existing organization suspension or deletion on repeat finalization", async () => {
    await workspace("solo");
    await db
      .update(organizations)
      .set({ status: "suspended", isActive: false, suspendedReason: "Existing investigation" });
    await anonymizeUser("subject");
    await anonymizeUser("subject");
    expect((await org("solo")).suspendedReason).toBe("Existing investigation");
  });
});
