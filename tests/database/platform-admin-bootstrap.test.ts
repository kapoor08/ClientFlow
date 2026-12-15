import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { neon } from "@neondatabase/serverless";
import { eq, inArray, sql as query } from "drizzle-orm";
import { verifyPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { db } from "@/server/db/client";
import { user, account, session } from "@/db/auth-schema";
import { platformAdminActions } from "@/db/schema";
import { executeAdminBootstrap } from "../../scripts/platform-admin/bootstrap.mjs";
const prefix = `po021-${randomUUID()}`;
const id = (key: string) => `${prefix}-${key}`;
const email = (key: string) => `${key}-${prefix}@example.invalid`;
const password = "Synthetic-Only!Password48";
const sql = neon(process.env.DATABASE_URL!);
const cfg = (key: string, overrides: Record<string, unknown> = {}) => ({
  mode: "create",
  email: email(key),
  name: "Synthetic bootstrap",
  reason: "Approved synthetic bootstrap check",
  approval: "synthetic-review",
  actorId: null,
  firstAdmin: true,
  apply: true,
  ...overrides,
});
let firstId: string;
const createdIds: string[] = [];
beforeAll(async () => {
  await db.insert(user).values([
    { id: id("existing"), name: "Existing", email: email("existing"), emailVerified: true },
    {
      id: id("suspended"),
      name: "Suspended",
      email: email("suspended"),
      emailVerified: true,
      isSuspended: true,
    },
    { id: id("unverified"), name: "Unverified", email: email("unverified"), emailVerified: false },
  ]);
  await db.insert(account).values({
    id: id("account"),
    accountId: id("existing"),
    providerId: "credential",
    userId: id("existing"),
    password: "existing-password-hash",
    updatedAt: new Date(),
  });
});
afterAll(async () => {
  const ids = [...createdIds, id("existing"), id("suspended"), id("unverified")];
  await db
    .delete(platformAdminActions)
    .where(inArray(platformAdminActions.platformAdminUserId, ids));
  await db.delete(user).where(inArray(user.id, ids));
});
describe("atomic privileged bootstrap", () => {
  it("creates exactly one first administrator, hashed credential and approved audit record", async () => {
    const attempts = await Promise.allSettled([
      executeAdminBootstrap(sql, cfg("first"), password),
      executeAdminBootstrap(sql, cfg("first-racer"), password),
    ]);
    const successful = attempts.filter(
      (entry): entry is PromiseFulfilledResult<{ id: string }> => entry.status === "fulfilled",
    );
    expect(successful).toHaveLength(1);
    firstId = successful[0].value.id;
    createdIds.push(firstId);
    const [row] = await db.select().from(user).where(eq(user.id, firstId));
    expect(row.isPlatformAdmin).toBe(true);
    expect(row.emailVerified).toBe(false);
    const [credential] = await db.select().from(account).where(eq(account.userId, firstId));
    expect(credential.password).not.toBe(password);
    expect(await verifyPassword({ hash: credential.password!, password })).toBe(true);
    const [audit] = await db
      .select()
      .from(platformAdminActions)
      .where(eq(platformAdminActions.entityId, firstId));
    expect(audit.action).toBe("bootstrap_platform_admin");
    expect(audit.afterSnapshot).toMatchObject({
      firstAdminBootstrap: true,
      approvalReference: "synthetic-review",
      outcome: "completed",
    });
    expect(JSON.stringify(audit)).not.toContain(password);
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, firstId));
  });
  it("refuses another first administrator and create on an existing email without resetting credentials", async () => {
    await expect(executeAdminBootstrap(sql, cfg("second"), password)).rejects.toThrow();
    await expect(
      executeAdminBootstrap(
        sql,
        cfg("existing", { actorId: firstId, firstAdmin: false }),
        password,
      ),
    ).rejects.toThrow();
    const [credential] = await db
      .select()
      .from(account)
      .where(eq(account.id, id("account")));
    expect(credential.password).toBe("existing-password-hash");
  });
  it("promotes only explicitly, preserves credentials and revokes the target's sessions", async () => {
    await db.insert(session).values({
      id: id("session"),
      userId: id("existing"),
      token: id("token"),
      expiresAt: new Date(Date.now() + 60000),
      updatedAt: new Date(),
    });
    const result = await executeAdminBootstrap(
      sql,
      cfg("existing", { mode: "promote", actorId: firstId, firstAdmin: false }),
    );
    expect(result.id).toBe(id("existing"));
    const [credential] = await db
      .select()
      .from(account)
      .where(eq(account.id, id("account")));
    expect(credential.password).toBe("existing-password-hash");
    expect(
      await db
        .select()
        .from(session)
        .where(eq(session.userId, id("existing"))),
    ).toEqual([]);
    const [audit] = await db
      .select()
      .from(platformAdminActions)
      .where(eq(platformAdminActions.entityId, id("existing")));
    expect(audit.beforeSnapshot).toEqual({ isPlatformAdmin: false });
    expect(audit.platformAdminUserId).toBe(firstId);
    await expect(
      executeAdminBootstrap(
        sql,
        cfg("existing", { mode: "promote", actorId: firstId, firstAdmin: false }),
      ),
    ).rejects.toThrow();
  });
  it.each(["suspended", "unverified"])(
    "does not promote an ineligible %s target",
    async (key) =>
      await expect(
        executeAdminBootstrap(
          sql,
          cfg(key, { mode: "promote", actorId: firstId, firstAdmin: false }),
        ),
      ).rejects.toThrow(),
  );
  it("rejects an ineligible actor", async () =>
    await expect(
      executeAdminBootstrap(
        sql,
        cfg("new", { actorId: id("unverified"), firstAdmin: false }),
        password,
      ),
    ).rejects.toThrow());
  it("runs the real CLI through stdin without disclosing credentials", () => {
    const target = new URL(process.env.DATABASE_URL!);
    const child = spawnSync(
      process.execPath,
      [
        "--import",
        pathToFileURL(join(process.cwd(), "scripts/database-tests/runtime.mjs")).href,
        "scripts/seed-platform-admin.mjs",
        "--mode",
        "create",
        "--email",
        email("cli"),
        "--reason",
        "Approved disposable CLI creation",
        "--approval-ref",
        "synthetic-cli-approval",
        "--database-host",
        target.host,
        "--database-name",
        target.pathname.slice(1),
        "--actor-id",
        firstId,
        "--apply",
        "--password-stdin",
      ],
      {
        encoding: "utf8",
        input: password + "\n",
        windowsHide: true,
        timeout: 20000,
        env: { ...process.env, CI: "false", NODE_ENV: "test" },
      },
    );
    expect(child.status).toBe(0);
    const output = JSON.parse(child.stdout);
    createdIds.push(output.targetUserId);
    expect(output).toMatchObject({
      outcome: "completed",
      passwordDisclosed: false,
      mfaRequired: true,
    });
    expect(child.stdout + child.stderr).not.toContain(password);
    expect(child.stdout + child.stderr).not.toContain(process.env.DATABASE_URL!);
  });
  it("rolls back user and credential creation if the audit write fails", async () => {
    await db.insert(user).values({
      id: id("rollback-promote"),
      email: email("rollback-promote"),
      name: "Rollback target",
      emailVerified: true,
    });
    createdIds.push(id("rollback-promote"));
    await db.insert(session).values({
      id: id("rollback-session"),
      userId: id("rollback-promote"),
      token: id("rollback-token"),
      expiresAt: new Date(Date.now() + 60000),
      updatedAt: new Date(),
    });
    await db.execute(
      query`CREATE FUNCTION po021_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$`,
    );
    await db.execute(
      query`CREATE TRIGGER po021_fail_audit BEFORE INSERT ON platform_admin_actions FOR EACH ROW EXECUTE FUNCTION po021_fail_audit()`,
    );
    try {
      await expect(
        executeAdminBootstrap(
          sql,
          cfg("rollback", { actorId: firstId, firstAdmin: false }),
          password,
        ),
      ).rejects.toThrow();
      expect(
        await db
          .select()
          .from(user)
          .where(eq(user.email, email("rollback"))),
      ).toEqual([]);
      await expect(
        executeAdminBootstrap(
          sql,
          cfg("rollback-promote", { mode: "promote", actorId: firstId, firstAdmin: false }),
        ),
      ).rejects.toThrow();
      const [unpromoted] = await db
        .select()
        .from(user)
        .where(eq(user.id, id("rollback-promote")));
      expect(unpromoted.isPlatformAdmin).toBe(false);
      expect(
        await db
          .select()
          .from(session)
          .where(eq(session.userId, id("rollback-promote"))),
      ).toHaveLength(1);
      const target = new URL(process.env.DATABASE_URL!);
      const child = spawnSync(
        process.execPath,
        [
          "--import",
          pathToFileURL(join(process.cwd(), "scripts/database-tests/runtime.mjs")).href,
          "scripts/seed-platform-admin.mjs",
          "--mode",
          "create",
          "--email",
          email("cli-failure"),
          "--reason",
          "Approved synthetic error check",
          "--approval-ref",
          "synthetic-error-review",
          "--database-host",
          target.host,
          "--database-name",
          target.pathname.slice(1),
          "--actor-id",
          firstId,
          "--apply",
          "--password-stdin",
        ],
        {
          encoding: "utf8",
          input: password + "\n",
          windowsHide: true,
          timeout: 20000,
          env: { ...process.env, CI: "false", NODE_ENV: "test" },
        },
      );
      expect(child.status).toBe(1);
      expect(child.stderr).toContain("Bootstrap failed. No success was confirmed.");
      for (const marker of [password, "synthetic audit failure", process.env.DATABASE_URL!])
        expect(child.stdout + child.stderr).not.toContain(marker);
    } finally {
      await db.execute(query`DROP TRIGGER po021_fail_audit ON platform_admin_actions`);
      await db.execute(query`DROP FUNCTION po021_fail_audit()`);
    }
  });
});
