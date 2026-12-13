import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
import { db, setup, reset, cleanup, raw, table } from "./transaction-harness";
import { user, session, account, twoFactorTable, verification } from "@/db/auth-schema";
import { anonymizeUser } from "@/server/account/deletion";
import { userVerificationArtifacts } from "@/server/account/auth-artifacts";
import { isAccountEligible } from "@/server/auth/account-eligibility";
beforeAll(setup);
afterAll(cleanup);
const future = new Date("2099-01-01T00:00:00Z");
const email = "Subject@Example.test";
const owned = [
  ["reset", "reset-password:random", "subject"],
  ["delete", "delete-account-random", "subject"],
  ["trust", "trust-device-random", "subject"],
  ["challenge", "2fa-random", "subject"],
  ["attempts", "2fa-attempts-2fa-random", "2"],
  ["pending-otp", "2fa-otp-2fa-random", "code:0"],
  ["session-otp", "2fa-otp-subject!subject-session", "code:0"],
  ...["sign-in", "email-verification", "forget-password", "change-email"].flatMap((type) => [
    [`${type}-mixed`, `${type}-otp-${email}`, "code:0"],
    [`${type}-lower`, `${type}-otp-${email.toLowerCase()}`, "code:0"],
  ]),
  ["email-change", "change-email-otp-subject:new@example.test", "code:0"],
];
const retained = [
  ["other-reset", "reset-password:other", "other"],
  ["other-challenge", "2fa-other", "other"],
  ["other-attempts", "2fa-attempts-2fa-other", "2"],
  ["other-otp", "2fa-otp-2fa-other", "code:0"],
  ["other-session-otp", "2fa-otp-other!other-session", "code:0"],
  ["other-email", "sign-in-otp-other@example.test", "code:0"],
  ["prefix-email", "sign-in-otp-xsubject@example.test", "code:0"],
  ["prefix-id", "change-email-otp-subject-other:new@example.test", "code:0"],
  ["colon-id", "change-email-otp-subject:other:new@example.test", "code:0"],
  ["unknown", "unrelated-purpose", "subject"],
  // With no challenge parent/session this is unowned and cannot complete MFA.
  ["orphan", "2fa-otp-missing-challenge", "code:0"],
];
beforeEach(async () => {
  await reset();
  await db.batch([
    db.insert(user).values([
      {
        id: "subject",
        name: "Subject",
        email,
        twoFactorEnabled: true,
        emailVerified: true,
        isPlatformAdmin: true,
      },
      { id: "other", name: "Other", email: "other@example.test" },
    ]),
    db.insert(session).values(
      ["subject", "other"].map((id) => ({
        id: `${id}-session`,
        token: `${id}-session-token`,
        userId: id,
        expiresAt: future,
        updatedAt: new Date(),
      })),
    ),
    db.insert(account).values(
      ["subject", "other"].map((id) => ({
        id: `${id}-password`,
        accountId: id,
        providerId: "credential",
        userId: id,
        password: "synthetic-password-hash",
        accessToken: "synthetic-access",
        refreshToken: "synthetic-refresh",
        idToken: "synthetic-id-token",
        updatedAt: new Date(),
      })),
    ),
    db.insert(twoFactorTable).values([
      {
        id: "verified",
        userId: "subject",
        secret: "synthetic-totp",
        backupCodes: "synthetic-backups",
        verified: true,
      },
      {
        id: "pending",
        userId: "subject",
        secret: "synthetic-pending-totp",
        backupCodes: "synthetic-pending-backups",
        verified: false,
      },
      { id: "other-factor", userId: "other", secret: "other-totp", backupCodes: "other-backups" },
    ]),
    db.insert(verification).values(
      [...owned, ...retained].map(([id, identifier, value]) => ({
        id,
        identifier,
        value,
        expiresAt: future,
      })),
    ),
  ]);
});
describe("CF-072 real PostgreSQL account-authentication erasure", () => {
  it("removes every linked credential/factor/artifact and preserves unrelated owners", async () => {
    expect(
      await db
        .select({ id: verification.id })
        .from(verification)
        .where(userVerificationArtifacts("subject")),
    ).toHaveLength(owned.length);
    await anonymizeUser("subject");
    const [subject] = await db.select().from(user).where(eq(user.id, "subject"));
    expect(subject).toMatchObject({
      email: "deleted-subject@deleted.clientflow.local",
      name: "Deleted user",
      twoFactorEnabled: false,
      isSuspended: true,
      isPlatformAdmin: false,
      emailVerified: false,
    });
    expect(isAccountEligible(subject)).toBe(false);
    for (const source of [session, account, twoFactorTable])
      expect(await db.select().from(source).where(eq(source.userId, "subject"))).toHaveLength(0);
    expect(
      (await db.select({ id: verification.id }).from(verification)).map((row) => row.id).sort(),
    ).toEqual(retained.map(([id]) => id).sort());
    expect(
      await db.select().from(twoFactorTable).where(eq(twoFactorTable.userId, "other")),
    ).toHaveLength(1);
    expect(await db.select().from(session).where(eq(session.userId, "other"))).toHaveLength(1);
  });
  it("rolls back secret/artifact deletion if the tombstone write fails", async () => {
    await raw(
      `alter table ${table("user")} add constraint cf024_reject check (name <> 'Deleted user')`,
    );
    await expect(anonymizeUser("subject")).rejects.toThrow();
    expect(await db.select().from(verification)).toHaveLength(owned.length + retained.length);
    expect(
      await db.select().from(twoFactorTable).where(eq(twoFactorTable.userId, "subject")),
    ).toHaveLength(2);
    for (const source of [session, account])
      expect(await db.select().from(source).where(eq(source.userId, "subject"))).toHaveLength(1);
    expect((await db.select().from(user).where(eq(user.id, "subject")))[0].email).toBe(email);
  });
  it("rolls back all erasure if factor deletion fails after artifact deletion", async () => {
    await raw(
      `create trigger cf072_reject_factor before delete on ${table("two_factor")} for each row execute function ${table("reject_change")}()`,
    );
    try {
      await expect(anonymizeUser("subject")).rejects.toThrow();
      expect(await db.select().from(verification)).toHaveLength(owned.length + retained.length);
      expect(await db.select().from(session).where(eq(session.userId, "subject"))).toHaveLength(1);
      expect((await db.select().from(user).where(eq(user.id, "subject")))[0].deletedAt).toBeNull();
    } finally {
      await raw(`drop trigger if exists cf072_reject_factor on ${table("two_factor")}`);
    }
  });
  it("supports repeat erasure without deleting a new account that reuses the old email", async () => {
    await anonymizeUser("subject");
    await db.insert(user).values({ id: "replacement", name: "Replacement", email });
    await db.insert(verification).values({
      id: "replacement-otp",
      identifier: `sign-in-otp-${email.toLowerCase()}`,
      value: "new-code:0",
      expiresAt: future,
    });
    await anonymizeUser("subject");
    expect(
      await db.select().from(verification).where(eq(verification.id, "replacement-otp")),
    ).toHaveLength(1);
    expect(
      (await db.select().from(user).where(eq(user.id, "replacement")))[0].deletedAt,
    ).toBeNull();
  });
  it("treats wildcard/quote characters in identity keys literally", async () => {
    const id = "subject%_':part",
      address = "odd%_@example.test";
    await db.insert(user).values({ id, name: "Wildcard", email: address });
    await db.insert(verification).values([
      {
        id: "literal-owned",
        identifier: `change-email-otp-${id}:new@example.test`,
        value: "code",
        expiresAt: future,
      },
      {
        id: "literal-email",
        identifier: `sign-in-otp-${address}`,
        value: "code",
        expiresAt: future,
      },
      {
        id: "nearby",
        identifier: "change-email-otp-subjectZZZ:new@example.test",
        value: "code",
        expiresAt: future,
      },
    ]);
    await anonymizeUser(id);
    expect(
      await db.select().from(verification).where(eq(verification.id, "literal-owned")),
    ).toHaveLength(0);
    expect(
      await db.select().from(verification).where(eq(verification.id, "literal-email")),
    ).toHaveLength(0);
    expect(await db.select().from(verification).where(eq(verification.id, "nearby"))).toHaveLength(
      1,
    );
  });
});
